const rawApiBase = process.env.NEXT_PUBLIC_API_URL;
const API_BASE = (
  rawApiBase !== undefined
    ? rawApiBase
    : process.env.NODE_ENV === "production"
      ? ""
      : "http://127.0.0.1:4000"
).replace(/\/$/, "");
const TOKEN_KEY = "voxprep_access_token";

export class ApiError extends Error {
  status: number;
  detail: string;

  constructor(status: number, detail: string) {
    super(detail);
    this.status = status;
    this.detail = detail;
  }
}

export function getToken(): string | null {
  if (typeof window === "undefined") return null;
  return window.localStorage.getItem(TOKEN_KEY) || window.sessionStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string, rememberMe = true): void {
  if (typeof window === "undefined") return;
  window.localStorage.removeItem(TOKEN_KEY);
  window.sessionStorage.removeItem(TOKEN_KEY);
  if (rememberMe) {
    window.localStorage.setItem(TOKEN_KEY, token);
  } else {
    window.sessionStorage.setItem(TOKEN_KEY, token);
  }
}

export function clearToken(): void {
  if (typeof window === "undefined") return;
  window.localStorage.removeItem(TOKEN_KEY);
  window.sessionStorage.removeItem(TOKEN_KEY);
}

export function getApiBaseUrl(): string {
  return API_BASE;
}

interface RequestOptions extends RequestInit {
  timeoutMs?: number;
  skipAuthRedirect?: boolean;
}

export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { timeoutMs = 25000, skipAuthRedirect = false, headers, body, ...rest } = options;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const reqHeaders = new Headers(headers || {});
  const token = getToken();
  if (token && !reqHeaders.has("Authorization")) {
    reqHeaders.set("Authorization", `Bearer ${token}`);
  }
  if (body && !(body instanceof FormData) && !reqHeaders.has("Content-Type")) {
    reqHeaders.set("Content-Type", "application/json");
  }

  try {
    const res = await fetch(`${API_BASE}${path}`, {
      ...rest,
      headers: reqHeaders,
      body,
      signal: controller.signal,
    });

    if (res.status === 401 && !skipAuthRedirect) {
      clearToken();
      if (typeof window !== "undefined" && !window.location.pathname.startsWith("/login")) {
        window.location.href = "/login";
      }
      throw new ApiError(401, "Session expired. Please sign in again.");
    }

    const contentType = res.headers.get("content-type") || "";
    const isJson = contentType.includes("application/json");

    if (!res.ok) {
      let detail = `Request failed with status ${res.status}`;
      if (isJson) {
        const errData = await res.json().catch(() => null);
        if (errData?.detail) {
          detail = typeof errData.detail === "string" ? errData.detail : JSON.stringify(errData.detail);
        }
      } else {
        const txt = await res.text().catch(() => "");
        if (txt) detail = txt;
      }
      throw new ApiError(res.status, detail);
    }

    if (isJson) {
      return (await res.json()) as T;
    }
    return (await res.text()) as unknown as T;
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if (err instanceof DOMException && err.name === "AbortError") {
      throw new ApiError(408, "Request timed out. Please check your connection and try again.");
    }
    throw new ApiError(0, "Unable to reach the VoxPrep API server. Make sure the backend is running.");
  } finally {
    clearTimeout(timer);
  }
}

export async function apiFetchBlob(path: string, init: { method?: "GET" | "POST"; signal?: AbortSignal } = {}): Promise<Blob> {
  const token = getToken();
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method: init.method ?? "GET",
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      signal: init.signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    throw new ApiError(0, "Unable to reach the VoxPrep API server.");
  }
  if (res.status === 401) {
    clearToken();
    if (typeof window !== "undefined") window.location.href = "/login";
    throw new ApiError(401, "Session expired");
  }
  if (!res.ok) {
    throw new ApiError(res.status, `Failed to load resource (${res.status})`);
  }
  return res.blob();
}
