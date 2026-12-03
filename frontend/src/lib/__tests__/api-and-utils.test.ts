import { describe, expect, it } from "vitest";
import { ApiError } from "../api/client";
import { formatDate, formatDuration } from "../utils";

function resolveRoleHome(role: "candidate" | "reviewer" | "admin"): string {
  return role === "admin" || role === "reviewer" ? "/admin" : "/dashboard";
}

describe("utils, ApiError, and role routing", () => {
  it("formats durations cleanly", () => {
    expect(formatDuration(null)).toBe("—");
    expect(formatDuration(45)).toBe("45s");
    expect(formatDuration(125)).toBe("2m 5s");
    expect(formatDuration(3660)).toBe("1h 1m");
  });

  it("formats ISO dates safely", () => {
    expect(formatDate(null)).toBe("—");
    expect(formatDate("2026-12-03T10:00:00Z")).toContain("2026");
  });

  it("constructs ApiError with status and detail", () => {
    const err = new ApiError(404, "Interview session not found");
    expect(err.status).toBe(404);
    expect(err.message).toBe("Interview session not found");
  });

  it("maps roles to their landing dashboard routes", () => {
    expect(resolveRoleHome("candidate")).toBe("/dashboard");
    expect(resolveRoleHome("reviewer")).toBe("/admin");
    expect(resolveRoleHome("admin")).toBe("/admin");
  });
});
