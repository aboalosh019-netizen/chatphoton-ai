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

import { useLocale } from "@/components/providers/locale-provider";
import {
  DEFAULT_MODEL_ID,
  getModelById,
  isAllowedModelId,
  type AIModelConfig,
  type VerifiedModelId,
} from "@/config/models";
import { useKeyboardShortcuts } from "@/hooks/use-keyboard-shortcuts";
import {
  deriveConversationTitle,
  groupConversations,
  MAX_ATTACHMENTS_PER_MESSAGE,
  validateAttachmentFile,
} from "@/lib/chat/conversation-utils";
import type { WorkspaceServerBootstrap } from "@/lib/supabase/server";
import type {
  ChatMessage,
  ComposerAttachment,
  Conversation,
  ConversationGroup,
  MessageAttachment,
  UserProfileSummary,
  WorkspaceBanner,
  WorkspacePreferences,
} from "@/types/chat";

function createClientId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

const DEFAULT_PREFERENCES: WorkspacePreferences = {
  defaultModelId: DEFAULT_MODEL_ID,
  centeredWelcomeComposer: true,
  enterToSend: true,
  systemInstruction: "",
};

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
  readonly startNewChat: () => void;
  readonly selectConversation: (conversationId: string) => void;
  readonly renameConversation: (conversationId: string, nextTitle: string) => void;
  readonly togglePinConversation: (conversationId: string) => void;
  readonly deleteConversation: (conversationId: string) => void;
  readonly sendMessage: (overrideContent?: string) => void;
  readonly stopGeneration: () => void;
  readonly applySuggestedPrompt: (prompt: string) => void;
  readonly clearLocalWorkspace: () => void;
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
  const { t, setLocale } = useLocale();
  const { setTheme } = useTheme();

  const supabaseConfigured = bootstrap?.supabaseConfigured ?? false;
  const serverUserProfile = bootstrap?.userProfile ?? null;
  const serverDbPreferences = bootstrap?.dbPreferences ?? null;
  const isAuthenticated = Boolean(serverUserProfile?.isAuthenticated);

  const initialDefaultModel = getModelById(
    serverDbPreferences?.defaultModelId,
  ).id;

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
  const [isStreaming, setIsStreaming] = useState(false);
  const [isLoadingConversation] = useState(false);
  const [banner, setBanner] = useState<WorkspaceBanner | null>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const composerTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const objectUrlsRef = useRef<Set<string>>(new Set());
  const hydratedPrefsRef = useRef(false);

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
      for (const url of trackedUrls) {
        URL.revokeObjectURL(url);
      }
      trackedUrls.clear();
    };
  }, []);

  const activeConversation = useMemo(
    () =>
      conversations.find((conv) => conv.id === activeConversationId) ?? null,
    [conversations, activeConversationId],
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

  const startNewChat = useCallback(() => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setIsStreaming(false);
    setActiveConversationId(null);
    setSelectedModelIdState(preferences.defaultModelId);
    setComposerDraft("");
    clearAttachments();
    setBanner(null);
    setMobileSidebarOpen(false);
    focusComposer();
  }, [clearAttachments, focusComposer, preferences.defaultModelId]);

  const toggleSidebarCollapsed = useCallback(() => {
    setSidebarCollapsed((prev) => !prev);
  }, []);

  useKeyboardShortcuts({
    onNewChat: startNewChat,
    onToggleSidebar: toggleSidebarCollapsed,
  });

  const setSelectedModelId = useCallback(
    (nextModelId: VerifiedModelId) => {
      if (!isAllowedModelId(nextModelId)) return;
      setSelectedModelIdState(nextModelId);
      if (activeConversationId) {
        setConversations((prev) =>
          prev.map((conv) =>
            conv.id === activeConversationId
              ? { ...conv, modelId: nextModelId }
              : conv,
          ),
        );
        if (isAuthenticated) {
          void fetch(`/api/conversations/${activeConversationId}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ model: nextModelId }),
          }).catch(() => undefined);
        }
      }
    },
    [activeConversationId, isAuthenticated],
  );

  const selectConversation = useCallback(
    (conversationId: string) => {
      const target = conversations.find((conv) => conv.id === conversationId);
      if (!target) return;
      setActiveConversationId(conversationId);
      setSelectedModelIdState(target.modelId);
      setBanner(null);
      setMobileSidebarOpen(false);
    },
    [conversations],
  );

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
      if (isAuthenticated) {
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
      if (isAuthenticated) {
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
      if (isAuthenticated) {
        void fetch(`/api/conversations/${conversationId}`, {
          method: "DELETE",
        }).catch(() => undefined);
      }
      toast.success(t.dialogs.deletedToast);
    },
    [activeConversationId, isAuthenticated, t.dialogs.deletedToast],
  );

  const addAttachmentFiles = useCallback(
    (incoming: FileList | readonly File[]) => {
      const files = Array.from(incoming);
      if (files.length === 0) return;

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

          let previewUrl: string | undefined;
          if (validation.kind === "image" && typeof URL !== "undefined") {
            previewUrl = URL.createObjectURL(file);
            objectUrlsRef.current.add(previewUrl);
          }

          next.push({
            id: createClientId(),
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
    },
    [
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

  const stopGeneration = useCallback(() => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setIsStreaming(false);
  }, []);

  const sendMessage = useCallback(
    (overrideContent?: string) => {
      const rawContent = overrideContent ?? composerDraft;
      const trimmed = rawContent.trim();
      if (!trimmed && attachments.length === 0) return;

      const nowIso = new Date().toISOString();
      const isNewConversation = activeConversationId === null;
      const tempConversationId = activeConversationId ?? createClientId();
      const computedTitle = deriveConversationTitle(
        trimmed || (attachments[0]?.name ?? ""),
        t.nav.untitledChat,
      );

      const messageAttachments: MessageAttachment[] = attachments.map((att) => ({
        id: att.id,
        name: att.name,
        mimeType: att.mimeType,
        sizeBytes: att.sizeBytes,
        kind: att.kind,
        previewUrl: att.previewUrl,
      }));

      const userMessage: ChatMessage = {
        id: createClientId(),
        conversationId: tempConversationId,
        role: "user",
        content: trimmed,
        createdAt: nowIso,
        modelId: selectedModelId,
        attachments:
          messageAttachments.length > 0 ? messageAttachments : undefined,
        status: isAuthenticated ? "complete" : "queued-local",
      };

      setConversations((prev) => {
        const existing = prev.find((c) => c.id === tempConversationId);
        if (existing) {
          return prev.map((c) =>
            c.id === tempConversationId
              ? {
                  ...c,
                  updatedAt: nowIso,
                  modelId: selectedModelId,
                  messages: [...c.messages, userMessage],
                }
              : c,
          );
        }
        const newConv: Conversation = {
          id: tempConversationId,
          title: computedTitle,
          createdAt: nowIso,
          updatedAt: nowIso,
          pinned: false,
          modelId: selectedModelId,
          messages: [userMessage],
        };
        return [newConv, ...prev];
      });

      setActiveConversationId(tempConversationId);
      if (overrideContent === undefined) {
        setComposerDraft("");
      }
      setAttachments([]);

      // Persist to PostgreSQL under RLS when signed in.
      if (isAuthenticated) {
        const serializableAttachments = messageAttachments.map((a) => ({
          id: a.id,
          name: a.name,
          mimeType: a.mimeType,
          sizeBytes: a.sizeBytes,
          kind: a.kind,
        }));

        if (isNewConversation) {
          void fetch("/api/conversations", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              title: computedTitle,
              model: selectedModelId,
              initialMessage: {
                content: trimmed,
                attachments: serializableAttachments,
              },
            }),
          })
            .then(async (res) => {
              if (!res.ok) return;
              const json = (await res.json()) as { conversation?: Conversation };
              const saved = json.conversation;
              if (!saved) return;
              setConversations((prev) =>
                prev.map((c) => (c.id === tempConversationId ? saved : c)),
              );
              setActiveConversationId((curr) =>
                curr === tempConversationId ? saved.id : curr,
              );
            })
            .catch(() => undefined);
        } else {
          void fetch(`/api/conversations/${tempConversationId}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              role: "user",
              content: trimmed,
              attachments: serializableAttachments,
            }),
          }).catch(() => undefined);
        }
      }

      setBanner({
        id: createClientId(),
        tone: "info",
        title: t.chat.phase2BackendNoticeTitle,
        description: t.chat.phase2BackendNoticeDesc,
      });
    },
    [
      activeConversationId,
      attachments,
      composerDraft,
      isAuthenticated,
      selectedModelId,
      t.chat.phase2BackendNoticeDesc,
      t.chat.phase2BackendNoticeTitle,
      t.nav.untitledChat,
    ],
  );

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
    [activeConversationId, persistPreferencesRemote, t.settings.settingsSavedToast],
  );

  const clearLocalWorkspace = useCallback(() => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    const idsToDelete = conversations.map((c) => c.id);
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

    if (isAuthenticated) {
      for (const id of idsToDelete) {
        void fetch(`/api/conversations/${id}`, { method: "DELETE" }).catch(
          () => undefined,
        );
      }
    }

    toast.success(t.settings.workspaceClearedToast);
  }, [conversations, isAuthenticated, t.settings.workspaceClearedToast]);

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
      startNewChat,
      selectConversation,
      renameConversation,
      togglePinConversation,
      deleteConversation,
      sendMessage,
      stopGeneration,
      applySuggestedPrompt,
      clearLocalWorkspace,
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
      startNewChat,
      selectConversation,
      renameConversation,
      togglePinConversation,
      deleteConversation,
      sendMessage,
      stopGeneration,
      applySuggestedPrompt,
      clearLocalWorkspace,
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
      "useNexaWorkspace must be used within a NexaWorkspaceProvider.",
    );
  }
  return ctx;
}
