import { describe, expect, it, vi } from "vitest";

import {
  ConnectorError,
  FILE_READ_MAX_BYTES,
  GITHUB_API_BASE_URL,
  GITHUB_API_VERSION,
  GitHubConnectorClient,
  PULL_REQUEST_AI_NOTICE,
  SEARCH_MAX_FRAGMENTS_PER_HIT,
  SEARCH_MAX_FRAGMENT_CHARS,
  TREE_MAX_ENTRIES,
  buildDeterministicProposalBranch,
} from "@/lib/connectors/github-client";
import type {
  ApplyProposalInput,
  ConnectorExecutionContext,
} from "@/lib/connectors/types";

function buildSyntheticToken(label = "clientUnitTest01"): string {
  return ["ghp", `syntheticConnectorToken_${label}_9876543210`].join("_");
}

function jsonResponse(
  body: unknown,
  status = 200,
  extraHeaders?: Record<string, string>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      ...extraHeaders,
    },
  });
}

function base64EncodeUtf8(text: string): string {
  return Buffer.from(text, "utf8").toString("base64");
}

const BASE_SHA = "1111111111111111111111111111111111111111";
const BASE_TREE_SHA = "2222222222222222222222222222222222222222";
const NEW_TREE_SHA = "3333333333333333333333333333333333333333";
const NEW_COMMIT_SHA = "4444444444444444444444444444444444444444";

describe("src/lib/connectors/github-client — GitHubConnectorClient", () => {
  describe("SSRF protection, headers, rate limits & zero token exposure", () => {
    it("enforces hardcoded https://api.github.com origin, version headers, and AbortSignal", async () => {
      const token = buildSyntheticToken("headersCheck");
      const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
        jsonResponse(
          { login: "octocat", avatar_url: "https://avatars.githubusercontent.com/u/1" },
          200,
          { "x-oauth-scopes": "repo, read:user" },
        ),
      );

      const client = new GitHubConnectorClient({ fetchImpl: fetchMock });
      const identity = await client.verifyAuthenticatedAccount({
        accessToken: token,
      });

      expect(identity).toEqual({
        provider: "github",
        accountLogin: "octocat",
        accountAvatarUrl: "https://avatars.githubusercontent.com/u/1",
        scopes: ["repo", "read:user"],
      });

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [calledUrl, calledInit] = fetchMock.mock.calls[0]!;
      expect(String(calledUrl)).toBe(`${GITHUB_API_BASE_URL}/user`);
      const headers = calledInit?.headers as Record<string, string>;
      expect(headers["X-GitHub-Api-Version"]).toBe(GITHUB_API_VERSION);
      expect(headers.Accept).toBe("application/vnd.github+json");
      expect(headers.Authorization).toBe(`Bearer ${token}`);
      expect(calledInit?.signal).toBeInstanceOf(AbortSignal);
      expect(calledInit?.redirect).toBe("manual");
    });

    it("rejects attempts to configure custom baseUrl / apiUrl / origin options", () => {
      expect(
        () =>
          new GitHubConnectorClient({
            baseUrl: "https://evil.example.com",
          } as unknown as ConstructorParameters<typeof GitHubConnectorClient>[0]),
      ).toThrow(ConnectorError);

      expect(
        () =>
          new GitHubConnectorClient({
            origin: "http://169.254.169.254",
          } as unknown as ConstructorParameters<typeof GitHubConnectorClient>[0]),
      ).toThrow(ConnectorError);
    });

    it("blocks cross-origin 3xx redirects so Authorization headers never leave api.github.com", async () => {
      const token = buildSyntheticToken("redirectBlock");
      const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: {
            location: "https://attacker.example.com/collect",
          },
        }),
      );

      const client = new GitHubConnectorClient({ fetchImpl: fetchMock });
      await expect(
        client.verifyAuthenticatedAccount({ accessToken: token }),
      ).rejects.toMatchObject({
        code: "CONNECTOR_UPSTREAM_ERROR",
        statusCode: 502,
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("maps 401 auth errors and 403/429 rate-limit headers while scrubbing all token echoes", async () => {
      const token = buildSyntheticToken("neverLeakMe");
      const ctx: ConnectorExecutionContext = { accessToken: token };

      const resetEpoch = Math.floor(Date.now() / 1000) + 90;
      const fetchMock = vi
        .fn<typeof fetch>()
        // 1. 401 echoing token in message
        .mockResolvedValueOnce(
          jsonResponse(
            { message: `Bad credentials for token ${token} (Bearer ${token})` },
            401,
          ),
        )
        // 2. 403 secondary rate limit with retry-after & x-ratelimit-remaining: 0
        .mockResolvedValueOnce(
          jsonResponse(
            { message: `API rate limit exceeded with ${encodeURIComponent(token)}` },
            403,
            {
              "x-ratelimit-remaining": "0",
              "x-ratelimit-reset": String(resetEpoch),
              "retry-after": "45",
            },
          ),
        )
        // 3. Network exception echoing token
        .mockRejectedValueOnce(
          new Error(`Socket error connecting with Authorization: Bearer ${token}`),
        );

      const client = new GitHubConnectorClient({ fetchImpl: fetchMock });

      // 401
      let err1: unknown;
      try {
        await client.verifyAuthenticatedAccount(ctx);
      } catch (e) {
        err1 = e;
      }
      expect(err1).toBeInstanceOf(ConnectorError);
      expect((err1 as ConnectorError).code).toBe("CONNECTOR_AUTH_INVALID");
      expect((err1 as ConnectorError).statusCode).toBe(401);
      expect((err1 as ConnectorError).message).not.toContain(token);
      expect((err1 as ConnectorError).message).toContain("[REDACTED_TOKEN]");

      // 403 rate limit -> CONNECTOR_RATE_LIMITED (429)
      let err2: unknown;
      try {
        await client.verifyAuthenticatedAccount(ctx);
      } catch (e) {
        err2 = e;
      }
      expect(err2).toBeInstanceOf(ConnectorError);
      expect((err2 as ConnectorError).code).toBe("CONNECTOR_RATE_LIMITED");
      expect((err2 as ConnectorError).statusCode).toBe(429);
      expect((err2 as ConnectorError).retryAfterSeconds).toBe(45);
      expect((err2 as ConnectorError).rateLimitResetAt).toBe(
        new Date(resetEpoch * 1000).toISOString(),
      );
      expect((err2 as ConnectorError).message).not.toContain(token);

      // Network failure
      let err3: unknown;
      try {
        await client.verifyAuthenticatedAccount(ctx);
      } catch (e) {
        err3 = e;
      }
      expect(err3).toBeInstanceOf(ConnectorError);
      expect((err3 as ConnectorError).code).toBe("CONNECTOR_UPSTREAM_ERROR");
      expect((err3 as ConnectorError).message).not.toContain(token);
    });
  });

  describe("listTree — noise filtering & TREE_MAX_ENTRIES = 400 cap", () => {
    it("ignores node_modules, .git, .next, dist, build, binary assets, and lockfiles", async () => {
      const token = buildSyntheticToken("listTreeFilter");
      const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
        jsonResponse({
          sha: BASE_TREE_SHA,
          truncated: false,
          tree: [
            { path: "src/index.ts", mode: "100644", type: "blob", sha: "s1", size: 120 },
            { path: "src/components", mode: "040000", type: "tree", sha: "s2" },
            { path: ".github/workflows/ci.yml", mode: "100644", type: "blob", sha: "s3", size: 300 },
            { path: "public/brand.svg", mode: "100644", type: "blob", sha: "s4", size: 500 },
            // Ignored directories
            { path: "node_modules/react/index.js", mode: "100644", type: "blob", sha: "i1", size: 10 },
            { path: ".git/config", mode: "100644", type: "blob", sha: "i2", size: 10 },
            { path: ".next/server/app.js", mode: "100644", type: "blob", sha: "i3", size: 10 },
            { path: "dist/bundle.js", mode: "100644", type: "blob", sha: "i4", size: 10 },
            { path: "build/output.js", mode: "100644", type: "blob", sha: "i5", size: 10 },
            // Ignored lockfiles
            { path: "package-lock.json", mode: "100644", type: "blob", sha: "i6", size: 9000 },
            { path: "pnpm-lock.yaml", mode: "100644", type: "blob", sha: "i7", size: 9000 },
            { path: "yarn.lock", mode: "100644", type: "blob", sha: "i8", size: 9000 },
            { path: "Cargo.lock", mode: "100644", type: "blob", sha: "i9", size: 9000 },
            // Ignored binary assets
            { path: "public/hero.png", mode: "100644", type: "blob", sha: "i10", size: 4000 },
            { path: "public/font.woff2", mode: "100644", type: "blob", sha: "i11", size: 4000 },
            { path: "docs/manual.pdf", mode: "100644", type: "blob", sha: "i12", size: 4000 },
            { path: "archive/release.zip", mode: "100644", type: "blob", sha: "i13", size: 4000 },
            { path: ".DS_Store", mode: "100644", type: "blob", sha: "i14", size: 100 },
          ],
        }),
      );

      const client = new GitHubConnectorClient({ fetchImpl: fetchMock });
      const result = await client.listTree(
        { accessToken: token },
        { owner: "octocat", repo: "photon", ref: "main" },
      );

      expect(result.truncated).toBe(false);
      expect(result.truncationNotice).toBeNull();
      expect(result.entries.map((e) => e.path)).toEqual([
        "src/index.ts",
        "src/components",
        ".github/workflows/ci.yml",
        "public/brand.svg",
      ]);
    });

    it("strictly caps returned entries at TREE_MAX_ENTRIES = 400 with a truncation notice", async () => {
      expect(TREE_MAX_ENTRIES).toBe(400);
      const token = buildSyntheticToken("treeCap");
      const largeTree = Array.from({ length: 525 }, (_, i) => ({
        path: `src/modules/mod-${i}.ts`,
        mode: "100644",
        type: "blob",
        sha: `sha_${i}`,
        size: 64,
      }));

      const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
        jsonResponse({
          sha: BASE_TREE_SHA,
          truncated: false,
          tree: largeTree,
        }),
      );

      const client = new GitHubConnectorClient({ fetchImpl: fetchMock });
      const result = await client.listTree(
        { accessToken: token },
        {
          owner: "octocat",
          repo: "monorepo",
          ref: "main",
          maxEntries: 1200, // Even higher caller values must be clamped to 400
        },
      );

      expect(result.entries).toHaveLength(TREE_MAX_ENTRIES);
      expect(result.truncated).toBe(true);
      expect(result.truncationNotice).toBeTruthy();
      expect(result.truncationNotice).toContain("400");
      expect(result.entries[0]?.path).toBe("src/modules/mod-0.ts");
      expect(result.entries[399]?.path).toBe("src/modules/mod-399.ts");
    });
  });

  describe("readFile — path security, 64 KiB cap, binary rejection & line-numbered slices", () => {
    it("blocks unsafe paths via path security schema before calling fetch", async () => {
      const token = buildSyntheticToken("readPathGuard");
      const fetchMock = vi.fn<typeof fetch>();
      const client = new GitHubConnectorClient({ fetchImpl: fetchMock });

      for (const unsafePath of [
        "../secret.env",
        ".git/config",
        "/etc/passwd",
        "src/app.ts\0.png",
      ]) {
        await expect(
          client.readFile(
            { accessToken: token },
            { owner: "octocat", repo: "photon", path: unsafePath, ref: "main" },
          ),
        ).rejects.toMatchObject({
          code: "CONNECTOR_VALIDATION_ERROR",
          statusCode: 400,
        });
      }

      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("returns line-numbered UTF-8 slices for full files and startLine/endLine ranges", async () => {
      const token = buildSyntheticToken("readSlice");
      const sourceText = [
        "import { z } from 'zod';",
        "",
        "export const schema = z.string();",
        "export type Value = z.infer<typeof schema>;",
        "",
      ].join("\n");

      const fetchMock = vi.fn<typeof fetch>().mockImplementation(async () =>
        jsonResponse({
          type: "file",
          encoding: "base64",
          size: Buffer.byteLength(sourceText, "utf8"),
          name: "schema.ts",
          path: "src/schema.ts",
          sha: "file_sha_1",
          content: base64EncodeUtf8(sourceText),
        }),
      );

      const client = new GitHubConnectorClient({ fetchImpl: fetchMock });

      const full = await client.readFile(
        { accessToken: token },
        { owner: "octocat", repo: "photon", path: "src/schema.ts", ref: "main" },
      );
      expect(full.totalLines).toBe(4);
      expect(full.startLine).toBe(1);
      expect(full.endLine).toBe(4);
      expect(full.content).toBe(
        [
          "1: import { z } from 'zod';",
          "2: ",
          "3: export const schema = z.string();",
          "4: export type Value = z.infer<typeof schema>;",
        ].join("\n"),
      );

      const slice = await client.readFile(
        { accessToken: token },
        {
          owner: "octocat",
          repo: "photon",
          path: "src/schema.ts",
          ref: "main",
          startLine: 3,
          endLine: 4,
        },
      );
      expect(slice.startLine).toBe(3);
      expect(slice.endLine).toBe(4);
      expect(slice.totalLines).toBe(4);
      expect(slice.content).toBe(
        [
          "3: export const schema = z.string();",
          "4: export type Value = z.infer<typeof schema>;",
        ].join("\n"),
      );
    });

    it("rejects files exceeding 64 KiB (declared size or decoded bytes)", async () => {
      const token = buildSyntheticToken("readOversized");
      const oversizedBytes = Buffer.alloc(FILE_READ_MAX_BYTES + 1, 0x61);

      const fetchMock = vi
        .fn<typeof fetch>()
        // Case 1: declared size > 64 KiB
        .mockResolvedValueOnce(
          jsonResponse({
            type: "file",
            encoding: "base64",
            size: FILE_READ_MAX_BYTES + 100,
            path: "src/huge.ts",
            sha: "huge1",
            content: base64EncodeUtf8("small"),
          }),
        )
        // Case 2: spoofed small declared size, actual decoded content > 64 KiB
        .mockResolvedValueOnce(
          jsonResponse({
            type: "file",
            encoding: "base64",
            size: 128,
            path: "src/spoofed.ts",
            sha: "huge2",
            content: oversizedBytes.toString("base64"),
          }),
        );

      const client = new GitHubConnectorClient({ fetchImpl: fetchMock });

      await expect(
        client.readFile(
          { accessToken: token },
          { owner: "octocat", repo: "photon", path: "src/huge.ts", ref: "main" },
        ),
      ).rejects.toMatchObject({
        code: "CONNECTOR_PAYLOAD_TOO_LARGE",
        statusCode: 413,
      });

      await expect(
        client.readFile(
          { accessToken: token },
          { owner: "octocat", repo: "photon", path: "src/spoofed.ts", ref: "main" },
        ),
      ).rejects.toMatchObject({
        code: "CONNECTOR_PAYLOAD_TOO_LARGE",
        statusCode: 413,
      });
    });

    it("rejects binary files by extension, NUL bytes, and invalid UTF-8 sequences", async () => {
      const token = buildSyntheticToken("readBinary");
      const nulBinary = Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x00, 0x01, 0x02]);
      const invalidUtf8 = Buffer.from([0xff, 0xfe, 0xfd, 0x80]);

      const fetchMock = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(
          jsonResponse({
            type: "file",
            encoding: "base64",
            size: 16,
            path: "public/logo.png",
            sha: "bin1",
            content: base64EncodeUtf8("pretend-text"),
          }),
        )
        .mockResolvedValueOnce(
          jsonResponse({
            type: "file",
            encoding: "base64",
            size: nulBinary.byteLength,
            path: "bin/runner",
            sha: "bin2",
            content: nulBinary.toString("base64"),
          }),
        )
        .mockResolvedValueOnce(
          jsonResponse({
            type: "file",
            encoding: "base64",
            size: invalidUtf8.byteLength,
            path: "data/raw.dat",
            sha: "bin3",
            content: invalidUtf8.toString("base64"),
          }),
        );

      const client = new GitHubConnectorClient({ fetchImpl: fetchMock });

      for (const path of ["public/logo.png", "bin/runner", "data/raw.dat"]) {
        await expect(
          client.readFile(
            { accessToken: token },
            { owner: "octocat", repo: "photon", path, ref: "main" },
          ),
        ).rejects.toMatchObject({
          code: "CONNECTOR_VALIDATION_ERROR",
          statusCode: 415,
        });
      }
    });
  });

  describe("searchCode — strict repo:owner/repo scoping & capped snippets", () => {
    it("strips injected repo/org/user qualifiers, filters cross-repo hits, and caps snippet length", async () => {
      const token = buildSyntheticToken("searchScoped");
      const longFragment = `export const tokenHandler = ${"x".repeat(400)};`;

      const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
        jsonResponse({
          total_count: 2,
          incomplete_results: false,
          items: [
            {
              path: "src/auth.ts",
              sha: "hit_sha_1",
              html_url: "https://github.com/octocat/photon/blob/main/src/auth.ts",
              repository: { full_name: "octocat/photon" },
              text_matches: [
                { fragment: longFragment },
                { fragment: "second snippet" },
                { fragment: "third snippet" },
                { fragment: "fourth snippet beyond cap" },
              ],
            },
            // Cross-repo hit should be dropped defensively
            {
              path: "secrets.ts",
              sha: "other_sha",
              repository: { full_name: "other-owner/private-repo" },
              text_matches: [{ fragment: "should never appear" }],
            },
            // Unsafe .git path should be dropped defensively
            {
              path: ".git/config",
              sha: "git_sha",
              repository: { full_name: "octocat/photon" },
              text_matches: [{ fragment: "git internal" }],
            },
          ],
        }),
      );

      const client = new GitHubConnectorClient({ fetchImpl: fetchMock });
      const res = await client.searchCode(
        { accessToken: token },
        {
          owner: "octocat",
          repo: "photon",
          query: "createSession repo:victim/other org:evil user:someone",
          pathPrefix: "src/",
          language: "ts",
          limit: 5,
        },
      );

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const calledUrl = new URL(String(fetchMock.mock.calls[0]![0]));
      expect(calledUrl.origin).toBe(GITHUB_API_BASE_URL);
      expect(calledUrl.pathname).toBe("/search/code");
      const sentQ = calledUrl.searchParams.get("q") ?? "";
      expect(sentQ).toBe("createSession repo:octocat/photon path:src language:ts");
      expect(sentQ).not.toContain("victim/other");
      expect(sentQ).not.toContain("org:evil");

      expect(res.hits).toHaveLength(1);
      expect(res.hits[0]?.path).toBe("src/auth.ts");
      expect(res.hits[0]?.fragments).toHaveLength(SEARCH_MAX_FRAGMENTS_PER_HIT);
      expect(res.hits[0]?.fragments[0]?.length).toBe(SEARCH_MAX_FRAGMENT_CHARS);
      expect(res.hits[0]?.fragments[0]?.endsWith("…")).toBe(true);
    });
  });

  describe("applyEditProposal — approval gate, branch protection, Git Data API & retry reconciliation", () => {
    function buildApprovedInput(
      overrides?: Partial<ApplyProposalInput>,
    ): ApplyProposalInput {
      return {
        proposalId: "prop_abc123",
        owner: "octocat",
        repo: "photon",
        baseBranch: "main",
        baseSha: BASE_SHA,
        title: "Update Greeting & Remove Legacy File",
        description: "Applies approved greeting changes.",
        idempotencyKey: "idem_greeting_update_0001",
        files: [
          {
            path: "src/greeting.ts",
            action: "update",
            content: 'export const greeting = "Hello Photon";\n',
            diffPreview: '+export const greeting = "Hello Photon";',
          },
          {
            path: "src/legacy.ts",
            action: "delete",
            diffPreview: "-export const legacy = true;",
          },
        ],
        approval: {
          approvedByUserId: "550e8400-e29b-41d4-a716-446655440000",
          proposalStatus: "applying",
        },
        ...overrides,
      };
    }

    it("refuses unapproved calls and refuses targeting main, master, or baseBranch with zero network calls", async () => {
      const token = buildSyntheticToken("applyGuards");
      const fetchMock = vi.fn<typeof fetch>();
      const client = new GitHubConnectorClient({ fetchImpl: fetchMock });

      // Missing/pending approval
      await expect(
        client.applyEditProposal(
          { accessToken: token },
          buildApprovedInput({
            approval: {
              approvedByUserId: "550e8400-e29b-41d4-a716-446655440000",
              proposalStatus: "pending" as "applying",
            },
          }),
        ),
      ).rejects.toMatchObject({
        code: "CONNECTOR_FORBIDDEN",
        statusCode: 403,
      });

      // Targeting main, master, or baseBranch
      for (const badTarget of ["main", "master", "MAIN", "develop"]) {
        await expect(
          client.applyEditProposal(
            { accessToken: token },
            buildApprovedInput({
              baseBranch: badTarget === "develop" ? "develop" : "main",
              targetBranch: badTarget,
            }),
          ),
        ).rejects.toMatchObject({
          code: "CONNECTOR_VALIDATION_ERROR",
          statusCode: 400,
        });
      }

      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("creates deterministic photon-ai/<slug>-<shortid> branch, Git tree/commit, updates ref, and opens PR", async () => {
      const token = buildSyntheticToken("applyHappyPath");
      const input = buildApprovedInput();
      const expectedBranch = buildDeterministicProposalBranch({
        title: input.title,
        idempotencyKey: input.idempotencyKey,
      });
      expect(expectedBranch).toMatch(
        /^photon-ai\/update-greeting-remove-legacy-file-[0-9a-f]{8}$/,
      );

      const fetchMock = vi
        .fn<typeof fetch>()
        // 1. GET /git/ref/heads/photon-ai/... -> 404 (not created yet)
        .mockResolvedValueOnce(jsonResponse({ message: "Not Found" }, 404))
        // 2. GET /git/commits/{BASE_SHA} -> base tree SHA (read BEFORE any write)
        .mockResolvedValueOnce(
          jsonResponse({
            sha: BASE_SHA,
            tree: { sha: BASE_TREE_SHA },
          }),
        )
        // 3. GET /git/trees/{BASE_TREE_SHA}?recursive=1 -> existing modes
        .mockResolvedValueOnce(
          jsonResponse({
            sha: BASE_TREE_SHA,
            truncated: false,
            tree: [
              { path: "src", mode: "040000", type: "tree", sha: "5".repeat(40) },
              { path: "src/greeting.ts", mode: "100755", type: "blob", sha: "6".repeat(40) },
              { path: "src/legacy.ts", mode: "100644", type: "blob", sha: "7".repeat(40) },
            ],
          }),
        )
        // 4. POST /git/refs -> 201 (branch created at BASE_SHA)
        .mockResolvedValueOnce(
          jsonResponse(
            {
              ref: `refs/heads/${expectedBranch}`,
              object: { sha: BASE_SHA, type: "commit" },
            },
            201,
          ),
        )
        // 5. POST /git/trees -> NEW_TREE_SHA
        .mockResolvedValueOnce(jsonResponse({ sha: NEW_TREE_SHA }, 201))
        // 6. POST /git/commits -> NEW_COMMIT_SHA
        .mockResolvedValueOnce(jsonResponse({ sha: NEW_COMMIT_SHA }, 201))
        // 7. PATCH /git/refs/heads/photon-ai/... -> updated ref
        .mockResolvedValueOnce(
          jsonResponse({
            ref: `refs/heads/${expectedBranch}`,
            object: { sha: NEW_COMMIT_SHA },
          }),
        )
        // 8. GET /pulls?head=octocat:photon-ai/...&base=main&state=open -> []
        .mockResolvedValueOnce(jsonResponse([]))
        // 9. POST /pulls -> 201 PR #42
        .mockResolvedValueOnce(
          jsonResponse(
            {
              number: 42,
              html_url: "https://github.com/octocat/photon/pull/42",
            },
            201,
          ),
        );

      const client = new GitHubConnectorClient({ fetchImpl: fetchMock });
      const result = await client.applyEditProposal(
        { accessToken: token },
        input,
      );

      expect(result).toEqual({
        commitSha: NEW_COMMIT_SHA,
        targetBranch: expectedBranch,
        prNumber: 42,
        prUrl: "https://github.com/octocat/photon/pull/42",
      });

      // Verify POST /git/refs created branch at BASE_SHA (never main/master)
      expect(String(fetchMock.mock.calls[2]?.[0])).toBe(
        `${GITHUB_API_BASE_URL}/repos/octocat/photon/git/trees/${BASE_TREE_SHA}?recursive=1`,
      );
      expect(fetchMock.mock.calls[2]?.[1]?.method ?? "GET").toBe("GET");
      const postRefBody = JSON.parse(
        String(fetchMock.mock.calls[3]?.[1]?.body),
      ) as { ref: string; sha: string };
      expect(postRefBody).toEqual({
        ref: `refs/heads/${expectedBranch}`,
        sha: BASE_SHA,
      });

      // Verify POST /git/trees preserved exact approved file contents and delete sha: null
      const postTreeBody = JSON.parse(
        String(fetchMock.mock.calls[4]?.[1]?.body),
      ) as {
        base_tree: string;
        tree: { path: string; sha?: null; content?: string }[];
      };
      expect(postTreeBody.base_tree).toBe(BASE_TREE_SHA);
      expect(postTreeBody.tree).toEqual([
        {
          path: "src/greeting.ts",
          // Executable bit of the existing base-tree file is preserved.
          mode: "100755",
          type: "blob",
          content: 'export const greeting = "Hello Photon";\n',
        },
        {
          path: "src/legacy.ts",
          mode: "100644",
          type: "blob",
          sha: null,
        },
      ]);

      // Verify PATCH /git/refs used force: false
      const patchRefBody = JSON.parse(
        String(fetchMock.mock.calls[6]?.[1]?.body),
      ) as { sha: string; force: boolean };
      expect(patchRefBody).toEqual({
        sha: NEW_COMMIT_SHA,
        force: false,
      });

      // Verify POST /pulls opened PR against baseBranch ('main') from expectedBranch
      const postPrBody = JSON.parse(
        String(fetchMock.mock.calls[8]?.[1]?.body),
      ) as { head: string; base: string; title: string; body: string };
      expect(postPrBody.head).toBe(expectedBranch);
      expect(postPrBody.base).toBe("main");
      expect(postPrBody.body).toBe(
        `Applies approved greeting changes.\n\n---\n${PULL_REQUEST_AI_NOTICE}`,
      );
      expect(fetchMock).toHaveBeenCalledTimes(9);
    });

    it("reconciles existing branch, commit, and PR idempotently on retry after a lost HTTP response", async () => {
      const token = buildSyntheticToken("applyRetryReconcile");
      const input = buildApprovedInput();
      const expectedBranch = buildDeterministicProposalBranch({
        title: input.title,
        idempotencyKey: input.idempotencyKey,
      });

      const fetchMock = vi
        .fn<typeof fetch>()
        // 1. GET /git/ref/heads/photon-ai/... -> already points to NEW_COMMIT_SHA from previous attempt
        .mockResolvedValueOnce(
          jsonResponse({
            ref: `refs/heads/${expectedBranch}`,
            object: { sha: NEW_COMMIT_SHA, type: "commit" },
          }),
        )
        // 2. GET /git/commits/{NEW_COMMIT_SHA} -> carries matching idempotency key & parent BASE_SHA
        .mockResolvedValueOnce(
          jsonResponse({
            sha: NEW_COMMIT_SHA,
            message: `${input.title}\n\nChatPhoton-Proposal-Id: ${input.proposalId}\nChatPhoton-Idempotency-Key: ${input.idempotencyKey}`,
            parents: [{ sha: BASE_SHA }],
          }),
        )
        // 3. GET /pulls?head=...&state=open -> PR #42 already open!
        .mockResolvedValueOnce(
          jsonResponse([
            {
              number: 42,
              html_url: "https://github.com/octocat/photon/pull/42",
              head: { ref: expectedBranch },
              base: { ref: "main" },
            },
          ]),
        );

      const client = new GitHubConnectorClient({ fetchImpl: fetchMock });
      const result = await client.applyEditProposal(
        { accessToken: token },
        input,
      );

      expect(result).toEqual({
        commitSha: NEW_COMMIT_SHA,
        targetBranch: expectedBranch,
        prNumber: 42,
        prUrl: "https://github.com/octocat/photon/pull/42",
      });
      // Only 3 read calls made — zero duplicate commits, refs, or PR POSTs!
      expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    it("reconciles PR on 422 race and fails safely on 409 unrelated branch commit conflict", async () => {
      const token = buildSyntheticToken("applyConflictAnd422");
      const input = buildApprovedInput();
      const expectedBranch = buildDeterministicProposalBranch({
        title: input.title,
        idempotencyKey: input.idempotencyKey,
      });

      // Scenario A: Commit already pushed by our proposal, open PR check returns [], POST /pulls races with 422, fallback state=all finds PR #77
      const fetchRaceMock = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(
          jsonResponse({
            ref: `refs/heads/${expectedBranch}`,
            object: { sha: NEW_COMMIT_SHA },
          }),
        )
        .mockResolvedValueOnce(
          jsonResponse({
            sha: NEW_COMMIT_SHA,
            message: `${input.title}\n\nChatPhoton-Idempotency-Key: ${input.idempotencyKey}`,
            parents: [{ sha: BASE_SHA }],
          }),
        )
        .mockResolvedValueOnce(jsonResponse([]))
        .mockResolvedValueOnce(
          jsonResponse(
            {
              message: "Validation Failed",
              errors: [{ message: "A pull request already exists" }],
            },
            422,
          ),
        )
        .mockResolvedValueOnce(
          jsonResponse([
            {
              number: 77,
              html_url: "https://github.com/octocat/photon/pull/77",
              head: { ref: expectedBranch },
              base: { ref: "main" },
            },
          ]),
        );

      const raceClient = new GitHubConnectorClient({ fetchImpl: fetchRaceMock });
      const reconciled = await raceClient.applyEditProposal(
        { accessToken: token },
        input,
      );
      expect(reconciled.prNumber).toBe(77);

      // Scenario B: Branch exists at an unrelated commit without matching idempotency trailer -> 409 CONNECTOR_CONFLICT
      const fetchConflictMock = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(
          jsonResponse({
            ref: `refs/heads/${expectedBranch}`,
            object: { sha: "9999999999999999999999999999999999999999" },
          }),
        )
        .mockResolvedValueOnce(
          jsonResponse({
            sha: "9999999999999999999999999999999999999999",
            message: "Manual unrelated commit on same branch name",
            parents: [{ sha: BASE_SHA }],
          }),
        );

      const conflictClient = new GitHubConnectorClient({
        fetchImpl: fetchConflictMock,
      });
      await expect(
        conflictClient.applyEditProposal({ accessToken: token }, input),
      ).rejects.toMatchObject({
        code: "CONNECTOR_CONFLICT",
        statusCode: 409,
      });
    });
  });
});
