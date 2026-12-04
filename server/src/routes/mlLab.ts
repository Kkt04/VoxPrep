/**
 * ML Lab / Speech Lab API, ported from backend/app/api/routes.py (non-auth, non-admin endpoints) and
 * backend/app/api/routers/ml_lab.py. Mounted at /api. HTTP contract (paths, fields, status codes, JSON shapes)
 * matches the FastAPI backend; audio/ML computation goes to the stateless Python AI service via ai().
 */
import { and, asc, count, desc, eq, inArray, notInArray, sql, type SQL } from "drizzle-orm";
import { Router, type Request } from "express";
import { extname } from "node:path";
import { z } from "zod";
import { upload } from "../createApp.js";
import { config } from "../config.js";
import { db } from "../db/client.js";
import {
  annotations,
  blindEvaluations,
  datasetSamples,
  datasets,
  experimentResults,
  experiments,
  interviewerQaTests,
  models,
  modelVersions,
  promptVersions,
  regressionReports,
  users,
} from "../db/schema/index.js";
import { audit } from "../lib/audit.js";
import { me, requireAuth, requireRoles, type AuthUser } from "../lib/auth.js";
import { ah, HttpError, intParam, isFkViolation, isUniqueViolation, parse } from "../lib/http.js";
import { discardFile, safeName, saveUpload, sha256 } from "../lib/storage.js";
import { ai, type Json } from "../services/aiClient.js";
import {
  ALLOWED_EXT,
  ASR_PROVIDERS,
  AsrGateError,
  csvRow,
  errText,
  LABELS,
  pyFloat,
  pyList,
  readStoredAudio,
  sameJson,
  summaryByVersion,
  transcribeWith,
  agg,
} from "../services/mlLabAsr.js";
import { blindDict, blindPairs, getAbExperiment, preferenceSummary } from "../services/mlLabBlind.js";
import { QaRunIn, qaRunDict, reliability, runQaSuite } from "../services/mlLabQa.js";

const INT4_MAX = 2147483647;
const staff = [requireAuth, requireRoles("reviewer", "admin")];
const adminOnly = [requireAuth, requireRoles("admin")];

/** Integer path/query id; ids beyond int4 cannot exist, so they are a plain 404 instead of a DB error. */
function idParam(v: unknown, name: string, notFound: string): number {
  const n = intParam(v, name);
  if (n > INT4_MAX) throw new HttpError(404, notFound);
  return n;
}
const optInt = (v: unknown, name: string): number | null =>
  v === undefined || v === "" ? null : intParam(v, name);
const optStr = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);
function pageParams(req: Request, defSize: number) {
  const page = req.query.page === undefined ? 1 : intParam(req.query.page, "page");
  const pageSize = req.query.page_size === undefined ? defSize : intParam(req.query.page_size, "page_size");
  if (page < 1) throw new HttpError(422, "page must be >= 1");
  if (pageSize < 1 || pageSize > 100) throw new HttpError(422, "page_size must be between 1 and 100");
  return { page, pageSize };
}
const formStr = (v: unknown, def = ""): string => (typeof v === "string" ? v : def);

// ---------- ownership helpers ----------
type Dataset = typeof datasets.$inferSelect;
type Sample = typeof datasetSamples.$inferSelect;

/** Owner, reviewer or admin only. 404 (not 403) to avoid leaking existence. */
async function getDatasetFor(user: AuthUser, datasetId: number): Promise<Dataset> {
  const [ds] = datasetId > INT4_MAX ? [] : await db().select().from(datasets).where(eq(datasets.id, datasetId)).limit(1);
  if (!ds || ds.deletedAt !== null || (ds.ownerId !== user.id && user.role !== "reviewer" && user.role !== "admin")) {
    throw new HttpError(404, "Dataset not found");
  }
  return ds;
}

async function sampleFor(user: AuthUser, sampleId: number): Promise<Sample> {
  const [s] = sampleId > INT4_MAX ? [] : await db().select().from(datasetSamples).where(eq(datasetSamples.id, sampleId)).limit(1);
  if (!s) throw new HttpError(404, "Sample not found");
  await getDatasetFor(user, s.datasetId);
  return s;
}

async function experimentFor(user: AuthUser, eid: number) {
  const [e] = eid > INT4_MAX ? [] : await db().select().from(experiments).where(eq(experiments.id, eid)).limit(1);
  if (!e || (e.ownerId !== user.id && user.role !== "admin")) throw new HttpError(404, "Experiment not found");
  return e;
}

async function enabledVersion(vid: number) {
  const [row] =
    vid > INT4_MAX
      ? []
      : await db()
          .select({ v: modelVersions, m: models })
          .from(modelVersions)
          .innerJoin(models, eq(models.id, modelVersions.modelId))
          .where(eq(modelVersions.id, vid))
          .limit(1);
  if (!row || !row.v.enabled) throw new HttpError(404, `Model version ${vid} not found or disabled`);
  return row;
}

const sampleDict = (s: Sample) => ({
  id: s.id,
  filename: s.filename,
  duration_s: s.durationS,
  sample_rate: s.sampleRate,
  channels: s.channels,
  file_size: s.fileSize,
  language: s.language,
  condition: s.condition,
  has_reference: !!s.referenceText,
});

/** AI-service input errors (4xx) on stored audio become 422 like Python's AudioError. */
function audioError(e: unknown): never {
  if (e instanceof HttpError && e.status >= 400 && e.status < 500) throw new HttpError(422, e.detail);
  throw e;
}

function checkUploadExt(name: string) {
  const ext = extname(name || "").toLowerCase();
  if (!ALLOWED_EXT.has(ext)) throw new HttpError(415, `Unsupported file type '${ext}'. Allowed: wav, flac, mp3`);
}
function checkUploadSize(buf: Buffer) {
  const mb = config().maxUploadMb;
  if (buf.length > mb * 1024 * 1024) throw new HttpError(413, `File exceeds ${mb} MB`);
}

// ---------- request schemas ----------
const DatasetIn = z.object({ name: z.string().min(1).max(160), description: z.string().default("") });
const SampleForm = z.object({
  reference_text: z.string().default(""),
  language: z.string().max(16).default(""),
  condition: z.string().max(60).default(""),
});
const ModelIn = z.object({ name: z.string().min(1).max(120), provider: z.string().max(40) });
const VersionIn = z.object({
  version: z.string().min(1).max(60),
  config: z.record(z.string(), z.unknown()).default({}),
  is_baseline: z.boolean().default(false),
});
const ExperimentIn = z.object({
  dataset_id: z.number().int(),
  model_a_version_id: z.number().int(),
  model_b_version_id: z.number().int().nullable().optional(),
});
const RegressionIn = z.object({
  dataset_id: z.number().int(),
  baseline_experiment_id: z.number().int(),
  baseline_version_id: z.number().int(),
  candidate_experiment_id: z.number().int(),
  candidate_version_id: z.number().int(),
  wer_threshold: z.number().default(0.02),
  latency_threshold_pct: z.number().default(20.0),
  failure_threshold: z.number().default(0.05),
});
const AnnotationIn = z.object({
  sample_id: z.number().int(),
  label: z.string(),
  start_s: z.number().min(0),
  end_s: z.number().min(0),
  comment: z.string().default(""),
});
const ReviewIn = z.object({ status: z.string() });
const QuestionsIn = z.object({
  resume_summary: z.string().min(20),
  jd_summary: z.string().min(20),
  n: z.number().int().min(1).max(20).default(5),
  difficulty: z.string().default("intermediate"),
});
const PromptCreateIn = z.object({
  name: z.string().min(2).max(80),
  version: z.string().min(1).max(40),
  system_prompt: z.string().min(20),
  model_identifier: z.string().max(80).default("configured_groq_or_heuristic"),
  config: z.record(z.string(), z.unknown()).default({}),
  is_active: z.boolean().default(true),
});
const PROMPT_NAMES = ["question_generation", "answer_evaluation", "report_synthesis"];
const rating = z.number().int().min(1).max(5).default(3);
const BlindEvalIn = z.object({
  sample_id: z.number().int(),
  preferred_choice: z.string(),
  correctness_a: rating,
  correctness_b: rating,
  intelligibility_a: rating,
  intelligibility_b: rating,
  missing_words_note: z.string().max(2000).default(""),
  comment: z.string().max(2000).default(""),
});

export function mlLabRouter() {
  const r = Router();

  // ---------- datasets ----------
  r.post(
    "/datasets",
    requireAuth,
    ah(async (req, res) => {
      const u = me(req);
      const body = parse(DatasetIn, req.body);
      const ds = await db().transaction(async (tx) => {
        const [d] = await tx.insert(datasets).values({ ownerId: u.id, name: body.name, description: body.description }).returning();
        await audit(u.id, "dataset_create", `dataset:${d.id}`, "", tx);
        return d;
      });
      res.status(201).json({ id: ds.id, name: ds.name, version: ds.version });
    })
  );

  r.get(
    "/datasets",
    requireAuth,
    ah(async (req, res) => {
      const u = me(req);
      const conds: SQL[] = [sql`${datasets.deletedAt} is null`];
      if (u.role === "candidate") conds.push(eq(datasets.ownerId, u.id));
      const rows = await db().select().from(datasets).where(and(...conds)).orderBy(asc(datasets.id));
      res.json(rows.map((d) => ({ id: d.id, name: d.name, version: d.version })));
    })
  );

  r.delete(
    "/datasets/:datasetId",
    requireAuth,
    ah(async (req, res) => {
      const u = me(req);
      const ds = await getDatasetFor(u, idParam(req.params.datasetId, "dataset_id", "Dataset not found"));
      if (ds.ownerId !== u.id && u.role !== "admin") throw new HttpError(403, "Only the owner or an admin can delete");
      await db().transaction(async (tx) => {
        await tx.update(datasets).set({ deletedAt: new Date() }).where(eq(datasets.id, ds.id)); // soft delete
        await audit(u.id, "dataset_delete", `dataset:${ds.id}`, "", tx);
      });
      res.json({ deleted: true });
    })
  );

  r.post(
    "/datasets/:datasetId/samples",
    requireAuth,
    upload().single("file"),
    ah(async (req, res) => {
      const u = me(req);
      const datasetId = idParam(req.params.datasetId, "dataset_id", "Dataset not found");
      if (!req.file) throw new HttpError(422, [{ loc: ["body", "file"], msg: "Field required", type: "missing" }]);
      const form = parse(SampleForm, req.body ?? {});
      const ds = await getDatasetFor(u, datasetId);
      checkUploadExt(req.file.originalname);
      const raw = req.file.buffer;
      checkUploadSize(raw);
      const sha = sha256(raw);
      const [dup] = await db()
        .select({ id: datasetSamples.id })
        .from(datasetSamples)
        .where(and(eq(datasetSamples.datasetId, ds.id), eq(datasetSamples.sha256, sha)))
        .limit(1);
      if (dup) throw new HttpError(409, "Duplicate audio file in this dataset");
      const safe = safeName(req.file.originalname || "audio");

      let info;
      try {
        info = await ai().inspectAudio(raw, safe);
      } catch (e) {
        if (e instanceof HttpError && e.status >= 400 && e.status < 500) throw new HttpError(422, "Corrupted or undecodable audio file");
        throw e;
      }
      if (!info || !(info.duration_s > 0)) throw new HttpError(422, "Corrupted or undecodable audio file");

      const path = await saveUpload("datasets", ds.id, safe, raw);
      try {
        const { sample, version } = await db().transaction(async (tx) => {
          const [sample] = await tx
            .insert(datasetSamples)
            .values({
              datasetId: ds.id,
              filename: safe,
              path,
              sha256: sha,
              durationS: Math.round(info.duration_s * 1000) / 1000,
              sampleRate: info.sample_rate,
              channels: info.channels,
              fileSize: raw.length,
              language: form.language,
              condition: form.condition,
              referenceText: form.reference_text.trim() || null,
            })
            .returning();
          const [d] = await tx
            .update(datasets)
            .set({ version: sql`${datasets.version} + 1` })
            .where(eq(datasets.id, ds.id))
            .returning({ version: datasets.version });
          await audit(u.id, "sample_upload", `sample:${sample.id}`, "", tx);
          return { sample, version: d.version };
        });
        res.status(201).json({ ...sampleDict(sample), dataset_version: version });
      } catch (e) {
        await discardFile(path);
        if (isUniqueViolation(e)) throw new HttpError(409, "Duplicate audio file in this dataset");
        throw e;
      }
    })
  );

  r.get(
    "/datasets/:datasetId/samples",
    requireAuth,
    ah(async (req, res) => {
      const ds = await getDatasetFor(me(req), idParam(req.params.datasetId, "dataset_id", "Dataset not found"));
      const conds: SQL[] = [eq(datasetSamples.datasetId, ds.id)];
      const language = optStr(req.query.language);
      const condition = optStr(req.query.condition);
      if (language) conds.push(eq(datasetSamples.language, language));
      if (condition) conds.push(eq(datasetSamples.condition, condition));
      const rows = await db().select().from(datasetSamples).where(and(...conds)).orderBy(asc(datasetSamples.id));
      res.json(rows.map(sampleDict));
    })
  );

  r.get(
    "/datasets/:datasetId/export.csv",
    requireAuth,
    ah(async (req, res) => {
      const ds = await getDatasetFor(me(req), idParam(req.params.datasetId, "dataset_id", "Dataset not found"));
      const rows = await db().select().from(datasetSamples).where(eq(datasetSamples.datasetId, ds.id)).orderBy(asc(datasetSamples.id));
      let out = csvRow(["id", "filename", "duration_s", "sample_rate", "channels", "file_size", "language", "condition", "reference_text", "sha256"]);
      for (const s of rows) {
        out += csvRow([s.id, s.filename, pyFloat(s.durationS), s.sampleRate, s.channels, s.fileSize, s.language, s.condition, s.referenceText ?? "", s.sha256]);
      }
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="dataset_${ds.id}_v${ds.version}.csv"`);
      res.send(out);
    })
  );

  // ---------- samples ----------
  r.get(
    "/samples/:sampleId/analysis",
    requireAuth,
    ah(async (req, res) => {
      const s = await sampleFor(me(req), idParam(req.params.sampleId, "sample_id", "Sample not found"));
      const { buf, filename } = await readStoredAudio(s.path);
      res.json(await ai().analyzeAudio(buf, filename).catch(audioError));
    })
  );

  r.get(
    "/samples/:sampleId/audio",
    requireAuth,
    ah(async (req, res) => {
      const s = await sampleFor(me(req), idParam(req.params.sampleId, "sample_id", "Sample not found"));
      const { buf } = await readStoredAudio(s.path);
      const ext = extname(s.filename).toLowerCase();
      res.setHeader("Content-Type", ext === ".mp3" ? "audio/mpeg" : ext === ".flac" ? "audio/flac" : "audio/x-wav");
      res.attachment(s.filename);
      res.send(buf);
    })
  );

  r.get(
    "/samples/:sampleId/waveform",
    requireAuth,
    ah(async (req, res) => {
      const s = await sampleFor(me(req), idParam(req.params.sampleId, "sample_id", "Sample not found"));
      const { buf, filename } = await readStoredAudio(s.path);
      const [analysis, peaks] = await Promise.all([
        ai().analyzeAudio(buf, filename).catch(audioError),
        ai().waveform(buf, filename, 120).catch(audioError),
      ]);
      const speech = await ai().analyzeSpeech(buf, filename, s.referenceText ?? "");
      res.json({
        sample: { ...sampleDict(s), reference_text: s.referenceText },
        peaks,
        analysis,
        speech: {
          speaking_rate_wpm: speech.speaking_rate_wpm,
          filler_count: speech.filler_count,
          avg_pause_s: speech.avg_pause_s,
          audio_quality_status: speech.audio_quality_status,
        },
      });
    })
  );

  r.get(
    "/samples/:sampleId/annotations",
    requireAuth,
    ah(async (req, res) => {
      const s = await sampleFor(me(req), idParam(req.params.sampleId, "sample_id", "Sample not found"));
      const rows = await db().select().from(annotations).where(eq(annotations.sampleId, s.id)).orderBy(asc(annotations.id));
      res.json(
        rows.map((a) => ({
          id: a.id,
          author_id: a.authorId,
          label: a.label,
          start_s: a.startS,
          end_s: a.endS,
          comment: a.comment,
          status: a.status,
        }))
      );
    })
  );

  // ---------- speech lab ----------
  r.post(
    "/speech/transcribe",
    requireAuth,
    upload().single("file"),
    ah(async (req, res) => {
      const u = me(req);
      const b = (req.body ?? {}) as Record<string, unknown>;
      const sampleId = optInt(b.sample_id, "sample_id");
      const provider = formStr(b.provider, "faster_whisper") || "faster_whisper";
      let language = formStr(b.language);
      let refText: string | null = formStr(b.reference_text).trim() || null;

      let audio: Buffer;
      let filename: string;
      if (sampleId !== null) {
        if (sampleId > INT4_MAX) throw new HttpError(404, "Sample not found");
        const s = await sampleFor(u, sampleId);
        ({ buf: audio, filename } = await readStoredAudio(s.path));
        if (!refText) refText = s.referenceText;
        if (!language) language = s.language;
      } else if (req.file && req.file.originalname) {
        checkUploadExt(req.file.originalname);
        checkUploadSize(req.file.buffer);
        audio = req.file.buffer;
        filename = safeName(req.file.originalname);
      } else {
        throw new HttpError(422, "Provide either sample_id or an audio file");
      }

      let asr;
      try {
        asr = await transcribeWith(audio, filename, provider, {}, language || null);
      } catch (e) {
        if (e instanceof AsrGateError) throw new HttpError(e.pyName === "PermissionError" ? 403 : 422, e.message);
        if (e instanceof HttpError && e.status >= 400 && e.status < 500) throw e;
        const detail = e instanceof HttpError ? String(typeof e.detail === "string" ? e.detail : e.message) : String((e as Error)?.message ?? e);
        throw new HttpError(503, `ASR provider '${provider}' unavailable: ${detail}`);
      }

      const [speech, metrics] = await Promise.all([
        ai().analyzeSpeech(audio, filename, asr.text),
        refText ? ai().werCer(refText, asr.text) : Promise.resolve(null),
      ]);
      res.json({
        provider,
        transcript: asr.text,
        language: asr.language,
        latency_ms: asr.latency_ms,
        reference_text: refText,
        wer: metrics ? Math.round(metrics.wer * 10000) / 10000 : null,
        cer: metrics ? Math.round(metrics.cer * 10000) / 10000 : null,
        transcript_diff: metrics ? metrics.transcript_diff : null,
        speech_analytics: {
          word_count: speech.word_count,
          speaking_rate_wpm: speech.speaking_rate_wpm,
          speech_duration_s: speech.speech_duration_s,
          silence_duration_s: speech.silence_duration_s,
          speech_to_silence_ratio: speech.speech_to_silence_ratio,
          filler_count: speech.filler_count,
          filler_breakdown: speech.filler_breakdown,
          repeated_phrases: speech.repeated_phrases,
          pause_count: speech.pause_count,
          avg_pause_s: speech.avg_pause_s,
          audio_quality_status: speech.audio_quality_status,
          word_timestamps: speech.word_timestamps,
        },
      });
    })
  );

  // ---------- models ----------
  r.post(
    "/models",
    ...adminOnly,
    ah(async (req, res) => {
      const u = me(req);
      const body = parse(ModelIn, req.body);
      if (!(ASR_PROVIDERS as readonly string[]).includes(body.provider)) {
        throw new HttpError(422, `Unknown provider. Available: ${pyList(ASR_PROVIDERS)}`);
      }
      try {
        const m = await db().transaction(async (tx) => {
          const [m] = await tx.insert(models).values({ name: body.name, provider: body.provider }).returning();
          await audit(u.id, "model_register", `model:${m.id}`, "", tx);
          return m;
        });
        res.status(201).json({ id: m.id, name: m.name, provider: m.provider });
      } catch (e) {
        if (isUniqueViolation(e)) throw new HttpError(409, "Model name exists");
        throw e;
      }
    })
  );

  r.post(
    "/models/:modelId/versions",
    ...adminOnly,
    ah(async (req, res) => {
      const u = me(req);
      const modelId = idParam(req.params.modelId, "model_id", "Model not found");
      const body = parse(VersionIn, req.body);
      const [m] = await db().select({ id: models.id }).from(models).where(eq(models.id, modelId)).limit(1);
      if (!m) throw new HttpError(404, "Model not found");
      try {
        const v = await db().transaction(async (tx) => {
          if (body.is_baseline) await tx.update(modelVersions).set({ isBaseline: false }).where(eq(modelVersions.modelId, modelId));
          const [v] = await tx
            .insert(modelVersions)
            .values({ modelId, version: body.version, config: body.config as Json, isBaseline: body.is_baseline })
            .returning();
          await audit(u.id, "model_version_add", `model_version:${v.id}`, "", tx);
          return v;
        });
        res.status(201).json({ id: v.id, version: v.version });
      } catch (e) {
        if (isUniqueViolation(e)) throw new HttpError(409, "Version exists");
        throw e;
      }
    })
  );

  r.get(
    "/models",
    requireAuth,
    ah(async (_req, res) => {
      const ms = await db().select().from(models).orderBy(asc(models.id));
      const vs = await db().select().from(modelVersions).orderBy(asc(modelVersions.id));
      res.json(
        ms.map((m) => ({
          id: m.id,
          name: m.name,
          provider: m.provider,
          versions: vs
            .filter((v) => v.modelId === m.id)
            .map((v) => ({ id: v.id, version: v.version, is_baseline: v.isBaseline, enabled: v.enabled })),
        }))
      );
    })
  );

  r.get(
    "/models/performance",
    ...staff,
    ah(async (_req, res) => {
      const ms = new Map((await db().select().from(models)).map((m) => [m.id, m]));
      const vs = new Map((await db().select().from(modelVersions)).map((v) => [v.id, v]));
      const rows = await db().select().from(experimentResults).orderBy(asc(experimentResults.id));
      const grouped = new Map<number, typeof rows>();
      for (const row of rows) grouped.set(row.modelVersionId, [...(grouped.get(row.modelVersionId) ?? []), row]);
      res.json(
        [...grouped.entries()].map(([vid, items]) => {
          const v = vs.get(vid);
          const m = v ? ms.get(v.modelId) : undefined;
          return {
            model_version_id: vid,
            model_name: m ? m.name : `Model #${vid}`,
            provider: m ? m.provider : "",
            version: v ? v.version : "",
            is_baseline: v ? v.isBaseline : false,
            ...agg(items),
          };
        })
      );
    })
  );

  // ---------- experiments ----------
  r.post(
    "/experiments",
    ...staff,
    ah(async (req, res) => {
      const u = me(req);
      const body = parse(ExperimentIn, req.body);
      const ds = await getDatasetFor(u, body.dataset_id);
      const a = await enabledVersion(body.model_a_version_id);
      const b = body.model_b_version_id ? await enabledVersion(body.model_b_version_id) : null;
      if (b && a.m.provider === b.m.provider && sameJson(a.v.config, b.v.config)) {
        throw new HttpError(422, "Model A and B are the same implementation/config; not a valid comparison");
      }
      const e = await db().transaction(async (tx) => {
        // Freeze the dataset version + sample ids + model configs in the same snapshot.
        const [cur] = await tx.select().from(datasets).where(eq(datasets.id, ds.id)).for("share");
        const samples = await tx
          .select({ id: datasetSamples.id })
          .from(datasetSamples)
          .where(eq(datasetSamples.datasetId, ds.id))
          .orderBy(asc(datasetSamples.id));
        const snap = {
          dataset_version: cur.version,
          models: Object.fromEntries(
            [a, b]
              .filter((x): x is NonNullable<typeof x> => !!x)
              .map((x) => [String(x.v.id), { name: x.m.name, provider: x.m.provider, version: x.v.version, config: x.v.config }])
          ),
          sample_ids: samples.map((s) => s.id),
        };
        const [e] = await tx
          .insert(experiments)
          .values({
            ownerId: u.id,
            datasetId: ds.id,
            datasetVersion: cur.version,
            modelAVersionId: a.v.id,
            modelBVersionId: b ? b.v.id : null,
            config: snap,
          })
          .returning();
        await audit(u.id, "experiment_create", `experiment:${e.id}`, "", tx);
        return e;
      });
      res.status(201).json({ id: e.id, status: e.status, dataset_version: e.datasetVersion });
    })
  );

  r.get(
    "/experiments",
    ...staff,
    ah(async (req, res) => {
      const u = me(req);
      const status = optStr(req.query.status);
      const datasetId = optInt(req.query.dataset_id, "dataset_id");
      const { page, pageSize } = pageParams(req, 20);
      const conds: SQL[] = [];
      if (u.role !== "admin") conds.push(eq(experiments.ownerId, u.id));
      if (status) conds.push(eq(experiments.status, status));
      if (datasetId) conds.push(eq(experiments.datasetId, Math.min(datasetId, INT4_MAX)));
      const where = conds.length ? and(...conds) : undefined;
      const [{ total }] = await db().select({ total: count() }).from(experiments).where(where);
      const rows = await db()
        .select({ e: experiments, datasetName: datasets.name })
        .from(experiments)
        .leftJoin(datasets, eq(datasets.id, experiments.datasetId))
        .where(where)
        .orderBy(desc(experiments.createdAt), desc(experiments.id))
        .offset((page - 1) * pageSize)
        .limit(pageSize);
      const ids = rows.map((x) => x.e.id);
      const results = ids.length
        ? await db().select().from(experimentResults).where(inArray(experimentResults.experimentId, ids)).orderBy(asc(experimentResults.id))
        : [];
      res.json({
        items: rows.map(({ e, datasetName }) => ({
          id: e.id,
          dataset_id: e.datasetId,
          dataset_name: datasetName ?? `Dataset #${e.datasetId}`,
          dataset_version: e.datasetVersion,
          model_a_version_id: e.modelAVersionId,
          model_b_version_id: e.modelBVersionId,
          status: e.status,
          config: e.config,
          summary: summaryByVersion(results.filter((x) => x.experimentId === e.id)),
          created_at: e.createdAt.toISOString(),
        })),
        total,
        page,
        page_size: pageSize,
      });
    })
  );

  r.post(
    "/experiments/:eid/run",
    ...staff,
    ah(async (req, res) => {
      const u = me(req);
      const e = await experimentFor(u, idParam(req.params.eid, "eid", "Experiment not found"));
      if (e.status === "done") throw new HttpError(409, "Experiment already executed; create a new one to re-run");
      // Atomic claim: a concurrent second run cannot start while one is in flight.
      const claimed = await db()
        .update(experiments)
        .set({ status: "running" })
        .where(and(eq(experiments.id, e.id), notInArray(experiments.status, ["done", "running"])))
        .returning({ id: experiments.id });
      if (!claimed.length) {
        const [cur] = await db().select({ status: experiments.status }).from(experiments).where(eq(experiments.id, e.id));
        throw new HttpError(
          409,
          cur?.status === "done" ? "Experiment already executed; create a new one to re-run" : "Experiment is already running"
        );
      }
      try {
        const sampleIds = ((e.config as { sample_ids?: unknown }).sample_ids ?? []) as number[];
        const samples = sampleIds.length ? await db().select().from(datasetSamples).where(inArray(datasetSamples.id, sampleIds)) : [];
        const sampleById = new Map(samples.map((s) => [s.id, s]));
        const vids = [e.modelAVersionId, e.modelBVersionId].filter((x): x is number => !!x);
        const rows: Array<typeof experimentResults.$inferInsert> = [];
        for (const vid of vids) {
          const [row] = await db()
            .select({ v: modelVersions, m: models })
            .from(modelVersions)
            .innerJoin(models, eq(models.id, modelVersions.modelId))
            .where(eq(modelVersions.id, vid));
          for (const sid of sampleIds) {
            // frozen snapshot -> identical audio for A and B
            const s = sampleById.get(sid);
            if (!s) continue; // sample deleted since the snapshot (its results would cascade away anyway)
            const r: typeof experimentResults.$inferInsert = {
              experimentId: e.id,
              sampleId: s.id,
              modelVersionId: vid,
              reference: s.referenceText,
            };
            try {
              if (!row) throw new Error(`Model version ${vid} no longer exists`);
              const { buf, filename } = await readStoredAudio(s.path);
              const asr = await transcribeWith(buf, filename, row.m.provider, row.v.config, s.language || null);
              r.hypothesis = asr.text;
              r.latencyMs = asr.latency_ms;
              if (s.referenceText) {
                // WER/CER ONLY against a human-verified reference
                const m = await ai().werCer(s.referenceText, asr.text);
                r.wer = m.wer;
                r.cer = m.cer;
              }
            } catch (ex) {
              r.failed = true;
              r.error = errText(ex);
            }
            rows.push(r);
          }
        }
        await db().transaction(async (tx) => {
          if (rows.length) await tx.insert(experimentResults).values(rows);
          await tx.update(experiments).set({ status: "done" }).where(eq(experiments.id, e.id));
          await audit(u.id, "experiment_run", `experiment:${e.id}`, "", tx);
        });
      } catch (err) {
        await db().update(experiments).set({ status: "failed" }).where(eq(experiments.id, e.id));
        throw err;
      }
      res.json({ id: e.id, status: "done" });
    })
  );

  r.get(
    "/experiments/:eid/results",
    ...staff,
    ah(async (req, res) => {
      const e = await experimentFor(me(req), idParam(req.params.eid, "eid", "Experiment not found"));
      const rows = await db().select().from(experimentResults).where(eq(experimentResults.experimentId, e.id)).orderBy(asc(experimentResults.id));
      res.json({
        experiment: { id: e.id, status: e.status, dataset_version: e.datasetVersion, config: e.config },
        summary: summaryByVersion(rows),
        results: rows.map((x) => ({
          sample_id: x.sampleId,
          model_version_id: x.modelVersionId,
          hypothesis: x.hypothesis,
          reference: x.reference,
          wer: x.wer,
          cer: x.cer,
          latency_ms: x.latencyMs,
          failed: x.failed,
          error: x.error,
        })),
      });
    })
  );

  // ---------- regression ----------
  const runRows = async (eid: number, vid: number) =>
    (
      await db()
        .select()
        .from(experimentResults)
        .where(and(eq(experimentResults.experimentId, eid), eq(experimentResults.modelVersionId, Math.min(vid, INT4_MAX))))
        .orderBy(asc(experimentResults.id))
    ).map((x) => ({ sample_id: x.sampleId, wer: x.wer, cer: x.cer, latency_ms: x.latencyMs, failed: x.failed }));

  r.post(
    "/regression",
    ...staff,
    ah(async (req, res) => {
      const u = me(req);
      const body = parse(RegressionIn, req.body);
      await getDatasetFor(u, body.dataset_id);
      const be = await experimentFor(u, body.baseline_experiment_id);
      const ce = await experimentFor(u, body.candidate_experiment_id);
      if (be.datasetId !== body.dataset_id || ce.datasetId !== body.dataset_id) {
        throw new HttpError(422, "Both experiments must be on the given dataset");
      }
      if (be.datasetVersion !== ce.datasetVersion) {
        throw new HttpError(422, "Experiments used different dataset versions; results are not comparable");
      }
      const result = await ai().compareRuns(
        await runRows(be.id, body.baseline_version_id),
        await runRows(ce.id, body.candidate_version_id),
        body.wer_threshold
      );
      try {
        const rep = await db().transaction(async (tx) => {
          const [rep] = await tx
            .insert(regressionReports)
            .values({
              datasetId: body.dataset_id,
              baselineVersionId: body.baseline_version_id,
              candidateVersionId: body.candidate_version_id,
              metrics: result,
              isRegression: !!result.is_regression,
              createdBy: u.id,
            })
            .returning();
          await audit(u.id, "regression_run", `report:${rep.id}`, "", tx);
          return rep;
        });
        res.status(201).json({ id: rep.id, ...result });
      } catch (e) {
        if (isFkViolation(e)) throw new HttpError(404, "Model version not found");
        throw e;
      }
    })
  );

  r.get(
    "/regression",
    ...staff,
    ah(async (req, res) => {
      const datasetId = optInt(req.query.dataset_id, "dataset_id");
      const rows = await db()
        .select()
        .from(regressionReports)
        .where(datasetId ? eq(regressionReports.datasetId, Math.min(datasetId, INT4_MAX)) : undefined)
        .orderBy(desc(regressionReports.createdAt), desc(regressionReports.id))
        .limit(100);
      res.json(
        rows.map((x) => ({
          id: x.id,
          dataset_id: x.datasetId,
          baseline_version_id: x.baselineVersionId,
          candidate_version_id: x.candidateVersionId,
          metrics: x.metrics,
          is_regression: x.isRegression,
          created_by: x.createdBy,
          created_at: x.createdAt.toISOString(),
        }))
      );
    })
  );

  // ---------- annotations ----------
  r.post(
    "/annotations",
    requireAuth,
    ah(async (req, res) => {
      const u = me(req);
      const body = parse(AnnotationIn, req.body);
      const s = await sampleFor(u, body.sample_id);
      if (!(LABELS as readonly string[]).includes(body.label)) {
        throw new HttpError(422, `Unknown label. Allowed: ${pyList([...LABELS].sort())}`);
      }
      if (body.end_s < body.start_s || body.end_s > s.durationS + 1e-3) {
        throw new HttpError(422, `Invalid time range (sample is ${pyFloat(s.durationS)}s long)`);
      }
      const [a] = await db()
        .insert(annotations)
        .values({ sampleId: s.id, authorId: u.id, label: body.label, startS: body.start_s, endS: body.end_s, comment: body.comment })
        .returning();
      res.status(201).json({ id: a.id, status: a.status });
    })
  );

  r.get(
    "/annotations/agreement",
    ...staff,
    ah(async (req, res) => {
      const authorA = intParam(req.query.author_a, "author_a");
      const authorB = intParam(req.query.author_b, "author_b");
      const first = async (author: number) => {
        const d = new Map<number, string>();
        if (author > INT4_MAX) return d;
        const rows = await db().select().from(annotations).where(eq(annotations.authorId, author)).orderBy(asc(annotations.id));
        for (const a of rows) if (!d.has(a.sampleId)) d.set(a.sampleId, a.label);
        return d;
      };
      const fa = await first(authorA);
      const fb = await first(authorB);
      const common = [...fa.keys()].filter((k) => fb.has(k)).sort((x, y) => x - y);
      if (common.length < 2) {
        res.json({ n_items: common.length, kappa: null, note: "Need at least 2 jointly labelled samples" });
        return;
      }
      const kappa = await ai().kappa(
        common.map((s) => fa.get(s)),
        common.map((s) => fb.get(s))
      );
      res.json({ n_items: common.length, kappa });
    })
  );

  r.get(
    "/annotations",
    requireAuth,
    ah(async (req, res) => {
      const u = me(req);
      const status = optStr(req.query.status);
      const label = optStr(req.query.label);
      const sampleId = optInt(req.query.sample_id, "sample_id");
      const { page, pageSize } = pageParams(req, 30);
      const conds: SQL[] = [];
      if (u.role === "candidate") conds.push(eq(annotations.authorId, u.id));
      if (status) conds.push(eq(annotations.status, status));
      if (label) conds.push(eq(annotations.label, label));
      if (sampleId) conds.push(eq(annotations.sampleId, Math.min(sampleId, INT4_MAX)));
      const where = conds.length ? and(...conds) : undefined;
      const [{ total }] = await db().select({ total: count() }).from(annotations).where(where);
      const rows = await db()
        .select({ a: annotations, filename: datasetSamples.filename, datasetId: datasetSamples.datasetId, authorName: users.name })
        .from(annotations)
        .leftJoin(datasetSamples, eq(datasetSamples.id, annotations.sampleId))
        .leftJoin(users, eq(users.id, annotations.authorId))
        .where(where)
        .orderBy(desc(annotations.createdAt), desc(annotations.id))
        .offset((page - 1) * pageSize)
        .limit(pageSize);
      res.json({
        items: rows.map(({ a, filename, datasetId, authorName }) => ({
          id: a.id,
          sample_id: a.sampleId,
          sample_filename: filename ?? `Sample #${a.sampleId}`,
          dataset_id: datasetId ?? null,
          author_id: a.authorId,
          author_name: authorName ?? `User #${a.authorId}`,
          label: a.label,
          start_s: a.startS,
          end_s: a.endS,
          comment: a.comment,
          status: a.status,
          reviewed_by: a.reviewedBy,
          created_at: a.createdAt.toISOString(),
        })),
        total,
        page,
        page_size: pageSize,
      });
    })
  );

  r.patch(
    "/annotations/:aid/review",
    ...staff,
    ah(async (req, res) => {
      const u = me(req);
      const aid = idParam(req.params.aid, "aid", "Annotation not found");
      const body = parse(ReviewIn, req.body);
      if (body.status !== "approved" && body.status !== "rejected") throw new HttpError(422, "status must be approved or rejected");
      const [a] = await db().select().from(annotations).where(eq(annotations.id, aid)).limit(1);
      if (!a) throw new HttpError(404, "Annotation not found");
      if (a.authorId === u.id) throw new HttpError(403, "Reviewers cannot approve their own annotations");
      await db().transaction(async (tx) => {
        await tx.update(annotations).set({ status: body.status, reviewedBy: u.id }).where(eq(annotations.id, a.id));
        await audit(u.id, "annotation_review", `annotation:${a.id}`, body.status, tx);
      });
      res.json({ id: a.id, status: body.status });
    })
  );

  // ---------- LLM (direct Groq) ----------
  r.post(
    "/interview/questions",
    requireAuth,
    ah(async (req, res) => {
      const body = parse(QuestionsIn, req.body);
      res.json(await ai().simpleQuestions(body.resume_summary, body.jd_summary, body.n, body.difficulty));
    })
  );

  // ---------- prompt version management ----------
  r.get(
    "/ml-lab/prompts",
    ...staff,
    ah(async (_req, res) => {
      const rows = await db().select().from(promptVersions).orderBy(asc(promptVersions.name), desc(promptVersions.id));
      res.json(
        rows.map((p) => ({
          id: p.id,
          name: p.name,
          version: p.version,
          system_prompt: p.systemPrompt,
          model_identifier: p.modelIdentifier,
          config: p.config,
          is_active: p.isActive,
          created_at: p.createdAt.toISOString(),
        }))
      );
    })
  );

  r.post(
    "/ml-lab/prompts",
    ...adminOnly,
    ah(async (req, res) => {
      const u = me(req);
      const body = parse(PromptCreateIn, req.body);
      if (!PROMPT_NAMES.includes(body.name)) {
        throw new HttpError(422, "name must be question_generation, answer_evaluation, or report_synthesis");
      }
      try {
        const pv = await db().transaction(async (tx) => {
          if (body.is_active) {
            await tx
              .update(promptVersions)
              .set({ isActive: false })
              .where(and(eq(promptVersions.name, body.name), eq(promptVersions.isActive, true)));
          }
          const [pv] = await tx
            .insert(promptVersions)
            .values({
              name: body.name,
              version: body.version.trim(),
              systemPrompt: body.system_prompt.trim(),
              modelIdentifier: body.model_identifier.trim(),
              config: body.config as Json,
              isActive: body.is_active,
              createdBy: u.id,
            })
            .returning();
          await audit(u.id, "prompt_version_create", `prompt:${pv.id}`, `${pv.name}@${pv.version}`, tx);
          return pv;
        });
        res.status(201).json({ id: pv.id, name: pv.name, version: pv.version, is_active: pv.isActive });
      } catch (e) {
        if (isUniqueViolation(e)) throw new HttpError(409, "Prompt version already exists for this name");
        throw e;
      }
    })
  );

  r.patch(
    "/ml-lab/prompts/:promptId/activate",
    ...adminOnly,
    ah(async (req, res) => {
      const u = me(req);
      const pid = idParam(req.params.promptId, "prompt_id", "Prompt version not found");
      const [pv] = await db().select().from(promptVersions).where(eq(promptVersions.id, pid)).limit(1);
      if (!pv) throw new HttpError(404, "Prompt version not found");
      await db().transaction(async (tx) => {
        await tx
          .update(promptVersions)
          .set({ isActive: sql`${promptVersions.id} = ${pv.id}` })
          .where(eq(promptVersions.name, pv.name));
        await audit(u.id, "prompt_version_activate", `prompt:${pv.id}`, `${pv.name}@${pv.version}`, tx);
      });
      res.json({ id: pv.id, is_active: true });
    })
  );

  // ---------- interviewer QA ----------
  r.get(
    "/ml-lab/qa-tests",
    ...staff,
    ah(async (_req, res) => {
      const rows = await db().select().from(interviewerQaTests).orderBy(desc(interviewerQaTests.id)).limit(50);
      res.json({ reliability: reliability(rows), runs: rows.map(qaRunDict) });
    })
  );

  r.post(
    "/ml-lab/qa-tests/run",
    ...staff,
    ah(async (req, res) => {
      const u = me(req);
      const body = parse(QaRunIn, req.body ?? {});
      const rec = await runQaSuite(body, u.id);
      res.status(201).json({
        id: rec.id,
        test_name: rec.testName,
        checks: rec.checks,
        passed: rec.passed,
        latency_ms: rec.latencyMs,
        failure_reason: rec.failureReason,
        generated_output: rec.generatedOutput,
      });
    })
  );

  // ---------- blind A/B evaluation ----------
  r.get(
    "/experiments/:eid/blind-eval",
    ...staff,
    ah(async (req, res) => {
      const u = me(req);
      const exp = await getAbExperiment(intParam(req.params.eid, "eid"));
      const existing = await db()
        .select()
        .from(blindEvaluations)
        .where(and(eq(blindEvaluations.experimentId, exp.id), eq(blindEvaluations.reviewerId, u.id)))
        .orderBy(asc(blindEvaluations.id));
      const done = new Set(existing.map((b) => b.sampleId));
      const pairs = await blindPairs(exp, u.id);
      res.json({
        experiment_id: exp.id,
        // Mapping is withheld for pending items and only revealed once the reviewer has rated them.
        pairs: pairs.map(({ mapping, ...rest }) => (done.has(rest.sample_id) ? { ...rest, mapping } : rest)),
        submitted: existing.map(blindDict),
        model_preference: preferenceSummary(exp, existing),
      });
    })
  );

  r.post(
    "/experiments/:eid/blind-eval",
    ...staff,
    ah(async (req, res) => {
      const u = me(req);
      const eid = intParam(req.params.eid, "eid");
      const body = parse(BlindEvalIn, req.body); // a client-supplied "mapping" is stripped here and never trusted
      const exp = await getAbExperiment(eid);
      if (!["A", "B", "tie", "neither"].includes(body.preferred_choice)) {
        throw new HttpError(422, "preferred_choice must be A, B, tie, or neither");
      }
      const pair = (await blindPairs(exp, u.id)).find((p) => p.sample_id === body.sample_id);
      if (!pair) throw new HttpError(404, "Sample is not part of this experiment's comparable results");
      const [dup] = await db()
        .select({ id: blindEvaluations.id })
        .from(blindEvaluations)
        .where(
          and(eq(blindEvaluations.experimentId, exp.id), eq(blindEvaluations.reviewerId, u.id), eq(blindEvaluations.sampleId, body.sample_id))
        )
        .limit(1);
      if (dup) throw new HttpError(409, "You have already rated this sample");
      try {
        const rec = await db().transaction(async (tx) => {
          const [rec] = await tx
            .insert(blindEvaluations)
            .values({
              experimentId: exp.id,
              sampleId: body.sample_id,
              reviewerId: u.id,
              preferredChoice: body.preferred_choice,
              mapping: pair.mapping,
              correctnessA: body.correctness_a,
              correctnessB: body.correctness_b,
              intelligibilityA: body.intelligibility_a,
              intelligibilityB: body.intelligibility_b,
              missingWordsNote: body.missing_words_note.trim(),
              comment: body.comment.trim(),
            })
            .returning();
          await audit(u.id, "blind_eval_submit", `experiment:${exp.id}`, `sample=${body.sample_id},choice=${body.preferred_choice}`, tx);
          return rec;
        });
        res.status(201).json({ id: rec.id, preferred_choice: rec.preferredChoice, revealed_mapping: rec.mapping });
      } catch (e) {
        if (isUniqueViolation(e)) throw new HttpError(409, "You have already rated this sample"); // concurrent double submit
        throw e;
      }
    })
  );

  return r;
}
