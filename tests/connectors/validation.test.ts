import { describe, expect, it } from "vitest";

import {
  FILE_READ_MAX_BYTES,
  MAX_PROPOSAL_FILES,
  MAX_PROPOSAL_FILE_BYTES,
  MAX_PROPOSAL_TOTAL_BYTES,
  TREE_MAX_ENTRIES,
  applyEditProposalInputSchema,
  connectGitHubPatSchema,
  connectorContextSchema,
  githubBranchNameSchema,
  githubOwnerSchema,
  githubPatSchema,
  githubRepoFullNameSchema,
  githubRepoIdentifierSchema,
  githubRepoNameSchema,
  optionalConnectorContextSchema,
  proposalFileActionSchema,
  proposalFileChangeSchema,
  proposalFilesSchema,
  proposalPayloadSchema,
  proposalTargetBranchSchema,
  readFileInputSchema,
  repoFilePathSchema,
  utf8ByteLength,
} from "@/lib/connectors/validation";

function buildSyntheticPat(suffix = "validClassicToken123456"): string {
  return ["ghp", suffix].join("_");
}

function buildSyntheticFineGrainedPat(
  suffix = "validFineGrainedToken1234567890",
): string {
  return ["github", "pat", suffix].join("_");
}

const VALID_SHA = "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2";

describe("src/lib/connectors/validation — Zod schemas & security invariants", () => {
  describe("GitHub PAT input validation", () => {
    it("accepts valid classic and fine-grained PATs and trims outer whitespace", () => {
      const classic = buildSyntheticPat();
      const fine = buildSyntheticFineGrainedPat();

      expect(githubPatSchema.parse(`  ${classic}  `)).toBe(classic);
      expect(githubPatSchema.parse(fine)).toBe(fine);
      expect(connectGitHubPatSchema.safeParse({ token: classic }).success).toBe(
        true,
      );
    });

    it("rejects malformed, short, header-injection, or extra-key PAT payloads without echoing secrets", () => {
      const candidateSecret = "invalidSecretValue_shouldNotEcho12345";
      const result = githubPatSchema.safeParse(candidateSecret);
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(JSON.stringify(result.error.issues)).not.toContain(
          candidateSecret,
        );
      }

      for (const bad of [
        "",
        "   ",
        "ghp_short",
        `${buildSyntheticPat()}\r\nX-Injected: 1`,
        `${buildSyntheticPat()} extra`,
        `${buildSyntheticPat()}\0null`,
        `ghp_${"a".repeat(300)}`,
      ]) {
        expect(githubPatSchema.safeParse(bad).success).toBe(false);
      }

      // Reject smuggled user_id via .strict()
      expect(
        connectGitHubPatSchema.safeParse({
          token: buildSyntheticPat(),
          user_id: "00000000-0000-0000-0000-000000000000",
        }).success,
      ).toBe(false);
    });
  });

  describe("owner, repo, branch, and repo identifier validation", () => {
    it("accepts valid owners, repository names, branches, and repo identifiers", () => {
      expect(githubOwnerSchema.parse("octocat")).toBe("octocat");
      expect(githubOwnerSchema.parse("chat-photon-ai")).toBe("chat-photon-ai");
      expect(githubRepoNameSchema.parse("chatphoton.ai")).toBe("chatphoton.ai");
      expect(githubBranchNameSchema.parse("main")).toBe("main");
      expect(githubBranchNameSchema.parse("feat/github-connector")).toBe(
        "feat/github-connector",
      );

      expect(githubRepoFullNameSchema.parse("octocat/hello-world")).toBe(
        "octocat/hello-world",
      );
      expect(githubRepoIdentifierSchema.parse("octocat/hello-world")).toEqual({
        owner: "octocat",
        repo: "hello-world",
      });
      expect(
        githubRepoIdentifierSchema.parse({
          owner: "octocat",
          repo: "hello-world",
        }),
      ).toEqual({
        owner: "octocat",
        repo: "hello-world",
      });
    });

    it("rejects traversal, reserved segments, and malformed Git refs", () => {
      for (const badOwner of [
        "",
        "-leading",
        "trailing-",
        "a/b",
        "..",
        "owner?foo=1",
        "owner#frag",
      ]) {
        expect(githubOwnerSchema.safeParse(badOwner).success).toBe(false);
      }

      for (const badRepo of ["", ".", "..", ".git", ".GIT", "a..b", "a/b", "repo\0"]) {
        expect(githubRepoNameSchema.safeParse(badRepo).success).toBe(false);
      }

      for (const badBranch of [
        "",
        "/leading",
        "trailing/",
        ".hidden",
        "feat/.hidden",
        "feat/branch.lock",
        "feat..main",
        "feat//sub",
        "feat@{upstream}",
        "@",
        "feat~1",
        "feat^2",
        "feat:ref",
        "feat\\win",
        "feat branch",
        "feat\0null",
      ]) {
        expect(githubBranchNameSchema.safeParse(badBranch).success).toBe(false);
      }

      for (const badIdentifier of [
        "only-one-part",
        "a/b/c",
        "../repo",
        "owner/..",
        "owner/.git",
        "owner / repo",
      ]) {
        expect(githubRepoFullNameSchema.safeParse(badIdentifier).success).toBe(
          false,
        );
      }
    });
  });

  describe("file path security schema (repoFilePathSchema)", () => {
    it("accepts clean repository-relative paths including .github and .gitignore", () => {
      for (const validPath of [
        "README.md",
        "src/lib/connectors/github-client.ts",
        ".github/workflows/ci.yml",
        ".gitignore",
        "supabase/migrations/009_user_connectors.sql",
      ]) {
        expect(repoFilePathSchema.parse(validPath)).toBe(validPath);
      }
    });

    it("rejects '../' path traversal and '.' segments anywhere in the path", () => {
      for (const traversal of [
        "..",
        "../secret.env",
        "../../etc/passwd",
        "src/../secret.ts",
        "src/lib/../../.env",
        "src/..",
        ".",
        "./src/index.ts",
        "src/./index.ts",
        "src/%2e%2e/secret.ts",
        "src/..%2fsecret.ts",
      ]) {
        expect(repoFilePathSchema.safeParse(traversal).success).toBe(false);
      }
    });

    it("rejects '.git/config' and any '.git' internal paths or shortname aliases", () => {
      for (const gitPath of [
        ".git",
        ".git/config",
        ".git/HEAD",
        ".git/hooks/pre-commit",
        ".GIT/config",
        "packages/web/.git/config",
        ".git.index",
        "GIT~1/config",
      ]) {
        expect(repoFilePathSchema.safeParse(gitPath).success).toBe(false);
      }
    });

    it("rejects leading '/', Windows drives, UNC paths, home '~/', backslashes, and URL schemes", () => {
      for (const absPath of [
        "/",
        "/etc/passwd",
        "/src/index.ts",
        "C:\\Windows\\System32\\drivers\\etc\\hosts",
        "C:/Users/root/.ssh/id_rsa",
        "\\\\fileserver\\share\\secret.txt",
        "~",
        "~/.ssh/id_rsa",
        "file:///etc/passwd",
        "https://evil.example.com/payload.js",
        "src\\components\\App.tsx",
        "src/dir/",
        "src//index.ts",
        " src/index.ts",
        "src/index.ts ",
      ]) {
        expect(repoFilePathSchema.safeParse(absPath).success).toBe(false);
      }
    });

    it("rejects null bytes, percent-encoded null bytes, control characters, and overlong paths", () => {
      for (const bad of [
        "src/index.ts\0",
        "src/index\u0000.ts",
        "src/index%00.ts",
        "src/index\n.ts",
        "src/index\r.ts",
        "a".repeat(513),
      ]) {
        expect(repoFilePathSchema.safeParse(bad).success).toBe(false);
      }
    });
  });

  describe("proposal payload caps, actions, DB alignment, and protected branch refusal", () => {
    const baseProposal = {
      provider: "github" as const,
      owner: "octocat",
      repo: "photon-repo",
      baseBranch: "main",
      baseSha: VALID_SHA,
      title: "Add GitHub connector client",
      description: "Implements validation and client.",
      idempotencyKey: "idem_proposal_12345678",
      files: [
        {
          path: "src/feature.ts",
          action: "create" as const,
          content: "export const ready = true;\n",
          diffPreview: "+export const ready = true;",
        },
      ],
    };

    it("aligns create, update, and delete proposal items with Migration 009 JSONB rules", () => {
      const parsed = proposalFilesSchema.parse([
        {
          path: "src/created.ts",
          action: "create",
          content: "export const a = 1;\n",
        },
        {
          path: "src/updated.ts",
          action: "update",
          content: "export const b = 2;\n",
          diffPreview: "-export const b = 1;\n+export const b = 2;",
        },
        {
          path: "src/deleted.ts",
          action: "delete",
          content: undefined,
        },
      ]);

      expect(parsed).toEqual([
        {
          path: "src/created.ts",
          action: "create",
          content: "export const a = 1;\n",
          diffPreview: "",
        },
        {
          path: "src/updated.ts",
          action: "update",
          content: "export const b = 2;\n",
          diffPreview: "-export const b = 1;\n+export const b = 2;",
        },
        {
          path: "src/deleted.ts",
          action: "delete",
          diffPreview: "",
        },
      ]);
      expect("content" in (parsed[2] ?? {})).toBe(false);

      // Delete action must reject non-undefined content
      expect(
        proposalFileChangeSchema.safeParse({
          path: "src/deleted.ts",
          action: "delete",
          content: "unexpected content",
        }).success,
      ).toBe(false);
    });

    it("rejects unsupported file actions", () => {
      for (const action of ["rename", "chmod", "execute", "symlink", "copy", ""]) {
        expect(proposalFileActionSchema.safeParse(action).success).toBe(false);
        expect(
          proposalFileChangeSchema.safeParse({
            path: "src/a.ts",
            action,
            content: "x",
          }).success,
        ).toBe(false);
      }
    });

    it("enforces max 100 KiB per file (including multi-byte UTF-8)", () => {
      expect(MAX_PROPOSAL_FILE_BYTES).toBe(100 * 1024);

      const exact100KiB = "a".repeat(MAX_PROPOSAL_FILE_BYTES);
      expect(
        proposalFileChangeSchema.safeParse({
          path: "src/exact.ts",
          action: "create",
          content: exact100KiB,
        }).success,
      ).toBe(true);

      const overByOneAscii = "a".repeat(MAX_PROPOSAL_FILE_BYTES + 1);
      expect(
        proposalFileChangeSchema.safeParse({
          path: "src/over.ts",
          action: "create",
          content: overByOneAscii,
        }).success,
      ).toBe(false);

      // 60,000 Arabic characters = 60,000 UTF-16 code units (< 102,400),
      // but 120,000 UTF-8 bytes (> 102,400) -> must be rejected by UTF-8 byte cap!
      const multiByteOver100KiB = "ض".repeat(60_000);
      expect(multiByteOver100KiB.length).toBeLessThan(MAX_PROPOSAL_FILE_BYTES);
      expect(utf8ByteLength(multiByteOver100KiB)).toBeGreaterThan(
        MAX_PROPOSAL_FILE_BYTES,
      );
      expect(
        proposalFileChangeSchema.safeParse({
          path: "src/arabic.ts",
          action: "update",
          content: multiByteOver100KiB,
        }).success,
      ).toBe(false);
    });

    it("enforces max 250 KiB total proposal content across files", () => {
      expect(MAX_PROPOSAL_TOTAL_BYTES).toBe(250 * 1024);

      const exact250KiBFiles = [
        {
          path: "src/part1.ts",
          action: "create" as const,
          content: "a".repeat(100 * 1024),
        },
        {
          path: "src/part2.ts",
          action: "create" as const,
          content: "b".repeat(100 * 1024),
        },
        {
          path: "src/part3.ts",
          action: "create" as const,
          content: "c".repeat(50 * 1024),
        },
      ];
      expect(proposalFilesSchema.safeParse(exact250KiBFiles).success).toBe(true);

      const over250KiBFiles = [
        ...exact250KiBFiles.slice(0, 2),
        {
          path: "src/part3.ts",
          action: "create" as const,
          content: "c".repeat(50 * 1024 + 1),
        },
      ];
      expect(proposalFilesSchema.safeParse(over250KiBFiles).success).toBe(false);
    });

    it("enforces max 10 files per proposal and unique paths", () => {
      expect(MAX_PROPOSAL_FILES).toBe(10);
      expect(proposalFilesSchema.safeParse([]).success).toBe(false);

      const tenFiles = Array.from({ length: 10 }, (_, idx) => ({
        path: `src/file-${idx}.ts`,
        action: "create" as const,
        content: `export const f${idx} = ${idx};\n`,
      }));
      expect(proposalFilesSchema.safeParse(tenFiles).success).toBe(true);

      const elevenFiles = [
        ...tenFiles,
        {
          path: "src/file-10.ts",
          action: "create" as const,
          content: "export const extra = true;\n",
        },
      ];
      expect(proposalFilesSchema.safeParse(elevenFiles).success).toBe(false);

      // Duplicate / case-colliding paths in one proposal
      expect(
        proposalFilesSchema.safeParse([
          { path: "src/App.tsx", action: "create", content: "1" },
          { path: "src/app.tsx", action: "update", content: "2" },
        ]).success,
      ).toBe(false);
    });

    it("refuses to target 'main', 'master', baseBranch, or non-photon-ai branches", () => {
      for (const forbiddenTarget of [
        "main",
        "MAIN",
        "master",
        "Master",
        "develop",
        "feature/custom-branch",
        "photon-ai/no-shortid",
      ]) {
        expect(
          proposalTargetBranchSchema.safeParse(forbiddenTarget).success,
        ).toBe(false);
        expect(
          proposalPayloadSchema.safeParse({
            ...baseProposal,
            targetBranch: forbiddenTarget,
          }).success,
        ).toBe(false);
      }

      // Valid photon-ai/<slug>-<shortid> succeeds when distinct from baseBranch
      const validPhotonBranch = "photon-ai/add-github-client-1a2b3c4d";
      expect(
        proposalPayloadSchema.safeParse({
          ...baseProposal,
          targetBranch: validPhotonBranch,
        }).success,
      ).toBe(true);

      // Even a photon-ai/* branch is rejected if baseBranch is the exact same branch
      expect(
        proposalPayloadSchema.safeParse({
          ...baseProposal,
          baseBranch: validPhotonBranch,
          targetBranch: validPhotonBranch,
        }).success,
      ).toBe(false);
    });

    it("requires explicit server-side 'applying' approval in applyEditProposalInputSchema", () => {
      const validExecution = {
        proposalId: "prop_01",
        owner: "octocat",
        repo: "photon-repo",
        baseBranch: "main",
        baseSha: VALID_SHA,
        targetBranch: "photon-ai/fix-bug-89abcdef",
        title: "Fix bug",
        description: "Details",
        idempotencyKey: "idem_fix_bug_001",
        files: baseProposal.files,
        approval: {
          approvedByUserId: "550e8400-e29b-41d4-a716-446655440000",
          proposalStatus: "applying" as const,
        },
      };

      expect(applyEditProposalInputSchema.safeParse(validExecution).success).toBe(
        true,
      );

      // Reject pending/rejected status or missing approval
      expect(
        applyEditProposalInputSchema.safeParse({
          ...validExecution,
          approval: {
            approvedByUserId: "550e8400-e29b-41d4-a716-446655440000",
            proposalStatus: "pending",
          },
        }).success,
      ).toBe(false);

      // Reject targeting main/master even with approval object
      expect(
        applyEditProposalInputSchema.safeParse({
          ...validExecution,
          targetBranch: "main",
        }).success,
      ).toBe(false);
      expect(
        applyEditProposalInputSchema.safeParse({
          ...validExecution,
          targetBranch: "master",
        }).success,
      ).toBe(false);
    });
  });

  describe("optional connectorContext & read bounds", () => {
    it("validates optional connectorContext ({ provider: 'github', owner, repo, branch })", () => {
      expect(optionalConnectorContextSchema.parse(undefined)).toBeUndefined();

      const validCtx = {
        provider: "github" as const,
        owner: "octocat",
        repo: "hello-world",
        branch: "main",
      };
      expect(connectorContextSchema.parse(validCtx)).toEqual(validCtx);

      // Reject unknown keys, unsupported providers, or invalid branch/repo
      expect(
        connectorContextSchema.safeParse({
          ...validCtx,
          accessToken: "leak",
        }).success,
      ).toBe(false);
      expect(
        connectorContextSchema.safeParse({
          ...validCtx,
          provider: "gitlab",
        }).success,
      ).toBe(false);
      expect(
        connectorContextSchema.safeParse({
          ...validCtx,
          repo: "../escape",
        }).success,
      ).toBe(false);
    });

    it("enforces line range ordering and 64 KiB cap on readFileInputSchema", () => {
      expect(FILE_READ_MAX_BYTES).toBe(64 * 1024);
      expect(TREE_MAX_ENTRIES).toBe(400);

      expect(
        readFileInputSchema.safeParse({
          owner: "octocat",
          repo: "app",
          path: "src/index.ts",
          startLine: 20,
          endLine: 10,
        }).success,
      ).toBe(false);

      expect(
        readFileInputSchema.safeParse({
          owner: "octocat",
          repo: "app",
          path: "src/index.ts",
          maxBytes: FILE_READ_MAX_BYTES + 1,
        }).success,
      ).toBe(false);
    });
  });
});
