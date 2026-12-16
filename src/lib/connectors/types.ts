/**
 * Provider-independent connector domain contracts for ChatPhoton AI.
 *
 * Designed so GitHub (`github`) works today while future providers such as
 * GitLab (`gitlab`), Google Drive (`google_drive`), and Remote MCP
 * (`remote_mcp`) can plug into the exact same adapter interface without
 * modifying `/api/chat`.
 *
 * Security boundary:
 * - Public DTOs (`ConnectedProviderSummary`, `ConnectorEditProposalDto`) NEVER
 *   expose raw tokens, `encrypted_token`, `token_iv`, or `token_auth_tag`.
 * - `ConnectorExecutionContext` exists strictly for server-side provider execution.
 */

/** Providers enabled in the current database check constraint (Migration 009). */
export type ActiveConnectorProviderId = "github";

/** Extensible provider union supporting upcoming connectors without contract breaks. */
export type ConnectorProviderId =
  | ActiveConnectorProviderId
  | "gitlab"
  | "google_drive"
  | "remote_mcp";

export type ConnectorAuthType = "pat" | "oauth";

export type ConnectorProposalFileAction = "create" | "update" | "delete";

export type ConnectorProposalStatus =
  | "pending"
  | "applying"
  | "applied"
  | "rejected"
  | "failed";

export type ConnectorErrorCode =
  | "CONNECTOR_NOT_CONFIGURED"
  | "CONNECTOR_NOT_CONNECTED"
  | "CONNECTOR_AUTH_INVALID"
  | "CONNECTOR_FORBIDDEN"
  | "CONNECTOR_NOT_FOUND"
  | "CONNECTOR_CONFLICT"
  | "CONNECTOR_RATE_LIMITED"
  | "CONNECTOR_PAYLOAD_TOO_LARGE"
  | "CONNECTOR_VALIDATION_ERROR"
  | "CONNECTOR_UPSTREAM_ERROR";

export interface ConnectorCapabilities {
  readonly repositories: boolean;
  readonly fileTree: boolean;
  readonly fileRead: boolean;
  readonly codeSearch: boolean;
  readonly editProposals: boolean;
}

export interface ConnectorAccountIdentity {
  readonly provider: ConnectorProviderId;
  readonly accountLogin: string;
  readonly accountAvatarUrl: string | null;
  readonly scopes: readonly string[];
}

/**
 * Safe client-facing summary of a user's connected account.
 * Never includes encrypted or decrypted credential fields.
 */
export interface ConnectedProviderSummary {
  readonly id: string;
  readonly provider: ActiveConnectorProviderId;
  readonly authType: ConnectorAuthType;
  readonly accountLogin: string;
  readonly accountAvatarUrl: string | null;
  readonly scopes: readonly string[];
  readonly createdAt: string;
  readonly updatedAt: string;
}

/**
 * Server-side execution context passed to `ConnectorProvider` methods after
 * `crypto.ts` decrypts the user's stored token inside a Route Handler.
 */
export interface ConnectorExecutionContext {
  readonly accessToken: string;
  readonly authType?: ConnectorAuthType;
  readonly accountLogin?: string;
  readonly signal?: AbortSignal;
}

export interface ConnectorRepositoryPermissions {
  readonly pull: boolean;
  readonly push: boolean;
  readonly admin?: boolean;
}

export interface ConnectorRepository {
  readonly id: string;
  readonly provider: ConnectorProviderId;
  readonly owner: string;
  readonly name: string;
  readonly fullName: string;
  readonly defaultBranch: string;
  readonly isPrivate: boolean;
  readonly description: string | null;
  readonly htmlUrl: string;
  readonly updatedAt: string;
  readonly permissions?: ConnectorRepositoryPermissions;
}

export interface ListRepositoriesOptions {
  readonly page?: number;
  readonly perPage?: number;
  readonly query?: string;
  readonly visibility?: "all" | "public" | "private";
  readonly sort?: "updated" | "pushed" | "full_name";
}

export interface ListRepositoriesResult {
  readonly repositories: readonly ConnectorRepository[];
  readonly hasMore: boolean;
  readonly nextPage?: number | null;
}

export type ConnectorTreeEntryType =
  | "file"
  | "directory"
  | "symlink"
  | "submodule";

export interface ConnectorTreeEntry {
  readonly path: string;
  readonly type: ConnectorTreeEntryType;
  readonly sizeBytes: number | null;
  readonly sha: string;
  readonly mode?: string;
}

export interface ListTreeInput {
  readonly owner: string;
  readonly repo: string;
  /** Branch, tag, or commit SHA; defaults to the repository default branch when omitted. */
  readonly ref?: string;
  /** Optional directory prefix filter. */
  readonly path?: string;
  readonly recursive?: boolean;
  readonly maxEntries?: number;
}

export interface ListTreeResult {
  readonly owner: string;
  readonly repo: string;
  readonly ref: string;
  readonly treeSha: string;
  readonly entries: readonly ConnectorTreeEntry[];
  readonly truncated: boolean;
  readonly truncationNotice: string | null;
}

export interface ReadFileInput {
  readonly owner: string;
  readonly repo: string;
  readonly path: string;
  readonly ref?: string;
  readonly startLine?: number;
  readonly endLine?: number;
  readonly maxBytes?: number;
}

export interface ReadFileResult {
  readonly owner: string;
  readonly repo: string;
  readonly path: string;
  readonly ref: string;
  readonly sha: string;
  readonly sizeBytes: number;
  readonly encoding: "utf-8";
  readonly content: string;
  readonly startLine: number;
  readonly endLine: number;
  readonly totalLines: number;
  readonly htmlUrl?: string;
}

export interface SearchCodeInput {
  readonly query: string;
  readonly owner: string;
  readonly repo: string;
  readonly pathPrefix?: string;
  readonly language?: string;
  readonly limit?: number;
}

export interface ConnectorCodeSearchHit {
  readonly owner: string;
  readonly repo: string;
  readonly path: string;
  readonly sha: string;
  readonly htmlUrl?: string;
  readonly fragments: readonly string[];
}

export interface SearchCodeResult {
  readonly hits: readonly ConnectorCodeSearchHit[];
  readonly totalCount: number;
  readonly incompleteResults: boolean;
}

export interface ConnectorBranch {
  readonly name: string;
  readonly sha: string | null;
  readonly isProtected: boolean;
}

export interface ListBranchesResult {
  readonly branches: readonly ConnectorBranch[];
  readonly hasMore: boolean;
}

/** Exact UTF-8 file text (no line numbers or newline normalization) for diffs. */
export interface RawTextFileResult {
  readonly path: string;
  readonly sha: string;
  readonly sizeBytes: number;
  readonly content: string;
}

export interface ConnectorProposalFileChange {
  readonly path: string;
  readonly action: ConnectorProposalFileAction;
  readonly content?: string;
  readonly diffPreview: string;
}

export interface ExplicitProposalApproval {
  /** Server-verified authenticated user ID who explicitly approved the proposal. */
  readonly approvedByUserId: string;
  /** Enforces that the proposal transitioned to `'applying'` in the server approval workflow. */
  readonly proposalStatus: "applying";
  /** Optional ISO-8601 timestamp recorded by the approval endpoint. */
  readonly approvedAt?: string;
}

export interface ApplyProposalInput {
  readonly proposalId: string;
  readonly owner: string;
  readonly repo: string;
  readonly baseBranch: string;
  readonly baseSha: string;
  /**
   * Optional pre-computed deterministic branch (`photon-ai/<slug>-<shortid>`).
   * When omitted, `applyEditProposal` derives it deterministically; when provided,
   * it is strictly revalidated and never allowed to target `main`, `master`, or `baseBranch`.
   */
  readonly targetBranch?: string;
  readonly title: string;
  readonly description: string;
  readonly files: readonly ConnectorProposalFileChange[];
  readonly idempotencyKey: string;
  readonly approval: ExplicitProposalApproval;
}

export interface ApplyProposalResult {
  readonly commitSha: string;
  readonly targetBranch: string;
  readonly prNumber: number | null;
  readonly prUrl: string | null;
}

export interface ConnectorEditProposalDto {
  readonly id: string;
  readonly provider: ActiveConnectorProviderId;
  readonly owner: string;
  readonly repo: string;
  readonly baseBranch: string;
  readonly baseSha: string;
  readonly targetBranch: string;
  readonly title: string;
  readonly description: string;
  readonly files: readonly ConnectorProposalFileChange[];
  readonly status: ConnectorProposalStatus;
  readonly idempotencyKey: string;
  readonly prNumber: number | null;
  readonly prUrl: string | null;
  readonly commitSha: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/**
 * Provider-independent external workspace/repository adapter contract.
 */
export interface ConnectorProvider<
  TProviderId extends ConnectorProviderId = ConnectorProviderId,
> {
  readonly id: TProviderId;
  readonly displayName: string;
  readonly capabilities: ConnectorCapabilities;

  listRepositories(
    ctx: ConnectorExecutionContext,
    options?: ListRepositoriesOptions,
  ): Promise<ListRepositoriesResult>;

  listTree(
    ctx: ConnectorExecutionContext,
    input: ListTreeInput,
  ): Promise<ListTreeResult>;

  readFile(
    ctx: ConnectorExecutionContext,
    input: ReadFileInput,
  ): Promise<ReadFileResult>;

  searchCode(
    ctx: ConnectorExecutionContext,
    input: SearchCodeInput,
  ): Promise<SearchCodeResult>;

  applyEditProposal(
    ctx: ConnectorExecutionContext,
    input: ApplyProposalInput,
  ): Promise<ApplyProposalResult>;
}
