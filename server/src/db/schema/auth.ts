import { sql } from "drizzle-orm";
import { boolean, check, index, integer, jsonb, pgTable, text, varchar } from "drizzle-orm/pg-core";
import { createdAt, id, updatedAt } from "./_shared.js";

export const users = pgTable(
  "users",
  {
    id: id(),
    email: varchar("email", { length: 255 }).notNull().unique(),
    name: varchar("name", { length: 120 }).notNull(),
    passwordHash: varchar("password_hash", { length: 255 }).notNull(),
    role: varchar("role", { length: 20 }).notNull().default("candidate"),
    isActive: boolean("is_active").notNull().default(true),
    /** Bumped on logout/role change; JWTs carrying an older value are rejected (server-side session revocation). */
    tokenVersion: integer("token_version").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [check("users_role_check", sql`${t.role} in ('candidate','reviewer','admin')`)]
);

/** Audit log doubles as the activity feed (ActivityLogs). */
export const auditLogs = pgTable(
  "audit_logs",
  {
    id: id(),
    userId: integer("user_id").references(() => users.id, { onDelete: "set null" }),
    userRole: varchar("user_role", { length: 20 }).notNull().default(""),
    action: varchar("action", { length: 80 }).notNull(),
    resource: varchar("resource", { length: 120 }).notNull().default(""),
    resourceType: varchar("resource_type", { length: 40 }).notNull().default(""),
    resourceId: varchar("resource_id", { length: 64 }).notNull().default(""),
    detail: text("detail").notNull().default(""),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [
    index("ix_audit_logs_user_id").on(t.userId),
    index("ix_audit_logs_user_role").on(t.userRole),
    index("ix_audit_logs_action").on(t.action),
    index("ix_audit_logs_resource_type").on(t.resourceType),
    index("ix_audit_logs_created_at").on(t.createdAt),
  ]
);

export const appSettings = pgTable("app_settings", {
  id: id(),
  key: varchar("key", { length: 120 }).notNull().unique(),
  value: jsonb("value").$type<Record<string, unknown>>().notNull().default({}),
  description: text("description").notNull().default(""),
  updatedBy: integer("updated_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: updatedAt(),
});
