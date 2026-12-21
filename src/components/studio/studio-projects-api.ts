/**
 * Browser client for the Studio project-history API. Every save takes a
 * caller-held idempotency key so automatic or manual retries of the same
 * operation never create a duplicate project or version.
 */
import type {
  StudioProjectDetail,
  StudioProjectSummary,
  StudioProjectVersionDto,
  StudioTimelineEntry,
} from "@/lib/studio/projects";

export type { StudioProjectDetail, StudioProjectSummary, StudioProjectVersionDto };

export interface VersionPayload {
  readonly promptSummary: string;
  readonly code: string;
  readonly lineCount: number;
  readonly sessionNumber: number;
  readonly timeline: StudioTimelineEntry[];
}

export interface CreateProjectPayload {
  readonly title: string;
  readonly model: string;
  readonly idempotencyKey: string;
  readonly activeConversationId?: string | null;
  readonly sessionNumber: number;
  readonly timeline: StudioTimelineEntry[];
  readonly version?: VersionPayload;
}

export interface AppendVersionPayload extends VersionPayload {
  readonly idempotencyKey: string;
  readonly activeConversationId?: string | null;
}

export type ProjectsApiResult<T> =
  | { readonly ok: true; readonly data: T }
  | {
      readonly ok: false;
      /** `unavailable` = migration not applied (503); keep Studio in memory. */
      readonly kind:
        | "unavailable"
        | "unauthorized"
        | "not_found"
        | "conflict"
        | "invalid"
        | "network"
        | "server";
      readonly status: number;
      readonly message?: string;
    };

const BASE = "/api/studio/projects";

/** Stable, server-valid (`[A-Za-z0-9_-]{8,128}`) operation id. */
export function createIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `k${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
}

/**
 * Returns the key stored for `operationId`, creating it once. Retrying the same
 * operation therefore always reuses the same key.
 */
export function keyFor(store: Map<string, string>, operationId: string): string {
  const existing = store.get(operationId);
  if (existing) return existing;
  const key = createIdempotencyKey();
  store.set(operationId, key);
  return key;
}

function classify(status: number, code?: string): Exclude<ProjectsApiResult<never>, { ok: true }>["kind"] {
  if (status === 503 && (code === "STUDIO_PROJECTS_UNAVAILABLE" || code === "SUPABASE_NOT_CONFIGURED")) {
    return "unavailable";
  }
  if (status === 401) return "unauthorized";
  if (status === 404) return "not_found";
  if (status === 409 && code === "CONFLICT") return "conflict";
  if (status === 400 || status === 409) return "invalid";
  return "server";
}

async function request<T>(
  path: string,
  init: RequestInit & { readonly fetchImpl?: typeof fetch } = {},
): Promise<ProjectsApiResult<T>> {
  const { fetchImpl = fetch, ...rest } = init;
  let res: Response;
  try {
    res = await fetchImpl(path, {
      ...rest,
      headers: { "Content-Type": "application/json", ...(rest.headers ?? {}) },
      cache: "no-store",
    });
  } catch {
    return { ok: false, kind: "network", status: 0 };
  }
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    // Non-JSON body.
  }
  if (!res.ok) {
    const payload = (body ?? {}) as { error?: string; message?: string };
    return { ok: false, kind: classify(res.status, payload.error), status: res.status, message: payload.message };
  }
  return { ok: true, data: body as T };
}

export function listProjects(fetchImpl?: typeof fetch) {
  return request<{ projects: StudioProjectSummary[] }>(BASE, { fetchImpl });
}

export function getProject(id: string, fetchImpl?: typeof fetch) {
  return request<{ project: StudioProjectDetail; versions: StudioProjectVersionDto[] }>(
    `${BASE}/${encodeURIComponent(id)}`,
    { fetchImpl },
  );
}

export function createProject(payload: CreateProjectPayload, fetchImpl?: typeof fetch) {
  return request<{ project: StudioProjectDetail; version: StudioProjectVersionDto | null; replayed: boolean }>(
    BASE,
    { method: "POST", body: JSON.stringify(payload), fetchImpl },
  );
}

export function appendVersion(id: string, payload: AppendVersionPayload, fetchImpl?: typeof fetch) {
  return request<{ project: StudioProjectDetail; version: StudioProjectVersionDto; replayed: boolean }>(
    `${BASE}/${encodeURIComponent(id)}/versions`,
    { method: "POST", body: JSON.stringify(payload), fetchImpl },
  );
}

export function updateProject(
  id: string,
  patch: {
    readonly title?: string;
    readonly model?: string;
    readonly sessionNumber?: number;
    readonly activeConversationId?: string | null;
    readonly timeline?: StudioTimelineEntry[];
  },
  fetchImpl?: typeof fetch,
) {
  return request<{ project: StudioProjectDetail }>(`${BASE}/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
    fetchImpl,
  });
}

export function deleteProject(id: string, fetchImpl?: typeof fetch) {
  return request<{ deleted: true }>(`${BASE}/${encodeURIComponent(id)}`, { method: "DELETE", fetchImpl });
}

/** Reads `?project=<id>` from the current URL. */
export function readProjectIdFromUrl(): string | null {
  if (typeof window === "undefined") return null;
  const id = new URLSearchParams(window.location.search).get("project");
  return id && /^[0-9a-f-]{36}$/i.test(id) ? id : null;
}

/** Syncs `?project=<id>` without a navigation / reload (`null` clears it). */
export function writeProjectIdToUrl(id: string | null): void {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  if (id) url.searchParams.set("project", id);
  else url.searchParams.delete("project");
  if (url.href !== window.location.href) {
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
  }
}
