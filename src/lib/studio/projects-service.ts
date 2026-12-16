import "server-only";

import { NextResponse } from "next/server";
import type { ZodType } from "zod";

import { requireApiAuth, type ApiAuthResult } from "@/lib/supabase/auth-guard";
import type {
  Database,
  Json,
  StudioProjectRow,
  StudioProjectVersionRow,
} from "@/lib/supabase/database.types";
import {
  STUDIO_PROJECTS_LIST_LIMIT,
  STUDIO_PROJECT_VERSIONS_LIMIT,
  type StudioProjectDetail,
  type StudioProjectSummary,
  type StudioProjectVersionDto,
  type StudioTimelineEntry,
} from "@/lib/studio/projects";
import {
  appendStudioVersionSchema,
  createStudioProjectSchema,
  studioProjectIdSchema,
  updateStudioProjectSchema,
} from "@/lib/validation/studio-projects";

/**
 * Studio project-history API handlers. Route files stay thin; this module is
 * dependency-injectable for tests. `user_id` always comes from the verified
 * session (`requireApiAuth`), and version numbers are allocated by the
 * `append_studio_project_version` RPC under a `FOR UPDATE` row lock.
 */

export interface StudioProjectsDependencies {
  readonly resolveAuth?: () => Promise<ApiAuthResult>;
}

const SUMMARY_COLUMNS =
  "id, title, model, latest_version_number, session_number, created_at, updated_at";
const DETAIL_COLUMNS = `${SUMMARY_COLUMNS}, active_conversation_id, timeline_json`;
const VERSION_COLUMNS =
  "id, version_number, prompt_summary, code, line_count, session_number, timeline_json, created_at";

/** Postgres / PostgREST codes meaning migration 008 is not applied yet. */
const MISSING_SCHEMA_CODES = new Set(["42P01", "42883", "PGRST202", "PGRST205"]);

interface DbError {
  readonly code?: string;
  readonly message?: string;
}

const json = (body: unknown, status = 200) => NextResponse.json(body, { status });

export function isMissingStudioSchemaError(error: DbError | null | undefined): boolean {
  return Boolean(error?.code && MISSING_SCHEMA_CODES.has(error.code));
}

function unavailable() {
  return json(
    {
      error: "STUDIO_PROJECTS_UNAVAILABLE",
      message: "Project history is not available yet. Studio keeps working in memory.",
    },
    503,
  );
}

const notFound = () => json({ error: "NOT_FOUND", message: "Project not found." }, 404);

function dbFailure(error: DbError, fallback: string) {
  if (isMissingStudioSchemaError(error)) return unavailable();
  switch (error.code) {
    case "23505":
      return json({ error: "CONFLICT", message: "Duplicate request conflict. Retry the save." }, 409);
    case "23503":
      return notFound();
    case "23502":
    case "23514":
    case "22P02":
      return json({ error: "VALIDATION_ERROR", message: "Payload violates project constraints." }, 400);
    default:
      return json({ error: fallback }, 500);
  }
}

function rpcFailure(code: unknown) {
  switch (code) {
    case "UNAUTHENTICATED":
      return json({ error: "UNAUTHORIZED", message: "Authentication required." }, 401);
    case "NOT_FOUND":
      return notFound();
    case "VERSION_LIMIT":
      return json({ error: "VERSION_LIMIT", message: "This project reached its version limit." }, 409);
    case "INVALID_INPUT":
      return json({ error: "VALIDATION_ERROR", message: "Invalid payload." }, 400);
    default:
      return json({ error: "DB_WRITE_FAILED" }, 500);
  }
}

const asTimeline = (value: Json | undefined): StudioTimelineEntry[] =>
  Array.isArray(value) ? (value as unknown as StudioTimelineEntry[]) : [];

type SummaryRow = Pick<
  StudioProjectRow,
  "id" | "title" | "model" | "latest_version_number" | "session_number" | "created_at" | "updated_at"
>;

export function toProjectSummary(row: SummaryRow): StudioProjectSummary {
  return {
    id: row.id,
    title: row.title,
    model: row.model,
    latestVersionNumber: row.latest_version_number,
    sessionNumber: row.session_number,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function toProjectDetail(
  row: SummaryRow & Pick<StudioProjectRow, "active_conversation_id" | "timeline_json">,
): StudioProjectDetail {
  return {
    ...toProjectSummary(row),
    activeConversationId: row.active_conversation_id,
    timeline: asTimeline(row.timeline_json),
  };
}

export function toVersionDto(
  row: Omit<StudioProjectVersionRow, "project_id" | "user_id" | "idempotency_key">,
): StudioProjectVersionDto {
  return {
    id: row.id,
    versionNumber: row.version_number,
    promptSummary: row.prompt_summary,
    code: row.code,
    lineCount: row.line_count,
    sessionNumber: row.session_number,
    timeline: asTimeline(row.timeline_json),
    createdAt: row.created_at,
  };
}

async function authenticate(deps?: StudioProjectsDependencies) {
  return deps?.resolveAuth ? deps.resolveAuth() : requireApiAuth();
}

async function readBody<T>(request: Request, schema: ZodType<T>) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return {
      ok: false as const,
      response: json({ error: "INVALID_JSON", message: "Request body must be valid JSON." }, 400),
    };
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return {
      ok: false as const,
      response: json(
        { error: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message ?? "Invalid payload." },
        400,
      ),
    };
  }
  return { ok: true as const, data: parsed.data };
}

const invalidId = () => json({ error: "INVALID_ID", message: "Invalid project identifier." }, 400);

interface RpcResult {
  readonly ok?: boolean;
  readonly error?: string;
  readonly replayed?: boolean;
  readonly project?: StudioProjectRow;
  readonly version?: StudioProjectVersionRow | null;
}

/** GET /api/studio/projects — metadata only (never code blobs), newest first. */
export async function listStudioProjects(deps?: StudioProjectsDependencies) {
  const auth = await authenticate(deps);
  if (!auth.ok) return auth.response;
  const { user, supabase } = auth;

  const { data, error } = await supabase
    .from("studio_projects")
    .select(SUMMARY_COLUMNS)
    .eq("user_id", user.id)
    .order("updated_at", { ascending: false })
    .limit(STUDIO_PROJECTS_LIST_LIMIT);

  if (error) return dbFailure(error, "DB_READ_FAILED");
  return json({ projects: (data ?? []).map(toProjectSummary) });
}

/** POST /api/studio/projects — atomic, idempotent project + optional v1. */
export async function createStudioProject(request: Request, deps?: StudioProjectsDependencies) {
  const auth = await authenticate(deps);
  if (!auth.ok) return auth.response;

  const body = await readBody(request, createStudioProjectSchema);
  if (!body.ok) return body.response;
  const input = body.data;

  const { data, error } = await auth.supabase.rpc("create_studio_project", {
    p_title: input.title,
    p_model: input.model,
    p_idempotency_key: input.idempotencyKey,
    p_active_conversation_id: input.activeConversationId ?? null,
    p_session_number: input.sessionNumber,
    p_timeline: input.timeline as unknown as Json,
    p_version: input.version
      ? ({
          prompt_summary: input.version.promptSummary,
          code: input.version.code,
          line_count: input.version.lineCount,
          session_number: input.version.sessionNumber,
          timeline: input.version.timeline,
        } as unknown as Json)
      : null,
  });

  if (error) return dbFailure(error, "DB_WRITE_FAILED");
  const result = (data ?? {}) as RpcResult;
  if (!result.ok || !result.project) return rpcFailure(result.error);

  return json(
    {
      project: toProjectDetail(result.project),
      version: result.version ? toVersionDto(result.version) : null,
      replayed: Boolean(result.replayed),
    },
    result.replayed ? 200 : 201,
  );
}

/** GET /api/studio/projects/[id] — owned project + ordered versions. */
export async function getStudioProject(id: string, deps?: StudioProjectsDependencies) {
  const auth = await authenticate(deps);
  if (!auth.ok) return auth.response;
  if (!studioProjectIdSchema.safeParse(id).success) return invalidId();
  const { user, supabase } = auth;

  const { data: project, error } = await supabase
    .from("studio_projects")
    .select(DETAIL_COLUMNS)
    .eq("id", id)
    .eq("user_id", user.id)
    .maybeSingle();

  if (error) return dbFailure(error, "DB_READ_FAILED");
  if (!project) return notFound();

  const { data: versions, error: versionsError } = await supabase
    .from("studio_project_versions")
    .select(VERSION_COLUMNS)
    .eq("project_id", id)
    .eq("user_id", user.id)
    .order("version_number", { ascending: false })
    .limit(STUDIO_PROJECT_VERSIONS_LIMIT);

  if (versionsError) return dbFailure(versionsError, "DB_READ_FAILED");

  return json({
    project: toProjectDetail(project),
    versions: (versions ?? []).map(toVersionDto).reverse(),
  });
}

/** PATCH /api/studio/projects/[id] — rename / session / model / timeline. */
export async function updateStudioProject(
  request: Request,
  id: string,
  deps?: StudioProjectsDependencies,
) {
  const auth = await authenticate(deps);
  if (!auth.ok) return auth.response;
  if (!studioProjectIdSchema.safeParse(id).success) return invalidId();

  const body = await readBody(request, updateStudioProjectSchema);
  if (!body.ok) return body.response;
  const input = body.data;

  const patch: Database["public"]["Tables"]["studio_projects"]["Update"] = {};
  if (input.title !== undefined) patch.title = input.title;
  if (input.model !== undefined) patch.model = input.model;
  if (input.sessionNumber !== undefined) patch.session_number = input.sessionNumber;
  if (input.activeConversationId !== undefined) patch.active_conversation_id = input.activeConversationId;
  if (input.timeline !== undefined) patch.timeline_json = input.timeline as unknown as Json;

  const { user, supabase } = auth;
  const { data, error } = await supabase
    .from("studio_projects")
    .update(patch)
    .eq("id", id)
    .eq("user_id", user.id)
    .select(DETAIL_COLUMNS)
    .maybeSingle();

  if (error) return dbFailure(error, "DB_WRITE_FAILED");
  if (!data) return notFound();
  return json({ project: toProjectDetail(data) });
}

/** DELETE /api/studio/projects/[id] — cascades to versions. */
export async function deleteStudioProject(id: string, deps?: StudioProjectsDependencies) {
  const auth = await authenticate(deps);
  if (!auth.ok) return auth.response;
  if (!studioProjectIdSchema.safeParse(id).success) return invalidId();
  const { user, supabase } = auth;

  const { data, error } = await supabase
    .from("studio_projects")
    .delete()
    .eq("id", id)
    .eq("user_id", user.id)
    .select("id");

  if (error) return dbFailure(error, "DB_DELETE_FAILED");
  if (!data || data.length === 0) return notFound();
  return json({ deleted: true });
}

/** POST /api/studio/projects/[id]/versions — server-allocated, idempotent append. */
export async function appendStudioProjectVersion(
  request: Request,
  id: string,
  deps?: StudioProjectsDependencies,
) {
  const auth = await authenticate(deps);
  if (!auth.ok) return auth.response;
  if (!studioProjectIdSchema.safeParse(id).success) return invalidId();

  const body = await readBody(request, appendStudioVersionSchema);
  if (!body.ok) return body.response;
  const input = body.data;

  const { data, error } = await auth.supabase.rpc("append_studio_project_version", {
    p_project_id: id,
    p_idempotency_key: input.idempotencyKey,
    p_prompt_summary: input.promptSummary,
    p_code: input.code,
    p_line_count: input.lineCount,
    p_session_number: input.sessionNumber,
    p_timeline: input.timeline as unknown as Json,
    p_active_conversation_id: input.activeConversationId ?? null,
  });

  if (error) return dbFailure(error, "DB_WRITE_FAILED");
  const result = (data ?? {}) as RpcResult;
  if (!result.ok || !result.project || !result.version) return rpcFailure(result.error);

  return json(
    {
      project: toProjectDetail(result.project),
      version: toVersionDto(result.version),
      replayed: Boolean(result.replayed),
    },
    result.replayed ? 200 : 201,
  );
}
