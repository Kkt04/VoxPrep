/**
 * ML Lab / Speech Lab API against real PostgreSQL (ports of backend/tests/test_api.py, the API-level parts of
 * test_audio_and_metrics.py and the ML parts of test_z_enhancements.py). The Python AI service is a FakeAi MOCK.
 */
import { and, eq, sql } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { resetConfig } from "../src/config.js";
import { db } from "../src/db/client.js";
import { auditLogs, experimentResults, interviewerQaTests, promptVersions } from "../src/db/schema/index.js";
import type { AsrResult, Json, SessionQuestionsReq, SessionQuestionsRes } from "../src/services/aiClient.js";
import { PyRandom } from "../src/services/mlLabRng.js";
import { FakeAi } from "./fakeAi.js";
import { makeWav, setupTestDb, signup, teardownTestDb, type Headers, type TestCtx } from "./helpers.js";

/** Adds the Python MockAdapter's `transcript_by_file` (suffix match on the stored file name) and a switchable QA failure. */
class MlFakeAi extends FakeAi {
  failQuestions = false;
  async transcribe(file: Buffer, fn: string, provider: string, cfg: Json, language?: string | null): Promise<AsrResult> {
    const byFile = cfg?.transcript_by_file as Record<string, string> | undefined;
    if (byFile && !cfg.fail) {
      this.calls.push({ method: "transcribe", args: { provider, cfg, fn } });
      const hit = Object.entries(byFile).find(([k]) => fn.endsWith(k));
      return { text: hit ? hit[1] : String(cfg.default_text ?? ""), latency_ms: 2, language: language ?? "en", provider };
    }
    return super.transcribe(file, fn, provider, cfg);
  }
  async sessionQuestions(req: SessionQuestionsReq): Promise<SessionQuestionsRes> {
    if (this.failQuestions) throw new Error("generation exploded");
    return super.sessionQuestions(req);
  }
}

let ctx: TestCtx;
let fake: MlFakeAi;
let alice: Headers, bob: Headers, reviewer: Headers, reviewer2: Headers, admin: Headers;
let reviewerId: number, reviewer2Id: number, aliceId: number;
let wavSeq = 0;
/** Unique WAV per call (different duration -> different SHA-256). */
const wav = () => makeWav(1 + ++wavSeq * 0.01);

beforeAll(async () => {
  process.env.ALLOW_MOCK_ASR = "1";
  resetConfig();
  fake = new MlFakeAi();
  ctx = await setupTestDb({ ai: fake });
  const a = await signup(ctx.app, "candidate");
  alice = a.h;
  aliceId = a.id;
  bob = (await signup(ctx.app, "candidate")).h;
  const r1 = await signup(ctx.app, "reviewer");
  reviewer = r1.h;
  reviewerId = r1.id;
  const r2 = await signup(ctx.app, "reviewer");
  reviewer2 = r2.h;
  reviewer2Id = r2.id;
  admin = (await signup(ctx.app, "admin")).h;
});
afterAll(teardownTestDb);

const api = () => request(ctx.app);
const newDataset = async (h: Headers, name = "ds") => (await api().post("/api/datasets").set(h).send({ name })).body.id as number;
const up = (h: Headers, ds: number, opts: { ref?: string; name?: string; data?: Buffer; lang?: string; cond?: string } = {}) =>
  api()
    .post(`/api/datasets/${ds}/samples`)
    .set(h)
    .attach("file", opts.data ?? wav(), opts.name ?? "clean.wav")
    .field("reference_text", opts.ref ?? "")
    .field("language", opts.lang ?? "en")
    .field("condition", opts.cond ?? "clean");
let modelSeq = 0;
async function model(provider = "mock") {
  const res = await api().post("/api/models").set(admin).send({ name: `m-${++modelSeq}`, provider });
  expect(res.status).toBe(201);
  return res.body.id as number;
}
async function version(modelId: number, config: Json, extra: Json = {}) {
  const res = await api().post(`/api/models/${modelId}/versions`).set(admin).send({ version: "1", config, ...extra });
  expect(res.status).toBe(201);
  return res.body.id as number;
}

describe("datasets and samples", () => {
  it("requires a token", async () => {
    expect((await api().get("/api/datasets")).status).toBe(401);
    expect((await api().get("/api/datasets").set({ Authorization: "Bearer garbage" })).status).toBe(401);
  });

  it("uploads with metadata, bumps the version, rejects duplicates (409) and exports CSV", async () => {
    const ds = await newDataset(alice, "d1");
    const data = wav();
    const r = await up(alice, ds, { ref: 'hello world, "quoted"', data, name: "a b.wav" });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ sample_rate: 16000, channels: 1, dataset_version: 2, has_reference: true, filename: "a_b.wav" });
    expect((await up(alice, ds, { data })).status).toBe(409);
    expect((await api().get("/api/datasets").set(alice)).body.find((d: Json) => d.id === ds).version).toBe(2);

    const csv = await api().get(`/api/datasets/${ds}/export.csv`).set(alice);
    expect(csv.status).toBe(200);
    expect(csv.headers["content-type"]).toMatch(/^text\/csv/);
    expect(csv.headers["content-disposition"]).toMatch(/^attachment; filename="dataset_\d+_v2\.csv"$/);
    const lines = csv.text.trim().split("\r\n");
    expect(lines[0]).toBe("id,filename,duration_s,sample_rate,channels,file_size,language,condition,reference_text,sha256");
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain(`"hello world, ""quoted"""`);
    expect(lines[1]).toMatch(/,[0-9a-f]{64}$/);
  });

  it("rejects bad extensions (415), corrupt audio (422) and a missing file (422)", async () => {
    const ds = await newDataset(alice, "d2");
    expect((await up(alice, ds, { name: "x.txt", data: Buffer.from("hi") })).status).toBe(415);
    expect((await up(alice, ds, { name: "bad.wav", data: Buffer.from("garbage bytes") })).status).toBe(422);
    expect((await api().post(`/api/datasets/${ds}/samples`).set(alice).field("language", "en")).status).toBe(422);
    expect((await api().get(`/api/datasets/${ds}/samples`).set(alice)).body).toEqual([]);
  });

  it("filters samples by language and condition", async () => {
    const ds = await newDataset(alice, "filters");
    await up(alice, ds, { lang: "en", cond: "clean" });
    await up(alice, ds, { lang: "hi", cond: "noisy" });
    expect((await api().get(`/api/datasets/${ds}/samples?language=hi`).set(alice)).body).toHaveLength(1);
    expect((await api().get(`/api/datasets/${ds}/samples?condition=clean`).set(alice)).body).toHaveLength(1);
    expect((await api().get(`/api/datasets/${ds}/samples`).set(alice)).body).toHaveLength(2);
  });

  it("isolates datasets: other candidates get 404, reviewers may review, only owner/admin delete", async () => {
    const ds = await newDataset(alice, "private");
    const sid = (await up(alice, ds, { ref: "x y" })).body.id;
    for (const url of [
      `/api/datasets/${ds}/samples`,
      `/api/datasets/${ds}/export.csv`,
      `/api/samples/${sid}/analysis`,
      `/api/samples/${sid}/audio`,
      `/api/samples/${sid}/waveform`,
      `/api/samples/${sid}/annotations`,
    ]) {
      expect((await api().get(url).set(bob)).status, url).toBe(404);
    }
    expect((await up(bob, ds)).status).toBe(404);
    expect((await api().delete(`/api/datasets/${ds}`).set(bob)).status).toBe(404);
    expect((await api().post("/api/speech/transcribe").set(bob).field("sample_id", String(sid)).field("provider", "mock")).status).toBe(404);
    const audio = await api().get(`/api/samples/${sid}/audio`).set(reviewer);
    expect(audio.status).toBe(200);
    expect(audio.headers["content-disposition"]).toContain("attachment");
    expect(Buffer.from(audio.body).subarray(0, 4).toString()).toBe("RIFF");
    expect((await api().get("/api/datasets").set(bob)).body.every((d: Json) => d.name !== "private")).toBe(true);
    expect((await api().delete(`/api/datasets/${ds}`).set(reviewer)).status).toBe(403);
    expect((await api().delete(`/api/datasets/${ds}`).set(alice)).body).toEqual({ deleted: true });
    expect((await api().get(`/api/datasets/${ds}/samples`).set(alice)).status).toBe(404); // soft-deleted
  });

  it("returns analysis and waveform for a sample", async () => {
    const ds = await newDataset(alice, "d3");
    const sid = (await up(alice, ds, { ref: "um hello world" })).body.id;
    const a = await api().get(`/api/samples/${sid}/analysis`).set(alice);
    expect(a.status).toBe(200);
    expect(a.body.metrics.sample_rate).toBe(16000);
    expect(Array.isArray(a.body.issues)).toBe(true);
    const w = await api().get(`/api/samples/${sid}/waveform`).set(alice);
    expect(w.status).toBe(200);
    expect(w.body.peaks).toHaveLength(120);
    expect(w.body.sample).toMatchObject({ id: sid, reference_text: "um hello world" });
    expect(w.body.speech).toEqual(expect.objectContaining({ filler_count: 1, audio_quality_status: "good" }));
  });
});

describe("speech transcribe", () => {
  it("transcribes a dataset sample with WER against its reference", async () => {
    const ds = await newDataset(alice, "asr");
    const sid = (await up(alice, ds, { ref: "hello there world" })).body.id;
    const r = await api().post("/api/speech/transcribe").set(alice).field("sample_id", String(sid)).field("provider", "mock");
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ provider: "mock", transcript: "hello world", reference_text: "hello there world" });
    expect(r.body.wer).toBeCloseTo(1 / 3, 4);
    expect(r.body.transcript_diff.missing_words).toEqual(["there"]);
    expect(r.body.speech_analytics.word_count).toBe(2);
  });

  it("transcribes an uploaded file and validates input", async () => {
    const r = await api().post("/api/speech/transcribe").set(alice).attach("file", wav(), "u.wav").field("provider", "mock");
    expect(r.status).toBe(200);
    expect(r.body.wer).toBeNull();
    expect(r.body.transcript_diff).toBeNull();
    expect((await api().post("/api/speech/transcribe").set(alice).attach("file", Buffer.from("x"), "u.txt").field("provider", "mock")).status).toBe(415);
    expect((await api().post("/api/speech/transcribe").set(alice).field("provider", "mock")).status).toBe(422);
    expect((await api().post("/api/speech/transcribe").set(alice).attach("file", wav(), "u.wav").field("provider", "nope")).status).toBe(422);
  });
});

describe("models", () => {
  it("only admins register models / versions; providers are whitelisted; names unique", async () => {
    expect((await api().post("/api/models").set(alice).send({ name: "n", provider: "mock" })).status).toBe(403);
    expect((await api().post("/api/models").set(reviewer).send({ name: "n", provider: "mock" })).status).toBe(403);
    const bad = await api().post("/api/models").set(admin).send({ name: "n", provider: "nonexistent" });
    expect(bad.status).toBe(422);
    expect(bad.body.detail).toBe("Unknown provider. Available: ['faster_whisper', 'mock', 'vosk']");
    const m = await model();
    expect((await api().post("/api/models").set(admin).send({ name: `m-${modelSeq}`, provider: "mock" })).status).toBe(409);
    expect((await api().post(`/api/models/${m}/versions`).set(reviewer).send({ version: "1" })).status).toBe(403);
    expect((await api().post(`/api/models/999999/versions`).set(admin).send({ version: "1" })).status).toBe(404);
    const v1 = await version(m, { default_text: "a" }, { is_baseline: true });
    expect((await api().post(`/api/models/${m}/versions`).set(admin).send({ version: "1" })).status).toBe(409);
    const v2 = (await api().post(`/api/models/${m}/versions`).set(admin).send({ version: "2", is_baseline: true })).body.id;
    const listed = (await api().get("/api/models").set(alice)).body.find((x: Json) => x.id === m);
    expect(listed.versions).toEqual([
      { id: v1, version: "1", is_baseline: false, enabled: true },
      { id: v2, version: "2", is_baseline: true, enabled: true },
    ]);
  });
});

describe("experiments and regression", () => {
  const refs = [
    "the quick brown fox jumps",
    "hello world this is a test",
    "speech models need evaluation",
    "open source audio data",
    "word error rate matters",
    "latency also matters here",
  ];
  let ds: number, va: number, vb: number, exp: number;

  beforeAll(async () => {
    ds = await newDataset(reviewer, "bench");
    const files: Record<string, string> = {};
    for (const [i, r] of refs.entries()) {
      expect((await up(reviewer, ds, { ref: r, name: `s${i}.wav` })).status).toBe(201);
      files[`_s${i}.wav`] = r;
    }
    const good = { transcript_by_file: files };
    const worse = { transcript_by_file: Object.fromEntries(Object.entries(files).map(([k, v]) => [k, v.split(" ").slice(0, 2).join(" ")])) };
    va = await version(await model(), good, { is_baseline: true });
    vb = await version(await model(), worse);
  });

  it("candidates cannot create experiments", async () => {
    expect((await api().post("/api/experiments").set(alice).send({ dataset_id: ds, model_a_version_id: va })).status).toBe(403);
    expect((await api().get("/api/experiments").set(alice)).status).toBe(403);
  });

  it("runs an A/B experiment once, persists results with FK integrity and a frozen snapshot", async () => {
    const res1 = await api().post("/api/experiments").set(reviewer).send({ dataset_id: ds, model_a_version_id: va, model_b_version_id: vb });
    expect(res1.status).toBe(201);
    expect(res1.body).toMatchObject({ status: "created", dataset_version: 7 });
    exp = res1.body.id;
    const run = await api().post(`/api/experiments/${exp}/run`).set(reviewer);
    expect(run.status).toBe(200);
    expect(run.body).toEqual({ id: exp, status: "done" });
    expect((await api().post(`/api/experiments/${exp}/run`).set(reviewer)).status).toBe(409);
    // other reviewers do not see someone else's experiment
    expect((await api().get(`/api/experiments/${exp}/results`).set(reviewer2)).status).toBe(404);

    const res = (await api().get(`/api/experiments/${exp}/results`).set(reviewer)).body;
    const sa = res.summary[String(va)];
    const sb = res.summary[String(vb)];
    expect(sa).toMatchObject({ n: 6, failures: 0, mean_wer: 0, mean_latency_ms: 2 });
    expect(sb.mean_wer).toBeGreaterThan(0.3);
    expect(res.experiment.config.models[String(va)].provider).toBe("mock");
    expect(res.experiment.config.sample_ids).toHaveLength(6);
    expect(res.experiment.config.dataset_version).toBe(7);
    expect(res.results).toHaveLength(12);

    const joined = await db().execute(sql`
      select count(*)::int as n from experiment_results r
      join experiments e on e.id = r.experiment_id
      join dataset_samples s on s.id = r.sample_id
      join model_versions v on v.id = r.model_version_id
      where r.experiment_id = ${exp}`);
    expect(joined.rows[0].n).toBe(12);
    await expect(db().insert(experimentResults).values({ experimentId: 999999, sampleId: res.results[0].sample_id, modelVersionId: va })).rejects.toThrow();
    const audits = await db().select().from(auditLogs).where(and(eq(auditLogs.action, "experiment_run"), eq(auditLogs.resource, `experiment:${exp}`)));
    expect(audits).toHaveLength(1);
  });

  it("lists experiments with summaries and model performance history", async () => {
    const list = (await api().get(`/api/experiments?dataset_id=${ds}&status=done`).set(reviewer)).body;
    expect(list.total).toBe(1);
    expect(list.items[0]).toMatchObject({ id: exp, dataset_name: "bench", status: "done" });
    expect(Object.keys(list.items[0].summary)).toEqual([String(va), String(vb)]);
    expect((await api().get("/api/experiments?page_size=500").set(reviewer)).status).toBe(422);
    const perf = (await api().get("/api/models/performance").set(reviewer)).body;
    expect(perf.find((p: Json) => p.model_version_id === va)).toMatchObject({ n: 6, mean_wer: 0, is_baseline: true, version: "1" });
    expect((await api().get("/api/models/performance").set(alice)).status).toBe(403);
  });

  it("detects a regression, not for identical runs, and gives insufficient_data on tiny sets", async () => {
    const body = { dataset_id: ds, baseline_experiment_id: exp, baseline_version_id: va, candidate_experiment_id: exp, candidate_version_id: vb };
    const reg = await api().post("/api/regression").set(reviewer).send(body);
    expect(reg.status).toBe(201);
    expect(reg.body.is_regression).toBe(true);
    expect(typeof reg.body.id).toBe("number");
    const same = (await api().post("/api/regression").set(reviewer).send({ ...body, candidate_version_id: va })).body;
    expect(same.is_regression).toBe(false);

    const small = await newDataset(reviewer, "small");
    await up(reviewer, small, { ref: "a b" });
    const se = (await api().post("/api/experiments").set(reviewer).send({ dataset_id: small, model_a_version_id: va, model_b_version_id: vb })).body.id;
    await api().post(`/api/experiments/${se}/run`).set(reviewer);
    const ins = await api()
      .post("/api/regression")
      .set(reviewer)
      .send({ dataset_id: small, baseline_experiment_id: se, baseline_version_id: va, candidate_experiment_id: se, candidate_version_id: vb });
    expect(ins.status).toBe(201);
    expect(ins.body).toMatchObject({ verdict: "insufficient_data", is_regression: false });
    expect((await api().post("/api/regression").set(reviewer).send({ ...body, dataset_id: small })).status).toBe(422);

    const listed = (await api().get(`/api/regression?dataset_id=${ds}`).set(reviewer)).body;
    expect(listed).toHaveLength(2);
    expect(listed.map((x: Json) => x.is_regression).sort()).toEqual([false, true]);
  });

  it("rejects identical model implementations", async () => {
    const d = await newDataset(reviewer, "same");
    const m = await model();
    const v1 = await version(m, { default_text: "x", a: { b: 1, c: 2 } });
    const v2 = (await api().post(`/api/models/${m}/versions`).set(admin).send({ version: "2", config: { a: { c: 2, b: 1 }, default_text: "x" } })).body.id;
    const r = await api().post("/api/experiments").set(reviewer).send({ dataset_id: d, model_a_version_id: v1, model_b_version_id: v2 });
    expect(r.status).toBe(422);
  });

  it("records failures instead of crashing, and computes no WER without a reference", async () => {
    const d = await newDataset(reviewer, "fail");
    await up(reviewer, d, { ref: "a b c" });
    const vf = await version(await model(), { fail: true });
    const e = (await api().post("/api/experiments").set(reviewer).send({ dataset_id: d, model_a_version_id: vf })).body.id;
    expect((await api().post(`/api/experiments/${e}/run`).set(reviewer)).status).toBe(200);
    const res = (await api().get(`/api/experiments/${e}/results`).set(reviewer)).body;
    expect(res.summary[String(vf)]).toMatchObject({ failures: 1, mean_wer: null, mean_latency_ms: 0 });
    expect(res.results[0]).toMatchObject({ failed: true, hypothesis: "", latency_ms: null });
    expect(res.results[0].error).toContain("mock failure");

    const d2 = await newDataset(reviewer, "noref");
    await up(reviewer, d2, { ref: "" });
    const vh = await version(await model(), { default_text: "hello" });
    const e2 = (await api().post("/api/experiments").set(reviewer).send({ dataset_id: d2, model_a_version_id: vh })).body.id;
    await api().post(`/api/experiments/${e2}/run`).set(reviewer);
    const r = (await api().get(`/api/experiments/${e2}/results`).set(reviewer)).body.results[0];
    expect(r).toMatchObject({ wer: null, cer: null, hypothesis: "hello", reference: null, failed: false });
  });

  it("gates the mock provider on ALLOW_MOCK_ASR", async () => {
    const d = await newDataset(reviewer, "gate");
    const sid = (await up(reviewer, d, { ref: "a" })).body.id;
    const vm = await version(await model(), { default_text: "a" });
    const e = (await api().post("/api/experiments").set(reviewer).send({ dataset_id: d, model_a_version_id: vm })).body.id;
    process.env.ALLOW_MOCK_ASR = "0";
    resetConfig();
    try {
      const t = await api().post("/api/speech/transcribe").set(reviewer).field("sample_id", String(sid)).field("provider", "mock");
      expect(t.status).toBe(403);
      await api().post(`/api/experiments/${e}/run`).set(reviewer);
      const r = (await api().get(`/api/experiments/${e}/results`).set(reviewer)).body.results[0];
      expect(r.failed).toBe(true);
      expect(r.error).toMatch(/^PermissionError: Mock ASR is disabled/);
    } finally {
      process.env.ALLOW_MOCK_ASR = "1";
      resetConfig();
    }
  });
});

describe("annotations", () => {
  it("validates labels/ranges, enforces access, review rules and computes agreement", async () => {
    const ds = await newDataset(reviewer, "ann");
    const sid = (await up(reviewer, ds)).body.id;
    const sid2 = (await up(reviewer, ds)).body.id;
    const ok = await api().post("/api/annotations").set(reviewer).send({ sample_id: sid, label: "clipping", start_s: 0.5, end_s: 1.0 });
    expect(ok.status).toBe(201);
    expect(ok.body.status).toBe("pending");
    const aid = ok.body.id;
    const bogus = await api().post("/api/annotations").set(reviewer).send({ sample_id: sid, label: "bogus", start_s: 0, end_s: 1 });
    expect(bogus.status).toBe(422);
    expect(bogus.body.detail).toContain("'asr_error', 'audio_dropout'");
    expect((await api().post("/api/annotations").set(reviewer).send({ sample_id: sid, label: "silence", start_s: 2, end_s: 1 })).status).toBe(422);
    expect((await api().post("/api/annotations").set(reviewer).send({ sample_id: sid, label: "silence", start_s: 0, end_s: 99 })).status).toBe(422);
    expect((await api().post("/api/annotations").set(reviewer).send({ sample_id: sid, label: "silence", start_s: -1, end_s: 1 })).status).toBe(422);
    expect((await api().post("/api/annotations").set(alice).send({ sample_id: sid, label: "silence", start_s: 0, end_s: 1 })).status).toBe(404);
    expect((await api().patch(`/api/annotations/${aid}/review`).set(alice).send({ status: "approved" })).status).toBe(403);
    expect((await api().patch(`/api/annotations/${aid}/review`).set(reviewer).send({ status: "approved" })).status).toBe(403);
    expect((await api().patch(`/api/annotations/${aid}/review`).set(reviewer2).send({ status: "maybe" })).status).toBe(422);
    expect((await api().patch(`/api/annotations/999999/review`).set(reviewer2).send({ status: "approved" })).status).toBe(404);
    expect((await api().patch(`/api/annotations/${aid}/review`).set(reviewer2).send({ status: "approved" })).body.status).toBe("approved");

    const perSample = (await api().get(`/api/samples/${sid}/annotations`).set(reviewer)).body;
    expect(perSample).toEqual([{ id: aid, author_id: reviewerId, label: "clipping", start_s: 0.5, end_s: 1, comment: "", status: "approved" }]);

    // agreement: needs >= 2 jointly labelled samples
    const ag0 = (await api().get(`/api/annotations/agreement?author_a=${reviewerId}&author_b=${reviewer2Id}`).set(reviewer)).body;
    expect(ag0).toEqual({ n_items: 0, kappa: null, note: "Need at least 2 jointly labelled samples" });
    await api().post("/api/annotations").set(reviewer).send({ sample_id: sid2, label: "silence", start_s: 0, end_s: 1 });
    await api().post("/api/annotations").set(reviewer2).send({ sample_id: sid, label: "clipping", start_s: 0, end_s: 1 });
    await api().post("/api/annotations").set(reviewer2).send({ sample_id: sid2, label: "silence", start_s: 0, end_s: 1 });
    const ag = (await api().get(`/api/annotations/agreement?author_a=${reviewerId}&author_b=${reviewer2Id}`).set(reviewer)).body;
    expect(ag).toEqual({ n_items: 2, kappa: 1 });
    expect((await api().get(`/api/annotations/agreement?author_a=${reviewerId}`).set(reviewer)).status).toBe(422);
    expect((await api().get(`/api/annotations/agreement?author_a=1&author_b=2`).set(alice)).status).toBe(403);

    const all = (await api().get(`/api/annotations?sample_id=${sid}`).set(reviewer)).body;
    expect(all.total).toBe(2);
    expect(all.items[0]).toEqual(expect.objectContaining({ sample_filename: "clean.wav", dataset_id: ds, author_name: "reviewer user" }));
    expect((await api().get(`/api/annotations?status=approved&sample_id=${sid}`).set(reviewer)).body.total).toBe(1);
    expect((await api().get("/api/annotations").set(alice)).body.items.every((a: Json) => a.author_id === aliceId)).toBe(true);
  });
});

describe("interview questions (direct Groq)", () => {
  it("returns 503 when Groq is not configured", async () => {
    const r = await api().post("/api/interview/questions").set(alice).send({ resume_summary: "r".repeat(30), jd_summary: "j".repeat(30) });
    expect(r.status).toBe(503);
    expect(r.body.detail).toContain("not configured");
    expect((await api().post("/api/interview/questions").set(alice).send({ resume_summary: "short", jd_summary: "j".repeat(30) })).status).toBe(422);
  });
});

describe("prompt versions", () => {
  it("lists for staff only, creates/activates for admins only, keeps one active per family", async () => {
    expect((await api().get("/api/ml-lab/prompts").set(alice)).status).toBe(403);
    const list = await api().get("/api/ml-lab/prompts").set(reviewer);
    expect(list.status).toBe(200);
    expect(list.body.length).toBeGreaterThanOrEqual(3);
    const body = {
      name: "answer_evaluation",
      version: "v2.1-strict",
      system_prompt: "Strict evidence-based evaluator requiring verbatim transcript quotes and zero hallucinated concepts.",
      is_active: true,
    };
    expect((await api().post("/api/ml-lab/prompts").set(reviewer).send(body)).status).toBe(403);
    const created = await api().post("/api/ml-lab/prompts").set(admin).send(body);
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ name: "answer_evaluation", version: "v2.1-strict", is_active: true });
    const active = await db()
      .select()
      .from(promptVersions)
      .where(and(eq(promptVersions.name, "answer_evaluation"), eq(promptVersions.isActive, true)));
    expect(active.map((p) => p.id)).toEqual([created.body.id]);

    expect((await api().post("/api/ml-lab/prompts").set(admin).send(body)).status).toBe(409);
    // the failed duplicate insert rolled back its deactivation too
    const stillActive = await db().select().from(promptVersions).where(eq(promptVersions.id, created.body.id));
    expect(stillActive[0].isActive).toBe(true);
    expect((await api().post("/api/ml-lab/prompts").set(admin).send({ ...body, name: "something_else", version: "x" })).status).toBe(422);

    const older = active.length ? (await db().select().from(promptVersions).where(eq(promptVersions.name, "answer_evaluation"))).find((p) => p.id !== created.body.id)! : null;
    expect(older).not.toBeNull();
    expect((await api().patch(`/api/ml-lab/prompts/${older!.id}/activate`).set(reviewer)).status).toBe(403);
    const act = await api().patch(`/api/ml-lab/prompts/${older!.id}/activate`).set(admin);
    expect(act.body).toEqual({ id: older!.id, is_active: true });
    const after = await db().select().from(promptVersions).where(and(eq(promptVersions.name, "answer_evaluation"), eq(promptVersions.isActive, true)));
    expect(after.map((p) => p.id)).toEqual([older!.id]);
    expect((await api().patch(`/api/ml-lab/prompts/999999/activate`).set(admin)).status).toBe(404);
  });
});

describe("interviewer QA", () => {
  it("is staff-only, runs real generation + two evaluations, and applies a prompt override only to its family", async () => {
    expect((await api().post("/api/ml-lab/qa-tests/run").set(alice).send({})).status).toBe(403);
    expect((await api().get("/api/ml-lab/qa-tests").set(alice)).status).toBe(403);
    const p = await api().post("/api/ml-lab/prompts").set(admin).send({
      name: "answer_evaluation",
      version: "qa-candidate-1",
      system_prompt: "Evaluate strictly against the rubric and cite transcript evidence verbatim.",
      is_active: false,
    });
    expect(p.status).toBe(201);
    fake.calls.length = 0;
    const run = await api().post("/api/ml-lab/qa-tests/run").set(reviewer).send({ prompt_version_id: p.body.id });
    expect(run.status).toBe(201);
    expect(run.body.checks.valid_schema).toBe(true);
    expect(run.body.checks.no_duplicates).toBe(true);
    expect(run.body.test_name).toBe("QA Suite (question_bank_fallback/heuristic_fallback)");
    expect(run.body.generated_output.questions).toHaveLength(4);
    expect(run.body.generated_output.technical_score_repeat).toBe(run.body.generated_output.technical_score);

    const gen = fake.calls.filter((c) => c.method === "sessionQuestions");
    const evals = fake.calls.filter((c) => c.method === "evaluate");
    expect(gen).toHaveLength(1);
    expect(evals).toHaveLength(2);
    const greq = gen[0].args as SessionQuestionsReq;
    expect(greq.modes.map((m) => m.mode)).toEqual(["technical", "system_design", "resume_based"]);
    expect(greq.n).toBe(4);
    expect(greq.question_bank.length).toBeGreaterThan(0);
    expect(greq.prompt.version).not.toBe("qa-candidate-1"); // override belongs to the other family
    expect((evals[0].args as { prompt: { version: string } }).prompt.version).toBe("qa-candidate-1");

    const [rec] = await db().select().from(interviewerQaTests).where(eq(interviewerQaTests.id, run.body.id));
    expect(rec.promptVersionId).toBe(p.body.id);
    expect(rec.inputPayload.prompt).toBe("answer_evaluation@qa-candidate-1");
    expect(rec.executedBy).toBe(reviewerId);

    const listed = (await api().get("/api/ml-lab/qa-tests").set(admin)).body;
    const row = listed.runs.find((x: Json) => x.id === run.body.id);
    expect(row.prompt_version_id).toBe(p.body.id);
    expect(listed.reliability.total_runs).toBe(1);
    expect(listed.reliability.evaluation_consistency_rate).toBe(100);
    expect(listed.reliability.duplicate_question_rate).toBe(0);
    expect(listed.reliability.invented_skill_rate).toBeNull(); // the fake checks omit that key

    expect((await api().post("/api/ml-lab/qa-tests/run").set(admin).send({ prompt_version_id: 99999 })).status).toBe(404);
  });

  it("records a generation failure as a failed test instead of a 500", async () => {
    fake.failQuestions = true;
    try {
      const run = await api().post("/api/ml-lab/qa-tests/run").set(reviewer).send({});
      expect(run.status).toBe(201);
      expect(run.body.passed).toBe(false);
      expect(run.body.failure_reason).toBe("Error: generation exploded");
      expect(run.body.test_name).toBe("QA Suite (error/n/a)");
      expect(run.body.checks.valid_schema).toBe(false);
    } finally {
      fake.failQuestions = false;
    }
    const rel = (await api().get("/api/ml-lab/qa-tests").set(reviewer)).body.reliability;
    expect(rel.total_runs).toBe(2);
    expect(rel.pass_rate).toBe(50);
    expect(rel.invalid_response_rate).toBe(50);
    // (FakeAi.qaChecks treats two missing scores as consistent, so consistency is not asserted here.)
    expect(rel.evaluation_consistency_rate).not.toBeNull();
  });
});

describe("blind A/B evaluation", () => {
  it("hides the mapping until rated, derives it server-side, rejects duplicates and summarizes preferences", async () => {
    const ds = await newDataset(reviewer, "blind-ds");
    const samp = (await up(reviewer, ds, { ref: "hello world", name: "b1.wav" })).body;
    const v1 = await version(await model(), { default_text: "hello world" });
    const v2 = await version(await model(), { default_text: "hello" });
    const exp = (await api().post("/api/experiments").set(reviewer).send({ dataset_id: ds, model_a_version_id: v1, model_b_version_id: v2 })).body.id;
    expect((await api().post(`/api/experiments/${exp}/run`).set(reviewer)).status).toBe(200);

    expect((await api().get(`/api/experiments/${exp}/blind-eval`).set(alice)).status).toBe(403);
    const items = await api().get(`/api/experiments/${exp}/blind-eval`).set(reviewer);
    expect(items.status).toBe(200);
    expect(items.body.pairs).toHaveLength(1);
    const pair = items.body.pairs[0];
    expect(pair).not.toHaveProperty("mapping");
    expect(items.body.model_preference).toEqual({ wins_by_model_version: { [v1]: 0, [v2]: 0 }, ties_or_neither: 0, n: 0 });

    // Deterministic per-reviewer shuffle, identical to Python's random.Random(f"{exp}-{reviewer}")
    const flip = new PyRandom(`${exp}-${reviewerId}`).random() < 0.5;
    expect(pair.option_a_hypothesis).toBe(flip ? "hello" : "hello world");
    expect((await api().get(`/api/experiments/${exp}/blind-eval`).set(reviewer)).body.pairs[0]).toEqual(pair);

    const payload = {
      sample_id: samp.id,
      preferred_choice: "A",
      mapping: { A: 999, B: 998 }, // client-supplied mapping is ignored
      correctness_a: 5,
      correctness_b: 3,
      intelligibility_a: 5,
      intelligibility_b: 4,
      comment: "  Option A captured complete phrase ",
    };
    expect((await api().post(`/api/experiments/${exp}/blind-eval`).set(reviewer).send({ ...payload, preferred_choice: "C" })).status).toBe(422);
    expect((await api().post(`/api/experiments/${exp}/blind-eval`).set(reviewer).send({ ...payload, correctness_a: 9 })).status).toBe(422);
    expect((await api().post(`/api/experiments/${exp}/blind-eval`).set(reviewer).send({ ...payload, sample_id: 999999 })).status).toBe(404);
    const sub = await api().post(`/api/experiments/${exp}/blind-eval`).set(reviewer).send(payload);
    expect(sub.status).toBe(201);
    const revealed = sub.body.revealed_mapping;
    expect(new Set(Object.values(revealed))).toEqual(new Set([v1, v2]));
    expect(revealed).toEqual(flip ? { A: v2, B: v1 } : { A: v1, B: v2 });
    expect((await api().post(`/api/experiments/${exp}/blind-eval`).set(reviewer).send(payload)).status).toBe(409);

    const after = (await api().get(`/api/experiments/${exp}/blind-eval`).set(reviewer)).body;
    expect(after.pairs[0].mapping).toEqual(revealed);
    expect(after.submitted[0]).toMatchObject({ sample_id: samp.id, preferred_choice: "A", comment: "Option A captured complete phrase" });
    expect(after.model_preference.n).toBe(1);
    expect(after.model_preference.wins_by_model_version[String(revealed.A)]).toBe(1);
    // another reviewer still sees the pair blind
    expect((await api().get(`/api/experiments/${exp}/blind-eval`).set(reviewer2)).body.pairs[0]).not.toHaveProperty("mapping");

    const single = (await api().post("/api/experiments").set(reviewer).send({ dataset_id: ds, model_a_version_id: v1 })).body.id;
    expect((await api().get(`/api/experiments/${single}/blind-eval`).set(reviewer)).status).toBe(404);
  });
});
