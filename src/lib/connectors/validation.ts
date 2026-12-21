import { z } from "zod";

import type {
  ConnectorProposalFileAction,
  ConnectorProposalFileChange,
} from "@/lib/connectors/types";

/**
 * Server-enforced validation schemas and security guards for external connectors.
 *
 * Aligns directly with `public.is_valid_connector_proposal_files` and table
 * constraints in `supabase/migrations/009_user_connectors.sql`.
 */

export const MAX_PROPOSAL_FILES = 10 as const;
export const MAX_PROPOSAL_FILE_BYTES = 100 * 1024; // 100 KiB (102,400 bytes)
export const MAX_PROPOSAL_TOTAL_BYTES = 250 * 1024; // 250 KiB (256,000 bytes)
export const MAX_PROPOSAL_DIFF_PREVIEW_BYTES = 100 * 1024; // 100 KiB (within DB 512 KiB cap)
export const FILE_READ_MAX_BYTES = 64 * 1024; // 64 KiB (65,536 bytes)
export const TREE_MAX_ENTRIES = 400 as const;

export const MAX_REPO_FILE_PATH_CHARS = 512 as const;
export const MAX_REPO_FILE_PATH_BYTES = 1024 as const;
export const MAX_PROPOSAL_TITLE_CHARS = 200 as const;
export const MAX_PROPOSAL_DESCRIPTION_CHARS = 16_384 as const;
export const MAX_CODE_SEARCH_QUERY_CHARS = 256 as const;
export const MAX_CODE_SEARCH_LIMIT = 20 as const;

export const PROPOSAL_BRANCH_PREFIX = "photon-ai/" as const;
export const PROTECTED_BRANCH_NAMES = ["main", "master"] as const;

const utf8Encoder = new TextEncoder();

export function utf8ByteLength(value: string): number {
  return utf8Encoder.encode(value).byteLength;
}

const ASCII_CONTROL_CHAR_PATTERN = /[\x00-\x1f\x7f]/;
const ENCODED_PATH_ATTACK_PATTERN = /%(?:00|2e|2f|5c)/i;
const URL_SCHEME_PATTERN = /^[A-Za-z][A-Za-z0-9+.-]*:\/\//;
const WINDOWS_DRIVE_PATTERN = /^[A-Za-z]:/;
const GIT_SHORTNAME_ALIAS_PATTERN = /^git~\d+$/i;

const GITHUB_PAT_PATTERN =
  /^(?:ghp_[A-Za-z0-9_]{16,251}|github_pat_[A-Za-z0-9_]{16,243}|gh[ous]_[A-Za-z0-9_]{16,251})$/;

const GITHUB_OWNER_PATTERN =
  /^[A-Za-z0-9](?:[A-Za-z0-9_-]{0,98}[A-Za-z0-9])?$/;
const GITHUB_REPO_NAME_PATTERN = /^[A-Za-z0-9._-]{1,100}$/;
const GIT_COMMIT_SHA_PATTERN = /^[0-9a-fA-F]{7,64}$/;
const CONNECTOR_IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9._:-]{8,128}$/;
const DETERMINISTIC_PROPOSAL_BRANCH_PATTERN =
  /^photon-ai\/[a-z0-9]+(?:-[a-z0-9]+)*-[0-9a-f]{8}$/;
const GIT_FORBIDDEN_REF_CHAR_PATTERN = /[\x00-\x20\x7f~^:?*[\\]/;

/**
 * Validates a GitHub Personal Access Token (classic `ghp_` or fine-grained
 * `github_pat_`, plus GitHub user/OAuth access tokens `gho_`/`ghu_`/`ghs_`).
 * Never echoes the raw token value in error messages.
 */
export const githubPatSchema = z
  .string()
  .trim()
  .min(20, { message: "GitHub Personal Access Token is too short." })
  .max(255, { message: "GitHub Personal Access Token exceeds maximum length." })
  .refine((val) => !/[\x00-\x20\x7f]/.test(val), {
    message:
      "GitHub Personal Access Token must not contain whitespace or control characters.",
  })
  .refine((val) => GITHUB_PAT_PATTERN.test(val), {
    message:
      "Invalid GitHub Personal Access Token format. Expected a classic (ghp_) or fine-grained (github_pat_) token.",
  });

export const connectGitHubPatSchema = z
  .object({
    token: githubPatSchema,
  })
  .strict();

/**
 * Validates a GitHub account/organization login (`owner`).
 */
export const githubOwnerSchema = z
  .string()
  .trim()
  .min(1, { message: "Repository owner is required." })
  .max(100, { message: "Repository owner exceeds maximum length." })
  .refine((val) => GITHUB_OWNER_PATTERN.test(val), {
    message: "Invalid GitHub repository owner name.",
  });

/**
 * Validates a GitHub repository name (`repo`).
 */
export const githubRepoNameSchema = z
  .string()
  .trim()
  .min(1, { message: "Repository name is required." })
  .max(100, { message: "Repository name exceeds maximum length." })
  .refine((val) => GITHUB_REPO_NAME_PATTERN.test(val), {
    message: "Invalid GitHub repository name.",
  })
  .refine(
    (val) =>
      val !== "." &&
      val !== ".." &&
      !val.includes("..") &&
      val.toLowerCase() !== ".git",
    {
      message: "Repository name contains a disallowed reserved segment.",
    },
  );

/**
 * Validates a `git check-ref-format`-safe branch name.
 */
export function isValidGitBranchName(branch: string): boolean {
  if (branch.length < 1 || branch.length > 255) return false;
  if (GIT_FORBIDDEN_REF_CHAR_PATTERN.test(branch)) return false;
  if (branch === "@") return false;
  if (
    branch.startsWith("/") ||
    branch.endsWith("/") ||
    branch.startsWith(".") ||
    branch.endsWith(".")
  ) {
    return false;
  }
  if (
    branch.includes("..") ||
    branch.includes("//") ||
    branch.includes("@{")
  ) {
    return false;
  }

  const segments = branch.split("/");
  for (const seg of segments) {
    if (
      seg.length === 0 ||
      seg.startsWith(".") ||
      seg.endsWith(".") ||
      seg.toLowerCase().endsWith(".lock")
    ) {
      return false;
    }
  }
  return true;
}

export function isProtectedBranchName(branch: string): boolean {
  const normalized = branch.trim().toLowerCase();
  return (PROTECTED_BRANCH_NAMES as readonly string[]).includes(normalized);
}

export const githubBranchNameSchema = z
  .string()
  .trim()
  .min(1, { message: "Branch name is required." })
  .max(255, { message: "Branch name exceeds maximum length." })
  .refine((val) => isValidGitBranchName(val), {
    message: "Invalid Git branch name.",
  });

/**
 * Validates a Git ref (branch name, tag name, or commit SHA) for read operations.
 */
export const githubRefSchema = z
  .string()
  .trim()
  .min(1, { message: "Git ref is required." })
  .max(255, { message: "Git ref exceeds maximum length." })
  .refine((val) => isValidGitBranchName(val), {
    message: "Invalid Git ref.",
  });

/**
 * Validates a target branch for write proposals:
 * - Must never target `main` or `master` (case-insensitive).
 * - Must follow the deterministic `photon-ai/<slug>-<shortid>` naming scheme.
 */
export const proposalTargetBranchSchema = githubBranchNameSchema
  .refine((val) => !isProtectedBranchName(val), {
    message: "Refusing to target protected branch 'main' or 'master'.",
  })
  .refine((val) => DETERMINISTIC_PROPOSAL_BRANCH_PATTERN.test(val), {
    message:
      "Proposal target branch must match deterministic format 'photon-ai/<slug>-<shortid>'.",
  });

export const gitCommitShaSchema = z
  .string()
  .trim()
  .regex(GIT_COMMIT_SHA_PATTERN, {
    message: "Invalid Git commit SHA.",
  })
  .transform((sha) => sha.toLowerCase());

/**
 * Validates `"owner/repo"` full repository strings as well as `{ owner, repo }` objects.
 */
export const githubRepoFullNameSchema = z
  .string()
  .trim()
  .min(3, { message: "Repository identifier must be in 'owner/repo' format." })
  .max(201, { message: "Repository identifier exceeds maximum length." })
  .superRefine((val, ctx) => {
    const parts = val.split("/");
    if (parts.length !== 2) {
      ctx.addIssue({
        code: "custom",
        message: "Repository identifier must contain exactly one '/' ('owner/repo').",
      });
      return;
    }
    const [rawOwner, rawRepo] = parts as [string, string];
    if (rawOwner !== rawOwner.trim() || rawRepo !== rawRepo.trim()) {
      ctx.addIssue({
        code: "custom",
        message: "Repository identifier must not contain internal whitespace.",
      });
      return;
    }
    if (!githubOwnerSchema.safeParse(rawOwner).success) {
      ctx.addIssue({
        code: "custom",
        message: "Invalid owner in repository identifier.",
      });
    }
    if (!githubRepoNameSchema.safeParse(rawRepo).success) {
      ctx.addIssue({
        code: "custom",
        message: "Invalid repository name in repository identifier.",
      });
    }
  });

export const githubRepoIdentifierObjectSchema = z
  .object({
    owner: githubOwnerSchema,
    repo: githubRepoNameSchema,
  })
  .strict();

export const githubRepoIdentifierSchema = z.union([
  githubRepoIdentifierObjectSchema,
  githubRepoFullNameSchema.transform((fullName) => {
    const [owner, repo] = fullName.split("/") as [string, string];
    return { owner, repo };
  }),
]);

export type RepoFilePathValidationResult =
  | { readonly valid: true }
  | { readonly valid: false; readonly reason: string };

/**
 * Strict repository-relative file path validator.
 *
 * Rejects:
 * - Empty paths, leading/trailing whitespace, or paths > 512 chars / 1024 bytes
 * - Null bytes (`\0`) and ASCII control characters
 * - URL-encoded null bytes or traversal (`%00`, `%2e`, `%2f`, `%5c`)
 * - Leading `/` (POSIX absolute paths), trailing `/`, or `//` empty segments
 * - Windows drive paths (`C:/...`), UNC paths, backslashes (`\`), `~/`, or URL schemes
 * - Path traversal (`.` or `..` segments anywhere)
 * - `.git` directory or files (`.git`, `.git/config`, nested `sub/.git/*`, HFS+/NTFS `.git.`/`git~1` aliases)
 */
export function validateRepoRelativePath(
  path: string,
  options?: { readonly allowDirectoryEmpty?: boolean },
): RepoFilePathValidationResult {
  if (options?.allowDirectoryEmpty && path === "") {
    return { valid: true };
  }

  if (path.length === 0) {
    return { valid: false, reason: "File path cannot be empty." };
  }

  if (path.includes("\0")) {
    return { valid: false, reason: "File path must not contain null bytes." };
  }

  if (ASCII_CONTROL_CHAR_PATTERN.test(path)) {
    return {
      valid: false,
      reason: "File path must not contain control characters.",
    };
  }

  if (path !== path.trim()) {
    return {
      valid: false,
      reason: "File path must not have leading or trailing whitespace.",
    };
  }

  if (
    path.length > MAX_REPO_FILE_PATH_CHARS ||
    utf8ByteLength(path) > MAX_REPO_FILE_PATH_BYTES
  ) {
    return {
      valid: false,
      reason: `File path exceeds maximum length of ${MAX_REPO_FILE_PATH_CHARS} characters.`,
    };
  }

  if (
    path.startsWith("/") ||
    path === "~" ||
    path.startsWith("~/") ||
    WINDOWS_DRIVE_PATTERN.test(path) ||
    URL_SCHEME_PATTERN.test(path)
  ) {
    return {
      valid: false,
      reason:
        "File path must be repository-relative (leading '/' and absolute paths are forbidden).",
    };
  }

  if (path.includes("\\")) {
    return {
      valid: false,
      reason: "File path must use forward slashes ('\\' is forbidden).",
    };
  }

  if (ENCODED_PATH_ATTACK_PATTERN.test(path)) {
    return {
      valid: false,
      reason: "File path contains disallowed percent-encoded traversal or null sequences.",
    };
  }

  if (path.endsWith("/")) {
    return {
      valid: false,
      reason: "File path must not end with '/'.",
    };
  }

  if (path.includes("//")) {
    return {
      valid: false,
      reason: "File path must not contain consecutive '//' segments.",
    };
  }

  const segments = path.split("/");
  for (const segment of segments) {
    if (segment.length === 0) {
      return { valid: false, reason: "File path contains an empty segment." };
    }
    if (segment === "." || segment === "..") {
      return {
        valid: false,
        reason: "Path traversal segments ('.' or '..') are forbidden.",
      };
    }
    const lower = segment.toLowerCase();
    if (
      lower === ".git" ||
      lower.startsWith(".git.") ||
      GIT_SHORTNAME_ALIAS_PATTERN.test(segment)
    ) {
      return {
        valid: false,
        reason: "Access to '.git' internal repository paths is forbidden.",
      };
    }
  }

  return { valid: true };
}

// ---------------------------------------------------------------------------
// Sensitive path classification
// ---------------------------------------------------------------------------

function pathBasename(path: string): string {
  const idx = path.lastIndexOf("/");
  return (idx >= 0 ? path.slice(idx + 1) : path).toLowerCase();
}

/**
 * Secret-bearing files the connector must never read into model context:
 * `.env`, `.env.*`, `*.pem`, `*.key`, `id_rsa*`, `.npmrc` (any directory, case-insensitive).
 */
export function isSensitiveSecretPath(path: string): boolean {
  if (typeof path !== "string" || path.length === 0) return false;
  const base = pathBasename(path);
  return (
    base === ".env" ||
    base.startsWith(".env.") ||
    base.endsWith(".pem") ||
    base.endsWith(".key") ||
    base.startsWith("id_rsa") ||
    base === ".npmrc"
  );
}

/** Dependency lockfiles (supply-chain sensitive when edited). */
export const SENSITIVE_LOCKFILE_NAMES: ReadonlySet<string> = new Set([
  "package-lock.json",
  "npm-shrinkwrap.json",
  "yarn.lock",
  "pnpm-lock.yaml",
  "bun.lock",
  "bun.lockb",
  "deno.lock",
  "gemfile.lock",
  "cargo.lock",
  "poetry.lock",
  "pipfile.lock",
  "uv.lock",
  "composer.lock",
  "go.sum",
  "packages.lock.json",
]);

/**
 * Proposal files that deserve an explicit "sensitive" review flag: CI/workflow
 * config (`.github/**`), dependency lockfiles, registry config (`.npmrc`), and
 * secret-bearing files.
 */
export function isSensitiveProposalPath(path: string): boolean {
  if (typeof path !== "string" || path.length === 0) return false;
  const lower = path.toLowerCase();
  if (lower === ".github" || lower.startsWith(".github/")) return true;
  if (SENSITIVE_LOCKFILE_NAMES.has(pathBasename(path))) return true;
  return isSensitiveSecretPath(path);
}

export const SENSITIVE_SECRET_READ_MESSAGE =
  "Reading secret files (.env, .env.*, *.pem, *.key, id_rsa*, .npmrc) is not allowed.";

/** Repository file path that may be read into model context (secret files rejected). */
export const readableRepoFilePathSchema = z.string().superRefine((val, ctx) => {
  const check = validateRepoRelativePath(val);
  if (!check.valid) {
    ctx.addIssue({ code: "custom", message: check.reason });
    return;
  }
  if (isSensitiveSecretPath(val)) {
    ctx.addIssue({ code: "custom", message: SENSITIVE_SECRET_READ_MESSAGE });
  }
});

export const repoFilePathSchema = z
  .string()
  .superRefine((val, ctx) => {
    const check = validateRepoRelativePath(val);
    if (!check.valid) {
      ctx.addIssue({
        code: "custom",
        message: check.reason,
      });
    }
  });

/**
 * Optional directory prefix schema for `listTree` and `searchCode`.
 * Strips a single trailing `/` when non-empty and enforces all path security rules.
 */
export const repoDirectoryPrefixSchema = z
  .string()
  .transform((raw) => (raw.length > 1 && raw.endsWith("/") ? raw.slice(0, -1) : raw))
  .superRefine((val, ctx) => {
    const check = validateRepoRelativePath(val, { allowDirectoryEmpty: true });
    if (!check.valid) {
      ctx.addIssue({
        code: "custom",
        message: check.reason,
      });
    }
  });

export const proposalFileActionSchema = z.enum(["create", "update", "delete"], {
  error: "Unsupported file action. Allowed actions are 'create', 'update', and 'delete'.",
});

const fileContentSchema = z
  .string()
  .refine((val) => utf8ByteLength(val) <= MAX_PROPOSAL_FILE_BYTES, {
    message: `File content exceeds the 100 KiB per-file limit (${MAX_PROPOSAL_FILE_BYTES} bytes).`,
  });

const diffPreviewSchema = z
  .string()
  .refine((val) => utf8ByteLength(val) <= MAX_PROPOSAL_DIFF_PREVIEW_BYTES, {
    message: `Diff preview exceeds the 100 KiB per-file limit (${MAX_PROPOSAL_DIFF_PREVIEW_BYTES} bytes).`,
  })
  .default("");

const createProposalFileSchema = z
  .object({
    path: repoFilePathSchema,
    action: z.literal("create"),
    content: fileContentSchema,
    diffPreview: diffPreviewSchema,
  })
  .strict();

const updateProposalFileSchema = z
  .object({
    path: repoFilePathSchema,
    action: z.literal("update"),
    content: fileContentSchema,
    diffPreview: diffPreviewSchema,
  })
  .strict();

const deleteProposalFileSchema = z
  .object({
    path: repoFilePathSchema,
    action: z.literal("delete"),
    content: z.undefined().optional(),
    diffPreview: diffPreviewSchema,
  })
  .strict()
  .transform(
    ({ path, action, diffPreview }): ConnectorProposalFileChange => ({
      path,
      action,
      diffPreview,
    }),
  );

export const proposalFileChangeSchema = z.discriminatedUnion("action", [
  createProposalFileSchema,
  updateProposalFileSchema,
  deleteProposalFileSchema,
]);

/**
 * Server-enforced proposal file list schema:
 * - 1 to 10 files per proposal (`MAX_PROPOSAL_FILES`)
 * - Max 100 KiB UTF-8 content per file (`MAX_PROPOSAL_FILE_BYTES`)
 * - Max 250 KiB UTF-8 total content across the proposal (`MAX_PROPOSAL_TOTAL_BYTES`)
 * - Unique repository-relative paths (case-insensitive collision check)
 */
export const proposalFilesSchema = z
  .array(proposalFileChangeSchema)
  .min(1, { message: "Proposal must include at least 1 file change." })
  .max(MAX_PROPOSAL_FILES, {
    message: `Proposal cannot modify more than ${MAX_PROPOSAL_FILES} files.`,
  })
  .superRefine((files, ctx) => {
    const seenPaths = new Set<string>();
    let totalBytes = 0;

    for (let i = 0; i < files.length; i += 1) {
      const file = files[i];
      if (!file) continue;

      const normalizedKey = file.path.toLowerCase();
      if (seenPaths.has(normalizedKey)) {
        ctx.addIssue({
          code: "custom",
          path: [i, "path"],
          message: `Duplicate file path '${file.path}' in proposal.`,
        });
      }
      seenPaths.add(normalizedKey);

      if (typeof file.content === "string") {
        totalBytes += utf8ByteLength(file.content);
      }
    }

    if (totalBytes > MAX_PROPOSAL_TOTAL_BYTES) {
      ctx.addIssue({
        code: "custom",
        message: `Total proposal content (${totalBytes} bytes) exceeds the 250 KiB limit (${MAX_PROPOSAL_TOTAL_BYTES} bytes).`,
      });
    }
  });

export const connectorIdempotencyKeySchema = z
  .string()
  .trim()
  .regex(CONNECTOR_IDEMPOTENCY_KEY_PATTERN, {
    message:
      "Idempotency key must be 8–128 characters using letters, digits, '.', '_', ':', or '-'.",
  });

export const proposalPayloadSchema = z
  .object({
    provider: z.literal("github").default("github"),
    owner: githubOwnerSchema,
    repo: githubRepoNameSchema,
    baseBranch: githubBranchNameSchema,
    baseSha: gitCommitShaSchema,
    targetBranch: proposalTargetBranchSchema.optional(),
    title: z
      .string()
      .trim()
      .min(1, { message: "Proposal title is required." })
      .max(MAX_PROPOSAL_TITLE_CHARS, {
        message: `Proposal title cannot exceed ${MAX_PROPOSAL_TITLE_CHARS} characters.`,
      }),
    description: z
      .string()
      .max(MAX_PROPOSAL_DESCRIPTION_CHARS, {
        message: `Proposal description cannot exceed ${MAX_PROPOSAL_DESCRIPTION_CHARS} characters.`,
      })
      .default(""),
    files: proposalFilesSchema,
    idempotencyKey: connectorIdempotencyKeySchema,
  })
  .strict()
  .refine(
    (val) =>
      !val.targetBranch ||
      val.targetBranch.toLowerCase() !== val.baseBranch.toLowerCase(),
    {
      path: ["targetBranch"],
      message: "Proposal targetBranch must never match baseBranch.",
    },
  );

/**
 * Optional active repository context attached to chat requests:
 * `{ provider: 'github', owner, repo, branch }`.
 */
export const connectorContextSchema = z
  .object({
    provider: z.literal("github"),
    owner: githubOwnerSchema,
    repo: githubRepoNameSchema,
    branch: githubBranchNameSchema,
  })
  .strict();

export const optionalConnectorContextSchema = connectorContextSchema.optional();

/**
 * Provider operation input schemas used by `GitHubConnectorClient`.
 */
export const listRepositoriesOptionsSchema = z
  .object({
    page: z.number().int().min(1).max(1000).default(1),
    perPage: z.number().int().min(1).max(100).default(30),
    query: z.string().trim().max(120).optional(),
    visibility: z.enum(["all", "public", "private"]).default("all"),
    sort: z.enum(["updated", "pushed", "full_name"]).default("updated"),
  })
  .strict();

export const listTreeInputSchema = z
  .object({
    owner: githubOwnerSchema,
    repo: githubRepoNameSchema,
    ref: githubRefSchema.optional(),
    path: repoDirectoryPrefixSchema.optional(),
    recursive: z.boolean().default(true),
    maxEntries: z.number().int().min(1).max(100_000).optional(),
  })
  .strict();

export const readFileInputSchema = z
  .object({
    owner: githubOwnerSchema,
    repo: githubRepoNameSchema,
    path: repoFilePathSchema,
    ref: githubRefSchema.optional(),
    startLine: z.number().int().min(1).max(1_000_000).optional(),
    endLine: z.number().int().min(1).max(1_000_000).optional(),
    maxBytes: z.number().int().min(1).max(FILE_READ_MAX_BYTES).optional(),
  })
  .strict()
  .refine(
    (val) =>
      val.startLine === undefined ||
      val.endLine === undefined ||
      val.endLine >= val.startLine,
    {
      path: ["endLine"],
      message: "endLine must be greater than or equal to startLine.",
    },
  );

export const searchCodeInputSchema = z
  .object({
    owner: githubOwnerSchema,
    repo: githubRepoNameSchema,
    query: z
      .string()
      .trim()
      .min(1, { message: "Search query cannot be empty." })
      .max(MAX_CODE_SEARCH_QUERY_CHARS, {
        message: `Search query cannot exceed ${MAX_CODE_SEARCH_QUERY_CHARS} characters.`,
      })
      .refine((val) => !ASCII_CONTROL_CHAR_PATTERN.test(val), {
        message: "Search query must not contain control characters.",
      }),
    pathPrefix: repoDirectoryPrefixSchema.optional(),
    language: z
      .string()
      .trim()
      .min(1)
      .max(40)
      .regex(/^[A-Za-z0-9+#._-]+$/, {
        message: "Invalid programming language filter.",
      })
      .optional(),
    limit: z
      .number()
      .int()
      .min(1)
      .max(MAX_CODE_SEARCH_LIMIT)
      .default(10),
  })
  .strict();

export const explicitProposalApprovalSchema = z
  .object({
    approvedByUserId: z
      .string()
      .trim()
      .min(1, { message: "approvedByUserId is required for proposal execution." })
      .max(128)
      .refine((val) => !ASCII_CONTROL_CHAR_PATTERN.test(val), {
        message: "Invalid approvedByUserId.",
      }),
    proposalStatus: z.literal("applying", {
      error:
        "applyEditProposal is only permitted when proposalStatus is 'applying' inside the server approval workflow.",
    }),
    approvedAt: z.iso.datetime({ offset: true }).optional(),
  })
  .strict();

/**
 * Strict pre-write validation schema for `applyEditProposal`.
 * Verifies that approved identifiers (`owner`, `repo`, `baseBranch`, `files`)
 * require zero silent trimming or mutation.
 */
export const applyEditProposalInputSchema = z
  .object({
    proposalId: z
      .string()
      .trim()
      .min(1, { message: "proposalId is required." })
      .max(128)
      .regex(/^[A-Za-z0-9_-]+$/, {
        message: "Invalid proposalId format.",
      }),
    owner: z
      .string()
      .refine((raw) => raw === raw.trim(), {
        message: "Approved repository owner must not require whitespace trimming.",
      })
      .pipe(githubOwnerSchema),
    repo: z
      .string()
      .refine((raw) => raw === raw.trim(), {
        message: "Approved repository name must not require whitespace trimming.",
      })
      .pipe(githubRepoNameSchema),
    baseBranch: z
      .string()
      .refine((raw) => raw === raw.trim(), {
        message: "Approved baseBranch must not require whitespace trimming.",
      })
      .pipe(githubBranchNameSchema),
    baseSha: z
      .string()
      .refine((raw) => raw === raw.trim(), {
        message: "Approved baseSha must not require whitespace trimming.",
      })
      .pipe(gitCommitShaSchema),
    targetBranch: z
      .string()
      .refine((raw) => raw === raw.trim(), {
        message: "Approved targetBranch must not require whitespace trimming.",
      })
      .pipe(proposalTargetBranchSchema)
      .optional(),
    title: z
      .string()
      .trim()
      .min(1, { message: "Proposal title is required." })
      .max(MAX_PROPOSAL_TITLE_CHARS),
    description: z.string().max(MAX_PROPOSAL_DESCRIPTION_CHARS),
    files: proposalFilesSchema,
    idempotencyKey: connectorIdempotencyKeySchema,
    approval: explicitProposalApprovalSchema,
  })
  .strict()
  .refine(
    (val) =>
      !val.targetBranch ||
      val.targetBranch.toLowerCase() !== val.baseBranch.toLowerCase(),
    {
      path: ["targetBranch"],
      message: "Refusing to commit directly to baseBranch.",
    },
  );

export type ValidatedGitHubPatInput = z.infer<typeof connectGitHubPatSchema>;
export type ValidatedRepoIdentifier = z.infer<typeof githubRepoIdentifierSchema>;
export type ValidatedProposalFileAction = ConnectorProposalFileAction;
export type ValidatedProposalFileChange = z.infer<typeof proposalFileChangeSchema>;
export type ValidatedProposalPayload = z.infer<typeof proposalPayloadSchema>;
export type ValidatedConnectorContext = z.infer<typeof connectorContextSchema>;
export type ValidatedApplyEditProposalInput = z.infer<
  typeof applyEditProposalInputSchema
>;
