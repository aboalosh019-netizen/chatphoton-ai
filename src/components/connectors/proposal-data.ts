import type { ToolInvocation } from "@/types/chat";

import { isProposalId } from "./github-api";

/** Structured, UI-only seed carried by `toolInvocations[].data` (never parsed from prose). */
export interface ProposalSeed {
  readonly proposalId: string;
  readonly owner: string | null;
  readonly repo: string | null;
  readonly title: string;
  readonly baseBranch: string;
  readonly targetBranch: string;
  readonly files: readonly {
    readonly path: string;
    readonly action: "create" | "update" | "delete";
    readonly additions: number;
    readonly deletions: number;
    readonly sensitive: boolean;
  }[];
}

const str = (v: unknown, max: number): string | null =>
  typeof v === "string" && v.length > 0 && v.length <= max ? v : null;

const count = (v: unknown): number =>
  typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0;

/** Returns a seed only for a successful `connector_proposal` payload with a UUID id. */
export function parseProposalSeed(invocation: ToolInvocation): ProposalSeed | null {
  if (invocation.status !== "success") return null;
  const data = invocation.data;
  if (!data || data.kind !== "connector_proposal") return null;
  if (!isProposalId(data.proposalId)) return null;

  const files = Array.isArray(data.files)
    ? data.files.flatMap((raw): ProposalSeed["files"] => {
        if (!raw || typeof raw !== "object") return [];
        const f = raw as Record<string, unknown>;
        const path = str(f.path, 1024);
        const action = f.action;
        if (!path || (action !== "create" && action !== "update" && action !== "delete")) {
          return [];
        }
        return [
          {
            path,
            action,
            additions: count(f.additions),
            deletions: count(f.deletions),
            sensitive: f.sensitive === true,
          },
        ];
      })
    : [];

  return {
    proposalId: data.proposalId,
    owner: str(data.owner, 100),
    repo: str(data.repo, 100),
    title: str(data.title, 300) ?? "",
    baseBranch: str(data.baseBranch, 255) ?? "",
    targetBranch: str(data.targetBranch, 255) ?? "",
    files,
  };
}

export function collectProposalSeeds(
  invocations: readonly ToolInvocation[] | undefined,
): readonly ProposalSeed[] {
  if (!invocations) return [];
  const seen = new Set<string>();
  const out: ProposalSeed[] = [];
  for (const invocation of invocations) {
    const seed = parseProposalSeed(invocation);
    if (seed && !seen.has(seed.proposalId)) {
      seen.add(seed.proposalId);
      out.push(seed);
    }
  }
  return out;
}
