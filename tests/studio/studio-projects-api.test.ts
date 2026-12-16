import type { SupabaseClient, User } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { describe, expect, it } from "vitest";

import {
  appendVersion,
  listProjects,
} from "@/components/studio/studio-projects-api";
import {
  appendStudioProjectVersion,
  createStudioProject,
  deleteStudioProject,
  getStudioProject,
  listStudioProjects,
  updateStudioProject,
  type StudioProjectsDependencies,
} from "@/lib/studio/projects-service";
import type { ApiAuthResult } from "@/lib/supabase/auth-guard";
import type { Database } from "@/lib/supabase/database.types";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const PROJECT_ID = "22222222-2222-4222-8222-222222222222";
const KEY = "33333333-3333-4333-8333-333333333333";
const MODEL = "gemini-3.5-flash-lite";
const NOW = "2026-12-16T00:00:00.000Z";

type Result = { data: unknown; error: { code?: string; message?: string } | null };
type Call = [string, ...unknown[]];

function makeQuery(result: Result, calls: Call[]) {
  const q: Record<string, unknown> = {};
  for (const method of ["select", "eq", "order", "limit", "update", "delete", "insert"]) {
    q[method] = (...args: unknown[]) => {
      calls.push([method, ...args]);
      return q;
    };
  }
  q.maybeSingle = () => Promise.resolve(result);
  q.then = (resolve: (r: Result) => unknown, reject: (e: unknown) => unknown) =>
    Promise.resolve(result).then(resolve, reject);
  return q;
}

function makeSupabase(options: {
  from?: (table: string, calls: Call[]) => Result;
  rpc?: (name: string, args: Record<string, unknown>) => Result;
}) {
  const calls: Call[] = [];
  const rpcCalls: { name: string; args: Record<string, unknown> }[] = [];
  const supabase = {
    from: (table: string) => {
      calls.push(["from", table]);
      return makeQuery(options.from?.(table, calls) ?? { data: null, error: null }, calls);
    },
    rpc: (name: string, args: Record<string, unknown>) => {
      rpcCalls.push({ name, args });
      return Promise.resolve(options.rpc?.(name, args) ?? { data: null, error: null });
    },
  } as unknown as SupabaseClient<Database>;
  return { supabase, calls, rpcCalls };
}

const authed = (supabase: SupabaseClient<Database>): StudioProjectsDependencies => ({
  resolveAuth: async (): Promise<ApiAuthResult> => ({
    ok: true,
    user: { id: USER_ID } as User,
    supabase,
  }),
});

const unauthenticated: StudioProjectsDependencies = {
  resolveAuth: async () => ({
    ok: false,
    response: NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 }),
  }),
};

const post = (body: unknown) =>
  new Request("http://localhost/api/studio/projects", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

const projectRow = (overrides: Record<string, unknown> = {}) => ({
  id: PROJECT_ID,
  user_id: USER_ID,
  title: "Landing",
  model: MODEL,
  latest_version_number: 1,
  session_number: 1,
  active_conversation_id: null,
  timeline_json: [],
  idempotency_key: KEY,
  created_at: NOW,
  updated_at: NOW,
  ...overrides,
});

const versionBody = {
  idempotencyKey: KEY,
  promptSummary: "Make it blue",
  code: "<!DOCTYPE html><html><body>blue</body></html>",
  lineCount: 1,
  sessionNumber: 2,
  timeline: [{ type: "user" as const, text: "Make it blue" }],
};

/** In-memory emulation of `append_studio_project_version` semantics. */
function fakeVersionStore() {
  let latest = 1;
  const versions = new Map<string, Record<string, unknown>>();
  let exists = true;
  return {
    remove: () => {
      exists = false;
    },
    count: () => versions.size,
    rpc: (_name: string, args: Record<string, unknown>): Result => {
      if (!exists) return { data: { ok: false, error: "NOT_FOUND" }, error: null };
      const key = args.p_idempotency_key as string;
      const existing = versions.get(key);
      if (existing) {
        return {
          data: { ok: true, replayed: true, project: projectRow({ latest_version_number: latest }), version: existing },
          error: null,
        };
      }
      latest += 1;
      const row = {
        id: `v-${latest}`,
        project_id: args.p_project_id,
        user_id: USER_ID,
        version_number: latest,
        prompt_summary: args.p_prompt_summary,
        code: args.p_code,
        line_count: args.p_line_count,
        session_number: args.p_session_number,
        timeline_json: args.p_timeline,
        idempotency_key: key,
        created_at: NOW,
      };
      versions.set(key, row);
      return {
        data: { ok: true, replayed: false, project: projectRow({ latest_version_number: latest }), version: row },
        error: null,
      };
    },
  };
}

describe("studio projects API — auth & validation", () => {
  it("returns 401 for unauthenticated requests on every handler", async () => {
    const responses = await Promise.all([
      listStudioProjects(unauthenticated),
      createStudioProject(post({}), unauthenticated),
      getStudioProject(PROJECT_ID, unauthenticated),
      updateStudioProject(post({ title: "x" }), PROJECT_ID, unauthenticated),
      deleteStudioProject(PROJECT_ID, unauthenticated),
      appendStudioProjectVersion(post(versionBody), PROJECT_ID, unauthenticated),
    ]);
    for (const res of responses) expect(res.status).toBe(401);
  });

  it("rejects invalid ids, invalid JSON and invalid payloads with 400", async () => {
    const { supabase, rpcCalls } = makeSupabase({});
    expect((await getStudioProject("not-a-uuid", authed(supabase))).status).toBe(400);
    expect((await createStudioProject(post("{bad"), authed(supabase))).status).toBe(400);
    const res = await appendStudioProjectVersion(post({ ...versionBody, code: "" }), PROJECT_ID, authed(supabase));
    expect(res.status).toBe(400);
    expect(rpcCalls).toHaveLength(0);
  });

  it("scopes the list to the session user and never selects code", async () => {
    const { supabase, calls } = makeSupabase({
      from: () => ({ data: [projectRow()], error: null }),
    });
    const res = await listStudioProjects(authed(supabase));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.projects[0]).toMatchObject({ id: PROJECT_ID, latestVersionNumber: 1 });
    expect(body.projects[0]).not.toHaveProperty("timeline");
    const select = calls.find((c) => c[0] === "select");
    expect(String(select?.[1])).not.toContain("code");
    expect(calls).toContainEqual(["eq", "user_id", USER_ID]);
    expect(calls).toContainEqual(["limit", 50]);
  });
});

describe("studio projects API — create & append", () => {
  it("never forwards a client-supplied user_id or version number to the RPC", async () => {
    const { supabase, rpcCalls } = makeSupabase({
      rpc: () => ({
        data: { ok: true, replayed: false, project: projectRow(), version: null },
        error: null,
      }),
    });
    const res = await createStudioProject(
      post({ title: "Landing", model: MODEL, idempotencyKey: KEY, user_id: "evil", versionNumber: 9 }),
      authed(supabase),
    );
    expect(res.status).toBe(201);
    const args = rpcCalls[0]!.args;
    expect(rpcCalls[0]!.name).toBe("create_studio_project");
    expect(Object.keys(args).some((k) => /user|version_number/i.test(k))).toBe(false);
  });

  it("returns the original project + v1 on an idempotent create retry", async () => {
    const v1 = {
      id: "v-1",
      project_id: PROJECT_ID,
      user_id: USER_ID,
      version_number: 1,
      prompt_summary: "Build",
      code: "<html></html>",
      line_count: 1,
      session_number: 1,
      timeline_json: [],
      idempotency_key: KEY,
      created_at: NOW,
    };
    let calls = 0;
    const { supabase } = makeSupabase({
      rpc: () => {
        calls += 1;
        return { data: { ok: true, replayed: calls > 1, project: projectRow(), version: v1 }, error: null };
      },
    });
    const body = {
      title: "Landing",
      model: MODEL,
      idempotencyKey: KEY,
      version: { promptSummary: "Build", code: "<html></html>", lineCount: 1 },
    };
    const first = await createStudioProject(post(body), authed(supabase));
    const retry = await createStudioProject(post(body), authed(supabase));
    expect(first.status).toBe(201);
    expect(retry.status).toBe(200);
    const [a, b] = [await first.json(), await retry.json()];
    expect(b.replayed).toBe(true);
    expect(b.project.id).toBe(a.project.id);
    expect(b.version).toEqual(a.version);
  });

  it("returns the original saved version on retry without creating a duplicate", async () => {
    const store = fakeVersionStore();
    const { supabase, rpcCalls } = makeSupabase({ rpc: store.rpc });

    const first = await appendStudioProjectVersion(post(versionBody), PROJECT_ID, authed(supabase));
    const retry = await appendStudioProjectVersion(post(versionBody), PROJECT_ID, authed(supabase));
    expect(first.status).toBe(201);
    expect(retry.status).toBe(200);
    const [a, b] = [await first.json(), await retry.json()];
    expect(a.version.versionNumber).toBe(2);
    expect(b.version).toEqual(a.version);
    expect(b.replayed).toBe(true);
    expect(store.count()).toBe(1);
    expect(rpcCalls[0]!.args).not.toHaveProperty("p_version_number");

    const next = await appendStudioProjectVersion(
      post({ ...versionBody, idempotencyKey: "44444444-4444-4444-8444-444444444444", versionNumber: 99 }),
      PROJECT_ID,
      authed(supabase),
    );
    expect((await next.json()).version.versionNumber).toBe(3);
  });

  it("maps a deleted project to 404 on append, get, patch and delete", async () => {
    const store = fakeVersionStore();
    store.remove();
    const { supabase } = makeSupabase({
      rpc: store.rpc,
      from: () => ({ data: null, error: null }),
    });
    expect((await appendStudioProjectVersion(post(versionBody), PROJECT_ID, authed(supabase))).status).toBe(404);
    expect((await getStudioProject(PROJECT_ID, authed(supabase))).status).toBe(404);
    expect((await updateStudioProject(post({ title: "x" }), PROJECT_ID, authed(supabase))).status).toBe(404);

    const empty = makeSupabase({ from: () => ({ data: [], error: null }) });
    expect((await deleteStudioProject(PROJECT_ID, authed(empty.supabase))).status).toBe(404);
  });

  it("maps a unique-violation race to 409 instead of overwriting", async () => {
    const { supabase } = makeSupabase({ rpc: () => ({ data: null, error: { code: "23505" } }) });
    const res = await appendStudioProjectVersion(post(versionBody), PROJECT_ID, authed(supabase));
    expect(res.status).toBe(409);
  });
});

describe("studio projects API — read, update, delete", () => {
  it("returns the latest 50 versions in ascending order including timeline + session", async () => {
    const versionRow = (n: number) => ({
      id: `v-${n}`,
      version_number: n,
      prompt_summary: `p${n}`,
      code: `<html>${n}</html>`,
      line_count: 1,
      session_number: n,
      timeline_json: [{ type: "user", text: `p${n}` }],
      created_at: NOW,
    });
    const { supabase, calls } = makeSupabase({
      from: (table) =>
        table === "studio_projects"
          ? { data: projectRow({ latest_version_number: 60 }), error: null }
          : { data: [versionRow(60), versionRow(59), versionRow(11)], error: null },
    });
    const res = await getStudioProject(PROJECT_ID, authed(supabase));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.versions.map((v: { versionNumber: number }) => v.versionNumber)).toEqual([11, 59, 60]);
    expect(body.versions[2]).toMatchObject({ sessionNumber: 60, timeline: [{ type: "user", text: "p60" }] });
    expect(calls).toContainEqual(["order", "version_number", { ascending: false }]);
    expect(calls).toContainEqual(["limit", 50]);
  });

  it("patches only provided fields scoped to the session user", async () => {
    const { supabase, calls } = makeSupabase({
      from: () => ({ data: projectRow({ title: "Renamed", session_number: 3 }), error: null }),
    });
    const res = await updateStudioProject(
      post({ title: "Renamed", sessionNumber: 3, user_id: "evil" }),
      PROJECT_ID,
      authed(supabase),
    );
    expect(res.status).toBe(200);
    expect(calls).toContainEqual(["update", { title: "Renamed", session_number: 3 }]);
    expect(calls).toContainEqual(["eq", "user_id", USER_ID]);
  });

  it("deletes an owned project", async () => {
    const { supabase } = makeSupabase({ from: () => ({ data: [{ id: PROJECT_ID }], error: null }) });
    const res = await deleteStudioProject(PROJECT_ID, authed(supabase));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ deleted: true });
  });
});

describe("studio projects API — missing migration", () => {
  it.each(["42P01", "PGRST205"])("returns 503 when the table is missing (%s)", async (code) => {
    const { supabase } = makeSupabase({ from: () => ({ data: null, error: { code } }) });
    const res = await listStudioProjects(authed(supabase));
    expect(res.status).toBe(503);
    expect((await res.json()).error).toBe("STUDIO_PROJECTS_UNAVAILABLE");
  });

  it.each(["42883", "PGRST202"])("returns 503 when the RPC is missing (%s)", async (code) => {
    const { supabase } = makeSupabase({ rpc: () => ({ data: null, error: { code } }) });
    const res = await appendStudioProjectVersion(post(versionBody), PROJECT_ID, authed(supabase));
    expect(res.status).toBe(503);
    expect((await res.json()).error).toBe("STUDIO_PROJECTS_UNAVAILABLE");
  });

  it("classifies 401, 404, 409 CONFLICT vs VERSION_LIMIT, and 503 cleanly on the client", async () => {
    const mockFetch = (status: number, body: unknown): typeof fetch =>
      (async () =>
        new Response(JSON.stringify(body), {
          status,
          headers: { "Content-Type": "application/json" },
        })) as typeof fetch;

    expect(await listProjects(mockFetch(503, { error: "STUDIO_PROJECTS_UNAVAILABLE" }))).toMatchObject({
      ok: false,
      kind: "unavailable",
      status: 503,
    });
    expect(await listProjects(mockFetch(401, { error: "UNAUTHORIZED" }))).toMatchObject({
      ok: false,
      kind: "unauthorized",
      status: 401,
    });
    expect(
      await appendVersion(PROJECT_ID, versionBody, mockFetch(409, { error: "CONFLICT" })),
    ).toMatchObject({ ok: false, kind: "conflict", status: 409 });
    expect(
      await appendVersion(PROJECT_ID, versionBody, mockFetch(409, { error: "VERSION_LIMIT" })),
    ).toMatchObject({ ok: false, kind: "invalid", status: 409 });
  });
});
