"use client";

import { useCallback, useEffect, useRef, useState } from "react";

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
  const { t } = useLocale();
  const {
    activeConversation,
    isLoadingConversation,
    banner,
    dismissBanner,
    preferences,
  } = useNexaWorkspace();

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const [showScrollBottom, setShowScrollBottom] = useState(false);

  const messages = activeConversation?.messages ?? [];
  const isWelcomeState = !activeConversation && !isLoadingConversation;
  const messageCount = messages.length;

  const handleScroll = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setShowScrollBottom(distanceFromBottom > 120);
  }, []);

  const scrollToBottom = useCallback((behavior: ScrollBehavior = "smooth") => {
    const el = scrollContainerRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior });
  }, []);

  useEffect(() => {
    if (messageCount > 0) {
      scrollToBottom("smooth");
    }
  }, [messageCount, scrollToBottom]);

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
            <MessageSkeletonList />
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
                  <MessageBubble key={msg.id} message={msg} />
                ))
              )}

              {banner && (
                <WorkspaceNoticeBanner
                  banner={banner}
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
