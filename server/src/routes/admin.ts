/**
 * Admin / QA endpoints. Ported from backend/app/api/routers/admin.py plus
 * `PATCH /admin/users/{id}/role` and `GET /admin/audit-logs` from backend/app/api/routes.py.
 * Mounted at /api. Auth middleware is attached per route (not router-wide) so unknown /api paths
 * that fall through to this router still 404 instead of 401.
 */
import { and, asc, avg, count, desc, eq, gte, ilike, isNotNull, isNull, lte, ne, or, sql, type SQL } from "drizzle-orm";
import { alias, type PgTable } from "drizzle-orm/pg-core";
import { Router } from "express";
import { z } from "zod";
import { db, type Tx } from "../db/client.js";
import {
  annotations,
  appSettings,
  auditLogs,
  datasetSamples,
  datasets,
  experiments,
  interviewSessions,
  models,
  qaAssignments,
  regressionReports,
  users,
} from "../db/schema/index.js";
import { audit } from "../lib/audit.js";
import { me, requireAuth, requireRoles } from "../lib/auth.js";
import { ah, HttpError, intParam, isCheckViolation, iso, parse, round } from "../lib/http.js";

const ROLES = ["candidate", "reviewer", "admin"] as const;
const PRIORITIES = ["low", "medium", "high"] as const;
const QA_STATUSES = ["open", "in_review", "completed"] as const;

const staff = [requireAuth, requireRoles("reviewer", "admin")];
const adminOnly = [requireAuth, requireRoles("admin")];

// ---------- query/body schemas ----------

/** Empty query value behaves like "not given" (Python's `if role:`). */
const optStr = z.string().optional().transform((v) => (v ? v : undefined));

/** Pydantic-compatible bool query parsing (true/false/1/0/yes/no/on/off/t/f/y/n). */
const boolQuery = z
  .string()
  .optional()
  .transform((v, ctx) => {
    if (v === undefined) return undefined;
    const s = v.trim().toLowerCase();
    if (["1", "true", "on", "yes", "t", "y"].includes(s)) return true;
    if (["0", "false", "off", "no", "f", "n"].includes(s)) return false;
    ctx.addIssue({ code: "custom", message: "Input should be a valid boolean" });
    return z.NEVER;
  });

const intQuery = (def: number, min: number, max?: number) =>
  z
    .string()
    .optional()
    .transform((v, ctx) => {
      if (v === undefined) return def;
      const n = Number(v);
      if (v.trim() === "" || !Number.isInteger(n)) {
        ctx.addIssue({ code: "custom", message: "Input should be a valid integer" });
        return z.NEVER;
      }
      if (n < min || (max !== undefined && n > max)) {
        ctx.addIssue({ code: "custom", message: `Input should be between ${min} and ${max ?? "∞"}` });
        return z.NEVER;
      }
      return n;
    });

/** JSON int, also accepting integer strings like Pydantic lax mode. */
const jsonInt = z.union([z.number().int(), z.string().regex(/^-?\d+$/).transform(Number)]);

const UsersQuery = z.object({
  role: optStr,
  is_active: boolQuery,
  q: optStr,
  page: intQuery(1, 1),
  page_size: intQuery(25, 1, 100),
});

const UserUpdateIn = z.object({
  role: z.string().nullish(),
  is_active: z.boolean().nullish(),
});

const RoleIn = z.object({ role: z.string() });

const AuditQuery = z.object({
  action: optStr,
  role: optStr,
  user_q: optStr,
  from: optStr,
  to: optStr,
  limit: intQuery(200, 1, 500),
  offset: intQuery(0, 0),
});

const QAListQuery = z.object({ status: optStr });

const QAAssignmentIn = z.object({
  title: z.string().min(3).max(200),
  dataset_id: jsonInt,
  assignee_id: jsonInt,
  priority: z.string().default("medium"),
  due_date: z.string().nullish(),
  notes: z.string().default(""),
});

const QAAssignmentUpdateIn = z.object({
  status: z.string().nullish(),
  priority: z.string().nullish(),
  notes: z.string().nullish(),
});

const SettingValue = z.union([z.record(z.string(), z.unknown()), z.number(), z.string(), z.boolean()]);
const SettingsUpdateIn = z.object({ settings: z.record(z.string(), SettingValue) });

// ---------- helpers ----------

const userOut = (u: typeof users.$inferSelect) => ({
  id: u.id,
  email: u.email,
  name: u.name,
  role: u.role,
  is_active: u.isActive,
});

const pyBool = (b: boolean) => (b ? "True" : "False");

const assignee = alias(users, "assignee");

function qaSelect(tx: Tx = db()) {
  return tx
    .select({
      qa: qaAssignments,
      datasetName: datasets.name,
      assigneeName: assignee.name,
      assigneeEmail: assignee.email,
    })
    .from(qaAssignments)
    .leftJoin(datasets, eq(datasets.id, qaAssignments.datasetId))
    .leftJoin(assignee, eq(assignee.id, qaAssignments.assigneeId));
}

type QARow = Awaited<ReturnType<typeof qaSelect>>[number];

const qaOut = ({ qa, datasetName, assigneeName, assigneeEmail }: QARow) => ({
  id: qa.id,
  title: qa.title,
  dataset_id: qa.datasetId,
  dataset_name: datasetName ?? `Dataset #${qa.datasetId}`,
  assignee_id: qa.assigneeId,
  assignee_name: assigneeName ?? `User #${qa.assigneeId}`,
  assignee_email: assigneeEmail ?? "",
  assigned_by: qa.assignedBy,
  status: qa.status,
  priority: qa.priority,
  due_date: qa.dueDate,
  notes: qa.notes,
  created_at: iso(qa.createdAt),
});

async function settingsOut(tx: Tx = db()) {
  const rows = await tx.select().from(appSettings).orderBy(asc(appSettings.key));
  return rows.map((r) => {
    const v = r.value as unknown;
    const unwrapped = v && typeof v === "object" && !Array.isArray(v) && "value" in v ? (v as { value: unknown }).value : v;
    return { key: r.key, value: unwrapped, description: r.description, updated_at: iso(r.updatedAt) };
  });
}

async function countOf(table: PgTable, where?: SQL): Promise<number> {
  const [r] = await db().select({ n: count() }).from(table).where(where);
  return Number(r?.n ?? 0);
}

/** Map a CHECK violation (status/priority/role) that slipped past app validation to 422. */
function rethrowCheck(e: unknown): never {
  if (isCheckViolation(e)) throw new HttpError(422, "Value violates a database constraint");
  throw e;
}

// ---------- router ----------

export function adminRouter() {
  const r = Router();

  r.get(
    "/admin/analytics",
    ...adminOnly,
    ah(async (_req, res) => {
      const roleRows = await db().select({ role: users.role, n: count() }).from(users).groupBy(users.role);
      const byRole: Record<string, number> = { candidate: 0, reviewer: 0, admin: 0 };
      let totalUsers = 0;
      for (const row of roleRows) {
        byRole[row.role] = Number(row.n);
        totalUsers += Number(row.n);
      }
      const [avgRow] = await db()
        .select({ v: avg(interviewSessions.overallScore) })
        .from(interviewSessions)
        .where(isNotNull(interviewSessions.overallScore));
      const avgScore = avgRow?.v == null ? null : round(Number(avgRow.v), 1);

      const [
        totalInterviews,
        completedInterviews,
        totalDatasets,
        totalSamples,
        totalModels,
        totalExperiments,
        totalRegressions,
        flaggedRegressions,
        pending,
        approved,
        rejected,
        openQa,
      ] = await Promise.all([
        countOf(interviewSessions),
        countOf(interviewSessions, eq(interviewSessions.status, "completed")),
        countOf(datasets, isNull(datasets.deletedAt)),
        countOf(datasetSamples),
        countOf(models),
        countOf(experiments),
        countOf(regressionReports),
        countOf(regressionReports, eq(regressionReports.isRegression, true)),
        countOf(annotations, eq(annotations.status, "pending")),
        countOf(annotations, eq(annotations.status, "approved")),
        countOf(annotations, eq(annotations.status, "rejected")),
        countOf(qaAssignments, ne(qaAssignments.status, "completed")),
      ]);

      res.json({
        users: { total: totalUsers, by_role: byRole },
        interviews: { total: totalInterviews, completed: completedInterviews, avg_score: avgScore },
        ml_lab: {
          datasets: totalDatasets,
          samples: totalSamples,
          models: totalModels,
          experiments: totalExperiments,
          regressions: totalRegressions,
          flagged_regressions: flaggedRegressions,
        },
        qa: {
          pending_annotations: pending,
          approved_annotations: approved,
          rejected_annotations: rejected,
          open_assignments: openQa,
        },
      });
    })
  );

  r.get(
    "/admin/users",
    ...adminOnly,
    ah(async (req, res) => {
      const q = parse(UsersQuery, req.query);
      const conds: SQL[] = [];
      if (q.role) conds.push(eq(users.role, q.role));
      if (q.is_active !== undefined) conds.push(eq(users.isActive, q.is_active));
      if (q.q) conds.push(or(ilike(users.email, `%${q.q}%`), ilike(users.name, `%${q.q}%`))!);
      const where = conds.length ? and(...conds) : undefined;
      const [totalRow] = await db().select({ n: count() }).from(users).where(where);
      const rows = await db()
        .select()
        .from(users)
        .where(where)
        .orderBy(asc(users.id))
        .offset((q.page - 1) * q.page_size)
        .limit(q.page_size);
      res.json({
        items: rows.map((u) => ({ ...userOut(u), created_at: iso(u.createdAt) })),
        total: Number(totalRow?.n ?? 0),
        page: q.page,
        page_size: q.page_size,
      });
    })
  );

  r.patch(
    "/admin/users/:userId",
    ...adminOnly,
    ah(async (req, res) => {
      const admin = me(req);
      const userId = intParam(req.params.userId, "user_id");
      const body = parse(UserUpdateIn, req.body);
      const out = await db().transaction(async (tx) => {
        const [u] = await tx.select().from(users).where(eq(users.id, userId)).limit(1).for("update");
        if (!u) throw new HttpError(404, "User not found");
        const patch: Partial<typeof users.$inferInsert> = {};
        let revoke = false;
        if (body.role != null) {
          if (!(ROLES as readonly string[]).includes(body.role)) throw new HttpError(422, "Invalid role");
          if (body.role !== u.role) revoke = true;
          patch.role = body.role;
        }
        if (body.is_active != null) {
          if (u.id === admin.id && !body.is_active) throw new HttpError(422, "Admins cannot deactivate themselves");
          if (u.isActive && !body.is_active) revoke = true;
          patch.isActive = body.is_active;
        }
        let updated = u;
        if (Object.keys(patch).length || revoke) {
          // Role change / deactivation revokes the target's existing sessions (JWT token_version).
          [updated] = await tx
            .update(users)
            .set({ ...patch, ...(revoke ? { tokenVersion: sql`${users.tokenVersion} + 1` } : {}) })
            .where(eq(users.id, u.id))
            .returning();
        }
        await audit(admin.id, "user_updated", `user:${updated.id}`, `role=${updated.role},active=${pyBool(updated.isActive)}`, tx);
        return userOut(updated);
      });
      res.json(out);
    })
  );

  r.patch(
    "/admin/users/:userId/role",
    ...adminOnly,
    ah(async (req, res) => {
      const admin = me(req);
      const userId = intParam(req.params.userId, "user_id");
      const body = parse(RoleIn, req.body);
      if (!(ROLES as readonly string[]).includes(body.role)) throw new HttpError(422, "Invalid role");
      const out = await db().transaction(async (tx) => {
        const [u] = await tx.select().from(users).where(eq(users.id, userId)).limit(1).for("update");
        if (!u) throw new HttpError(404, "User not found");
        const [updated] = await tx
          .update(users)
          .set({
            role: body.role,
            ...(body.role !== u.role ? { tokenVersion: sql`${users.tokenVersion} + 1` } : {}),
          })
          .where(eq(users.id, userId))
          .returning();
        await audit(admin.id, "set_role", `user:${userId}`, body.role, tx);
        return { id: updated.id, role: updated.role };
      });
      res.json(out);
    })
  );

  r.get(
    "/admin/audit-logs",
    ...adminOnly,
    ah(async (req, res) => {
      const q = parse(AuditQuery, req.query);
      const conds: SQL[] = [];
      if (q.action) conds.push(eq(auditLogs.action, q.action));
      if (q.role) conds.push(or(eq(auditLogs.userRole, q.role), and(eq(auditLogs.userRole, ""), eq(users.role, q.role)))!);
      if (q.user_q) conds.push(or(ilike(users.name, `%${q.user_q}%`), ilike(users.email, `%${q.user_q}%`))!);
      if (q.from) {
        const d = new Date(q.from);
        if (!Number.isNaN(d.getTime())) conds.push(gte(auditLogs.createdAt, d));
      }
      if (q.to) {
        const d = new Date(q.to);
        if (!Number.isNaN(d.getTime())) {
          if (/^\d{4}-\d{2}-\d{2}$/.test(q.to)) d.setUTCHours(23, 59, 59, 999);
          conds.push(lte(auditLogs.createdAt, d));
        }
      }
      const rows = await db()
        .select({
          l: auditLogs,
          userName: users.name,
          userEmail: users.email,
          currentRole: users.role,
        })
        .from(auditLogs)
        .leftJoin(users, eq(users.id, auditLogs.userId))
        .where(conds.length ? and(...conds) : undefined)
        .orderBy(desc(auditLogs.id))
        .offset(q.offset)
        .limit(q.limit);
      res.json(
        rows.map(({ l, userName, userEmail, currentRole }) => ({
          id: l.id,
          user_id: l.userId,
          user_name: userName ?? null,
          user_email: userEmail ?? null,
          user_role: l.userRole || currentRole || "",
          action: l.action,
          resource: l.resource,
          resource_type: l.resourceType,
          resource_id: l.resourceId,
          detail: l.detail,
          metadata: l.metadata,
          at: iso(l.createdAt),
        }))
      );
    })
  );

  // ---------- QA assignments ----------

  r.get(
    "/qa/assignments",
    ...staff,
    ah(async (req, res) => {
      const user = me(req);
      const q = parse(QAListQuery, req.query);
      const conds: SQL[] = [];
      if (user.role === "reviewer") conds.push(eq(qaAssignments.assigneeId, user.id));
      if (q.status) conds.push(eq(qaAssignments.status, q.status));
      const rows = await qaSelect()
        .where(conds.length ? and(...conds) : undefined)
        .orderBy(desc(qaAssignments.createdAt), desc(qaAssignments.id));
      res.json(rows.map(qaOut));
    })
  );

  r.post(
    "/qa/assignments",
    ...adminOnly,
    ah(async (req, res) => {
      const admin = me(req);
      const body = parse(QAAssignmentIn, req.body);
      if (!(PRIORITIES as readonly string[]).includes(body.priority)) {
        throw new HttpError(422, "priority must be low, medium, or high");
      }
      const out = await db()
        .transaction(async (tx) => {
          const [ds] = await tx.select().from(datasets).where(eq(datasets.id, body.dataset_id)).limit(1);
          if (!ds || ds.deletedAt !== null) throw new HttpError(404, "Dataset not found");
          const [a] = await tx.select().from(users).where(eq(users.id, body.assignee_id)).limit(1);
          if (!a || (a.role !== "reviewer" && a.role !== "admin")) throw new HttpError(422, "Assignee must be a reviewer or admin");
          const [qa] = await tx
            .insert(qaAssignments)
            .values({
              title: body.title.trim(),
              datasetId: ds.id,
              assigneeId: a.id,
              assignedBy: admin.id,
              priority: body.priority,
              dueDate: body.due_date ?? null,
              notes: body.notes.trim(),
            })
            .returning();
          await audit(admin.id, "qa_assigned", `qa:${qa.id}`, `assignee=${a.email}`, tx);
          return qaOut({ qa, datasetName: ds.name, assigneeName: a.name, assigneeEmail: a.email });
        })
        .catch(rethrowCheck);
      res.status(201).json(out);
    })
  );

  r.patch(
    "/qa/assignments/:qaId",
    ...staff,
    ah(async (req, res) => {
      const user = me(req);
      const qaId = intParam(req.params.qaId, "qa_id");
      const body = parse(QAAssignmentUpdateIn, req.body);
      const out = await db()
        .transaction(async (tx) => {
          const [qa] = await tx.select().from(qaAssignments).where(eq(qaAssignments.id, qaId)).limit(1).for("update");
          if (!qa) throw new HttpError(404, "QA assignment not found");
          if (user.role === "reviewer" && qa.assigneeId !== user.id) {
            throw new HttpError(403, "Cannot modify another reviewer's assignment");
          }
          const patch: Partial<typeof qaAssignments.$inferInsert> = {};
          if (body.status != null) {
            if (!(QA_STATUSES as readonly string[]).includes(body.status)) throw new HttpError(422, "Invalid status");
            patch.status = body.status;
          }
          if (body.priority != null) {
            if (!(PRIORITIES as readonly string[]).includes(body.priority)) throw new HttpError(422, "Invalid priority");
            patch.priority = body.priority;
          }
          if (body.notes != null) patch.notes = body.notes.trim();
          let updated = qa;
          if (Object.keys(patch).length) {
            [updated] = await tx.update(qaAssignments).set(patch).where(eq(qaAssignments.id, qa.id)).returning();
          }
          await audit(user.id, "qa_updated", `qa:${updated.id}`, updated.status, tx);
          return { id: updated.id, status: updated.status, priority: updated.priority, notes: updated.notes };
        })
        .catch(rethrowCheck);
      res.json(out);
    })
  );

  // ---------- settings ----------

  r.get(
    "/admin/settings",
    ...adminOnly,
    ah(async (_req, res) => {
      res.json(await settingsOut());
    })
  );

  r.put(
    "/admin/settings",
    ...adminOnly,
    ah(async (req, res) => {
      const admin = me(req);
      const body = parse(SettingsUpdateIn, req.body);
      const out = await db().transaction(async (tx) => {
        for (const [key, val] of Object.entries(body.settings)) {
          if (key.length > 120) throw new HttpError(422, "Setting key too long");
          const wrapped = (val !== null && typeof val === "object" ? val : { value: val }) as Record<string, unknown>;
          await tx
            .insert(appSettings)
            .values({ key, value: wrapped, updatedBy: admin.id })
            .onConflictDoUpdate({ target: appSettings.key, set: { value: wrapped, updatedBy: admin.id, updatedAt: new Date() } });
        }
        await audit(admin.id, "settings_updated", "app_settings", Object.keys(body.settings).sort().join(","), tx);
        return settingsOut(tx);
      });
      res.json(out);
    })
  );

  // ---------- interviews for review ----------

  r.get(
    "/admin/interviews",
    ...adminOnly,
    ah(async (_req, res) => {
      const rows = await db()
        .select({ s: interviewSessions, candidateName: users.name })
        .from(interviewSessions)
        .leftJoin(users, eq(users.id, interviewSessions.userId))
        .orderBy(desc(interviewSessions.startedAt), desc(interviewSessions.id))
        .limit(50);
      res.json(
        rows.map(({ s, candidateName }) => ({
          id: s.id,
          title: s.title,
          target_role: s.targetRole,
          candidate_id: s.userId,
          candidate_name: candidateName ?? `User #${s.userId}`,
          status: s.status,
          technical_score: s.technicalScore,
          communication_score: s.communicationScore,
          started_at: iso(s.startedAt),
        }))
      );
    })
  );

  return r;
}
