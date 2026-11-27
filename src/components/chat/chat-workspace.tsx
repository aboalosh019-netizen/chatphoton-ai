"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { ChatComposer } from "@/components/chat/chat-composer";
import { ChatHeader } from "@/components/chat/chat-header";
import {
  MessageBubble,
  MessageSkeletonList,
  ScrollToBottomButton,
  WorkspaceNoticeBanner,
} from "@/components/chat/message-primitives";
import { WelcomeScreen } from "@/components/chat/welcome-screen";
import { useLocale } from "@/components/providers/locale-provider";
import { useNexaWorkspace } from "@/hooks/use-nexa-workspace";

export function ChatWorkspace() {
  const router = useRouter();
  const { t } = useLocale();
  const {
    activeConversation,
    isStreaming,
    isLoadingConversation,
    banner,
    dismissBanner,
    preferences,
    regenerateLastResponse,
    retryLoadConversation,
  } = useNexaWorkspace();

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const nearBottomRef = useRef(true);
  const [showScrollBottom, setShowScrollBottom] = useState(false);

  const messages = useMemo(
    () => activeConversation?.messages ?? [],
    [activeConversation?.messages],
  );
  const isWelcomeState = !activeConversation && !isLoadingConversation;
  const messageCount = messages.length;
  const latestMessageContentLength =
    messages[messages.length - 1]?.content.length ?? 0;

  const latestAssistantMessageId = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i]?.role === "assistant") {
        return messages[i]?.id ?? null;
      }
    }
    return null;
  }, [messages]);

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
  }, [isStreaming, latestMessageContentLength]);

  const bannerActionKind = banner?.actionKind;

  const handleBannerAction = useCallback(() => {
    if (!bannerActionKind) return;
    if (bannerActionKind === "retry-load") {
      retryLoadConversation();
    } else if (bannerActionKind === "regenerate") {
      regenerateLastResponse();
    } else if (bannerActionKind === "sign-in") {
      router.push("/login");
    }
  }, [bannerActionKind, regenerateLastResponse, retryLoadConversation, router]);

  const showDockedComposer =
    !isWelcomeState || !preferences.centeredWelcomeComposer;

  return (
    <div className="flex h-dvh min-w-0 flex-1 flex-col overflow-hidden">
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
                      !isStreaming && msg.id === latestAssistantMessageId
                    }
                    onRegenerate={regenerateLastResponse}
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
  );
}
