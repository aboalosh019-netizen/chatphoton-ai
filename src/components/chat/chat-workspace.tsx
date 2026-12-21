"use client";

import { UploadCloud } from "lucide-react";
import { useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
} from "react";

import { ChatComposer } from "@/components/chat/chat-composer";
import { ChatHeader } from "@/components/chat/chat-header";
import { ArtifactPreviewPanel } from "@/components/chat/artifact-preview-panel";
import {
  MessageBubble,
  MessageSkeletonList,
  ScrollToBottomButton,
  WorkspaceNoticeBanner,
} from "@/components/chat/message-primitives";
import { WelcomeScreen } from "@/components/chat/welcome-screen";
import { CommandPalette } from "@/components/ui/command-palette";
import { GitHubConnectDialog } from "@/components/connectors/github-connect-dialog";
import { PersonaStudio } from "@/components/persona/PersonaStudio";
import { useLocale } from "@/components/providers/locale-provider";
import { useNexaWorkspace } from "@/hooks/use-nexa-workspace";
import type { VerifiedModelId } from "@/config/models";

export function ChatWorkspace() {
  const router = useRouter();
  const { t, dir } = useLocale();
  const {
    activeConversation,
    isStreaming,
    isLoadingConversation,
    banner,
    dismissBanner,
    preferences,
    addAttachmentFiles,
    regenerateLastResponse,
    retryWithModel,
    setActiveVersion,
    retryLoadConversation,
    commandPaletteOpen,
    closeCommandPalette,
    activeArtifact,
    artifactPreviewOpen,
    closeArtifactPreview,
    openArtifactPreview,
    connectorDialogOpen,
    setConnectorDialogOpen,
  } = useNexaWorkspace();

  const handlePreviewCodeBlock = (code: string, language: string) => {
    openArtifactPreview({ code, language, messageId: activeConversation?.id ?? "unknown" });
  };

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const nearBottomRef = useRef(true);
  const dragDepthRef = useRef(0);
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const [workspaceDragActive, setWorkspaceDragActive] = useState(false);

  const messages = useMemo(
    () => activeConversation?.messages ?? [],
    [activeConversation?.messages],
  );
  const isWelcomeState = !activeConversation && !isLoadingConversation;
  const messageCount = messages.length;
  const latestMessage = messages[messages.length - 1];
  const latestMessageContentLength = latestMessage?.content.length ?? 0;
  const latestToolCount = latestMessage?.toolInvocations?.length ?? 0;

  const handleScroll = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const isNear = distanceFromBottom <= 120;
    nearBottomRef.current = isNear;
    setShowScrollBottom(!isNear);
  }, []);

  const scrollToBottom = useCallback((behavior: ScrollBehavior = "smooth") => {
    const el = scrollContainerRef.current;
    if (!el) return;
    nearBottomRef.current = true;
    setShowScrollBottom(false);
    el.scrollTo({ top: el.scrollHeight, behavior });
  }, []);

  useEffect(() => {
    if (messageCount > 0) {
      scrollToBottom("smooth");
    }
  }, [messageCount, scrollToBottom]);

  useEffect(() => {
    if (isStreaming && nearBottomRef.current) {
      const el = scrollContainerRef.current;
      if (el) {
        el.scrollTop = el.scrollHeight;
      }
    }
  }, [isStreaming, latestMessageContentLength, latestToolCount]);

  const bannerActionKind = banner?.actionKind;

  const handleBannerAction = useCallback(() => {
    if (!bannerActionKind) return;
    if (bannerActionKind === "retry-load") {
      retryLoadConversation();
    } else if (bannerActionKind === "regenerate") {
      regenerateLastResponse();
    } else if (bannerActionKind === "sign-in") {
      router.push("/login");
    } else if (bannerActionKind === "upgrade-pricing") {
      router.push("/pricing");
    } else if (bannerActionKind === "connect-github") {
      setConnectorDialogOpen(true);
    }
  }, [
    bannerActionKind,
    regenerateLastResponse,
    retryLoadConversation,
    router,
    setConnectorDialogOpen,
  ]);

  function handleWorkspaceDragEnter(event: DragEvent<HTMLDivElement>) {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    dragDepthRef.current += 1;
    setWorkspaceDragActive(true);
  }

  function handleWorkspaceDragOver(event: DragEvent<HTMLDivElement>) {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
  }

  function handleWorkspaceDragLeave(event: DragEvent<HTMLDivElement>) {
    if (!event.dataTransfer.types.includes("Files")) return;
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setWorkspaceDragActive(false);
    }
  }

  function handleWorkspaceDrop(event: DragEvent<HTMLDivElement>) {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    dragDepthRef.current = 0;
    setWorkspaceDragActive(false);
    if (event.dataTransfer.files.length > 0) {
      addAttachmentFiles(event.dataTransfer.files);
    }
  }

  const showDockedComposer =
    !isWelcomeState || !preferences.centeredWelcomeComposer;

  return (
    <div
      onDragEnter={handleWorkspaceDragEnter}
      onDragOver={handleWorkspaceDragOver}
      onDragLeave={handleWorkspaceDragLeave}
      onDrop={handleWorkspaceDrop}
      className="relative flex h-dvh min-w-0 flex-1 flex-row overflow-hidden"
    >
      <div className="relative flex min-w-0 flex-1 flex-col">
      <ChatHeader />

      <div className="relative flex min-h-0 flex-1 flex-col">
        <div
          ref={scrollContainerRef}
          onScroll={handleScroll}
          className="flex flex-1 flex-col overflow-y-auto"
        >
          {isLoadingConversation ? (
            <div className="flex flex-1 flex-col">
              <MessageSkeletonList />
              {banner && (
                <div className="mx-auto w-full max-w-3xl px-4 pb-6 sm:px-6">
                  <WorkspaceNoticeBanner
                    banner={banner}
                    onAction={banner.actionKind ? handleBannerAction : undefined}
                    onDismiss={dismissBanner}
                  />
                </div>
              )}
            </div>
          ) : isWelcomeState ? (
            <WelcomeScreen />
          ) : (
            <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-4 py-6 sm:px-6">
              {messages.length === 0 ? (
                <p className="text-muted-foreground py-12 text-center text-sm">
                  {t.chat.emptyThread}
                </p>
              ) : (
                messages.map((msg) => (
                  <MessageBubble
                    key={msg.id}
                    message={msg}
                    canRegenerate={
                      !isStreaming && msg.role === "assistant"
                    }
                    onRegenerate={regenerateLastResponse}
                    onRetryWithModel={(modelId) => {
                      if (activeConversation) {
                        retryWithModel(activeConversation.id, msg.id, modelId as VerifiedModelId);
                      }
                    }}
                    onSelectVersion={(versionIndex) => {
                      if (activeConversation) {
                        setActiveVersion(activeConversation.id, msg.id, versionIndex);
                      }
                    }}
                    onPreviewCodeBlock={handlePreviewCodeBlock}
                    isStreaming={isStreaming}
                  />
                ))
              )}

              {banner && (
                <WorkspaceNoticeBanner
                  banner={banner}
                  onAction={banner.actionKind ? handleBannerAction : undefined}
                  onDismiss={dismissBanner}
                />
              )}
            </div>
          )}
        </div>

        <ScrollToBottomButton
          visible={showScrollBottom && !isWelcomeState}
          onClick={() => scrollToBottom("smooth")}
        />
      </div>

      {showDockedComposer && <ChatComposer layoutMode="docked" />}
      </div>

      {workspaceDragActive && (
        <div className="bg-background/85 pointer-events-none absolute inset-0 z-30 flex items-center justify-center p-6">
          <div className="bg-card border-accent-blue/60 shadow-overlay flex max-w-sm flex-col items-center gap-2.5 rounded-2xl border-2 border-dashed p-6 text-center">
            <span className="bg-accent-blue/15 text-accent-blue flex size-11 items-center justify-center rounded-2xl">
              <UploadCloud className="size-5" />
            </span>
            <p className="text-sm font-semibold text-foreground">
              {t.composer.dropFilesTitle}
            </p>
            <p className="text-muted-foreground text-xs leading-relaxed">
              {t.composer.dropFilesHint}
            </p>
          </div>
        </div>
      )}

      <CommandPalette open={commandPaletteOpen} onClose={closeCommandPalette} />

      <PersonaStudio />
      <GitHubConnectDialog open={connectorDialogOpen} onOpenChange={setConnectorDialogOpen} />

      <ArtifactPreviewPanel
        artifact={activeArtifact}
        isOpen={artifactPreviewOpen}
        onClose={closeArtifactPreview}
        dir={dir}
      />
    </div>
  );
}
