"use client";

import { useCallback } from "react";

import { useLocale } from "@/components/providers/locale-provider";
import { useNexaWorkspace } from "@/hooks/use-nexa-workspace";
import type { ToolInvocation } from "@/types/chat";

import { ProposalCards } from "./proposal-cards";

/** Workspace-wired proposal cards (mounted only for messages that carry a proposal). */
export function ConnectedProposalCards({
  invocations,
}: {
  readonly invocations: readonly ToolInvocation[];
}) {
  const { t } = useLocale();
  const { applySuggestedPrompt, setConnectorDialogOpen } = useNexaWorkspace();

  const onRequestFresh = useCallback(
    (info: { readonly title: string; readonly baseBranch: string }) => {
      applySuggestedPrompt(
        t.connectors.proposalFreshPrompt
          .replace("{title}", info.title)
          .replace("{branch}", info.baseBranch),
      );
    },
    [applySuggestedPrompt, t.connectors.proposalFreshPrompt],
  );
  const onReconnect = useCallback(() => setConnectorDialogOpen(true), [setConnectorDialogOpen]);

  return (
    <ProposalCards
      invocations={invocations}
      onRequestFresh={onRequestFresh}
      onReconnect={onReconnect}
    />
  );
}
