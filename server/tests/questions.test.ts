/** Question bank permissions (admin-managed) and candidate practice attempts. */
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setupTestDb, signup, teardownTestDb, type Headers, type TestCtx } from "./helpers.js";

let ctx: TestCtx;
let admin: { h: Headers; id: number };
let reviewer: { h: Headers; id: number };
let cand: { h: Headers; id: number };
let cand2: { h: Headers; id: number };
const api = () => request(ctx.app);
const Q = {
  topic: " Kafka ",
  difficulty: "hard",
  category: "system_design",
  question_text: "How do you guarantee message ordering in Kafka?",
  expected_points: ["partition key", "single partition ordering", " "],
  expected_answer: "Ordering holds within a partition, so route related messages with the same partition key.",
  tags: ["streaming", " "],
};

beforeAll(async () => {
  ctx = await setupTestDb();
  admin = await signup(ctx.app, "admin");
  reviewer = await signup(ctx.app, "reviewer");
  cand = await signup(ctx.app);
  cand2 = await signup(ctx.app);
});
afterAll(teardownTestDb);

describe("question bank management is admin-only (server enforced)", () => {
  it("candidates and reviewers cannot create, edit, archive or delete", async () => {
    for (const u of [cand, reviewer]) {
      expect((await api().post("/api/workspace/question-bank").set(u.h).send(Q)).status).toBe(403);
      expect((await api().patch("/api/workspace/question-bank/1").set(u.h).send({ topic: "x y" })).status).toBe(403);
      expect((await api().post("/api/workspace/question-bank/1/archive").set(u.h)).status).toBe(403);
      expect((await api().delete("/api/workspace/question-bank/1").set(u.h)).status).toBe(403);
    }
    expect((await api().post("/api/workspace/question-bank").send(Q)).status).toBe(401);
  });

  it("admin creates with validation, edits, archives, restores", async () => {
    const c = await api().post("/api/workspace/question-bank").set(admin.h).send(Q);
    expect(c.status).toBe(201);
    expect(c.body).toMatchObject({ topic: "Kafka", source: "custom", tags: ["streaming"], expected_points: ["partition key", "single partition ordering"] });
    expect((await api().post("/api/workspace/question-bank").set(admin.h).send({ ...Q, difficulty: "insane" })).status).toBe(422);
    expect((await api().post("/api/workspace/question-bank").set(admin.h).send({ ...Q, category: "trivia" })).status).toBe(422);
    expect((await api().post("/api/workspace/question-bank").set(admin.h).send({ topic: "K", question_text: "short" })).status).toBe(422);

    const e = await api().patch(`/api/workspace/question-bank/${c.body.id}`).set(admin.h).send({ difficulty: "intermediate" });
    expect(e.status).toBe(200);
    expect(e.body.difficulty).toBe("intermediate");

    // candidates do not see the concepts before answering
    const asCand = await api().get(`/api/workspace/question-bank/${c.body.id}`).set(cand.h);
    expect(asCand.body).toMatchObject({ concepts_hidden: true, expected_points: [], expected_answer: "", concept_count: 2 });
    const list = await api().get("/api/workspace/question-bank?topic=Kafka").set(cand.h);
    expect(list.body.can_manage).toBe(false);
    expect(list.body.items[0].expected_points).toEqual([]);

    await api().post(`/api/workspace/question-bank/${c.body.id}/archive`).set(admin.h).expect(200);
    expect((await api().get(`/api/workspace/question-bank/${c.body.id}`).set(cand.h)).status).toBe(404);
    expect((await api().get("/api/workspace/question-bank?topic=Kafka&status=all").set(cand.h)).body.total).toBe(0);
    expect((await api().get("/api/workspace/question-bank?topic=Kafka&status=archived").set(reviewer.h)).body.total).toBe(1);
    expect((await api().post(`/api/workspace/question-bank/${c.body.id}/attempts`).set(cand.h).send({ answer_text: "a b c d" })).status).toBe(404);
    await api().post(`/api/workspace/question-bank/${c.body.id}/restore`).set(admin.h).expect(200);
    expect((await api().get(`/api/workspace/question-bank/${c.body.id}`).set(cand.h)).status).toBe(200);
  });
});

describe("practice attempts", () => {
  it("evaluates against expected concepts + reference answer, reveals concepts, tracks history per user", async () => {
    const q = (await api().post("/api/workspace/question-bank").set(admin.h).send({ ...Q, topic: "Kafka ordering" })).body;
    expect((await api().post(`/api/workspace/question-bank/${q.id}/attempts`).set(cand.h).send({ answer_text: "dunno" })).status).toBe(422);

    const a1 = await api()
      .post(`/api/workspace/question-bank/${q.id}/attempts`)
      .set(cand.h)
      .send({ answer_text: "I would pick a partition key per customer so their events stay in order." });
    expect(a1.status).toBe(201);
    expect(a1.body.attempt.correct_concepts).toContain("partition key");
    expect(a1.body.attempt.missing_concepts).toContain("single partition ordering");
    expect(a1.body.question.expected_answer).toMatch(/within a partition/);
    const call = ctx.fakeAi.calls.filter((c) => c.method === "evaluate").at(-1)!.args as { reference_answer: string; expected_concepts: string[] };
    expect(call.reference_answer).toMatch(/within a partition/);
    expect(call.expected_concepts).toEqual(["partition key", "single partition ordering"]);

    // retry
    await api()
      .post(`/api/workspace/question-bank/${q.id}/attempts`)
      .set(cand.h)
      .send({ answer_text: "Use a partition key; Kafka keeps single partition ordering only." })
      .expect(201);
    const hist = await api().get(`/api/workspace/question-bank/${q.id}/attempts`).set(cand.h);
    expect(hist.body.items).toHaveLength(2);
    const after = await api().get(`/api/workspace/question-bank/${q.id}`).set(cand.h);
    expect(after.body).toMatchObject({ concepts_hidden: false, my_practice: { attempts: 2 } });

    // another candidate sees neither the history nor the concepts
    expect((await api().get(`/api/workspace/question-bank/${q.id}/attempts`).set(cand2.h)).body.items).toHaveLength(0);
    expect((await api().get(`/api/workspace/question-bank/${q.id}`).set(cand2.h)).body.concepts_hidden).toBe(true);

    const sum = await api().get("/api/workspace/question-bank/practice/summary").set(cand.h);
    expect(sum.body).toMatchObject({ total_attempts: 2, questions_attempted: 1 });
    expect(sum.body.topics[0].topic).toBe("Kafka ordering");
    const attempted = await api().get("/api/workspace/question-bank?practice=attempted").set(cand.h);
    expect(attempted.body.items.map((i: { id: number }) => i.id)).toEqual([q.id]);
    const notAttempted = await api().get("/api/workspace/question-bank?practice=not_attempted").set(cand.h);
    expect(notAttempted.body.items.map((i: { id: number }) => i.id)).not.toContain(q.id);

    // admin sees usage; cannot hard-delete a practised question
    const asAdmin = await api().get(`/api/workspace/question-bank/${q.id}`).set(admin.h);
    expect(asAdmin.body.usage).toMatchObject({ attempts: 2, candidates: 1 });
    expect((await api().delete(`/api/workspace/question-bank/${q.id}`).set(admin.h)).status).toBe(409);
    const fresh = (await api().post("/api/workspace/question-bank").set(admin.h).send({ ...Q, topic: "Unused" })).body;
    expect((await api().delete(`/api/workspace/question-bank/${fresh.id}`).set(admin.h)).status).toBe(200);

    // practice submission is recorded in audit logs with structured resource info
    const logs = await api().get("/api/admin/audit-logs?action=practice_answer_submitted").set(admin.h);
    expect(logs.status).toBe(200);
    expect(logs.body.some((x: { resource: string; user_role: string }) => x.resource === `question:${q.id}` && x.user_role === "candidate")).toBe(true);
  });
});
