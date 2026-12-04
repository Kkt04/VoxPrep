"use client";

import { VideoReport } from "@/components/video/VideoReport";

/** Staff (assigned reviewer / admin) read-only view of a candidate's AI video interview report. */
export default function StaffVideoReportPage() {
  return <VideoReport staff />;
}
