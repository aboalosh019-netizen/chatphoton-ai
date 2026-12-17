"use client";

import { getModelById, modelSupportsScopedTools } from "@/config/models";
import { useNexaWorkspace } from "@/hooks/use-nexa-workspace";

import { RepoBranchPill } from "./repo-branch-pill";

/**
 * Composer wiring: binds the pill to the ACTIVE conversation's repository
 * context and the selected model's `supportsScopedTools` flag.
 * Hidden for signed-out users (the connector requires an account).
 */
export function ComposerRepoPill() {
  const {
    userProfile,
    connectorContext,
    setConnectorContext,
    setConnectorDialogOpen,
    selectedModelId,
    isStreaming,
  } = useNexaWorkspace();

  if (!userProfile.isAuthenticated) return null;

  return (
    <RepoBranchPill
      context={connectorContext}
      onChange={setConnectorContext}
      modelSupportsTools={modelSupportsScopedTools(getModelById(selectedModelId))}
      onOpenConnect={() => setConnectorDialogOpen(true)}
      disabled={isStreaming}
    />
  );
}
