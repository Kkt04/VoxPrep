"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Briefcase, ClipboardPaste, Loader2, Pencil, RefreshCw, Upload, X } from "lucide-react";
import { Badge, Button, Input, Select, Textarea } from "@/components/ui/Primitives";
import { workspaceApi } from "@/lib/api/modules";
import type { JobDescription } from "@/lib/api/types";

const ACCEPT = ".pdf,.docx,.txt,.md";

/**
 * Optional job description for an interview: choose a saved one, upload a file (PDF/DOCX/TXT) or paste text.
 * Shows parsing status, title and extracted skills, with edit / replace / remove. "Remove" only detaches it from
 * this interview; saved job descriptions are deleted from the profile page.
 */
export function JobDescriptionPicker({
  value,
  onChange,
  id = "jd-picker",
  labelClassName = "mb-1.5 block text-xs font-semibold text-content-primary",
}: {
  value: number | null;
  onChange: (id: number | null) => void;
  id?: string;
  labelClassName?: string;
}) {
  const [jds, setJds] = useState<JobDescription[]>([]);
  const [busy, setBusy] = useState<null | "upload" | "paste" | "save" | "replace">(null);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<null | "paste" | "edit">(null);
  const [pasteText, setPasteText] = useState("");
  const [pasteTitle, setPasteTitle] = useState("");
  const [editTitle, setEditTitle] = useState("");
  const [editCompany, setEditCompany] = useState("");
  const uploadRef = useRef<HTMLInputElement>(null);
  const replaceRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      setJds(await workspaceApi.listJDs());
    } catch {
      /* the picker is optional; the setup form still works without it */
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const selected = jds.find((j) => j.id === value) ?? null;
  const upsert = (jd: JobDescription) => setJds((cur) => [jd, ...cur.filter((x) => x.id !== jd.id)]);

  const run = async (kind: NonNullable<typeof busy>, fn: () => Promise<void>) => {
    setBusy(kind);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not process the job description.");
    } finally {
      setBusy(null);
    }
  };

  const onUpload = (e: React.ChangeEvent<HTMLInputElement>, replaceId?: number) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) {
      setError("That file is larger than 10 MB.");
      return;
    }
    run(replaceId ? "replace" : "upload", async () => {
      const jd = await workspaceApi.uploadJD(file);
      upsert(jd);
      if (replaceId) {
        await workspaceApi.deleteJD(replaceId).catch(() => undefined);
        setJds((cur) => cur.filter((x) => x.id !== replaceId));
      }
      onChange(jd.id);
    });
  };

  const onPaste = () => {
    if (pasteText.trim().length < 30) {
      setError("Paste at least 30 characters of the job description.");
      return;
    }
    run("paste", async () => {
      const jd = await workspaceApi.createJD({ title: pasteTitle.trim(), company: "", raw_text: pasteText.trim() });
      upsert(jd);
      onChange(jd.id);
      setMode(null);
      setPasteText("");
      setPasteTitle("");
    });
  };

  const onSaveEdit = () => {
    if (!selected) return;
    if (editTitle.trim().length < 2) {
      setError("The role title needs at least 2 characters.");
      return;
    }
    run("save", async () => {
      upsert(await workspaceApi.updateJD(selected.id, { title: editTitle.trim(), company: editCompany.trim() }));
      setMode(null);
    });
  };

  const details = selected?.parsed_details ?? {};
  const required = details.required_skills?.length ? details.required_skills : selected?.extracted_skills ?? [];
  const parsing = busy === "upload" || busy === "paste" || busy === "replace";

  return (
    <div className="space-y-2">
      <label htmlFor={id} className={labelClassName}>
        Job description <span className="font-normal text-content-muted">(optional)</span>
      </label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Select
          id={id}
          value={value ?? ""}
          onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}
          className="h-10 min-w-0 flex-1"
          disabled={parsing}
        >
          <option value="">No job description</option>
          {jds.map((j) => (
            <option key={j.id} value={j.id}>
              {j.title}
              {j.company ? ` · ${j.company}` : ""}
            </option>
          ))}
        </Select>
        <div className="flex gap-2">
          <Button type="button" variant="secondary" size="sm" className="h-10 flex-1 sm:flex-none" onClick={() => uploadRef.current?.click()} disabled={parsing}>
            <Upload className="h-3.5 w-3.5" /> Upload
          </Button>
          <Button type="button" variant="secondary" size="sm" className="h-10 flex-1 sm:flex-none" onClick={() => setMode(mode === "paste" ? null : "paste")} disabled={parsing}>
            <ClipboardPaste className="h-3.5 w-3.5" /> Paste
          </Button>
        </div>
        <input ref={uploadRef} type="file" accept={ACCEPT} className="hidden" onChange={(e) => onUpload(e)} aria-label="Upload job description file" />
        <input ref={replaceRef} type="file" accept={ACCEPT} className="hidden" onChange={(e) => onUpload(e, selected?.id)} aria-label="Replace job description file" />
      </div>

      {parsing && (
        <p className="inline-flex items-center gap-1.5 text-[11px] text-primary-ink" role="status">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> Reading the job description and extracting requirements…
        </p>
      )}
      {error && (
        <p className="text-[11px] text-danger-ink" role="alert">
          {error}
        </p>
      )}

      {mode === "paste" && (
        <div className="space-y-2 rounded-lg border border-borderc bg-surface-inset p-3">
          <Input value={pasteTitle} onChange={(e) => setPasteTitle(e.target.value)} placeholder="Role title (optional: detected from the text)" maxLength={180} />
          <Textarea rows={5} value={pasteText} onChange={(e) => setPasteText(e.target.value)} placeholder="Paste the full job description…" maxLength={40000} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => setMode(null)}>
              Cancel
            </Button>
            <Button type="button" size="sm" loading={busy === "paste"} onClick={onPaste}>
              Analyze
            </Button>
          </div>
        </div>
      )}

      {selected && !parsing && (
        <div className="rounded-lg border border-borderc bg-surface-inset p-3">
          {mode === "edit" ? (
            <div className="space-y-2">
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <Input value={editTitle} onChange={(e) => setEditTitle(e.target.value)} placeholder="Role title" maxLength={180} aria-label="Role title" />
                <Input value={editCompany} onChange={(e) => setEditCompany(e.target.value)} placeholder="Company" maxLength={140} aria-label="Company" />
              </div>
              <div className="flex justify-end gap-2">
                <Button type="button" variant="ghost" size="sm" onClick={() => setMode(null)}>
                  Cancel
                </Button>
                <Button type="button" size="sm" loading={busy === "save"} onClick={onSaveEdit}>
                  Save
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="flex items-center gap-1.5 text-sm font-semibold text-content-primary">
                  <Briefcase className="h-3.5 w-3.5 shrink-0 text-primary-ink" />
                  <span className="truncate">
                    {selected.title}
                    {selected.company ? ` · ${selected.company}` : ""}
                  </span>
                </p>
                <p className="mt-0.5 text-[11px] text-content-muted">
                  {selected.source_filename ? `From ${selected.source_filename}` : "Pasted text"} ·{" "}
                  {selected.analysis_mode === "llm" ? "AI-parsed" : selected.analysis_mode === "pending" ? "Not parsed yet" : "Keyword-parsed"}
                  {details.experience_required ? ` · ${details.experience_required}` : ""}
                </p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setEditTitle(selected.title);
                    setEditCompany(selected.company);
                    setMode("edit");
                  }}
                >
                  <Pencil className="h-3 w-3" /> Edit
                </Button>
                <Button type="button" variant="secondary" size="sm" onClick={() => replaceRef.current?.click()}>
                  <RefreshCw className="h-3 w-3" /> Replace
                </Button>
                <Button type="button" variant="secondary" size="sm" onClick={() => onChange(null)} aria-label="Remove job description from this interview">
                  <X className="h-3 w-3" /> Remove
                </Button>
              </div>
            </div>
          )}
          {required.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1">
              {required.slice(0, 10).map((s) => (
                <Badge key={s} tone={selected.missing_skills.includes(s) ? "warning" : "accent"}>
                  {s}
                </Badge>
              ))}
            </div>
          )}
          {selected.missing_skills.length > 0 && (
            <p className="mt-2 text-[11px] text-content-secondary">
              The interviewer will probe gaps not shown on your resume: {selected.missing_skills.slice(0, 5).join(", ")}.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
