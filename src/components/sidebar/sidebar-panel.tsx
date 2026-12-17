"use client";

import {
  ArrowUpRight,
  Command,
  Hammer,
  Languages,
  MessageSquarePlus,
  MessagesSquare,
  PanelLeftClose,
  Search,
  Settings,
  X,
} from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { useLocale } from "@/components/providers/locale-provider";
import {
  DeleteConversationDialog,
  RenameConversationDialog,
} from "@/components/sidebar/conversation-dialogs";
import { ConversationItem } from "@/components/sidebar/conversation-item";
import { NexaLogo } from "@/components/sidebar/nexa-logo";
import { UserProfileCard } from "@/components/sidebar/user-profile-card";
import { SidebarUsageMeter } from "@/components/settings/usage-meter-card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useNexaWorkspace } from "@/hooks/use-nexa-workspace";
import { PersonaStudioTrigger } from "@/components/persona/PersonaStudio";
import type { Conversation, ConversationGroupKey } from "@/types/chat";

interface SidebarPanelProps {
  readonly mode: "desktop" | "mobile";
  readonly onRequestCloseMobile?: () => void;
}

export function SidebarPanel({ mode, onRequestCloseMobile }: SidebarPanelProps) {
  const { t, toggleLocale } = useLocale();
  const {
    conversations,
    groupedConversations,
    activeConversationId,
    searchQuery,
    setSearchQuery,
    userProfile,
    supabaseConfigured,
    startNewChat,
    selectConversation,
    renameConversation,
    togglePinConversation,
    deleteConversation,
    toggleSidebarCollapsed,
    setSettingsOpen,
    openCommandPalette,
  } = useNexaWorkspace();

  const [renamingTarget, setRenamingTarget] = useState<Conversation | null>(
    null,
  );
  const [deletingTarget, setDeletingTarget] = useState<Conversation | null>(
    null,
  );

  const groupLabels: Record<ConversationGroupKey, string> = {
    pinned: t.nav.pinned,
    today: t.nav.today,
    previous7Days: t.nav.previous7Days,
    older: t.nav.older,
  };

  return (
    <div className="flex h-full flex-col">
      {/* Top brand + collapse/close bar */}
      <div className="flex h-14 shrink-0 items-center justify-between gap-2 px-3.5">
        <Link
          href="/"
          onClick={() => onRequestCloseMobile?.()}
          className="rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring/70"
        >
          <NexaLogo size="md" />
        </Link>

        {mode === "desktop" ? (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={toggleSidebarCollapsed}
            aria-label={t.nav.collapseSidebar}
            title={t.nav.collapseSidebar}
            className="text-muted-foreground hover:text-foreground size-8"
          >
            <PanelLeftClose className="size-4 rtl:rotate-180" />
          </Button>
        ) : (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={onRequestCloseMobile}
            aria-label={t.nav.closeMenu}
            className="text-muted-foreground hover:text-foreground size-9"
          >
            <X className="size-4" />
          </Button>
        )}
      </div>

      {/* New Chat + Search */}
      <div className="flex shrink-0 flex-col gap-2 px-3 pb-2">
        <Button
          type="button"
          onClick={startNewChat}
          className="h-9 w-full justify-between px-3 shadow-subtle"
        >
          <span className="inline-flex items-center gap-2">
            <MessageSquarePlus className="size-4" />
            <span>{t.nav.newChat}</span>
          </span>
          <kbd className="bg-primary-foreground/15 text-primary-foreground hidden rounded px-1.5 py-0.5 font-mono text-[10px] sm:inline-block">
            ⇧⌘K
          </kbd>
        </Button>

        <Link
          href="/studio"
          onClick={() => onRequestCloseMobile?.()}
          title={t.nav.projectStudioHint}
          className="group relative flex h-10 w-full items-center gap-2.5 overflow-hidden rounded-lg border border-violet-500/25 bg-gradient-to-r from-violet-500/15 via-fuchsia-500/10 to-transparent px-3 text-sm font-medium text-foreground transition-[border-color,background-color] duration-150 hover:border-violet-500/45 hover:from-violet-500/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring/70"
        >
          <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-gradient-to-br from-violet-500 to-fuchsia-600 text-white shadow-[0_0_12px_-2px_rgba(139,92,246,0.7)]">
            <Hammer className="size-3.5" aria-hidden="true" />
          </span>
          <span className="min-w-0 flex-1 truncate">{t.nav.projectStudio}</span>
          <ArrowUpRight
            aria-hidden="true"
            className="text-muted-foreground size-3.5 shrink-0 transition-transform duration-150 group-hover:-translate-y-0.5 group-hover:translate-x-0.5 rtl:-scale-x-100 rtl:group-hover:-translate-x-0.5"
          />
        </Link>

        <div className="relative">
          <Search
            aria-hidden="true"
            className="text-muted-foreground pointer-events-none absolute top-1/2 start-2.5 size-3.5 -translate-y-1/2"
          />
          <Input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t.nav.searchPlaceholder}
            dir="auto"
            className="bg-background/60 border-sidebar-border/90 hover:border-border h-8 ps-8 pe-8 text-xs transition-colors"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              aria-label={t.nav.clearSearch}
              className="text-muted-foreground hover:text-foreground absolute top-1/2 end-2 -translate-y-1/2 rounded p-0.5"
            >
              <X className="size-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Grouped conversation history */}
      <ScrollArea className="min-h-0 flex-1 px-2">
        {conversations.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 px-4 py-12 text-center">
            <div className="bg-muted/60 border-border flex size-10 items-center justify-center rounded-xl border">
              <MessagesSquare
                className="text-muted-foreground size-4"
                aria-hidden="true"
              />
            </div>
            <p className="text-xs font-medium text-sidebar-foreground">
              {t.nav.noConversationsTitle}
            </p>
            <p className="text-muted-foreground max-w-[13rem] text-[11px] leading-relaxed">
              {t.nav.noConversationsHint}
            </p>
          </div>
        ) : groupedConversations.length === 0 ? (
          <div className="px-4 py-10 text-center">
            <p className="text-muted-foreground text-xs">
              {t.nav.noSearchMatches}
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-4 py-2">
            {groupedConversations.map((group) => (
              <section key={group.key} className="flex flex-col gap-0.5">
                <h2 className="text-muted-foreground px-3 pb-1 text-[11px] font-medium tracking-wide uppercase">
                  {groupLabels[group.key]}
                </h2>
                {group.items.map((conv) => (
                  <ConversationItem
                    key={conv.id}
                    conversation={conv}
                    isActive={conv.id === activeConversationId}
                    onSelect={selectConversation}
                    onTogglePin={togglePinConversation}
                    onRequestRename={setRenamingTarget}
                    onRequestDelete={setDeletingTarget}
                  />
                ))}
              </section>
            ))}
          </div>
        )}
      </ScrollArea>

      {/* Footer actions + usage meter + profile card */}
      <div className="border-sidebar-border flex shrink-0 flex-col gap-2 border-t p-3">
        <SidebarUsageMeter onNavigate={onRequestCloseMobile} />

        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              onRequestCloseMobile?.();
              setSettingsOpen(true);
            }}
            className="text-sidebar-foreground/85 hover:text-sidebar-foreground h-8 min-w-0 flex-1 justify-start gap-2 px-2.5 text-xs"
          >
            <Settings className="size-3.5" aria-hidden="true" />
            <span className="truncate">{t.nav.settings}</span>
          </Button>

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={toggleLocale}
            className="h-8 shrink-0 gap-1.5 px-2.5 text-xs"
          >
            <Languages className="size-3.5" aria-hidden="true" />
            <span>{t.switchLanguageLabel}</span>
          </Button>

          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={openCommandPalette}
            aria-label={t.commandPalette.open}
            title={t.commandPalette.open}
            className="size-8 shrink-0 p-0"
          >
            <Command className="size-3.5" aria-hidden="true" />
          </Button>

          <PersonaStudioTrigger />
        </div>

        <UserProfileCard
          profile={userProfile}
          supabaseConfigured={supabaseConfigured}
          onOpenSettings={() => {
            onRequestCloseMobile?.();
            setSettingsOpen(true);
          }}
          onNavigate={onRequestCloseMobile}
        />
      </div>

      <RenameConversationDialog
        conversation={renamingTarget}
        onClose={() => setRenamingTarget(null)}
        onRename={renameConversation}
      />
      <DeleteConversationDialog
        conversation={deletingTarget}
        onClose={() => setDeletingTarget(null)}
        onConfirmDelete={deleteConversation}
      />
    </div>
  );
}
