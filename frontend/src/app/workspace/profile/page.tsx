"use client";

import React, { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Briefcase, Download, FileText, Plus, RefreshCw, Save, Trash2, Upload, UserCircle2 } from "lucide-react";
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
  Select,
  Skeleton,
  Textarea,
} from "@/components/ui/Primitives";
import { workspaceApi } from "@/lib/api/modules";
import type { CandidateProfile, JobDescription, ResumeDocument } from "@/lib/api/types";
import { formatDateTime } from "@/lib/utils";

function splitList(v: string): string[] {
  return v
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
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
      });
      setProfile(updated);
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
      await workspaceApi.uploadResume(file);
      toast("success", "Resume uploaded", `${file.name} parsed and set as active.`);
      await loadAll();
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
    if (jdTitle.trim().length < 2 || jdText.trim().length < 30) {
      toast("error", "Invalid input", "Provide a role title and at least 30 characters of job description text.");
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
                    <h2 className="text-sm font-semibold text-content-primary">Upload Resume (.pdf, .txt, .md)</h2>
                    <p className="mt-0.5 text-xs text-content-muted">
                      Text and technical skills are automatically extracted for interview grounding and JD matching.
                    </p>
                  </div>
                  <label className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-control bg-primary-strong px-3.5 text-sm font-medium text-primary-fg hover:bg-primary-hover shadow-card hover:bg-primary-hover">
                    <Upload className="h-4 w-4" />
                    {uploadingResume ? "Uploading..." : "Upload Resume"}
                    <input
                      type="file"
                      accept=".pdf,.txt,.md"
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
                            <h3 className="text-sm font-semibold text-content-primary">{r.filename}</h3>
                            {r.is_active && <Badge tone="success">Active</Badge>}
                          </div>
                          <p className="mt-0.5 text-xs text-content-muted">
                            Uploaded {formatDateTime(r.created_at)} · {(r.file_size / 1024).toFixed(1)} KB
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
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
                    <label className="mb-1.5 block text-xs font-medium text-content-secondary">Role Title *</label>
                    <Input
                      value={jdTitle}
                      onChange={(e) => setJdTitle(e.target.value)}
                      placeholder="e.g. Staff Speech ML Engineer"
                      required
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
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-content-secondary">
                      Job Description Text *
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
                          <p className="mt-0.5 text-xs text-content-muted">{formatDateTime(j.created_at)}</p>
                        </div>
                        <div className="flex items-center gap-1.5">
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
