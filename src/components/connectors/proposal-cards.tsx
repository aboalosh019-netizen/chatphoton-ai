"use client";

import type { ToolInvocation } from "@/types/chat";

import { ProposalCard, type ProposalCardProps } from "./proposal-card";
import { collectProposalSeeds } from "./proposal-data";

/** Renders one Diff Proposal Card per structured `connector_proposal` tool result. */
export function ProposalCards({
  invocations,
  onRequestFresh,
  onReconnect,
}: {
  readonly invocations: readonly ToolInvocation[] | undefined;
} & Pick<ProposalCardProps, "onRequestFresh" | "onReconnect">) {
  const seeds = collectProposalSeeds(invocations);
  if (seeds.length === 0) return null;
  return (
    <div className="flex flex-col gap-2">
      {seeds.map((seed) => (
        <ProposalCard
          key={seed.proposalId}
          seed={seed}
          onRequestFresh={onRequestFresh}
          onReconnect={onReconnect}
        />
      ))}
    </div>
  );
}
