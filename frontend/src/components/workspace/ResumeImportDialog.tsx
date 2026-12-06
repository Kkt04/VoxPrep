"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Button, Modal } from "@/components/ui/Primitives";
import type { ResumeProfileSuggestion } from "@/lib/api/types";

/** Current profile form values the import can change. */
export interface ProfileFormValues {
  headline: string;
  location: string;
  education: string;
  yearsExp: string;
  skills: string[];
  languages: string[];
  bio: string;
  githubUrl: string;
  linkedinUrl: string;
  resumeDetails: Record<string, unknown>;
}

type Row = {
  key: keyof ProfileFormValues;
  label: string;
  current: string;
  proposed: string;
  value: ProfileFormValues[keyof ProfileFormValues];
  defaultOn: boolean;
};

const DETAIL_LISTS: Array<[keyof ResumeProfileSuggestion, string]> = [
  ["programming_languages", "Programming languages"],
  ["frameworks", "Frameworks"],
  ["experience", "Experience"],
  ["internships", "Internships"],
  ["projects", "Projects"],
  ["certifications", "Certifications"],
  ["achievements", "Achievements"],
  ["interests", "Interests"],
  ["spoken_languages", "Languages"],
];

const merge = (a: string[], b: string[]) => {
  const seen = new Set(a.map((x) => x.toLowerCase()));
  return [...a, ...b.filter((x) => x && !seen.has(x.toLowerCase()) && seen.add(x.toLowerCase()))];
};

function buildRows(cur: ProfileFormValues, s: ResumeProfileSuggestion): Row[] {
  const rows: Row[] = [];
  const text = (key: Row["key"], label: string, proposed: string | undefined) => {
    const p = (proposed ?? "").trim();
    const c = String(cur[key] ?? "").trim();
    if (!p || p === c) return;
    rows.push({ key, label, current: c, proposed: p, value: p, defaultOn: !c });
  };
  text("headline", "Headline", s.headline);
  text("location", "Location", s.location);
  const edu = [s.education, s.university].filter(Boolean).join(", ") + (s.graduation_year ? ` (${s.graduation_year})` : "");
  text("education", "Education", edu.slice(0, 200));
  if (s.years_experience !== null && s.years_experience !== undefined) text("yearsExp", "Years of experience", String(s.years_experience));
  text("bio", "Professional bio", s.summary);
  text("githubUrl", "GitHub URL", s.github_url);
  text("linkedinUrl", "LinkedIn URL", s.linkedin_url);

  const newSkills = merge(cur.skills, [...(s.programming_languages ?? []), ...(s.frameworks ?? []), ...(s.skills ?? [])]);
  if (newSkills.length > cur.skills.length) {
    const added = newSkills.slice(cur.skills.length);
    rows.push({ key: "skills", label: "Skills (added)", current: cur.skills.join(", "), proposed: `+ ${added.join(", ")}`, value: newSkills.slice(0, 50), defaultOn: true });
  }
  const newLangs = merge(cur.languages, s.spoken_languages ?? []);
  if (newLangs.length > cur.languages.length) {
    rows.push({ key: "languages", label: "Interview languages (added)", current: cur.languages.join(", "), proposed: `+ ${newLangs.slice(cur.languages.length).join(", ")}`, value: newLangs.slice(0, 10), defaultOn: true });
  }

  const details: Record<string, unknown> = {};
  const summary: string[] = [];
  if (s.phone) {
    details.phone = s.phone;
    summary.push(`Phone: ${s.phone}`);
  }
  if (s.university) details.university = s.university;
  if (s.graduation_year) details.graduation_year = s.graduation_year;
  for (const [k, label] of DETAIL_LISTS) {
    const xs = (s[k] as string[] | undefined) ?? [];
    if (xs.length) {
      details[k] = xs;
      summary.push(`${label}: ${xs.length}`);
    }
  }
  if (Object.keys(details).length) {
    const curCount = Object.keys(cur.resumeDetails ?? {}).length;
    rows.push({
      key: "resumeDetails",
      label: "Resume details",
      current: curCount ? `${curCount} field(s) saved` : "",
      proposed: summary.join(" · ") || "University and graduation year",
      value: details,
      defaultOn: true,
    });
  }
  return rows;
}

/**
 * Preview of the profile changes a resume suggests. Nothing is saved here: accepted values are copied into the
 * profile form, where the candidate can still edit them before pressing Save.
 */
export function ResumeImportDialog({
  open,
  filename,
  suggestion,
  current,
  onClose,
  onApply,
}: {
  open: boolean;
  filename: string;
  suggestion: ResumeProfileSuggestion | null;
  current: ProfileFormValues;
  onClose: () => void;
  onApply: (patch: Partial<ProfileFormValues>) => void;
}) {
  // Rows are computed once per opening (the form values object is rebuilt on every parent render).
  const currentRef = useRef(current);
  currentRef.current = current;
  const rows = useMemo(() => (open && suggestion ? buildRows(currentRef.current, suggestion) : []), [open, suggestion]);
  const [on, setOn] = useState<Record<string, boolean>>({});
  useEffect(() => {
    setOn(Object.fromEntries(rows.map((r) => [r.key, r.defaultOn])));
  }, [rows]);

  const apply = () => {
    const patch: Partial<ProfileFormValues> = {};
    for (const r of rows) if (on[r.key]) (patch as Record<string, unknown>)[r.key] = r.value;
    onApply(patch);
  };
  const mode = suggestion?.extraction_mode ?? "";

  return (
    <Modal open={open} onClose={onClose} title="Fill your profile from this resume" description={`Suggested from ${filename}. Review each change; nothing is saved until you press Save Profile.`} maxWidth="max-w-2xl">
      {rows.length === 0 ? (
        <p className="text-sm text-content-secondary">This resume doesn&apos;t suggest any changes to your current profile.</p>
      ) : (
        <div className="max-h-[60vh] space-y-2 overflow-y-auto pr-1">
          {rows.map((r) => (
            <label key={r.key} className="flex cursor-pointer items-start gap-3 rounded-lg border border-borderc p-3 hover:bg-surface-elevated/50">
              <input type="checkbox" className="mt-1 h-4 w-4 shrink-0 accent-primary" checked={!!on[r.key]} onChange={(e) => setOn((o) => ({ ...o, [r.key]: e.target.checked }))} />
              <span className="min-w-0 flex-1">
                <span className="block text-xs font-semibold text-content-primary">{r.label}</span>
                {r.current && (
                  <span className="mt-0.5 block break-words text-[11px] text-content-muted">
                    Current: <span className="line-through decoration-content-faint">{r.current.slice(0, 200)}</span>
                  </span>
                )}
                <span className="mt-0.5 block break-words text-xs text-content-secondary">{r.proposed.slice(0, 400)}</span>
                {r.current && !r.defaultOn && <span className="mt-0.5 block text-[11px] text-warning-ink">Would replace what you entered; unchecked by default.</span>}
              </span>
            </label>
          ))}
        </div>
      )}
      {(suggestion?.full_name || suggestion?.email) && (
        <p className="mt-3 text-[11px] text-content-muted">
          Name and e-mail found on the resume ({[suggestion.full_name, suggestion.email].filter(Boolean).join(", ")}) are not copied: your account details stay as they are.
        </p>
      )}
      <p className="mt-1 text-[11px] text-content-muted">
        Fields the resume doesn&apos;t clearly state are left empty. {mode.startsWith("llm") ? "Extracted with AI (contact details removed before sending)." : "Extracted with keyword rules."}
      </p>
      <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button type="button" variant="secondary" onClick={onClose}>
          Not now
        </Button>
        <Button type="button" onClick={apply} disabled={!rows.length || !Object.values(on).some(Boolean)}>
          Apply selected to form
        </Button>
      </div>
    </Modal>
  );
}
