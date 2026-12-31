import { createHash, randomUUID } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/supabase/database.types";

export const TEST_KEY_HEX = "a".repeat(64);
export const TEST_ENV = { CONNECTOR_ENCRYPTION_KEY: TEST_KEY_HEX } as unknown as NodeJS.ProcessEnv;
export const EMPTY_ENV = {} as unknown as NodeJS.ProcessEnv;

export const USER_A = "11111111-1111-4111-8111-111111111111";
export const USER_B = "22222222-2222-4222-8222-222222222222";
export const CLASSIC_PAT = `ghp_${"A1b2C3d4E5".repeat(4)}`;
export const FINE_GRAINED_PAT = `github_pat_${"Z9y8X7w6V5".repeat(4)}`;
export const BASE_SHA = "b".repeat(40);

// ---------------------------------------------------------------------------
// In-memory Supabase fake (owner filtering via explicit `.eq("user_id", …)`)
// ---------------------------------------------------------------------------

type Row = Record<string, unknown>;
type DbError = { code: string; message: string };

export class FakeDb {
  readonly tables: { user_connectors: Row[]; connector_edit_proposals: Row[] } & Record<string, Row[]> = {
    user_connectors: [],
    connector_edit_proposals: [],
  };
  readonly accessed: string[] = [];
  readonly failures = new Map<string, DbError>();
  /** Optional per-query interceptor (return a result to short-circuit the query). */
  beforeExec:
    | ((query: { table: string; op: string; payload: Row | null }) => { data: Row[] | null; error: DbError | null } | null)
    | null = null;
  nowMs = Date.parse("2026-12-16T00:00:00.000Z");

  client(): SupabaseClient<Database> {
    return {
      from: (table: string) => {
        this.accessed.push(table);
        return new FakeQuery(this, table);
      },
    } as unknown as SupabaseClient<Database>;
  }

  stamp(): string {
    this.nowMs += 1_000;
    return new Date(this.nowMs).toISOString();
  }
}

class FakeQuery {
  private op: "select" | "insert" | "update" | "upsert" | "delete" = "select";
  private readonly filters: ((row: Row) => boolean)[] = [];
  private payload: Row | null = null;
  private maxRows: number | null = null;
  private sort: { readonly column: string; readonly ascending: boolean } | null = null;

  constructor(
    private readonly db: FakeDb,
    private readonly table: string,
  ) {}

  select() {
    return this;
  }
  eq(column: string, value: unknown) {
    this.filters.push((row) => row[column] === value);
    return this;
  }
  lt(column: string, value: string) {
    this.filters.push((row) => Date.parse(String(row[column])) < Date.parse(value));
    return this;
  }
  in(column: string, values: unknown[]) {
    this.filters.push((row) => values.includes(row[column]));
    return this;
  }
  gte(column: string, value: string) {
    this.filters.push((row) => Date.parse(String(row[column])) >= Date.parse(value));
    return this;
  }
  order(column: string, options?: { readonly ascending?: boolean }) {
    this.sort = { column, ascending: options?.ascending ?? true };
    return this;
  }
  limit(count: number) {
    this.maxRows = count;
    return this;
  }
  insert(payload: Row) {
    this.op = "insert";
    this.payload = payload;
    return this;
  }
  upsert(payload: Row) {
    this.op = "upsert";
    this.payload = payload;
    return this;
  }
  update(payload: Row) {
    this.op = "update";
    this.payload = payload;
    return this;
  }
  delete() {
    this.op = "delete";
    return this;
  }

  private exec(): { data: Row[] | null; error: DbError | null } {
    const failure = this.db.failures.get(this.table);
    if (failure) return { data: null, error: failure };
    const hook = this.db.beforeExec;
    if (hook) {
      const injected = hook({ table: this.table, op: this.op, payload: this.payload });
      if (injected) return injected;
    }
    const rows = this.db.tables[this.table] ?? (this.db.tables[this.table] = []);
    const matches = rows.filter((row) => this.filters.every((f) => f(row)));

    switch (this.op) {
      case "select": {
        const { sort } = this;
        if (sort) {
          const direction = sort.ascending ? 1 : -1;
          matches.sort(
            (a, b) => String(a[sort.column]).localeCompare(String(b[sort.column])) * direction,
          );
        }
        const limited = this.maxRows === null ? matches : matches.slice(0, this.maxRows);
        return { data: limited.map((r) => structuredClone(r)), error: null };
      }
      case "insert": {
        const now = this.db.stamp();
        const row: Row = {
          id: randomUUID(),
          status: "pending",
          description: "",
          created_at: now,
          updated_at: now,
          pr_number: null,
          pr_url: null,
          commit_sha: null,
          ...structuredClone(this.payload!),
        };
        rows.push(row);
        return { data: [structuredClone(row)], error: null };
      }
      case "upsert": {
        const p = this.payload!;
        const existing = rows.find((r) => r.user_id === p.user_id && r.provider === p.provider);
        const now = this.db.stamp();
        if (existing) {
          Object.assign(existing, structuredClone(p), { updated_at: now });
          return { data: [structuredClone(existing)], error: null };
        }
        const row: Row = { id: randomUUID(), created_at: now, updated_at: now, ...structuredClone(p) };
        rows.push(row);
        return { data: [structuredClone(row)], error: null };
      }
      case "update": {
        const now = this.db.stamp();
        for (const row of matches) Object.assign(row, structuredClone(this.payload!), { updated_at: now });
        return { data: matches.map((r) => structuredClone(r)), error: null };
      }
      case "delete": {
        this.db.tables[this.table] = rows.filter((r) => !matches.includes(r));
        return { data: matches.map((r) => structuredClone(r)), error: null };
      }
    }
  }

  maybeSingle() {
    const { data, error } = this.exec();
    return Promise.resolve({ data: data?.[0] ?? null, error });
  }
  single() {
    const { data, error } = this.exec();
    if (error) return Promise.resolve({ data: null, error });
    if (!data || data.length !== 1) {
      return Promise.resolve({ data: null, error: { code: "PGRST116", message: "not single" } });
    }
    return Promise.resolve({ data: data[0], error: null });
  }
  then<T>(resolve: (r: { data: Row[] | null; error: DbError | null }) => T, reject?: (e: unknown) => T) {
    return Promise.resolve(this.exec()).then(resolve, reject);
  }
}

// ---------------------------------------------------------------------------
// Stateful fake GitHub REST API
// ---------------------------------------------------------------------------

interface FakeCommit {
  readonly sha: string;
  readonly message: string;
  readonly parents: readonly string[];
  readonly tree: string;
}

interface FakePull {
  readonly number: number;
  readonly head: string;
  readonly base: string;
  readonly html_url: string;
}

interface FakeRequestBody {
  readonly ref: string;
  readonly sha: string;
  readonly message: string;
  readonly parents: readonly string[];
  readonly tree: string;
  readonly head: string;
  readonly base: string;
}

const jsonResponse = (status: number, body: unknown, headers?: Record<string, string>) =>
  new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });

export class FakeGitHub {
  owner = "octo";
  repo = "demo";
  login = "octo-user";
  scopesHeader: string | null = "repo, read:user";
  rejectAuth = false;
  readonly branches = new Map<string, string>([["main", BASE_SHA]]);
  readonly files = new Map<string, string>([
    ["README.md", "# Demo\n"],
    ["src/app.ts", "export const a = 1;\nexport const b = 2;\n"],
  ]);
  readonly commits = new Map<string, FakeCommit>([
    [BASE_SHA, { sha: BASE_SHA, message: "base", parents: [], tree: "t".repeat(40) }],
  ]);
  readonly pulls: FakePull[] = [];
  readonly calls: { method: string; path: string; url: URL; body: unknown; auth: string | null }[] = [];
  /** Drop the HTTP response (after applying the side effect) for the next matching call. */
  dropResponseFor: string | null = null;
  repos: { owner: string; name: string; default_branch: string; push?: boolean }[] = [];
  private seq = 0;

  get fetchImpl(): typeof fetch {
    return (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      const method = (init?.method ?? "GET").toUpperCase();
      const headers = new Headers(init?.headers);
      const body = (typeof init?.body === "string" ? JSON.parse(init.body) : {}) as FakeRequestBody;
      const path = decodeURIComponent(url.pathname);
      this.calls.push({ method, path, url, body, auth: headers.get("authorization") });
      const response = this.route(method, path, url, body);
      const key = `${method} ${path}`;
      if (this.dropResponseFor && key.startsWith(this.dropResponseFor)) {
        this.dropResponseFor = null;
        throw new TypeError("socket hang up");
      }
      return response;
    }) as typeof fetch;
  }

  writeCalls() {
    return this.calls.filter((c) => c.method !== "GET");
  }

  private nextSha(): string {
    this.seq += 1;
    return createHash("sha1").update(`commit-${this.seq}`).digest("hex");
  }

  private route(method: string, path: string, url: URL, body: FakeRequestBody): Response {
    if (this.rejectAuth) return jsonResponse(401, { message: "Bad credentials" });
    if (method === "GET" && path === "/user") {
      return jsonResponse(
        200,
        { login: this.login, avatar_url: "https://avatars.example/u.png" },
        this.scopesHeader === null ? {} : { "x-oauth-scopes": this.scopesHeader },
      );
    }
    if (method === "GET" && path === "/user/repos") {
      const perPage = Number(url.searchParams.get("per_page") ?? 30);
      return jsonResponse(
        200,
        this.repos.slice(0, perPage).map((r, i) => ({
          id: i + 1,
          name: r.name,
          full_name: `${r.owner}/${r.name}`,
          owner: { login: r.owner },
          default_branch: r.default_branch,
          private: false,
          description: null,
          html_url: `https://github.com/${r.owner}/${r.name}`,
          updated_at: "2026-12-01T00:00:00Z",
          permissions: { pull: true, push: r.push ?? true },
        })),
      );
    }
    if (method === "GET" && path === "/search/code") {
      return jsonResponse(200, {
        total_count: 1,
        incomplete_results: false,
        items: [
          {
            path: "src/app.ts",
            sha: "c".repeat(40),
            repository: { full_name: `${this.owner}/${this.repo}` },
            text_matches: [{ fragment: "export const a = 1;" }],
          },
          {
            path: "leak.ts",
            sha: "d".repeat(40),
            repository: { full_name: "evil/other" },
            text_matches: [{ fragment: "secret" }],
          },
        ],
      });
    }

    const prefix = `/repos/${this.owner}/${this.repo}`;
    if (!path.startsWith(`${prefix}/`) && path !== prefix) {
      return jsonResponse(404, { message: "Not Found" });
    }
    const rest = path.slice(prefix.length);

    if (method === "GET" && rest === "") {
      return jsonResponse(200, {
        id: 99,
        name: this.repo,
        full_name: `${this.owner}/${this.repo}`,
        owner: { login: this.owner },
        default_branch: "main",
        private: true,
        permissions: { pull: true, push: true },
      });
    }
    if (method === "GET" && rest === "/branches") {
      return jsonResponse(
        200,
        Array.from(this.branches, ([name, sha]) => ({ name, commit: { sha }, protected: name === "main" })),
      );
    }
    if (method === "GET" && rest.startsWith("/git/ref/heads/")) {
      const branch = rest.slice("/git/ref/heads/".length);
      const sha = this.branches.get(branch);
      return sha
        ? jsonResponse(200, { ref: `refs/heads/${branch}`, object: { sha, type: "commit" } })
        : jsonResponse(404, { message: "Not Found" });
    }
    if (method === "POST" && rest === "/git/refs") {
      const branch = String(body.ref).replace(/^refs\/heads\//, "");
      if (this.branches.has(branch)) return jsonResponse(422, { message: "Reference already exists" });
      this.branches.set(branch, body.sha);
      return jsonResponse(201, { ref: body.ref, object: { sha: body.sha } });
    }
    if (method === "PATCH" && rest.startsWith("/git/refs/heads/")) {
      const branch = rest.slice("/git/refs/heads/".length);
      const current = this.branches.get(branch);
      const commit = this.commits.get(body.sha);
      if (!current || !commit || !commit.parents.includes(current)) {
        return jsonResponse(422, { message: "Update is not a fast forward" });
      }
      this.branches.set(branch, body.sha);
      return jsonResponse(200, { object: { sha: body.sha } });
    }
    if (method === "GET" && rest.startsWith("/git/commits/")) {
      const commit = this.commits.get(rest.slice("/git/commits/".length));
      return commit
        ? jsonResponse(200, {
            sha: commit.sha,
            message: commit.message,
            tree: { sha: commit.tree },
            parents: commit.parents.map((sha) => ({ sha })),
          })
        : jsonResponse(404, { message: "Not Found" });
    }
    if (method === "POST" && rest === "/git/trees") {
      return jsonResponse(201, { sha: this.nextSha() });
    }
    if (method === "POST" && rest === "/git/commits") {
      const sha = this.nextSha();
      this.commits.set(sha, { sha, message: body.message, parents: body.parents, tree: body.tree });
      return jsonResponse(201, { sha });
    }
    if (method === "GET" && rest === "/pulls") {
      const head = url.searchParams.get("head")?.split(":")[1];
      return jsonResponse(
        200,
        this.pulls
          .filter((p) => p.head === head)
          .map((p) => ({ number: p.number, html_url: p.html_url, head: { ref: p.head }, base: { ref: p.base } })),
      );
    }
    if (method === "POST" && rest === "/pulls") {
      if (this.pulls.some((p) => p.head === body.head)) {
        return jsonResponse(422, { message: "A pull request already exists" });
      }
      const number = this.pulls.length + 1;
      const pull = {
        number,
        head: body.head,
        base: body.base,
        html_url: `https://github.com/${this.owner}/${this.repo}/pull/${number}`,
      };
      this.pulls.push(pull);
      return jsonResponse(201, pull);
    }
    if (method === "GET" && rest.startsWith("/contents/")) {
      const filePath = rest.slice("/contents/".length);
      const content = this.files.get(filePath);
      if (content === undefined) return jsonResponse(404, { message: "Not Found" });
      const bytes = Buffer.from(content, "utf8");
      return jsonResponse(200, {
        type: "file",
        encoding: "base64",
        size: bytes.byteLength,
        path: filePath,
        sha: createHash("sha1").update(content).digest("hex"),
        content: bytes.toString("base64"),
      });
    }
    if (method === "GET" && rest.startsWith("/git/trees/")) {
      return jsonResponse(200, {
        sha: "e".repeat(40),
        truncated: false,
        tree: Array.from(this.files, ([p, c]) => ({ path: p, type: "blob", mode: "100644", sha: "f".repeat(40), size: c.length })),
      });
    }
    return jsonResponse(404, { message: "Not Found" });
  }
}
