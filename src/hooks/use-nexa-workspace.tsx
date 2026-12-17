"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useTheme } from "next-themes";
import { toast } from "sonner";
import {
  useLocale
} from "@/components/providers/locale-provider";
import {
  buildConnectorRequestFields,
  isReconnectErrorCode,
  loadConnectorContextMap,
  moveConnectorContext,
  NEW_CHAT_KEY,
  saveConnectorContextMap,
  withConnectorContext,
  type ConnectorChatContext,
  type ConnectorContextMap,
} from "@/components/connectors/connector-context";
import { refreshConnectionStatus } from "@/components/connectors/connection-store";
import {
  consumeGitHubOAuthCallbackParams,
  describeGitHubOAuthReason,
} from "@/components/connectors/oauth-callback";
import {
  DEFAULT_MODEL_ID,
  getModelById,
  isAllowedModelId,
  isProModel,
  type AIModelConfig,
  type VerifiedModelId,
} from "@/config/models";
import {
  buildDefaultAccountUsage,
  hasProModelAccess,
  type AccountUsageSnapshot,
} from "@/config/plans";
import { DEFAULT_ENABLED_TOOLS, isAllowedToolId } from "@/config/tools";
import { useKeyboardShortcuts } from "@/hooks/use-keyboard-shortcuts";
import {
  encodeComposerAttachments,
  type SerializedChatAttachment,
} from "@/lib/chat/attachment-reader";
import {
  deriveConversationTitle,
  groupConversations,
  MAX_ATTACHMENTS_PER_MESSAGE,
  MAX_IMAGE_ATTACHMENTS_PER_MESSAGE,
  validateAttachmentFile,
} from "@/lib/chat/conversation-utils";
import { parseChatSseStream } from "@/lib/chat/sse";
import {
  INITIAL_ARTIFACT_REPAIR_STATE,
  buildArtifactKey,
  createArtifactRepairAttemptIdentity,
  normalizeRepairLanguage,
  requestArtifactRepair,
  type ArtifactRepairState,
} from "@/lib/artifacts/repair-client";
import {
  createPersona,
  deletePersona,
  duplicatePersona,
  getActivePersonaId,
  loadPersonas,
  setActivePersonaId,
  updatePersona,
} from "@/lib/persona/storage";
import type { WorkspaceServerBootstrap } from "@/lib/supabase/server";
import type {
  AIToolId,
  AssistantMessageVersion,
  ChatMessage,
  ComposerAttachment,
  Conversation,
  ConversationGroup,
  MessageAttachment,
  ToolInvocation,
  UserProfileSummary,
  WorkspaceBanner,
  WorkspacePreferences,
} from "@/types/chat";
import type { Persona } from "@/types/persona";

const MAX_VERSIONS = 10;

function createClientId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function createVersionId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `v-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function getActiveVersion(message: ChatMessage): AssistantMessageVersion | null {
  if (message.versions && message.versions.length > 0) {
    const index = Math.min(message.activeVersionIndex ?? 0, message.versions.length - 1);
    return message.versions[index] ?? null;
  }
  return null;
}

function getActiveContent(message: ChatMessage): string {
  const activeVersion = getActiveVersion(message);
  return activeVersion?.content ?? message.content;
}

/** Max client wait (seconds) before auto-retrying a 503 QUOTA_UNAVAILABLE. */
const QUOTA_UNAVAILABLE_MAX_RETRY_WAIT_S = 3;

function parseRetryAfterSeconds(header: string | null): number {
  const parsed = header ? Number(header) : NaN;
  if (!Number.isFinite(parsed) || parsed < 0) return 1;
  return Math.min(parsed, QUOTA_UNAVAILABLE_MAX_RETRY_WAIT_S);
}

function waitWithAbort(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

/** Classifies a server `done.finishReason` into a user-facing completeness state. */
function classifyFinishReason(
  finishReason: string | undefined,
): "complete" | "truncated" | "incomplete" {
  const normalized = (finishReason ?? "").trim().toLowerCase();
  if (normalized === "length" || normalized === "max_tokens") return "truncated";
  if (normalized === "incomplete" || normalized === "") return "incomplete";
  return "complete";
}

const DEFAULT_PREFERENCES: WorkspacePreferences = {
  defaultModelId: DEFAULT_MODEL_ID,
  centeredWelcomeComposer: true,
  enterToSend: true,
  systemInstruction: "",
};

interface ApiErrorPayload {
  readonly error?: string;
  readonly message?: string;
  readonly provider?: string;
  readonly missingKeys?: readonly string[];
  readonly retryAfterSeconds?: number;
  readonly resetAt?: string;
}

interface Artifact {
  readonly code: string;
  readonly language: string;
  readonly messageId: string;
}

export interface NexaWorkspaceContextValue {
  readonly supabaseConfigured: boolean;
  readonly conversations: readonly Conversation[];
  readonly groupedConversations: readonly ConversationGroup[];
  readonly activeConversationId: string | null;
  readonly activeConversation: Conversation | null;
  readonly searchQuery: string;
  readonly setSearchQuery: (query: string) => void;
  readonly selectedModelId: VerifiedModelId;
  readonly selectedModel: AIModelConfig;
  readonly setSelectedModelId: (modelId: VerifiedModelId) => void;
  readonly composerDraft: string;
  readonly setComposerDraft: (draft: string) => void;
  readonly composerTextareaRef: React.RefObject<HTMLTextAreaElement | null>;
  readonly attachments: readonly ComposerAttachment[];
  readonly addAttachmentFiles: (files: FileList | readonly File[]) => void;
  readonly removeAttachment: (attachmentId: string) => void;
  readonly clearAttachments: () => void;
  readonly enabledTools: readonly AIToolId[];
  readonly toggleTool: (toolId: AIToolId) => void;
  readonly isStreaming: boolean;
  readonly isLoadingConversation: boolean;
  readonly banner: WorkspaceBanner | null;
  readonly dismissBanner: () => void;
  readonly sidebarCollapsed: boolean;
  readonly toggleSidebarCollapsed: () => void;
  readonly mobileSidebarOpen: boolean;
  readonly setMobileSidebarOpen: (open: boolean) => void;
  readonly settingsOpen: boolean;
  readonly setSettingsOpen: (open: boolean) => void;
  readonly preferences: WorkspacePreferences;
  readonly updatePreferences: (patch: Partial<WorkspacePreferences>) => void;
  readonly syncAppearanceToDb: (patch: {
    readonly theme?: "dark" | "light" | "system";
    readonly language?: "en" | "ar";
  }) => void;
  readonly userProfile: UserProfileSummary;
  readonly accountUsage: AccountUsageSnapshot;
  readonly refreshAccountUsage: () => Promise<void>;
  readonly applyAccountUsage: (snapshot: AccountUsageSnapshot) => void;
  readonly upgradePromptModel: AIModelConfig | null;
  readonly openUpgradePrompt: (model: AIModelConfig) => void;
  readonly closeUpgradePrompt: () => void;
  readonly startNewChat: () => void;
  readonly selectConversation: (conversationId: string) => void;
  readonly retryLoadConversation: () => void;
  readonly renameConversation: (conversationId: string, nextTitle: string) => void;
  readonly togglePinConversation: (conversationId: string) => void;
  readonly deleteConversation: (conversationId: string) => void;
  readonly sendMessage: (overrideContent?: string) => void;
  readonly regenerateLastResponse: () => void;
  readonly retryWithModel: (conversationId: string, assistantMessageId: string, modelId: VerifiedModelId) => void;
  readonly setActiveVersion: (conversationId: string, assistantMessageId: string, versionIndex: number) => void;
  readonly stopGeneration: () => void;
  readonly applySuggestedPrompt: (prompt: string) => void;
  readonly clearLocalWorkspace: () => void;
  readonly commandPaletteOpen: boolean;
  readonly openCommandPalette: () => void;
  readonly closeCommandPalette: () => void;
  readonly activeArtifact: Artifact | null;
  readonly artifactPreviewOpen: boolean;
  readonly openArtifactPreview: (artifact: Artifact) => void;
  readonly closeArtifactPreview: () => void;
  readonly artifactRepair: ArtifactRepairState;
  readonly fixArtifactWithAI: (artifact: Artifact, errorLogs: readonly string[], currentCode: string) => void;
  readonly cancelArtifactRepair: () => void;
  readonly discardArtifactRepair: () => void;
  readonly personas: readonly Persona[];
  readonly activePersonaId: string | null;
  readonly activePersona: Persona | null;
  readonly setActivePersona: (id: string | null) => void;
  readonly createPersona: (data: Omit<Persona, "id" | "createdAt" | "updatedAt" | "isBuiltIn">) => Persona;
  readonly updatePersona: (id: string, patch: Partial<Omit<Persona, "id" | "createdAt" | "isBuiltIn">>) => Persona | null;
  readonly deletePersona: (id: string) => boolean;
  readonly duplicatePersona: (id: string) => Persona | null;
  readonly personaStudioOpen: boolean;
  readonly openPersonaStudio: () => void;
  readonly closePersonaStudio: () => void;
  /** Repository attached to the ACTIVE conversation only (null when detached). */
  readonly connectorContext: ConnectorChatContext | null;
  readonly setConnectorContext: (context: ConnectorChatContext | null) => void;
  readonly connectorDialogOpen: boolean;
  readonly setConnectorDialogOpen: (open: boolean) => void;
}

const NexaWorkspaceContext = createContext<NexaWorkspaceContextValue | null>(
  null,
);

export function NexaWorkspaceProvider({
  bootstrap,
  children,
}: {
  readonly bootstrap?: WorkspaceServerBootstrap;
  readonly children: ReactNode;
}) {
  const { locale, t, setLocale } = useLocale();
  const { setTheme } = useTheme();

  const supabaseConfigured = bootstrap?.supabaseConfigured ?? false;
  const serverUserProfile = bootstrap?.userProfile ?? null;
  const serverDbPreferences = bootstrap?.dbPreferences ?? null;
  const isAuthenticated = Boolean(serverUserProfile?.isAuthenticated);

  const [accountUsage, setAccountUsage] = useState<AccountUsageSnapshot>(
    () => bootstrap?.initialAccountUsage ?? buildDefaultAccountUsage(),
  );
  const [upgradePromptModel, setUpgradePromptModel] =
    useState<AIModelConfig | null>(null);

  const initialDefaultModelConfig = getModelById(
    serverDbPreferences?.defaultModelId,
  );
  const canAccessProModels = hasProModelAccess(accountUsage);

  const initialDefaultModel: VerifiedModelId =
    isProModel(initialDefaultModelConfig) &&
    !hasProModelAccess(
      bootstrap?.initialAccountUsage ?? buildDefaultAccountUsage(),
    )
      ? DEFAULT_MODEL_ID
      : initialDefaultModelConfig.id;

  const [conversations, setConversations] = useState<readonly Conversation[]>(
    () => bootstrap?.initialConversations ?? [],
  );
  const [activeConversationId, setActiveConversationId] = useState<string | null>(
    null,
  );
  const [searchQuery, setSearchQuery] = useState("");
  const [preferences, setPreferences] = useState<WorkspacePreferences>(() => ({
    ...DEFAULT_PREFERENCES,
    defaultModelId: initialDefaultModel,
    systemInstruction: serverDbPreferences?.systemInstruction ?? "",
  }));
  const [selectedModelId, setSelectedModelIdState] =
    useState<VerifiedModelId>(initialDefaultModel);
  const [composerDraft, setComposerDraft] = useState("");
  const [attachments, setAttachments] = useState<readonly ComposerAttachment[]>(
    [],
  );
  const [enabledTools, setEnabledTools] = useState<readonly AIToolId[]>(
    () => [...DEFAULT_ENABLED_TOOLS],
  );
  const [isStreaming, setIsStreaming] = useState(false);
  const [isLoadingConversation, setIsLoadingConversation] = useState(false);
  const [banner, setBanner] = useState<WorkspaceBanner | null>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [activeArtifact, setActiveArtifact] = useState<Artifact | null>(null);
  const [artifactPreviewOpen, setArtifactPreviewOpen] = useState(false);
  const [artifactRepair, setArtifactRepair] = useState<ArtifactRepairState>(
    INITIAL_ARTIFACT_REPAIR_STATE,
  );
  const repairAbortControllerRef = useRef<AbortController | null>(null);
  const repairInFlightRef = useRef(false);
  const repairRequestSeqRef = useRef(0);
  const activeArtifactKeyRef = useRef<string | null>(null);
  const [personas, setPersonas] = useState<readonly Persona[]>(() => {
    if (typeof window === "undefined") return [];
    return loadPersonas();
  });
  const [activePersonaId, setActivePersonaIdState] = useState<string | null>(() => {
    if (typeof window === "undefined") return null;
    return getActivePersonaId();
  });
  const [personaStudioOpen, setPersonaStudioOpen] = useState(false);
  const [connectorContexts, setConnectorContexts] = useState<ConnectorContextMap>(
    () => loadConnectorContextMap(),
  );
  const [connectorDialogOpen, setConnectorDialogOpen] = useState(false);
  const connectorContextsRef = useRef<ConnectorContextMap>(connectorContexts);

  const commitConnectorContexts = useCallback((next: ConnectorContextMap) => {
    connectorContextsRef.current = next;
    setConnectorContexts(next);
    saveConnectorContextMap(next);
  }, []);

  // One-click GitHub OAuth return: `?github_oauth=connected|error&reason=…`.
  // Consumed once on load: refresh the connector status, show a localized
  // banner, and strip the params from the URL without a reload.
  const connectorStrings = t.connectors;
  const oauthCallbackHandledRef = useRef(false);
  useEffect(() => {
    if (oauthCallbackHandledRef.current) return;
    oauthCallbackHandledRef.current = true;
    const outcome = consumeGitHubOAuthCallbackParams();
    if (!outcome) return;
    const oauthBanner: WorkspaceBanner =
      outcome.status === "connected"
        ? {
            id: createClientId(),
            tone: "info",
            title: connectorStrings.bannerTitle,
            description: connectorStrings.oauthConnected,
          }
        : {
            id: createClientId(),
            tone: "warning",
            title: connectorStrings.oauthErrorTitle,
            description: describeGitHubOAuthReason(outcome.reason, connectorStrings),
            actionLabel: connectorStrings.bannerAction,
            actionKind: "connect-github",
          };
    // Show the banner once the connector status has been refreshed (the
    // store resolves even on failure, so the banner always appears).
    const show = () => setBanner(oauthBanner);
    void refreshConnectionStatus().then(show, show);
  }, [connectorStrings]);

  const openCommandPalette = useCallback(() => setCommandPaletteOpen(true), []);
  const closeCommandPalette = useCallback(() => setCommandPaletteOpen(false), []);

  const cancelArtifactRepair = useCallback(() => {
    repairRequestSeqRef.current += 1;
    repairAbortControllerRef.current?.abort();
    repairAbortControllerRef.current = null;
    repairInFlightRef.current = false;
    setArtifactRepair(INITIAL_ARTIFACT_REPAIR_STATE);
  }, []);

  const discardArtifactRepair = useCallback(() => {
    repairRequestSeqRef.current += 1;
    repairAbortControllerRef.current?.abort();
    repairAbortControllerRef.current = null;
    repairInFlightRef.current = false;
    setArtifactRepair(INITIAL_ARTIFACT_REPAIR_STATE);
  }, []);

  const openArtifactPreview = useCallback((artifact: Artifact) => {
    const nextKey = buildArtifactKey(artifact);
    if (activeArtifactKeyRef.current !== nextKey) {
      repairRequestSeqRef.current += 1;
      repairAbortControllerRef.current?.abort();
      repairAbortControllerRef.current = null;
      repairInFlightRef.current = false;
      setArtifactRepair(INITIAL_ARTIFACT_REPAIR_STATE);
    }
    activeArtifactKeyRef.current = nextKey;
    setActiveArtifact(artifact);
    setArtifactPreviewOpen(true);
  }, []);

  const closeArtifactPreview = useCallback(() => {
    repairRequestSeqRef.current += 1;
    repairAbortControllerRef.current?.abort();
    repairAbortControllerRef.current = null;
    repairInFlightRef.current = false;
    activeArtifactKeyRef.current = null;
    setArtifactRepair(INITIAL_ARTIFACT_REPAIR_STATE);
    setArtifactPreviewOpen(false);
    setActiveArtifact(null);
  }, []);

  const openPersonaStudio = useCallback(() => setPersonaStudioOpen(true), []);
  const closePersonaStudio = useCallback(() => setPersonaStudioOpen(false), []);

  const setActivePersona = useCallback((id: string | null) => {
    setActivePersonaIdState(id);
    setActivePersonaId(id);
    if (id) {
      toast.success(t.persona.activatedToast);
    } else {
      toast.success(t.persona.deactivatedToast);
    }
  }, [t.persona.activatedToast, t.persona.deactivatedToast]);

  const handleCreatePersona = useCallback((
    data: Omit<Persona, "id" | "createdAt" | "updatedAt" | "isBuiltIn">
  ) => {
    const newPersona = createPersona(data);
    setPersonas(loadPersonas());
    toast.success(t.persona.createdToast);
    return newPersona;
  }, [t.persona.createdToast]);

  const handleUpdatePersona = useCallback((
    id: string,
    patch: Partial<Omit<Persona, "id" | "createdAt" | "isBuiltIn">>
  ) => {
    const updated = updatePersona(id, patch);
    if (updated) {
      setPersonas(loadPersonas());
      toast.success(t.persona.updatedToast);
    }
    return updated;
  }, [t.persona.updatedToast]);

  const handleDeletePersona = useCallback((id: string) => {
    const persona = personas.find((p) => p.id === id);
    if (persona?.isBuiltIn) {
      toast.error(t.persona.cannotDeleteBuiltIn);
      return false;
    }
    const success = deletePersona(id);
    if (success) {
      setPersonas(loadPersonas());
      if (activePersonaId === id) {
        setActivePersona(null);
      }
      toast.success(t.persona.deletedToast);
    }
    return success;
  }, [personas, activePersonaId, setActivePersona, t.persona.cannotDeleteBuiltIn, t.persona.deletedToast]);

  const handleDuplicatePersona = useCallback((id: string) => {
    const duplicated = duplicatePersona(id);
    if (duplicated) {
      setPersonas(loadPersonas());
      toast.success(t.persona.duplicatedToast);
    }
    return duplicated;
  }, [t.persona.duplicatedToast]);

  const composerTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const loadControllerRef = useRef<AbortController | null>(null);
  const activeStreamTargetRef = useRef<{
    conversationId: string;
    assistantMessageId: string;
  } | null>(null);
  const persistedConversationIdsRef = useRef<Set<string>>(
    new Set((bootstrap?.initialConversations ?? []).map((conv) => conv.id)),
  );
  const objectUrlsRef = useRef<Set<string>>(new Set());
  const hydratedPrefsRef = useRef(false);
  const isSendingRef = useRef(false);

  // Apply stored DB theme and language once when authenticated session boots.
  useEffect(() => {
    if (hydratedPrefsRef.current || !serverDbPreferences) return;
    hydratedPrefsRef.current = true;
    setTheme(serverDbPreferences.theme);
    setLocale(serverDbPreferences.language);
  }, [serverDbPreferences, setLocale, setTheme]);

  useEffect(() => {
    const trackedUrls = objectUrlsRef.current;
    return () => {
      abortControllerRef.current?.abort();
      loadControllerRef.current?.abort();
      repairAbortControllerRef.current?.abort();
      repairInFlightRef.current = false;
      for (const url of trackedUrls) {
        URL.revokeObjectURL(url);
      }
      trackedUrls.clear();
    };
  }, []);

  const refreshAccountUsage = useCallback(async () => {
    if (!supabaseConfigured || !isAuthenticated) return;
    try {
      const res = await fetch("/api/account/usage", {
        method: "GET",
        cache: "no-store",
      });
      if (!res.ok) return;
      const data = (await res.json()) as AccountUsageSnapshot;
      if (data && (data.plan === "free" || data.plan === "pro")) {
        setAccountUsage(data);
      }
    } catch {
      // Non-blocking background sync.
    }
  }, [isAuthenticated, supabaseConfigured]);

  const applyAccountUsage = useCallback((snapshot: AccountUsageSnapshot) => {
    setAccountUsage(snapshot);
  }, []);

  const openUpgradePrompt = useCallback((model: AIModelConfig) => {
    setUpgradePromptModel(model);
  }, []);

  const closeUpgradePrompt = useCallback(() => {
    setUpgradePromptModel(null);
  }, []);

  const activeConversation = useMemo(
    () =>
      conversations.find((conv) => conv.id === activeConversationId) ?? null,
    [conversations, activeConversationId],
  );

  const activePersona = useMemo(
    () => personas.find((p) => p.id === activePersonaId) ?? null,
    [personas, activePersonaId],
  );

  const groupedConversations = useMemo(
    () => groupConversations(conversations, searchQuery),
    [conversations, searchQuery],
  );

  const selectedModel = useMemo(
    () => getModelById(selectedModelId),
    [selectedModelId],
  );

  const userProfile = useMemo<UserProfileSummary>(() => {
    if (serverUserProfile) {
      return serverUserProfile;
    }
    return {
      displayName: t.profile.guestName,
      email: null,
      avatarUrl: null,
      isAuthenticated: false,
    };
  }, [serverUserProfile, t.profile.guestName]);

  const persistPreferencesRemote = useCallback(
    async (payload: Record<string, unknown>) => {
      if (!isAuthenticated) return;
      try {
        await fetch("/api/preferences", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
      } catch {
        // Non-blocking background sync.
      }
    },
    [isAuthenticated],
  );

  const syncAppearanceToDb = useCallback(
    (patch: {
      readonly theme?: "dark" | "light" | "system";
      readonly language?: "en" | "ar";
    }) => {
      void persistPreferencesRemote(patch);
    },
    [persistPreferencesRemote],
  );

  const focusComposer = useCallback(() => {
    requestAnimationFrame(() => {
      composerTextareaRef.current?.focus();
    });
  }, []);

  const clearAttachments = useCallback(() => {
    setAttachments((prev) => {
      for (const item of prev) {
        if (item.previewUrl) {
          URL.revokeObjectURL(item.previewUrl);
          objectUrlsRef.current.delete(item.previewUrl);
        }
      }
      return [];
    });
  }, []);

  const finalizeAbortedStreamMessage = useCallback(() => {
    const target = activeStreamTargetRef.current;
    if (!target) return;
    activeStreamTargetRef.current = null;

    setConversations((prev) =>
      prev.map((conv) => {
        if (conv.id !== target.conversationId) return conv;
        const nextMessages: ChatMessage[] = [];
        for (const msg of conv.messages) {
          if (msg.id !== target.assistantMessageId) {
            nextMessages.push(msg);
            continue;
          }
          const cleanedTools = msg.toolInvocations?.map((inv) =>
            inv.status === "running" ? { ...inv, status: "error" as const } : inv,
          );
          if (msg.content.trim().length > 0 || (cleanedTools?.length ?? 0) > 0) {
            nextMessages.push({
              ...msg,
              ...(cleanedTools ? { toolInvocations: cleanedTools } : {}),
              status: "complete",
            });
          }
        }
        return { ...conv, messages: nextMessages };
      }),
    );
  }, []);

  const toggleTool = useCallback((toolId: AIToolId) => {
    if (!isAllowedToolId(toolId)) return;
    setEnabledTools((prev) =>
      prev.includes(toolId)
        ? prev.filter((id) => id !== toolId)
        : [...prev, toolId],
    );
  }, []);

  const stopGeneration = useCallback(() => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    finalizeAbortedStreamMessage();
    setIsStreaming(false);
  }, [finalizeAbortedStreamMessage]);

  const startNewChat = useCallback(() => {
    stopGeneration();
    loadControllerRef.current?.abort();
    loadControllerRef.current = null;
    setIsLoadingConversation(false);
    setActiveConversationId(null);
    setSelectedModelIdState(preferences.defaultModelId);
    setComposerDraft("");
    clearAttachments();
    setBanner(null);
    setMobileSidebarOpen(false);
    closeArtifactPreview();
    commitConnectorContexts(
      withConnectorContext(connectorContextsRef.current, NEW_CHAT_KEY, null),
    );
    focusComposer();
  }, [clearAttachments, closeArtifactPreview, commitConnectorContexts, focusComposer, preferences.defaultModelId, stopGeneration]);

  const toggleSidebarCollapsed = useCallback(() => {
    setSidebarCollapsed((prev) => !prev);
  }, []);

  useKeyboardShortcuts({
    onNewChat: startNewChat,
    onToggleSidebar: toggleSidebarCollapsed,
    onOpenPalette: openCommandPalette,
  });

  const setSelectedModelId = useCallback(
    (nextModelId: VerifiedModelId) => {
      if (!isAllowedModelId(nextModelId)) return;
      const targetModel = getModelById(nextModelId);

      // Prompt upgrade when a Free-tier user selects a Pro-only model.
      if (isProModel(targetModel) && !canAccessProModels) {
        setUpgradePromptModel(targetModel);
        return;
      }

      setSelectedModelIdState(nextModelId);
      if (activeConversationId) {
        setConversations((prev) =>
          prev.map((conv) =>
            conv.id === activeConversationId
              ? { ...conv, modelId: nextModelId }
              : conv,
          ),
        );
        if (
          isAuthenticated &&
          persistedConversationIdsRef.current.has(activeConversationId)
        ) {
          void fetch(`/api/conversations/${activeConversationId}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ model: nextModelId }),
          }).catch(() => undefined);
        }
      }
    },
    [canAccessProModels, activeConversationId, isAuthenticated],
  );

  const loadPersistedConversation = useCallback(
    async (conversationId: string, showSkeleton: boolean) => {
      if (
        !isAuthenticated ||
        !persistedConversationIdsRef.current.has(conversationId)
      ) {
        setIsLoadingConversation(false);
        return;
      }

      loadControllerRef.current?.abort();
      const controller = new AbortController();
      loadControllerRef.current = controller;

      if (showSkeleton) {
        setIsLoadingConversation(true);
      }

      try {
        const res = await fetch(`/api/conversations/${conversationId}`, {
          method: "GET",
          signal: controller.signal,
        });

        if (!res.ok) {
          throw new Error(`HTTP_${res.status}`);
        }

        const json = (await res.json()) as { conversation?: Conversation };
        if (controller.signal.aborted) return;

        if (json.conversation) {
          persistedConversationIdsRef.current.add(json.conversation.id);
          setConversations((prev) =>
            prev.map((conv) =>
              conv.id === conversationId ? json.conversation! : conv,
            ),
          );
          const convModel = getModelById(json.conversation.modelId);
          setSelectedModelIdState(
            isProModel(convModel) && !canAccessProModels
              ? DEFAULT_MODEL_ID
              : convModel.id,
          );
        }
        setBanner(null);
      } catch (err) {
        if (
          controller.signal.aborted ||
          (err instanceof Error && err.name === "AbortError")
        ) {
          return;
        }
        setBanner({
          id: createClientId(),
          tone: "error",
          title: t.chat.loadConversationErrorTitle,
          description: t.chat.loadConversationErrorDesc,
          actionLabel: t.chat.retryAction,
          actionKind: "retry-load",
        });
      } finally {
        if (loadControllerRef.current === controller) {
          setIsLoadingConversation(false);
        }
      }
    },
    [
      canAccessProModels,
      isAuthenticated,
      t.chat.loadConversationErrorDesc,
      t.chat.loadConversationErrorTitle,
      t.chat.retryAction,
    ],
  );

  const selectConversation = useCallback(
    (conversationId: string) => {
      const target = conversations.find((conv) => conv.id === conversationId);
      if (!target) return;

      if (isStreaming) {
        stopGeneration();
      }

      setActiveConversationId(conversationId);
      const targetModel = getModelById(target.modelId);
      setSelectedModelIdState(
        isProModel(targetModel) && !canAccessProModels
          ? DEFAULT_MODEL_ID
          : targetModel.id,
      );
      setBanner(null);
      setMobileSidebarOpen(false);
      closeArtifactPreview();

      if (
        isAuthenticated &&
        persistedConversationIdsRef.current.has(conversationId)
      ) {
        void loadPersistedConversation(
          conversationId,
          target.messages.length === 0,
        );
      }
    },
    [
      canAccessProModels,
      closeArtifactPreview,
      conversations,
      isAuthenticated,
      isStreaming,
      loadPersistedConversation,
      stopGeneration,
    ],
  );

  const retryLoadConversation = useCallback(() => {
    if (!activeConversationId) return;
    setBanner(null);
    void loadPersistedConversation(activeConversationId, true);
  }, [activeConversationId, loadPersistedConversation]);

  const renameConversation = useCallback(
    (conversationId: string, nextTitle: string) => {
      const trimmed = nextTitle.trim();
      if (!trimmed) return;
      const nowIso = new Date().toISOString();
      setConversations((prev) =>
        prev.map((conv) =>
          conv.id === conversationId
            ? { ...conv, title: trimmed, updatedAt: nowIso }
            : conv,
        ),
      );
      if (
        isAuthenticated &&
        persistedConversationIdsRef.current.has(conversationId)
      ) {
        void fetch(`/api/conversations/${conversationId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title: trimmed }),
        }).catch(() => undefined);
      }
      toast.success(t.dialogs.renamedToast);
    },
    [isAuthenticated, t.dialogs.renamedToast],
  );

  const togglePinConversation = useCallback(
    (conversationId: string) => {
      let nextPinned = false;
      setConversations((prev) =>
        prev.map((conv) => {
          if (conv.id !== conversationId) return conv;
          nextPinned = !conv.pinned;
          return { ...conv, pinned: nextPinned };
        }),
      );
      if (
        isAuthenticated &&
        persistedConversationIdsRef.current.has(conversationId)
      ) {
        void fetch(`/api/conversations/${conversationId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ pinned: nextPinned }),
        }).catch(() => undefined);
      }
      toast.success(
        nextPinned ? t.dialogs.pinnedToast : t.dialogs.unpinnedToast,
      );
    },
    [isAuthenticated, t.dialogs.pinnedToast, t.dialogs.unpinnedToast],
  );

  const deleteConversation = useCallback(
    (conversationId: string) => {
      if (activeStreamTargetRef.current?.conversationId === conversationId) {
        stopGeneration();
      }
      const wasPersisted =
        persistedConversationIdsRef.current.has(conversationId);
      persistedConversationIdsRef.current.delete(conversationId);
      commitConnectorContexts(
        withConnectorContext(connectorContextsRef.current, conversationId, null),
      );

      setConversations((prev) => {
        const target = prev.find((c) => c.id === conversationId);
        if (target) {
          for (const msg of target.messages) {
            for (const att of msg.attachments ?? []) {
              if (att.previewUrl) {
                URL.revokeObjectURL(att.previewUrl);
                objectUrlsRef.current.delete(att.previewUrl);
              }
            }
          }
        }
        return prev.filter((conv) => conv.id !== conversationId);
      });
      if (activeConversationId === conversationId) {
        setActiveConversationId(null);
        setBanner(null);
      }
      if (isAuthenticated && wasPersisted) {
        void fetch(`/api/conversations/${conversationId}`, {
          method: "DELETE",
        }).catch(() => undefined);
      }
      toast.success(t.dialogs.deletedToast);
    },
    [activeConversationId, commitConnectorContexts, isAuthenticated, stopGeneration, t.dialogs.deletedToast],
  );

  const addAttachmentFiles = useCallback(
    (incoming: FileList | readonly File[]) => {
      const files = Array.from(incoming);
      if (files.length === 0) return;

      const textPreviewJobs: Array<{ readonly id: string; readonly file: File }> = [];

      setAttachments((prev) => {
        const next = [...prev];
        for (const file of files) {
          if (next.length >= MAX_ATTACHMENTS_PER_MESSAGE) {
            toast.warning(t.composer.maxAttachmentsToast);
            break;
          }
          const validation = validateAttachmentFile(file);
          if (!validation.ok) {
            const errorMsg =
              validation.code === "blocked-type"
                ? t.composer.blockedFileToast
                : validation.code === "file-too-large"
                  ? t.composer.fileTooLargeToast
                  : validation.code === "empty-file"
                    ? t.composer.emptyFileToast
                    : t.composer.unsupportedFileToast;
            toast.error(errorMsg);
            continue;
          }

          if (validation.kind === "image") {
            const existingImages = next.filter(
              (item) => item.kind === "image",
            ).length;
            if (existingImages >= MAX_IMAGE_ATTACHMENTS_PER_MESSAGE) {
              toast.warning(
                locale === "ar"
                  ? `يمكنك إرفاق صورتين (${MAX_IMAGE_ATTACHMENTS_PER_MESSAGE}) كحد أقصى في كل رسالة.`
                  : `You can attach up to ${MAX_IMAGE_ATTACHMENTS_PER_MESSAGE} images per message.`,
              );
              continue;
            }
          }

          const itemId = createClientId();
          let previewUrl: string | undefined;
          if (validation.kind === "image" && typeof URL !== "undefined") {
            previewUrl = URL.createObjectURL(file);
            objectUrlsRef.current.add(previewUrl);
          } else if (
            validation.kind !== "image" &&
            file.type.toLowerCase() !== "application/pdf" &&
            !file.name.toLowerCase().endsWith(".pdf")
          ) {
            textPreviewJobs.push({ id: itemId, file });
          }

          next.push({
            id: itemId,
            name: file.name,
            mimeType: file.type || "application/octet-stream",
            sizeBytes: file.size,
            kind: validation.kind,
            previewUrl,
            file,
          });
        }
        return next;
      });

      for (const job of textPreviewJobs) {
        void job.file
          .slice(0, 6_000)
          .text()
          .then((snippet) => {
            if (!snippet) return;
            setAttachments((curr) =>
              curr.map((item) =>
                item.id === job.id ? { ...item, textExcerpt: snippet } : item,
              ),
            );
          })
          .catch(() => undefined);
      }
    },
    [
      locale,
      t.composer.blockedFileToast,
      t.composer.emptyFileToast,
      t.composer.fileTooLargeToast,
      t.composer.maxAttachmentsToast,
      t.composer.unsupportedFileToast,
    ],
  );

  const removeAttachment = useCallback((attachmentId: string) => {
    setAttachments((prev) => {
      const target = prev.find((item) => item.id === attachmentId);
      if (target?.previewUrl) {
        URL.revokeObjectURL(target.previewUrl);
        objectUrlsRef.current.delete(target.previewUrl);
      }
      return prev.filter((item) => item.id !== attachmentId);
    });
  }, []);

  const executeChatStream = useCallback(
    async (params: {
      readonly localConversationId: string;
      readonly assistantMessageId: string;
      readonly userMessageId: string;
      readonly modelId: VerifiedModelId;
      readonly historyForApi: readonly {
        readonly role: "user" | "assistant";
        readonly content: string;
        readonly attachments?: readonly SerializedChatAttachment[];
      }[];
      readonly regenerate: boolean;
      readonly versionId?: string;
      readonly isNewVersion: boolean;
    }) => {
      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;

      let resolvedConvId = params.localConversationId;
      activeStreamTargetRef.current = {
        conversationId: resolvedConvId,
        assistantMessageId: params.assistantMessageId,
      };

      setIsStreaming(true);
      setBanner(null);

      const isAlreadyPersisted =
        persistedConversationIdsRef.current.has(params.localConversationId);

      const activePersona = personas.find((p) => p.id === activePersonaId);
      const effectiveSystemInstruction = activePersona?.systemPrompt ?? preferences.systemInstruction;

      const versionId = params.versionId ?? createVersionId();
      const nowIso = new Date().toISOString();

      // If this is a new version on an existing assistant message, initialize the version
      if (params.isNewVersion) {
        const initialVersion: AssistantMessageVersion = {
          id: versionId,
          content: "",
          modelId: params.modelId,
          createdAt: nowIso,
          status: "streaming",
        };

        setConversations((prev) =>
          prev.map((conv) => {
            if (conv.id !== resolvedConvId) return conv;
            return {
              ...conv,
              updatedAt: nowIso,
              modelId: params.modelId,
              messages: conv.messages.map((msg) => {
                if (msg.id !== params.assistantMessageId || msg.role !== "assistant") {
                  return msg;
                }
                const existingVersions = msg.versions ?? [];
                const newVersions = [...existingVersions, initialVersion];
                if (newVersions.length > MAX_VERSIONS) {
                  newVersions.shift();
                }
                return {
                  ...msg,
                  versions: newVersions,
                  activeVersionIndex: newVersions.length - 1,
                  content: "",
                  modelId: params.modelId,
                  status: "streaming",
                };
              }),
            };
          }),
        );
      }

      try {
        const sendChatRequest = () => fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            ...(isAlreadyPersisted
              ? { conversationId: params.localConversationId }
              : {}),
            model: params.modelId,
            messages: params.historyForApi.slice(-60),
            enabledTools,
            systemInstruction: effectiveSystemInstruction || undefined,
            locale,
            regenerate: params.regenerate,
            // Only attached normal chats on tool-capable models; otherwise the body is unchanged.
            ...buildConnectorRequestFields(
              connectorContextsRef.current[params.localConversationId],
              getModelById(params.modelId),
            ),
          }),
        });

        let res = await sendChatRequest();

        // Transient quota-verification failure: auto-retry once after Retry-After (<= 3s).
        if (res.status === 503 && !controller.signal.aborted) {
          let peek: ApiErrorPayload = {};
          try {
            peek = (await res.clone().json()) as ApiErrorPayload;
          } catch {
            // Non-JSON error body.
          }
          if (peek.error === "QUOTA_UNAVAILABLE") {
            await waitWithAbort(
              parseRetryAfterSeconds(res.headers.get("Retry-After")) * 1000,
              controller.signal,
            );
            if (controller.signal.aborted) return;
            res = await sendChatRequest();
          }
        }

        if (!res.ok || !res.body) {
          let errPayload: ApiErrorPayload = {};
          try {
            errPayload = (await res.json()) as ApiErrorPayload;
          } catch {
            // Non-JSON error body.
          }

          if (controller.signal.aborted) return;

          const errCode = errPayload.error ?? "";

          if (errCode === "SUPABASE_NOT_CONFIGURED") {
            setConversations((prev) =>
              prev.map((conv) =>
                conv.id === resolvedConvId
                  ? {
                      ...conv,
                      messages: conv.messages.map((m) =>
                        m.id === params.assistantMessageId && m.role === "assistant"
                          ? {
                              ...m,
                              versions: m.versions?.map((v) =>
                                v.id === versionId
                                  ? { ...v, status: "error", errorMessage: t.chat.supabaseSetupDesc }
                                  : v,
                              ),
                              activeVersionIndex: m.versions?.findIndex((v) => v.id === versionId) ?? 0,
                              content: "",
                              status: "error",
                              errorMessage: t.chat.supabaseSetupDesc,
                            }
                          : m,
                      ),
                    }
                  : conv,
              ),
            );
            setBanner({
              id: createClientId(),
              tone: "warning",
              title: t.chat.supabaseSetupTitle,
              description: t.chat.supabaseSetupDesc,
            });
            return;
          }

          if (errCode === "PROVIDER_NOT_CONFIGURED") {
            const baseProviderDesc =
              errPayload.provider === "openai-compatible"
                ? t.chat.cloudProviderSetupDesc
                : t.chat.providerSetupDesc;
            const missingLabel =
              errPayload.missingKeys && errPayload.missingKeys.length > 0
                ? `${baseProviderDesc} (${errPayload.missingKeys.join(", ")})`
                : baseProviderDesc;

            setConversations((prev) =>
              prev.map((conv) =>
                conv.id === resolvedConvId
                  ? {
                      ...conv,
                      messages: conv.messages.map((m) =>
                        m.id === params.assistantMessageId && m.role === "assistant"
                          ? {
                              ...m,
                              versions: m.versions?.map((v) =>
                                v.id === versionId
                                  ? { ...v, status: "error", errorMessage: missingLabel }
                                  : v,
                              ),
                              activeVersionIndex: m.versions?.findIndex((v) => v.id === versionId) ?? 0,
                              content: "",
                              status: "error",
                              errorMessage: missingLabel,
                            }
                          : m,
                      ),
                    }
                  : conv,
              ),
            );
            setBanner({
              id: createClientId(),
              tone: "warning",
              title: t.chat.providerSetupTitle,
              description: missingLabel,
            });
            return;
          }

          if (res.status === 401 || errCode === "UNAUTHORIZED") {
            setConversations((prev) =>
              prev.map((conv) =>
                conv.id === resolvedConvId
                  ? {
                      ...conv,
                      messages: conv.messages.map((m) =>
                        m.id === params.assistantMessageId && m.role === "assistant"
                          ? {
                              ...m,
                              versions: m.versions?.map((v) =>
                                v.id === versionId
                                  ? { ...v, status: "error", errorMessage: t.chat.signInRequiredDesc }
                                  : v,
                              ),
                              activeVersionIndex: m.versions?.findIndex((v) => v.id === versionId) ?? 0,
                              content: "",
                              status: "error",
                              errorMessage: t.chat.signInRequiredDesc,
                            }
                          : m,
                      ),
                    }
                  : conv,
              ),
            );
            setBanner({
              id: createClientId(),
              tone: "info",
              title: t.chat.signInRequiredTitle,
              description: t.chat.signInRequiredDesc,
              actionLabel: t.profile.signIn,
              actionKind: "sign-in",
            });
            return;
          }

          if (res.status === 403 && errCode === "PRO_REQUIRED") {
            activeStreamTargetRef.current = null;
            setConversations((prev) =>
              prev.map((conv) =>
                conv.id === resolvedConvId
                  ? {
                      ...conv,
                      messages: conv.messages.map((m) =>
                        m.id === params.assistantMessageId && m.role === "assistant"
                          ? {
                              ...m,
                              versions: m.versions?.map((v) =>
                                v.id === versionId
                                  ? { ...v, status: "error", errorMessage: errPayload.message ?? t.billing.unlockModelDesc }
                                  : v,
                              ),
                              activeVersionIndex: m.versions?.findIndex((v) => v.id === versionId) ?? 0,
                              content: "",
                              status: "error",
                              errorMessage: errPayload.message ?? t.billing.unlockModelDesc,
                            }
                          : m,
                      ),
                    }
                  : conv,
              ),
            );
            setBanner({
              id: createClientId(),
              tone: "info",
              title: t.chat.proRequiredTitle,
              description: errPayload.message ?? t.billing.unlockModelDesc,
              actionLabel: t.billing.viewPlansCta,
              actionKind: "upgrade-pricing",
              upgradeMeta: { kind: "pro_required" },
            });
            void refreshAccountUsage();
            return;
          }

          if (res.status === 429 && errCode === "QUOTA_EXCEEDED") {
            activeStreamTargetRef.current = null;
            const quotaMsg = errPayload.message ?? t.chat.quotaExceededTitle;
            setConversations((prev) =>
              prev.map((conv) =>
                conv.id === resolvedConvId
                  ? {
                      ...conv,
                      messages: conv.messages.map((m) =>
                        m.id === params.assistantMessageId && m.role === "assistant"
                          ? {
                              ...m,
                              versions: m.versions?.map((v) =>
                                v.id === versionId
                                  ? { ...v, status: "error", errorMessage: quotaMsg }
                                  : v,
                              ),
                              activeVersionIndex: m.versions?.findIndex((v) => v.id === versionId) ?? 0,
                              content: "",
                              status: "error",
                              errorMessage: quotaMsg,
                            }
                          : m,
                      ),
                    }
                  : conv,
              ),
            );
            setBanner({
              id: createClientId(),
              tone: "warning",
              title: t.chat.quotaExceededTitle,
              description: quotaMsg,
              actionLabel: t.billing.viewPlansCta,
              actionKind: "upgrade-pricing",
              upgradeMeta: {
                kind: "quota_exceeded",
                ...(errPayload.resetAt ? { resetAt: errPayload.resetAt } : {}),
              },
            });
            void refreshAccountUsage();
            return;
          }

          if (errCode === "CONCURRENT_STREAM_ACTIVE") {
            activeStreamTargetRef.current = null;
            const safeMsg = errPayload.message ?? t.chat.streamErrorDefault;
            setConversations((prev) =>
              prev.map((conv) =>
                conv.id === resolvedConvId
                  ? {
                      ...conv,
                      messages: conv.messages.map((m) =>
                        m.id === params.assistantMessageId && m.role === "assistant"
                          ? {
                              ...m,
                              versions: m.versions?.map((v) =>
                                v.id === versionId
                                  ? { ...v, status: "error", errorMessage: safeMsg }
                                  : v,
                              ),
                              activeVersionIndex: m.versions?.findIndex((v) => v.id === versionId) ?? 0,
                              content: "",
                              status: "error",
                              errorMessage: safeMsg,
                            }
                          : m,
                      ),
                    }
                  : conv,
              ),
            );
            setBanner({
              id: createClientId(),
              tone: "warning",
              title: t.chat.concurrentStreamTitle,
              description: safeMsg,
              actionLabel: t.chat.regenerateResponse,
              actionKind: "regenerate",
            });
            return;
          }

          if (res.status === 429 || errCode === "RATE_LIMITED") {
            const safeMsg = errPayload.message ?? t.chat.streamErrorDefault;
            setConversations((prev) =>
              prev.map((conv) =>
                conv.id === resolvedConvId
                  ? {
                      ...conv,
                      messages: conv.messages.map((m) =>
                        m.id === params.assistantMessageId && m.role === "assistant"
                          ? {
                              ...m,
                              versions: m.versions?.map((v) =>
                                v.id === versionId
                                  ? { ...v, status: "error", errorMessage: safeMsg }
                                  : v,
                              ),
                              activeVersionIndex: m.versions?.findIndex((v) => v.id === versionId) ?? 0,
                              content: "",
                              status: "error",
                              errorMessage: safeMsg,
                            }
                          : m,
                      ),
                    }
                  : conv,
              ),
            );
            setBanner({
              id: createClientId(),
              tone: "warning",
              title: t.chat.rateLimitedTitle,
              description: safeMsg,
              actionLabel: t.chat.regenerateResponse,
              actionKind: "regenerate",
            });
            return;
          }

          const fallbackMsg = errPayload.message ?? t.chat.streamErrorDefault;
          const needsReconnect = isReconnectErrorCode(errCode);
          setConversations((prev) =>
            prev.map((conv) =>
              conv.id === resolvedConvId
                ? {
                    ...conv,
                    messages: conv.messages.map((m) =>
                      m.id === params.assistantMessageId && m.role === "assistant"
                        ? {
                            ...m,
                            versions: m.versions?.map((v) =>
                              v.id === versionId
                                ? { ...v, status: "error", errorMessage: fallbackMsg }
                                : v,
                            ),
                            activeVersionIndex: m.versions?.findIndex((v) => v.id === versionId) ?? 0,
                            content: "",
                            status: "error",
                            errorMessage: fallbackMsg,
                          }
                        : m,
                    ),
                  }
                : conv,
            ),
          );
          setBanner(
            needsReconnect
              ? {
                  id: createClientId(),
                  tone: "warning",
                  title: t.connectors.bannerTitle,
                  description:
                    errCode === "CONNECTOR_AUTH_INVALID"
                      ? t.connectors.toolAuthInvalid
                      : t.connectors.toolNotConnected,
                  actionLabel: t.connectors.bannerAction,
                  actionKind: "connect-github",
                }
              : {
                  id: createClientId(),
                  tone: "error",
                  title: t.chat.streamErrorTitle,
                  description: fallbackMsg,
                  actionLabel: t.chat.regenerateResponse,
                  actionKind: "regenerate",
                },
          );
          return;
        }

        for await (const event of parseChatSseStream(
          res.body,
          controller.signal,
        )) {
          if (controller.signal.aborted) break;

          if (event.type === "meta") {
            const nextConvId = event.conversationId;
            const prevConvId = resolvedConvId;
            resolvedConvId = nextConvId;
            persistedConversationIdsRef.current.add(nextConvId);
            if (prevConvId !== nextConvId) {
              commitConnectorContexts(
                moveConnectorContext(connectorContextsRef.current, prevConvId, nextConvId),
              );
            }

            activeStreamTargetRef.current = {
              conversationId: nextConvId,
              assistantMessageId: params.assistantMessageId,
            };

            setConversations((prev) =>
              prev.map((conv) => {
                if (conv.id !== prevConvId && conv.id !== nextConvId) {
                  return conv;
                }
                return {
                  ...conv,
                  id: nextConvId,
                  title: event.title || conv.title,
                  modelId: event.model,
                  messages: conv.messages.map((msg) => {
                    const updatedMsg = {
                      ...msg,
                      conversationId: nextConvId,
                    };
                    if (
                      event.userMessageId &&
                      msg.id === params.userMessageId
                    ) {
                      const mergedAttachments = event.attachments
                        ? event.attachments.map((serverAtt) => {
                            const localMatch = msg.attachments?.find(
                              (a) => a.id === serverAtt.id,
                            );
                            return {
                              ...serverAtt,
                              previewUrl:
                                localMatch?.previewUrl ?? serverAtt.previewUrl,
                              textExcerpt:
                                localMatch?.textExcerpt ?? serverAtt.textExcerpt,
                            };
                          })
                        : msg.attachments;

                      return {
                        ...updatedMsg,
                        id: event.userMessageId,
                        ...(mergedAttachments
                          ? { attachments: mergedAttachments }
                          : {}),
                      };
                    }
                    return updatedMsg;
                  }),
                };
              }),
            );

            setActiveConversationId((curr) =>
              curr === prevConvId ? nextConvId : curr,
            );
          } else if (event.type === "delta") {
            const targetConvId = resolvedConvId;
            setConversations((prev) =>
              prev.map((conv) => {
                if (conv.id !== targetConvId) return conv;
                return {
                  ...conv,
                  updatedAt: new Date().toISOString(),
                  messages: conv.messages.map((msg) => {
                    if (msg.id !== params.assistantMessageId || msg.role !== "assistant") {
                      return msg;
                    }
                    // First-generation replies have no `versions` yet: stream into the message itself.
                    if (!msg.versions) {
                      return { ...msg, content: msg.content + event.text };
                    }
                    const versions = msg.versions.map((v) =>
                      v.id === versionId ? { ...v, content: v.content + event.text } : v,
                    );
                    const activeVersion = versions?.find((v) => v.id === versionId);
                    return {
                      ...msg,
                      versions,
                      content: activeVersion?.content ?? msg.content,
                    };
                  }),
                };
              }),
            );
          } else if (event.type === "tool_call") {
            const targetConvId = resolvedConvId;
            const nextCall: ToolInvocation = {
              callId: event.callId,
              toolName: event.toolName,
              args: event.args,
              status: "running",
            };
            setConversations((prev) =>
              prev.map((conv) => {
                if (conv.id !== targetConvId) return conv;
                return {
                  ...conv,
                  updatedAt: new Date().toISOString(),
                  messages: conv.messages.map((msg) => {
                    if (msg.id !== params.assistantMessageId || msg.role !== "assistant") {
                      return msg;
                    }
                    if (!msg.versions) {
                      const withoutDup = (msg.toolInvocations ?? []).filter(
                        (i) => i.callId !== event.callId,
                      );
                      return { ...msg, toolInvocations: [...withoutDup, nextCall] };
                    }
                    const versions = msg.versions.map((v) => {
                      if (v.id !== versionId) return v;
                      const existing = v.toolInvocations ?? [];
                      const withoutDup = existing.filter(
                        (i) => i.callId !== event.callId,
                      );
                      return {
                        ...v,
                        toolInvocations: [...withoutDup, nextCall],
                      };
                    });
                    const activeVersion = versions?.find((v) => v.id === versionId);
                    return {
                      ...msg,
                      versions,
                      toolInvocations: activeVersion?.toolInvocations ?? msg.toolInvocations,
                    };
                  }),
                };
              }),
            );
          } else if (event.type === "tool_result") {
            const targetConvId = resolvedConvId;
            setConversations((prev) =>
              prev.map((conv) => {
                if (conv.id !== targetConvId) return conv;
                return {
                  ...conv,
                  updatedAt: new Date().toISOString(),
                  messages: conv.messages.map((msg) => {
                    if (msg.id !== params.assistantMessageId || msg.role !== "assistant") {
                      return msg;
                    }
                    const applyResult = (inv: ToolInvocation): ToolInvocation =>
                      inv.callId === event.callId
                        ? {
                            ...inv,
                            status: event.ok
                              ? ("success" as const)
                              : ("error" as const),
                            summary: event.summary,
                            durationMs: event.durationMs,
                            ...(event.data ? { data: event.data } : {}),
                            ...(event.errorCode ? { errorCode: event.errorCode } : {}),
                          }
                        : inv;
                    if (!msg.versions) {
                      return {
                        ...msg,
                        toolInvocations: (msg.toolInvocations ?? []).map(applyResult),
                      };
                    }
                    const versions = msg.versions.map((v) => {
                      if (v.id !== versionId) return v;
                      return {
                        ...v,
                        toolInvocations: (v.toolInvocations ?? []).map(applyResult),
                      };
                    });
                    const activeVersion = versions?.find((v) => v.id === versionId);
                    return {
                      ...msg,
                      versions,
                      toolInvocations: activeVersion?.toolInvocations ?? msg.toolInvocations,
                    };
                  }),
                };
              }),
            );
            if (isReconnectErrorCode(event.errorCode)) {
              setBanner({
                id: createClientId(),
                tone: "warning",
                title: t.connectors.bannerTitle,
                description:
                  event.errorCode === "CONNECTOR_AUTH_INVALID"
                    ? t.connectors.toolAuthInvalid
                    : t.connectors.toolNotConnected,
                actionLabel: t.connectors.bannerAction,
                actionKind: "connect-github",
              });
            } else if (event.errorCode === "CONNECTOR_PROPOSAL_LIMIT") {
              setBanner({
                id: createClientId(),
                tone: "info",
                title: t.connectors.bannerTitle,
                description: t.connectors.toolProposalLimit,
              });
            }
          } else if (event.type === "citations") {
            const targetConvId = resolvedConvId;
            setConversations((prev) =>
              prev.map((conv) => {
                if (conv.id !== targetConvId) return conv;
                return {
                  ...conv,
                  messages: conv.messages.map((msg) => {
                    if (msg.id !== params.assistantMessageId || msg.role !== "assistant") {
                      return msg;
                    }
                    if (!msg.versions) {
                      return {
                        ...msg,
                        citations: event.citations,
                        ...(event.searchQueries ? { searchQueries: event.searchQueries } : {}),
                      };
                    }
                    const versions = msg.versions.map((v) =>
                      v.id === versionId
                        ? {
                            ...v,
                            citations: event.citations,
                            ...(event.searchQueries
                              ? { searchQueries: event.searchQueries }
                              : {}),
                          }
                        : v,
                    );
                    const activeVersion = versions?.find((v) => v.id === versionId);
                    return {
                      ...msg,
                      versions,
                      citations: activeVersion?.citations ?? msg.citations,
                      searchQueries: activeVersion?.searchQueries ?? msg.searchQueries,
                    };
                  }),
                };
              }),
            );
          } else if (event.type === "done") {
            const targetConvId = resolvedConvId;
            const finalId =
              event.assistantMessageId ?? params.assistantMessageId;
            activeStreamTargetRef.current = null;

            setConversations((prev) =>
              prev.map((conv) => {
                if (conv.id !== targetConvId) return conv;
                return {
                  ...conv,
                  updatedAt: new Date().toISOString(),
                  messages: conv.messages.map((msg) => {
                    if (msg.id !== params.assistantMessageId || msg.role !== "assistant") {
                      return msg;
                    }
                    const versions = msg.versions?.map((v) =>
                      v.id === versionId
                        ? { ...v, id: finalId, status: "complete" as const }
                        : v,
                    );
                    const activeVersion = versions?.find((v) => v.id === finalId);
                    return {
                      ...msg,
                      id: finalId,
                      versions,
                      activeVersionIndex: versions?.findIndex((v) => v.id === finalId) ?? (msg.activeVersionIndex ?? 0),
                      content: activeVersion?.content ?? msg.content,
                      status: "complete",
                    };
                  }),
                };
              }),
            );
            const completeness = classifyFinishReason(event.finishReason);
            if (completeness !== "complete") {
              setBanner({
                id: createClientId(),
                tone: "warning",
                title: t.chat.incompleteReplyTitle,
                description:
                  completeness === "truncated"
                    ? t.chat.truncatedReplyDesc
                    : t.chat.incompleteReplyDesc,
                actionLabel: t.chat.regenerateResponse,
                actionKind: "regenerate",
              });
            }
            void refreshAccountUsage();
          } else if (event.type === "error") {
            const targetConvId = resolvedConvId;
            activeStreamTargetRef.current = null;

            setConversations((prev) =>
              prev.map((conv) => {
                if (conv.id !== targetConvId) return conv;
                return {
                  ...conv,
                  messages: conv.messages.map((msg) => {
                    if (msg.id !== params.assistantMessageId || msg.role !== "assistant") {
                      return msg;
                    }
                    const versions = msg.versions?.map((v) =>
                      v.id === versionId
                        ? { ...v, status: "error" as const, errorMessage: event.message }
                        : v,
                    );
                    const activeVersion = versions?.find((v) => v.id === versionId);
                    return {
                      ...msg,
                      versions,
                      activeVersionIndex: msg.versions?.findIndex((v) => v.id === versionId) ?? (msg.activeVersionIndex ?? 0),
                      content: activeVersion?.content ?? msg.content,
                      status: "error",
                      errorMessage: event.message,
                    };
                  }),
                };
              }),
            );
            setBanner({
              id: createClientId(),
              tone: "error",
              title: t.chat.streamErrorTitle,
              description: event.message,
              actionLabel: t.chat.regenerateResponse,
              actionKind: "regenerate",
            });
            void refreshAccountUsage();
          }
        }

        // Stream closed without an explicit done frame: keep the partial reply but flag it as incomplete.
        if (!controller.signal.aborted && activeStreamTargetRef.current) {
          finalizeAbortedStreamMessage();
          setBanner({
            id: createClientId(),
            tone: "warning",
            title: t.chat.incompleteReplyTitle,
            description: t.chat.incompleteReplyDesc,
            actionLabel: t.chat.regenerateResponse,
            actionKind: "regenerate",
          });
          void refreshAccountUsage();
        }
      } catch (err) {
        if (
          controller.signal.aborted ||
          (err instanceof Error && err.name === "AbortError")
        ) {
          finalizeAbortedStreamMessage();
          return;
        }

        activeStreamTargetRef.current = null;
        setConversations((prev) =>
          prev.map((conv) =>
            conv.id === resolvedConvId
              ? {
                  ...conv,
                  messages: conv.messages.map((msg) => {
                    if (msg.id !== params.assistantMessageId || msg.role !== "assistant") {
                      return msg;
                    }
                    const versions = msg.versions?.map((v) =>
                      v.id === versionId
                        ? { ...v, status: "error" as const, errorMessage: t.chat.streamErrorDefault }
                        : v,
                    );
                    const activeVersion = versions?.find((v) => v.id === versionId);
                    return {
                      ...msg,
                      versions,
                      activeVersionIndex: msg.versions?.findIndex((v) => v.id === versionId) ?? (msg.activeVersionIndex ?? 0),
                      content: activeVersion?.content ?? msg.content,
                      status: "error",
                      errorMessage: t.chat.streamErrorDefault,
                    };
                  }),
                }
              : conv,
          ),
        );
        setBanner({
          id: createClientId(),
          tone: "error",
          title: t.chat.streamErrorTitle,
          description: t.chat.streamErrorDefault,
          actionLabel: t.chat.regenerateResponse,
          actionKind: "regenerate",
        });
      } finally {
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
          setIsStreaming(false);
        }
      }
    },
    [
      enabledTools,
      finalizeAbortedStreamMessage,
      locale,
      personas,
      activePersonaId,
      preferences.systemInstruction,
      refreshAccountUsage,
      t.billing.unlockModelDesc,
      t.billing.viewPlansCta,
      t.chat.cloudProviderSetupDesc,
      t.chat.concurrentStreamTitle,
      t.chat.incompleteReplyDesc,
      t.chat.incompleteReplyTitle,
      t.chat.proRequiredTitle,
      t.chat.providerSetupDesc,
      t.chat.providerSetupTitle,
      t.chat.quotaExceededTitle,
      t.chat.rateLimitedTitle,
      t.chat.regenerateResponse,
      t.chat.signInRequiredDesc,
      t.chat.signInRequiredTitle,
      t.chat.streamErrorDefault,
      t.chat.streamErrorTitle,
      t.chat.supabaseSetupDesc,
      t.chat.supabaseSetupTitle,
      t.chat.truncatedReplyDesc,
      t.connectors.bannerAction,
      t.connectors.bannerTitle,
      t.connectors.toolAuthInvalid,
      t.connectors.toolNotConnected,
      t.connectors.toolProposalLimit,
      commitConnectorContexts,
      t.profile.signIn,
    ],
  );

  const sendMessage = useCallback(
    (overrideContent?: string) => {
      if (isStreaming) return;
      if (isSendingRef.current) return;
      isSendingRef.current = true;

      const rawContent = overrideContent ?? composerDraft;
      const trimmed = rawContent.trim();
      const pendingAttachments = [...attachments];
      if (!trimmed && pendingAttachments.length === 0) {
        isSendingRef.current = false;
        return;
      }

      const nowIso = new Date().toISOString();
      const targetConversationId = activeConversationId ?? createClientId();
      if (activeConversationId === null) {
        // First message of a new chat: bind the draft attachment to this conversation only.
        commitConnectorContexts(
          moveConnectorContext(
            connectorContextsRef.current,
            NEW_CHAT_KEY,
            targetConversationId,
          ),
        );
      }
      const existingConversation = conversations.find(
        (c) => c.id === targetConversationId,
      );

      const computedTitle = deriveConversationTitle(
        trimmed || (pendingAttachments[0]?.name ?? ""),
        t.nav.untitledChat,
      );

      const messageAttachments: MessageAttachment[] = pendingAttachments.map(
        (att) => ({
          id: att.id,
          name: att.name,
          mimeType: att.mimeType,
          sizeBytes: att.sizeBytes,
          kind: att.kind,
          previewUrl: att.previewUrl,
          ...(att.storagePath ? { storagePath: att.storagePath } : {}),
          ...(att.textExcerpt ? { textExcerpt: att.textExcerpt } : {}),
        }),
      );

      const userMessageId = createClientId();
      const userMessage: ChatMessage = {
        id: userMessageId,
        conversationId: targetConversationId,
        role: "user",
        content: trimmed,
        createdAt: nowIso,
        modelId: selectedModelId,
        attachments:
          messageAttachments.length > 0 ? messageAttachments : undefined,
        status: isAuthenticated ? "complete" : "queued-local",
      };

      const assistantPlaceholderId = createClientId();
      const assistantPlaceholder: ChatMessage = {
        id: assistantPlaceholderId,
        conversationId: targetConversationId,
        role: "assistant",
        content: "",
        createdAt: nowIso,
        modelId: selectedModelId,
        status: "streaming",
      };

      if (overrideContent === undefined) {
        setComposerDraft("");
      }
      setAttachments([]);
      setActiveConversationId(targetConversationId);

      // Clear non-crashing setup guidance when Supabase or auth session isn't active yet.
      if (!supabaseConfigured) {
        setConversations((prev) => {
          if (existingConversation) {
            return prev.map((c) =>
              c.id === targetConversationId
                ? {
                    ...c,
                    updatedAt: nowIso,
                    modelId: selectedModelId,
                    messages: [...c.messages, userMessage],
                  }
                : c,
            );
          }
          return [
            {
              id: targetConversationId,
              title: computedTitle,
              createdAt: nowIso,
              updatedAt: nowIso,
              pinned: false,
              modelId: selectedModelId,
              messages: [userMessage],
            },
            ...prev,
          ];
        });
        setBanner({
          id: createClientId(),
          tone: "warning",
          title: t.chat.supabaseSetupTitle,
          description: t.chat.supabaseSetupDesc,
        });
        isSendingRef.current = false;
        return;
      }

      if (!isAuthenticated) {
        setConversations((prev) => {
          if (existingConversation) {
            return prev.map((c) =>
              c.id === targetConversationId
                ? {
                    ...c,
                    updatedAt: nowIso,
                    modelId: selectedModelId,
                    messages: [...c.messages, userMessage],
                  }
                : c,
            );
          }
          return [
            {
              id: targetConversationId,
              title: computedTitle,
              createdAt: nowIso,
              updatedAt: nowIso,
              pinned: false,
              modelId: selectedModelId,
              messages: [userMessage],
            },
            ...prev,
          ];
        });
        setBanner({
          id: createClientId(),
          tone: "info",
          title: t.chat.signInRequiredTitle,
          description: t.chat.signInRequiredDesc,
          actionLabel: t.profile.signIn,
          actionKind: "sign-in",
        });
        isSendingRef.current = false;
        return;
      }

      const priorMessages = (existingConversation?.messages ?? []).filter(
        (m) =>
          m.status !== "error" &&
          (m.content.trim().length > 0 || (m.attachments?.length ?? 0) > 0),
      );

      setConversations((prev) => {
        if (existingConversation) {
          return prev.map((c) =>
            c.id === targetConversationId
              ? {
                  ...c,
                  updatedAt: nowIso,
                  modelId: selectedModelId,
                  messages: [...c.messages, userMessage, assistantPlaceholder],
                }
              : c,
          );
        }
        return [
          {
            id: targetConversationId,
            title: computedTitle,
            createdAt: nowIso,
            updatedAt: nowIso,
            pinned: false,
            modelId: selectedModelId,
            messages: [userMessage, assistantPlaceholder],
          },
          ...prev,
        ];
      });

      void (async () => {
        try {
          const encodedAttachments =
            pendingAttachments.length > 0
              ? await encodeComposerAttachments(pendingAttachments)
              : undefined;

          const historyForApi = [
            ...priorMessages.map((m) => ({
              role: m.role,
              content: getActiveContent(m),
              ...(m.attachments && m.attachments.length > 0
                ? {
                    attachments: m.attachments.map((a) => ({
                      id: a.id,
                      name: a.name,
                      mimeType: a.mimeType,
                      sizeBytes: a.sizeBytes,
                      kind: a.kind,
                      ...(a.storagePath ? { storagePath: a.storagePath } : {}),
                    })),
                  }
                : {}),
            })),
            {
              role: "user" as const,
              content: trimmed,
              ...(encodedAttachments && encodedAttachments.length > 0
                ? { attachments: encodedAttachments }
                : {}),
            },
          ];

          await executeChatStream({
            localConversationId: targetConversationId,
            assistantMessageId: assistantPlaceholderId,
            userMessageId,
            modelId: selectedModelId,
            historyForApi,
            regenerate: false,
            isNewVersion: false,
          });
        } finally {
          isSendingRef.current = false;
        }
      })();
    },
    [
      activeConversationId,
      attachments,
      commitConnectorContexts,
      composerDraft,
      conversations,
      executeChatStream,
      isAuthenticated,
      isStreaming,
      selectedModelId,
      supabaseConfigured,
      t.chat.signInRequiredDesc,
      t.chat.signInRequiredTitle,
      t.chat.supabaseSetupDesc,
      t.chat.supabaseSetupTitle,
      t.nav.untitledChat,
      t.profile.signIn,
    ],
  );

  const fixArtifactWithAI = useCallback(
    (artifact: Artifact, errorLogs: readonly string[], currentCode: string) => {
      if (repairInFlightRef.current) return;
      if (errorLogs.length === 0 || currentCode.trim().length === 0) return;

      const artifactKey = buildArtifactKey(artifact);
      activeArtifactKeyRef.current = artifactKey;

      if (!supabaseConfigured || !isAuthenticated) {
        setArtifactRepair({
          status: "error",
          artifactKey,
          proposal: null,
          error: t.chat.artifactRepairSignInRequired,
          errorCode: "UNAUTHORIZED",
          canRetry: false,
        });
        return;
      }

      const repairLanguage = normalizeRepairLanguage(artifact.language);
      if (!repairLanguage) {
        setArtifactRepair({
          status: "error",
          artifactKey,
          proposal: null,
          error: t.chat.artifactRepairUnsupportedLang,
          errorCode: "UNSUPPORTED_LANGUAGE",
          canRetry: false,
        });
        return;
      }

      const seq = repairRequestSeqRef.current + 1;
      repairRequestSeqRef.current = seq;
      repairAbortControllerRef.current?.abort();
      const controller = new AbortController();
      repairAbortControllerRef.current = controller;
      repairInFlightRef.current = true;

      setArtifactRepair({
        status: "loading",
        artifactKey,
        proposal: null,
        error: null,
        errorCode: null,
        canRetry: false,
      });

      // Generate a fresh attempt identity on every explicit user repair/Retry click.
      // Transport retries inside `requestArtifactRepair` reuse this exact pair.
      const attemptIdentity = createArtifactRepairAttemptIdentity();

      void requestArtifactRepair({
        artifactKey,
        model: selectedModelId,
        language: repairLanguage,
        code: currentCode,
        errors: errorLogs,
        locale,
        attemptIdentity,
        signal: controller.signal,
        networkErrorFallback: t.chat.artifactRepairNetworkError,
      }).then((result) => {
        if (repairAbortControllerRef.current === controller) {
          repairAbortControllerRef.current = null;
        }
        if (repairRequestSeqRef.current !== seq) {
          return;
        }
        repairInFlightRef.current = false;

        if (activeArtifactKeyRef.current !== artifactKey) {
          setArtifactRepair(INITIAL_ARTIFACT_REPAIR_STATE);
          return;
        }

        if (result.ok) {
          setArtifactRepair({
            status: "success",
            artifactKey,
            proposal: result.proposal,
            error: null,
            errorCode: null,
            canRetry: false,
          });
        } else if (result.aborted) {
          setArtifactRepair(INITIAL_ARTIFACT_REPAIR_STATE);
        } else {
          setArtifactRepair({
            status: "error",
            artifactKey,
            proposal: null,
            error: result.message,
            errorCode: result.errorCode,
            canRetry: result.canRetry,
          });
        }

        void refreshAccountUsage();
      });
    },
    [
      isAuthenticated,
      locale,
      refreshAccountUsage,
      selectedModelId,
      supabaseConfigured,
      t.chat.artifactRepairNetworkError,
      t.chat.artifactRepairSignInRequired,
      t.chat.artifactRepairUnsupportedLang,
    ],
  );

  const regenerateLastResponse = useCallback(() => {
    if (isStreaming || !activeConversation) return;
    if (!supabaseConfigured || !isAuthenticated) return;

    const msgs = [...activeConversation.messages];
    let lastAssistantIndex = -1;
    let lastUserIndex = -1;
    for (let i = msgs.length - 1; i >= 0; i -= 1) {
      if (msgs[i]?.role === "assistant" && lastAssistantIndex === -1) {
        lastAssistantIndex = i;
      }
      if (msgs[i]?.role === "user") {
        lastUserIndex = i;
        break;
      }
    }
    if (lastUserIndex === -1 || lastAssistantIndex === -1) return;

    const keptMessages = msgs.slice(0, lastUserIndex + 1);
    const lastUserMessage = keptMessages[keptMessages.length - 1]!;
    const assistantMessage = msgs[lastAssistantIndex];
    if (!assistantMessage) return;
    const assistantMessageId = assistantMessage.id;
    const nowIso = new Date().toISOString();

    // Update the existing assistant message to add a new version
    setConversations((prev) =>
      prev.map((conv) =>
        conv.id === activeConversation.id
          ? {
              ...conv,
              updatedAt: nowIso,
              modelId: selectedModelId,
              messages: conv.messages.map((msg) => {
                if (msg.id !== assistantMessageId || msg.role !== "assistant") {
                  return msg;
                }
                // Keep existing versions, will add new version in executeChatStream
                return {
                  ...msg,
                  modelId: selectedModelId,
                };
              }),
            }
          : conv,
      ),
    );

    const historyForApi = keptMessages
      .filter((m) => getActiveContent(m).trim().length > 0 || (m.attachments?.length ?? 0) > 0)
      .map((m) => ({
        role: m.role,
        content: getActiveContent(m),
        ...(m.attachments && m.attachments.length > 0
          ? {
              attachments: m.attachments.map((a) => ({
                id: a.id,
                name: a.name,
                mimeType: a.mimeType,
                sizeBytes: a.sizeBytes,
                kind: a.kind,
                ...(a.storagePath ? { storagePath: a.storagePath } : {}),
              })),
            }
          : {}),
      }));

    void executeChatStream({
      localConversationId: activeConversation.id,
      assistantMessageId,
      userMessageId: lastUserMessage.id,
      modelId: selectedModelId,
      historyForApi,
      regenerate: true,
      isNewVersion: true,
    });
  }, [
    activeConversation,
    executeChatStream,
    isAuthenticated,
    isStreaming,
    selectedModelId,
    supabaseConfigured,
  ]);

  const setActiveVersion = useCallback((
    conversationId: string,
    assistantMessageId: string,
    versionIndex: number,
  ) => {
    setConversations((prev) =>
      prev.map((conv) => {
        if (conv.id !== conversationId) return conv;
        return {
          ...conv,
          messages: conv.messages.map((msg) => {
            if (msg.id !== assistantMessageId || msg.role !== "assistant" || !msg.versions) {
              return msg;
            }
            if (versionIndex < 0 || versionIndex >= msg.versions.length) {
              return msg;
            }
            const activeVersion = msg.versions[versionIndex];
            if (!activeVersion) return msg;
            return {
              ...msg,
              activeVersionIndex: versionIndex,
              content: activeVersion.content,
              modelId: activeVersion.modelId,
              status: activeVersion.status,
              errorMessage: activeVersion.errorMessage,
              toolInvocations: activeVersion.toolInvocations,
              citations: activeVersion.citations,
              searchQueries: activeVersion.searchQueries,
            };
          }),
        };
      }),
    );
  }, []);

  const retryWithModel = useCallback((
    conversationId: string,
    assistantMessageId: string,
    modelId: VerifiedModelId,
  ) => {
    if (isStreaming) return;

    const conversation = conversations.find((c) => c.id === conversationId);
    if (!conversation) return;

    const msgs = [...conversation.messages];
    let lastUserIndex = -1;
    let targetAssistantIndex = -1;
    for (let i = msgs.length - 1; i >= 0; i -= 1) {
      if (msgs[i]?.id === assistantMessageId && msgs[i]?.role === "assistant") {
        targetAssistantIndex = i;
      }
      if (msgs[i]?.role === "user" && targetAssistantIndex !== -1) {
        lastUserIndex = i;
        break;
      }
    }
    if (lastUserIndex === -1 || targetAssistantIndex === -1) return;

    const keptMessages = msgs.slice(0, lastUserIndex + 1);
    const lastUserMessage = keptMessages[keptMessages.length - 1]!;
    const nowIso = new Date().toISOString();

    // Update the existing assistant message to add a new version with the new model
    setConversations((prev) =>
      prev.map((conv) =>
        conv.id === conversationId
          ? {
              ...conv,
              updatedAt: nowIso,
              modelId,
              messages: conv.messages.map((msg) => {
                if (msg.id !== assistantMessageId || msg.role !== "assistant") {
                  return msg;
                }
                return {
                  ...msg,
                  modelId,
                };
              }),
            }
          : conv,
      ),
    );

    const historyForApi = keptMessages
      .filter((m) => getActiveContent(m).trim().length > 0 || (m.attachments?.length ?? 0) > 0)
      .map((m) => ({
        role: m.role,
        content: getActiveContent(m),
        ...(m.attachments && m.attachments.length > 0
          ? {
              attachments: m.attachments.map((a) => ({
                id: a.id,
                name: a.name,
                mimeType: a.mimeType,
                sizeBytes: a.sizeBytes,
                kind: a.kind,
                ...(a.storagePath ? { storagePath: a.storagePath } : {}),
              })),
            }
          : {}),
      }));

    void executeChatStream({
      localConversationId: conversationId,
      assistantMessageId,
      userMessageId: lastUserMessage.id,
      modelId,
      historyForApi,
      regenerate: true,
      isNewVersion: true,
    });
  }, [conversations, executeChatStream, isStreaming]);

  const applySuggestedPrompt = useCallback(
    (prompt: string) => {
      setComposerDraft(prompt);
      focusComposer();
    },
    [focusComposer],
  );

  const dismissBanner = useCallback(() => {
    setBanner(null);
  }, []);

  const updatePreferences = useCallback(
    (patch: Partial<WorkspacePreferences>) => {
      if (patch.defaultModelId) {
        const candidateModel = getModelById(patch.defaultModelId);
        if (isProModel(candidateModel) && !canAccessProModels) {
          setUpgradePromptModel(candidateModel);
          return;
        }
      }

      setPreferences((prev) => {
        const next = { ...prev, ...patch };
        if (patch.defaultModelId && !activeConversationId) {
          setSelectedModelIdState(patch.defaultModelId);
        }
        return next;
      });

      const remotePatch: Record<string, unknown> = {};
      if (patch.defaultModelId !== undefined) {
        remotePatch.defaultModel = patch.defaultModelId;
      }
      if (patch.systemInstruction !== undefined) {
        remotePatch.systemInstruction = patch.systemInstruction;
      }
      if (Object.keys(remotePatch).length > 0) {
        void persistPreferencesRemote(remotePatch);
      }

      toast.success(t.settings.settingsSavedToast);
    },
    [
      canAccessProModels,
      activeConversationId,
      persistPreferencesRemote,
      t.settings.settingsSavedToast,
    ],
  );

  const clearLocalWorkspace = useCallback(() => {
    stopGeneration();
    loadControllerRef.current?.abort();
    loadControllerRef.current = null;
    const idsToDelete = conversations
      .map((c) => c.id)
      .filter((id) => persistedConversationIdsRef.current.has(id));
    persistedConversationIdsRef.current.clear();

    for (const url of objectUrlsRef.current) {
      URL.revokeObjectURL(url);
    }
    objectUrlsRef.current.clear();
    setConversations([]);
    setActiveConversationId(null);
    setAttachments([]);
    setComposerDraft("");
    setBanner(null);
    setIsStreaming(false);
    setIsLoadingConversation(false);

    if (isAuthenticated) {
      for (const id of idsToDelete) {
        void fetch(`/api/conversations/${id}`, { method: "DELETE" }).catch(
          () => undefined,
        );
      }
    }

    toast.success(t.settings.workspaceClearedToast);
  }, [conversations, isAuthenticated, stopGeneration, t.settings.workspaceClearedToast]);

  const connectorContext =
    connectorContexts[activeConversationId ?? NEW_CHAT_KEY] ?? null;

  const setConnectorContext = useCallback(
    (next: ConnectorChatContext | null) => {
      commitConnectorContexts(
        withConnectorContext(
          connectorContextsRef.current,
          activeConversationId ?? NEW_CHAT_KEY,
          next,
        ),
      );
    },
    [activeConversationId, commitConnectorContexts],
  );

  const value = useMemo<NexaWorkspaceContextValue>(
    () => ({
      supabaseConfigured,
      conversations,
      groupedConversations,
      activeConversationId,
      activeConversation,
      searchQuery,
      setSearchQuery,
      selectedModelId,
      selectedModel,
      setSelectedModelId,
      composerDraft,
      setComposerDraft,
      composerTextareaRef,
      attachments,
      addAttachmentFiles,
      removeAttachment,
      clearAttachments,
      enabledTools,
      toggleTool,
      isStreaming,
      isLoadingConversation,
      banner,
      dismissBanner,
      sidebarCollapsed,
      toggleSidebarCollapsed,
      mobileSidebarOpen,
      setMobileSidebarOpen,
      settingsOpen,
      setSettingsOpen,
      preferences,
      updatePreferences,
      syncAppearanceToDb,
      userProfile,
      accountUsage,
      refreshAccountUsage,
      applyAccountUsage,
      upgradePromptModel,
      openUpgradePrompt,
      closeUpgradePrompt,
      startNewChat,
      selectConversation,
      retryLoadConversation,
      renameConversation,
      togglePinConversation,
      deleteConversation,
      sendMessage,
      regenerateLastResponse,
      retryWithModel,
      setActiveVersion,
      stopGeneration,
      applySuggestedPrompt,
      clearLocalWorkspace,
      commandPaletteOpen,
      openCommandPalette,
      closeCommandPalette,
      activeArtifact,
      artifactPreviewOpen,
      openArtifactPreview,
      closeArtifactPreview,
      artifactRepair,
      fixArtifactWithAI,
      cancelArtifactRepair,
      discardArtifactRepair,
      personas,
      activePersonaId,
      activePersona,
      setActivePersona,
      createPersona: handleCreatePersona,
      updatePersona: handleUpdatePersona,
      deletePersona: handleDeletePersona,
      duplicatePersona: handleDuplicatePersona,
      personaStudioOpen,
      openPersonaStudio,
      closePersonaStudio,
      connectorContext,
      setConnectorContext,
      connectorDialogOpen,
      setConnectorDialogOpen,
    }),
    [
      supabaseConfigured,
      conversations,
      groupedConversations,
      activeConversationId,
      activeConversation,
      searchQuery,
      selectedModelId,
      selectedModel,
      setSelectedModelId,
      composerDraft,
      attachments,
      addAttachmentFiles,
      removeAttachment,
      clearAttachments,
      enabledTools,
      toggleTool,
      isStreaming,
      isLoadingConversation,
      banner,
      dismissBanner,
      sidebarCollapsed,
      toggleSidebarCollapsed,
      mobileSidebarOpen,
      settingsOpen,
      preferences,
      updatePreferences,
      syncAppearanceToDb,
      userProfile,
      accountUsage,
      refreshAccountUsage,
      applyAccountUsage,
      upgradePromptModel,
      openUpgradePrompt,
      closeUpgradePrompt,
      startNewChat,
      selectConversation,
      retryLoadConversation,
      renameConversation,
      togglePinConversation,
      deleteConversation,
      sendMessage,
      regenerateLastResponse,
      retryWithModel,
      setActiveVersion,
      stopGeneration,
      applySuggestedPrompt,
      clearLocalWorkspace,
      commandPaletteOpen,
      activeArtifact,
      artifactPreviewOpen,
      openArtifactPreview,
      closeArtifactPreview,
      artifactRepair,
      fixArtifactWithAI,
      cancelArtifactRepair,
      discardArtifactRepair,
      openCommandPalette,
      personas,
      activePersonaId,
      activePersona,
      setActivePersona,
      handleCreatePersona,
      handleUpdatePersona,
      handleDeletePersona,
      handleDuplicatePersona,
      personaStudioOpen,
      openPersonaStudio,
      closePersonaStudio,
      closeCommandPalette,
      connectorContext,
      setConnectorContext,
      connectorDialogOpen,
    ],
  );

  return (
    <NexaWorkspaceContext.Provider value={value}>
      {children}
    </NexaWorkspaceContext.Provider>
  );
}

export function useNexaWorkspace(): NexaWorkspaceContextValue {
  const ctx = useContext(NexaWorkspaceContext);
  if (!ctx) {
    throw new Error(
      "useNexaWorkspace must be used inside a <NexaWorkspaceProvider />",
    );
  }
  return ctx;
}
