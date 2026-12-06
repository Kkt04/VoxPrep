"use client";

import React, { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Briefcase, Download, FileText, Pencil, Plus, RefreshCw, Save, Sparkles, Trash2, Upload, UserCircle2 } from "lucide-react";
import { ResumeImportDialog, type ProfileFormValues } from "@/components/workspace/ResumeImportDialog";
import { AppShell } from "@/components/layout/AppShell";
import { useToast } from "@/components/providers/ToastProvider";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Input,
  Modal,
  Select,
  Skeleton,
  Textarea,
} from "@/components/ui/Primitives";
import { workspaceApi } from "@/lib/api/modules";
import type { CandidateProfile, JobDescription, JobDescriptionDetails, ResumeDocument } from "@/lib/api/types";
import { formatDateTime } from "@/lib/utils";

function splitList(v: string): string[] {
  return v
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
}

const DETAIL_LABELS: Array<[string, string]> = [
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

function ResumeDetailsView({ details, onClear }: { details: Record<string, unknown>; onClear: () => void }) {
  const facts = [
    details.phone ? `Phone: ${String(details.phone)}` : "",
    details.university ? `University: ${String(details.university)}` : "",
    details.graduation_year ? `Graduation: ${String(details.graduation_year)}` : "",
  ].filter(Boolean);
  return (
    <div className="rounded-lg border border-borderc p-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-semibold text-content-primary">Details imported from your resume</p>
        <Button type="button" size="sm" variant="ghost" onClick={onClear}>
          Clear
        </Button>
      </div>
      {facts.length > 0 && <p className="mt-1 break-words text-xs text-content-secondary">{facts.join(" · ")}</p>}
      <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2">
        {DETAIL_LABELS.filter(([k]) => Array.isArray(details[k]) && (details[k] as unknown[]).length).map(([k, label]) => (
          <div key={k} className="min-w-0">
            <p className="text-[11px] font-semibold text-content-muted">{label}</p>
            <ul className="mt-1 space-y-0.5 text-xs text-content-secondary">
              {(details[k] as string[]).slice(0, 6).map((x, i) => (
                <li key={i} className="break-words">
                  • {x}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </div>
  );
}

function JdDetails({ details }: { details?: JobDescriptionDetails }) {
  if (!details) return null;
  const blocks: Array<[string, string[] | undefined]> = [
    ["Required skills", details.required_skills],
    ["Preferred skills", details.preferred_skills],
    ["Tools", details.tools],
    ["Responsibilities", details.responsibilities],
    ["Competencies", details.competencies],
    ["Qualifications", details.qualifications],
  ];
  const shown = blocks.filter(([, xs]) => xs && xs.length);
  if (!shown.length && !details.experience_required && !details.role_expectations) return null;
  return (
    <div className="mt-3 space-y-2 rounded-lg border border-borderc p-3">
      {(details.experience_required || details.seniority) && (
        <p className="text-xs text-content-secondary">
          {details.experience_required ? `Experience: ${details.experience_required}` : ""}
          {details.experience_required && details.seniority ? " · " : ""}
          {details.seniority ? `Level: ${details.seniority}` : ""}
        </p>
      )}
      {details.role_expectations && <p className="text-xs text-content-secondary">{details.role_expectations}</p>}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {shown.map(([label, xs]) => (
          <div key={label} className="min-w-0">
            <p className="text-[11px] font-semibold text-content-muted">{label}</p>
            <ul className="mt-1 space-y-0.5 text-xs text-content-secondary">
              {xs!.slice(0, 6).map((x, i) => (
                <li key={i} className="break-words">
                  • {x}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </div>
  );
}

function ProfileWorkspaceContent() {
  const searchParams = useSearchParams();
  const initialTab = (searchParams.get("tab") as "profile" | "resumes" | "jd") || "profile";
  const [tab, setTab] = useState<"profile" | "resumes" | "jd">(
    ["profile", "resumes", "jd"].includes(initialTab) ? initialTab : "profile"
  );
  const { toast } = useToast();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Profile form state
  const [profile, setProfile] = useState<CandidateProfile | null>(null);
  const [headline, setHeadline] = useState("");
  const [targetRole, setTargetRole] = useState("");
  const [experienceLevel, setExperienceLevel] = useState<"entry" | "intermediate" | "senior" | "staff">("intermediate");
  const [yearsExp, setYearsExp] = useState("2");
  const [location, setLocation] = useState("");
  const [bio, setBio] = useState("");
  const [skillsStr, setSkillsStr] = useState("");
  const [topicsStr, setTopicsStr] = useState("");
  const [githubUrl, setGithubUrl] = useState("");
  const [linkedinUrl, setLinkedinUrl] = useState("");
  const [education, setEducation] = useState("");
  const [languagesStr, setLanguagesStr] = useState("");
  const [companiesStr, setCompaniesStr] = useState("");
  const [goals, setGoals] = useState("");
  const [resumeDetails, setResumeDetails] = useState<Record<string, unknown>>({});
  const [importedNotice, setImportedNotice] = useState<string | null>(null);
  const [importTarget, setImportTarget] = useState<ResumeDocument | null>(null);
  const [savingProfile, setSavingProfile] = useState(false);

  // Resumes state
  const [resumes, setResumes] = useState<ResumeDocument[]>([]);
  const [uploadingResume, setUploadingResume] = useState(false);
  const [deleteResumeTarget, setDeleteResumeTarget] = useState<ResumeDocument | null>(null);

  // JDs state
  const [jds, setJds] = useState<JobDescription[]>([]);
  const [jdTitle, setJdTitle] = useState("");
  const [jdCompany, setJdCompany] = useState("");
  const [jdText, setJdText] = useState("");
  const [analyzingJd, setAnalyzingJd] = useState(false);
  const [uploadingJd, setUploadingJd] = useState(false);
  const [editJd, setEditJd] = useState<{ id: number; title: string; company: string; raw_text: string } | null>(null);
  const [savingJd, setSavingJd] = useState(false);
  const [deleteJdTarget, setDeleteJdTarget] = useState<JobDescription | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [p, rs, jdList] = await Promise.all([
        workspaceApi.getProfile(),
        workspaceApi.listResumes(),
        workspaceApi.listJDs(),
      ]);
      setProfile(p);
      setHeadline(p.headline || "");
      setTargetRole(p.target_role || "");
      setExperienceLevel(p.experience_level || "intermediate");
      setYearsExp(String(p.years_experience ?? 0));
      setLocation(p.location || "");
      setBio(p.bio || "");
      setSkillsStr((p.skills || []).join(", "));
      setTopicsStr((p.preferred_topics || []).join(", "));
      setGithubUrl(p.github_url || "");
      setLinkedinUrl(p.linkedin_url || "");
      setEducation(p.education || "");
      setLanguagesStr((p.preferred_languages || []).join(", "));
      setCompaniesStr((p.target_companies || []).join(", "));
      setGoals(p.goals || "");
      setResumeDetails(p.resume_details || {});
      setResumes(rs);
      setJds(jdList);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load workspace profile");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    try {
      const updated = await workspaceApi.updateProfile({
        headline,
        target_role: targetRole,
        experience_level: experienceLevel,
        years_experience: Number(yearsExp) || 0,
        location,
        bio,
        skills: skillsStr.split(",").map((s) => s.trim()).filter(Boolean),
        preferred_topics: topicsStr.split(",").map((t) => t.trim()).filter(Boolean),
        github_url: githubUrl,
        linkedin_url: linkedinUrl,
        education,
        preferred_languages: splitList(languagesStr),
        target_companies: splitList(companiesStr),
        goals,
        resume_details: resumeDetails,
      });
      setProfile(updated);
      setResumeDetails(updated.resume_details || {});
      setImportedNotice(null);
      toast("success", "Profile saved", "Your candidate profile has been updated.");
    } catch (err) {
      toast("error", "Save failed", err instanceof Error ? err.message : "Could not save profile");
    } finally {
      setSavingProfile(false);
    }
  };

  const handleUploadResume = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingResume(true);
    try {
      const doc = await workspaceApi.uploadResume(file);
      toast("success", "Resume uploaded", `${file.name} parsed and set as active.`);
      await loadAll();
      if (doc.parsed_profile && Object.keys(doc.parsed_profile).length) setImportTarget(doc);
    } catch (err) {
      toast("error", "Upload failed", err instanceof Error ? err.message : "Could not upload resume");
    } finally {
      setUploadingResume(false);
      e.target.value = "";
    }
  };

  const handleDownloadResume = async (r: ResumeDocument) => {
    try {
      const blob = await workspaceApi.downloadResume(r.id);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = r.filename;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      toast("error", "Download failed", err instanceof Error ? err.message : "Could not download file");
    }
  };

  const handleDeleteResume = async () => {
    if (!deleteResumeTarget) return;
    try {
      await workspaceApi.deleteResume(deleteResumeTarget.id);
      toast("success", "Resume deleted");
      setDeleteResumeTarget(null);
      loadAll();
    } catch (err) {
      toast("error", "Delete failed", err instanceof Error ? err.message : "Failed to delete");
    }
  };

  const handleAnalyzeJD = async (e: React.FormEvent) => {
    e.preventDefault();
    if (jdText.trim().length < 30) {
      toast("error", "Invalid input", "Provide at least 30 characters of job description text, or upload a file.");
      return;
    }
    setAnalyzingJd(true);
    try {
      await workspaceApi.createJD({
        title: jdTitle.trim(),
        company: jdCompany.trim(),
        raw_text: jdText.trim(),
      });
      toast("success", "Job description analyzed", "Matched skills and gaps computed.");
      setJdTitle("");
      setJdCompany("");
      setJdText("");
      await loadAll();
    } catch (err) {
      toast("error", "Analysis failed", err instanceof Error ? err.message : "Could not analyze JD");
    } finally {
      setAnalyzingJd(false);
    }
  };

  const handleReanalyzeJD = async (id: number) => {
    try {
      await workspaceApi.reanalyzeJD(id);
      toast("success", "Re-analyzed against latest resume");
      loadAll();
    } catch (err) {
      toast("error", "Re-analysis failed", err instanceof Error ? err.message : "Error");
    }
  };

  const formValues: ProfileFormValues = {
    headline,
    location,
    education,
    yearsExp,
    skills: splitList(skillsStr),
    languages: splitList(languagesStr),
    bio,
    githubUrl,
    linkedinUrl,
    resumeDetails,
  };

  const applyImport = (patch: Partial<ProfileFormValues>) => {
    if (patch.headline !== undefined) setHeadline(patch.headline);
    if (patch.location !== undefined) setLocation(patch.location);
    if (patch.education !== undefined) setEducation(patch.education);
    if (patch.yearsExp !== undefined) setYearsExp(patch.yearsExp);
    if (patch.skills !== undefined) setSkillsStr(patch.skills.join(", "));
    if (patch.languages !== undefined) setLanguagesStr(patch.languages.join(", "));
    if (patch.bio !== undefined) setBio(patch.bio);
    if (patch.githubUrl !== undefined) setGithubUrl(patch.githubUrl);
    if (patch.linkedinUrl !== undefined) setLinkedinUrl(patch.linkedinUrl);
    if (patch.resumeDetails !== undefined) setResumeDetails(patch.resumeDetails as Record<string, unknown>);
    setImportedNotice(importTarget?.filename ?? "your resume");
    setImportTarget(null);
    setTab("profile");
  };

  const handleUploadJD = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setUploadingJd(true);
    try {
      const jd = await workspaceApi.uploadJD(file, { title: jdTitle.trim(), company: jdCompany.trim() });
      toast("success", "Job description parsed", `${jd.title}: ${jd.extracted_skills.length} skill(s) extracted.`);
      setJdTitle("");
      setJdCompany("");
      await loadAll();
    } catch (err) {
      toast("error", "Upload failed", err instanceof Error ? err.message : "Could not read the job description");
    } finally {
      setUploadingJd(false);
    }
  };

  const handleSaveJdEdit = async () => {
    if (!editJd) return;
    setSavingJd(true);
    try {
      await workspaceApi.updateJD(editJd.id, { title: editJd.title.trim(), company: editJd.company.trim(), raw_text: editJd.raw_text.trim() });
      toast("success", "Job description updated");
      setEditJd(null);
      await loadAll();
    } catch (err) {
      toast("error", "Update failed", err instanceof Error ? err.message : "Could not update");
    } finally {
      setSavingJd(false);
    }
  };

  const handleDeleteJD = async () => {
    if (!deleteJdTarget) return;
    try {
      await workspaceApi.deleteJD(deleteJdTarget.id);
      toast("success", "Job description deleted");
      setDeleteJdTarget(null);
      loadAll();
    } catch (err) {
      toast("error", "Delete failed", err instanceof Error ? err.message : "Error");
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-content-primary">
            Candidate Profile, Resumes &amp; Job Descriptions
          </h1>
          <p className="mt-0.5 text-xs text-content-muted">
            Keep your target role, skills, resume, and target JDs up to date for grounded mock interviews.
          </p>
        </div>

        <div className="flex w-fit max-w-full flex-wrap gap-1 rounded-control bg-surface-elevated p-1">
          {[
            { id: "profile", label: "Profile", icon: UserCircle2 },
            { id: "resumes", label: `Resumes (${resumes.length})`, icon: FileText },
            { id: "jd", label: `Job Descriptions (${jds.length})`, icon: Briefcase },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id as "profile" | "resumes" | "jd")}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                  tab === item.id
                    ? "bg-surface-card text-content-primary shadow-card ring-1 ring-borderc"
                    : "text-content-secondary hover:text-content-primary"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {item.label}
              </button>
            );
          })}
        </div>
      </div>

      {loading ? (
        <Skeleton className="h-96 w-full" />
      ) : error ? (
        <ErrorState message={error} onRetry={loadAll} />
      ) : (
        <>
          {tab === "profile" && (
            <Card>
              <CardHeader
                title="Candidate Profile"
                description={profile?.updated_at ? `Last updated ${formatDateTime(profile.updated_at)}` : "Configure your target role and skills"}
              />
              <form onSubmit={handleSaveProfile} className="space-y-4 p-5 sm:p-6">
                {importedNotice && (
                  <div className="rounded-lg border border-primary/30 bg-primary-soft px-3 py-2 text-xs text-primary-ink" role="status">
                    Values from {importedNotice} were filled in below. Review or edit them, then press Save Profile.
                  </div>
                )}
                {resumes.some((r) => r.is_active && r.parsed_profile && Object.keys(r.parsed_profile).length) && !importedNotice && (
                  <div className="flex flex-col gap-2 rounded-lg border border-borderc bg-surface-inset px-3 py-2 sm:flex-row sm:items-center sm:justify-between">
                    <p className="text-xs text-content-secondary">Fill empty fields from your active resume.</p>
                    <Button type="button" size="sm" variant="secondary" onClick={() => setImportTarget(resumes.find((r) => r.is_active) ?? null)}>
                      <Sparkles className="h-3.5 w-3.5" /> Fill from resume
                    </Button>
                  </div>
                )}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-content-secondary">Target Role</label>
                    <Input
                      value={targetRole}
                      onChange={(e) => setTargetRole(e.target.value)}
                      placeholder="e.g. Senior Backend & Speech ML Engineer"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-content-secondary">Headline</label>
                    <Input
                      value={headline}
                      onChange={(e) => setHeadline(e.target.value)}
                      placeholder="e.g. Python, FastAPI & Real-Time Audio Systems"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-content-secondary">Experience Level</label>
                    <Select
                      value={experienceLevel}
                      onChange={(e) =>
                        setExperienceLevel(e.target.value as "entry" | "intermediate" | "senior" | "staff")
                      }
                    >
                      <option value="entry">Entry / Junior</option>
                      <option value="intermediate">Intermediate / Mid</option>
                      <option value="senior">Senior</option>
                      <option value="staff">Staff / Principal</option>
                    </Select>
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-content-secondary">Years Experience</label>
                    <Input
                      type="number"
                      step="0.5"
                      min="0"
                      max="50"
                      value={yearsExp}
                      onChange={(e) => setYearsExp(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-content-secondary">Location</label>
                    <Input value={location} onChange={(e) => setLocation(e.target.value)} placeholder="Remote / City" />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-content-secondary">
                      Core Skills (comma-separated)
                    </label>
                    <Input
                      value={skillsStr}
                      onChange={(e) => setSkillsStr(e.target.value)}
                      placeholder="Python, FastAPI, PostgreSQL, Docker, ASR"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-content-secondary">
                      Preferred Practice Topics (comma-separated)
                    </label>
                    <Input
                      value={topicsStr}
                      onChange={(e) => setTopicsStr(e.target.value)}
                      placeholder="System Design, ASR, Distributed Systems"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-content-secondary">Education</label>
                    <Input value={education} onChange={(e) => setEducation(e.target.value)} placeholder="B.Tech Computer Science" />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-content-secondary">
                      Interview Languages (comma-separated)
                    </label>
                    <Input value={languagesStr} onChange={(e) => setLanguagesStr(e.target.value)} placeholder="English, Hindi" />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-content-secondary">
                      Target Companies (comma-separated)
                    </label>
                    <Input value={companiesStr} onChange={(e) => setCompaniesStr(e.target.value)} placeholder="Optional" />
                  </div>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-medium text-content-secondary">Preparation Goals</label>
                  <Textarea
                    rows={2}
                    value={goals}
                    onChange={(e) => setGoals(e.target.value)}
                    placeholder="e.g. Clear backend internship interviews in 6 weeks"
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-medium text-content-secondary">Professional Bio</label>
                  <Textarea
                    rows={3}
                    value={bio}
                    onChange={(e) => setBio(e.target.value)}
                    placeholder="Brief overview of your engineering background and interview goals..."
                  />
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-content-secondary">GitHub URL</label>
                    <Input value={githubUrl} onChange={(e) => setGithubUrl(e.target.value)} placeholder="https://github.com/..." />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-content-secondary">LinkedIn URL</label>
                    <Input
                      value={linkedinUrl}
                      onChange={(e) => setLinkedinUrl(e.target.value)}
                      placeholder="https://linkedin.com/in/..."
                    />
                  </div>
                </div>

                {Object.keys(resumeDetails).length > 0 && <ResumeDetailsView details={resumeDetails} onClear={() => setResumeDetails({})} />}

                <div className="flex justify-end pt-2">
                  <Button type="submit" loading={savingProfile}>
                    <Save className="h-4 w-4" />
                    Save Profile
                  </Button>
                </div>
              </form>
            </Card>
          )}

          {tab === "resumes" && (
            <div className="space-y-4">
              <Card className="p-5">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <h2 className="text-sm font-semibold text-content-primary">Upload Resume (.pdf, .docx, .txt, .md)</h2>
                    <p className="mt-0.5 text-xs text-content-muted">
                      Skills, education, experience and projects are extracted; you then choose what to copy into your profile.
                    </p>
                  </div>
                  <label className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-control bg-primary-strong px-3.5 text-sm font-medium text-primary-fg hover:bg-primary-hover shadow-card hover:bg-primary-hover">
                    <Upload className="h-4 w-4" />
                    {uploadingResume ? "Uploading & parsing…" : "Upload Resume"}
                    <input
                      type="file"
                      accept=".pdf,.docx,.txt,.md"
                      className="hidden"
                      disabled={uploadingResume}
                      onChange={handleUploadResume}
                    />
                  </label>
                </div>
              </Card>

              {resumes.length === 0 ? (
                <EmptyState
                  icon={<FileText className="h-5 w-5" />}
                  title="No resumes uploaded yet"
                  description="Upload a PDF, Markdown, or plain-text resume to unlock skill extraction and tailored interview questions."
                />
              ) : (
                <div className="space-y-3">
                  {resumes.map((r) => (
                    <Card key={r.id} className="p-5">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <div className="flex items-center gap-2">
                            <h3 className="break-all text-sm font-semibold text-content-primary">{r.filename}</h3>
                            {r.is_active && <Badge tone="success">Active</Badge>}
                          </div>
                          <p className="mt-0.5 text-xs text-content-muted">
                            Uploaded {formatDateTime(r.created_at)} · {(r.file_size / 1024).toFixed(1)} KB
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          {r.parsed_profile && Object.keys(r.parsed_profile).length > 0 && (
                            <Button variant="secondary" size="sm" onClick={() => setImportTarget(r)}>
                              <Sparkles className="h-3.5 w-3.5" />
                              Fill profile
                            </Button>
                          )}
                          <Button variant="secondary" size="sm" onClick={() => handleDownloadResume(r)}>
                            <Download className="h-3.5 w-3.5" />
                            Download
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setDeleteResumeTarget(r)}
                            className="text-content-muted hover:text-danger"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </div>

                      {r.parsed_skills.length > 0 && (
                        <div className="mt-3 flex flex-wrap gap-1.5">
                          {r.parsed_skills.map((sk) => (
                            <Badge key={sk} tone="accent">
                              {sk}
                            </Badge>
                          ))}
                        </div>
                      )}

                      <p className="mt-3 rounded-lg border border-borderc bg-surface-inset p-3 text-xs leading-relaxed text-content-secondary">
                        {r.summary}
                      </p>

                      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                        {(
                          [
                            ["Projects", r.parsed_projects],
                            ["Experience", r.parsed_experience],
                            ["Education", r.parsed_education],
                            ["Achievements", r.parsed_achievements],
                          ] as Array<[string, string[]]>
                        )
                          .filter(([, items]) => items && items.length > 0)
                          .map(([label, items]) => (
                            <div key={label}>
                              <p className="text-[11px] font-semibold text-content-muted">{label}</p>
                              <ul className="mt-1 space-y-1 text-xs text-content-secondary">
                                {items.slice(0, 5).map((it, i) => (
                                  <li key={i} className="line-clamp-2">
                                    • {it}
                                  </li>
                                ))}
                              </ul>
                            </div>
                          ))}
                      </div>

                      {r.claims.length > 0 && (
                        <div className="mt-3 flex items-center justify-between rounded-lg border border-borderc px-3 py-2 text-xs">
                          <span className="text-content-secondary">
                            {r.claims.length} verifiable claim(s) extracted from this resume
                          </span>
                          <Link href="/workspace/claims" className="font-medium text-primary-ink hover:underline">
                            Review claims
                          </Link>
                        </div>
                      )}
                    </Card>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === "jd" && (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              <Card className="lg:col-span-5">
                <CardHeader
                  title="Analyze Job Description"
                  description="Extract required skills and compare against your resume & profile"
                />
                <form onSubmit={handleAnalyzeJD} className="space-y-4 p-5">
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-content-secondary">Role Title (optional)</label>
                    <Input
                      value={jdTitle}
                      onChange={(e) => setJdTitle(e.target.value)}
                      placeholder="Detected from the job description if left empty"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-content-secondary">Company (optional)</label>
                    <Input
                      value={jdCompany}
                      onChange={(e) => setJdCompany(e.target.value)}
                      placeholder="e.g. Acme AI"
                    />
                  </div>
                  <label className="flex h-9 cursor-pointer items-center justify-center gap-2 rounded-control border border-dashed border-borderc-strong px-3 text-xs font-medium text-content-secondary hover:border-primary hover:text-primary-ink">
                    <Upload className="h-3.5 w-3.5" />
                    {uploadingJd ? "Reading & extracting requirements…" : "Upload a file (.pdf, .docx, .txt)"}
                    <input type="file" accept=".pdf,.docx,.txt,.md" className="hidden" disabled={uploadingJd} onChange={handleUploadJD} />
                  </label>
                  <p className="text-center text-[11px] text-content-muted">or paste the text</p>
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-content-secondary">
                      Job Description Text
                    </label>
                    <Textarea
                      rows={8}
                      value={jdText}
                      onChange={(e) => setJdText(e.target.value)}
                      placeholder="Paste full job description requirements and tech stack..."
                      required
                    />
                  </div>
                  <Button type="submit" loading={analyzingJd} className="w-full">
                    <Plus className="h-4 w-4" />
                    Analyze Job Description
                  </Button>
                </form>
              </Card>

              <div className="space-y-4 lg:col-span-7">
                {jds.length === 0 ? (
                  <EmptyState
                    icon={<Briefcase className="h-5 w-5" />}
                    title="No job descriptions analyzed"
                    description="Paste a target job description to identify matched skills, gaps, and tailored interview questions."
                  />
                ) : (
                  jds.map((j) => (
                    <Card key={j.id} className="p-5">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-sm font-semibold text-content-primary">
                              {j.title} {j.company ? `@ ${j.company}` : ""}
                            </h3>
                            {j.match_score !== null && (
                              <Badge tone={j.match_score >= 70 ? "success" : j.match_score >= 40 ? "warning" : "danger"}>
                                {j.match_score}% match
                              </Badge>
                            )}
                            <Badge tone="neutral">{j.analysis_mode}</Badge>
                          </div>
                          <p className="mt-0.5 text-xs text-content-muted">
                            {formatDateTime(j.created_at)}
                            {j.source_filename ? ` · from ${j.source_filename}` : ""}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Button variant="secondary" size="sm" onClick={() => setEditJd({ id: j.id, title: j.title, company: j.company, raw_text: j.raw_text })}>
                            <Pencil className="h-3.5 w-3.5" />
                            Edit
                          </Button>
                          <Button variant="secondary" size="sm" onClick={() => handleReanalyzeJD(j.id)}>
                            <RefreshCw className="h-3.5 w-3.5" />
                            Re-analyze
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setDeleteJdTarget(j)}
                            className="text-content-muted hover:text-danger"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </div>

                      <p className="mt-3 text-xs leading-relaxed text-content-secondary">{j.analysis_summary}</p>
                      <JdDetails details={j.parsed_details} />

                      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div className="rounded-lg border border-borderc bg-surface-inset p-3">
                          <p className="text-[11px] font-semibold text-success-ink">
                            Matched Skills ({j.matched_skills.length})
                          </p>
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            {j.matched_skills.length > 0 ? (
                              j.matched_skills.map((s) => (
                                <Badge key={s} tone="success">
                                  {s}
                                </Badge>
                              ))
                            ) : (
                              <span className="text-xs text-content-muted">None matched</span>
                            )}
                          </div>
                        </div>
                        <div className="rounded-lg border border-borderc bg-surface-inset p-3">
                          <p className="text-[11px] font-semibold text-warning-ink">
                            Missing Skills ({j.missing_skills.length})
                          </p>
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            {j.missing_skills.length > 0 ? (
                              j.missing_skills.map((s) => (
                                <Badge key={s} tone="warning">
                                  {s}
                                </Badge>
                              ))
                            ) : (
                              <span className="text-xs text-content-muted">No gaps detected</span>
                            )}
                          </div>
                        </div>
                      </div>
                    </Card>
                  ))
                )}
              </div>
            </div>
          )}
        </>
      )}

      <ResumeImportDialog
        open={Boolean(importTarget)}
        filename={importTarget?.filename ?? ""}
        suggestion={importTarget?.parsed_profile ?? null}
        current={formValues}
        onClose={() => setImportTarget(null)}
        onApply={applyImport}
      />

      <Modal open={Boolean(editJd)} onClose={() => setEditJd(null)} title="Edit job description" description="Changing the text re-extracts the requirements." maxWidth="max-w-2xl">
        {editJd && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Input value={editJd.title} onChange={(e) => setEditJd({ ...editJd, title: e.target.value })} placeholder="Role title" aria-label="Role title" maxLength={180} />
              <Input value={editJd.company} onChange={(e) => setEditJd({ ...editJd, company: e.target.value })} placeholder="Company" aria-label="Company" maxLength={140} />
            </div>
            <Textarea rows={10} value={editJd.raw_text} onChange={(e) => setEditJd({ ...editJd, raw_text: e.target.value })} aria-label="Job description text" maxLength={40000} />
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button variant="secondary" onClick={() => setEditJd(null)}>
                Cancel
              </Button>
              <Button loading={savingJd} onClick={handleSaveJdEdit} disabled={editJd.title.trim().length < 2 || editJd.raw_text.trim().length < 30}>
                Save changes
              </Button>
            </div>
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteResumeTarget)}
        onClose={() => setDeleteResumeTarget(null)}
        onConfirm={handleDeleteResume}
        title="Delete resume?"
        description={`Remove "${deleteResumeTarget?.filename}" from your workspace?`}
      />

      <ConfirmDialog
        open={Boolean(deleteJdTarget)}
        onClose={() => setDeleteJdTarget(null)}
        onConfirm={handleDeleteJD}
        title="Delete job description?"
        description={`Remove "${deleteJdTarget?.title}" and its analysis?`}
      />
    </div>
  );
}

export default function ProfileWorkspacePage() {
  return (
    <AppShell>
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <ProfileWorkspaceContent />
      </Suspense>
    </AppShell>
  );
}
