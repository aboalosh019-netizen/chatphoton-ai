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
};

export interface NexaWorkspaceContextValue {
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
  children,
}: {
  readonly children: ReactNode;
}) {
  const { t } = useLocale();

  const [conversations, setConversations] = useState<readonly Conversation[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(
    null,
  );
  const [searchQuery, setSearchQuery] = useState("");
  const [preferences, setPreferences] =
    useState<WorkspacePreferences>(DEFAULT_PREFERENCES);
  const [selectedModelId, setSelectedModelIdState] =
    useState<VerifiedModelId>(DEFAULT_MODEL_ID);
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

  // Clean up any generated preview Object URLs when unmounting.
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

  const userProfile = useMemo<UserProfileSummary>(
    () => ({
      displayName: t.profile.guestName,
      email: null,
      avatarUrl: null,
      isAuthenticated: false,
    }),
    [t.profile.guestName],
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
      }
    },
    [activeConversationId],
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
      toast.success(t.dialogs.renamedToast);
    },
    [t.dialogs.renamedToast],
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
      toast.success(
        nextPinned ? t.dialogs.pinnedToast : t.dialogs.unpinnedToast,
      );
    },
    [t.dialogs.pinnedToast, t.dialogs.unpinnedToast],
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
      toast.success(t.dialogs.deletedToast);
    },
    [activeConversationId, t.dialogs.deletedToast],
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
      const targetConversationId = activeConversationId ?? createClientId();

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
        conversationId: targetConversationId,
        role: "user",
        content: trimmed,
        createdAt: nowIso,
        modelId: selectedModelId,
        attachments:
          messageAttachments.length > 0 ? messageAttachments : undefined,
        status: "queued-local",
      };

      setConversations((prev) => {
        const existing = prev.find((c) => c.id === targetConversationId);
        if (existing) {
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
        const newConv: Conversation = {
          id: targetConversationId,
          title: deriveConversationTitle(
            trimmed || (messageAttachments[0]?.name ?? ""),
            t.nav.untitledChat,
          ),
          createdAt: nowIso,
          updatedAt: nowIso,
          pinned: false,
          modelId: selectedModelId,
          messages: [userMessage],
        };
        return [newConv, ...prev];
      });

      setActiveConversationId(targetConversationId);
      if (overrideContent === undefined) {
        setComposerDraft("");
      }
      // Transfer ownership of previewUrls to the message so thumbnails remain visible.
      setAttachments([]);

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
      toast.success(t.settings.settingsSavedToast);
    },
    [activeConversationId, t.settings.settingsSavedToast],
  );

  const clearLocalWorkspace = useCallback(() => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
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
    toast.success(t.settings.workspaceClearedToast);
  }, [t.settings.workspaceClearedToast]);

  const value = useMemo<NexaWorkspaceContextValue>(
    () => ({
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
