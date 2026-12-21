"use client";

import {
  ChevronDown,
  Clock,
  Command,
  GitBranch,
  Laptop,
  Languages,
  LogIn,
  LogOut,
  Menu,
  MessageSquarePlus,
  Moon,
  Pencil,
  Pin,
  PinOff,
  Settings,
  ShieldCheck,
  Sparkles,
  Sun,
  Trash2,
  User,
  UserPlus,
} from "lucide-react";
import Link from "next/link";
import { useTheme } from "next-themes";
import { useEffect, useState, useTransition } from "react";

import { signOutAction } from "@/app/(auth)/actions";
import { ModelSelector } from "@/components/chat/model-selector";
import { useLocale } from "@/components/providers/locale-provider";
import {
  DeleteConversationDialog,
  RenameConversationDialog,
} from "@/components/sidebar/conversation-dialogs";
import { NexaLogo } from "@/components/sidebar/nexa-logo";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { siteConfig } from "@/config/site";
import { useNexaWorkspace } from "@/hooks/use-nexa-workspace";
import { ActivePersonaPill } from "@/components/persona/ActivePersonaPill";

export function ChatHeader() {
  const { locale, setLocale, t } = useLocale();
  const { theme, setTheme } = useTheme();
  const {
    activeConversation,
    selectedModelId,
    setSelectedModelId,
    isStreaming,
    startNewChat,
    renameConversation,
    togglePinConversation,
    deleteConversation,
    setMobileSidebarOpen,
    setSettingsOpen,
    setConnectorDialogOpen,
    userProfile,
    accountUsage,
    supabaseConfigured,
    syncAppearanceToDb,
    openCommandPalette,
  } = useNexaWorkspace();

  const [renamingOpen, setRenamingOpen] = useState(false);
  const [deletingOpen, setDeletingOpen] = useState(false);
  const [isSigningOut, startSignOut] = useTransition();
  const [nowMs, setNowMs] = useState<number | null>(null);

  const trial = accountUsage.trial ?? null;
  const showTrialBar =
    userProfile.isAuthenticated &&
    accountUsage.plan !== "pro" &&
    trial !== null &&
    (trial.status === "active" || trial.status === "eligible");

  useEffect(() => {
    if (!showTrialBar || trial?.status !== "active") return;
    const initTimer = window.setTimeout(() => setNowMs(Date.now()), 0);
    const intervalId = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => {
      window.clearTimeout(initTimer);
      window.clearInterval(intervalId);
    };
  }, [showTrialBar, trial?.status, trial?.expiresAt]);

  let trialBannerText: string | null = null;
  let trialExpiredLocally = false;
  if (showTrialBar && trial) {
    const fill = (tpl: string, time = "") =>
      tpl
        .replace("{limit}", String(trial.messagesLimit))
        .replace("{remaining}", String(trial.messagesRemaining))
        .replace("{time}", time);
    if (trial.status === "eligible") {
      trialBannerText = fill(t.header.trialEligible);
    } else if (trial.status === "active") {
      const expiresMs = trial.expiresAt ? Date.parse(trial.expiresAt) : NaN;
      const diffMs =
        nowMs !== null && !Number.isNaN(expiresMs) ? expiresMs - nowMs : null;

      if (diffMs !== null && diffMs <= 0) {
        trialExpiredLocally = true;
        trialBannerText = t.header.trialEnded;
      } else {
        let timeStr = "";
        if (diffMs !== null) {
          const totalMins = Math.max(1, Math.ceil(diffMs / 60_000));
          const hrs = Math.floor(totalMins / 60);
          const mins = totalMins % 60;
          if (locale === "ar") {
            timeStr = hrs > 0 ? `${hrs}س ${mins}د` : `${mins}د`;
          } else {
            timeStr = hrs > 0 ? `${hrs}h ${mins}m` : `${mins}m`;
          }
        }
        trialBannerText = timeStr
          ? fill(t.header.trialActiveWithTime, timeStr)
          : fill(t.header.trialActive);
      }
    }
  }

  const statusLine = userProfile.isAuthenticated
    ? (userProfile.email ?? "")
    : supabaseConfigured
      ? t.profile.guestStatus
      : t.profile.unconfiguredStatus;

  const initials = userProfile.isAuthenticated
    ? userProfile.displayName
        .trim()
        .split(/\s+/)
        .slice(0, 2)
        .map((p) => p[0] ?? "")
        .join("")
        .toUpperCase()
    : "";

  return (
    <>
    <header className="bg-background/95 supports-[backdrop-filter]:bg-background/80 supports-[backdrop-filter]:backdrop-blur-md border-border pt-safe ps-safe pe-safe sticky top-0 z-20 shrink-0 border-b">
      <div className="flex h-14 items-center justify-between gap-1.5 px-2.5 sm:gap-2.5 sm:px-5">
        {/* Start cluster: mobile menu trigger + brand or active thread menu */}
        <div className="flex min-w-0 flex-1 items-center gap-1.5 sm:gap-2">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={() => setMobileSidebarOpen(true)}
            aria-label={t.nav.openMenu}
            className="size-9 shrink-0 md:hidden"
          >
            <Menu className="size-5" aria-hidden="true" />
          </Button>

          {activeConversation ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  aria-label={`${activeConversation.title} · ${t.nav.conversationActions}`}
                  className="hover:bg-muted/70 data-[state=open]:bg-muted/70 inline-flex min-h-9 max-w-full min-w-0 items-center gap-1.5 rounded-lg px-2 py-1.5 text-start transition-colors"
                >
                  {activeConversation.pinned && (
                    <Pin
                      className="text-primary size-3 shrink-0"
                      aria-hidden="true"
                    />
                  )}
                  <span
                    dir="auto"
                    className="truncate text-sm font-medium text-foreground"
                  >
                    {activeConversation.title}
                  </span>
                  {isStreaming && (
                    <span
                      role="img"
                      title={t.header.streamingStatus}
                      aria-label={t.header.streamingStatus}
                      className="bg-accent-blue size-2 shrink-0 animate-pulse rounded-full"
                    />
                  )}
                  <ChevronDown className="text-muted-foreground size-3.5 shrink-0" aria-hidden="true" />
                </button>
              </DropdownMenuTrigger>

              <DropdownMenuContent align="start" className="w-48 p-1">
                <DropdownMenuItem onSelect={() => setRenamingOpen(true)}>
                  <Pencil className="size-3.5" />
                  <span>{t.nav.rename}</span>
                </DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={() => togglePinConversation(activeConversation.id)}
                >
                  {activeConversation.pinned ? (
                    <>
                      <PinOff className="size-3.5" />
                      <span>{t.nav.unpin}</span>
                    </>
                  ) : (
                    <>
                      <Pin className="size-3.5" />
                      <span>{t.nav.pin}</span>
                    </>
                  )}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  variant="destructive"
                  onSelect={() => setDeletingOpen(true)}
                >
                  <Trash2 className="size-3.5" />
                  <span>{t.nav.delete}</span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : (
            <div className="flex min-w-0 items-center gap-2 px-0.5 sm:px-1">
              <NexaLogo
                showWordmark={false}
                size="sm"
                className="shrink-0 md:hidden"
              />
              <span className="truncate text-sm font-semibold tracking-tight text-foreground">
                {siteConfig.name}
              </span>
              <span className="text-muted-foreground hidden text-xs lg:inline">
                · {t.nav.untitledChat}
              </span>
            </div>
          )}
        </div>

        {/* End cluster: compact model selector, persona pill, command palette, new chat, user profile menu */}
        <div className="flex shrink-0 min-w-0 items-center gap-1 sm:gap-2">
          <ModelSelector
            value={selectedModelId}
            onChange={setSelectedModelId}
            variant="header"
            align="end"
          />

          <ActivePersonaPill variant="compact" />

          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={openCommandPalette}
            aria-label={t.commandPalette.open}
            title={`${t.commandPalette.open} (⌘K)`}
            className="hidden size-8.5 shrink-0 sm:inline-flex sm:size-8"
          >
            <Command className="size-4" />
          </Button>

          <Button
            type="button"
            variant="outline"
            size="icon"
            onClick={startNewChat}
            aria-label={t.nav.newChat}
            title={`${t.nav.newChat} (⇧⌘K)`}
            className="size-9 shrink-0 sm:size-8"
          >
            <MessageSquarePlus className="size-4" />
          </Button>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label={userProfile.displayName}
                className="hover:ring-ring/50 shrink-0 rounded-full p-0.5 transition-shadow hover:ring-2 focus-visible:ring-2"
              >
                <Avatar size="default">
                  {userProfile.avatarUrl && (
                    <AvatarImage
                      src={userProfile.avatarUrl}
                      alt={userProfile.displayName}
                    />
                  )}
                  <AvatarFallback className="bg-primary/15 text-primary text-xs font-semibold">
                    {initials || <User className="size-4" />}
                  </AvatarFallback>
                </Avatar>
              </button>
            </DropdownMenuTrigger>

            <DropdownMenuContent
              align="end"
              className="w-60 max-w-[calc(100vw-1.5rem)] p-1.5"
            >
              <DropdownMenuLabel className="px-2 py-1.5">
                <p className="truncate text-xs font-semibold text-foreground">
                  {userProfile.displayName}
                </p>
                <p className="text-muted-foreground mt-0.5 truncate text-[11px] font-normal">
                  {statusLine}
                </p>
              </DropdownMenuLabel>

              <DropdownMenuSeparator />

              <DropdownMenuLabel className="text-[11px]">
                {t.profile.appearance}
              </DropdownMenuLabel>
              <DropdownMenuRadioGroup
                value={theme ?? "dark"}
                onValueChange={(next) => {
                  setTheme(next);
                  if (next === "dark" || next === "light" || next === "system") {
                    syncAppearanceToDb({ theme: next });
                  }
                }}
              >
                <DropdownMenuRadioItem value="dark">
                  <Moon className="size-3.5" />
                  <span>{t.profile.themeDark}</span>
                </DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="light">
                  <Sun className="size-3.5" />
                  <span>{t.profile.themeLight}</span>
                </DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="system">
                  <Laptop className="size-3.5" />
                  <span>{t.profile.themeSystem}</span>
                </DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>

              <DropdownMenuSeparator />

              <DropdownMenuLabel className="text-[11px]">
                {t.profile.language}
              </DropdownMenuLabel>
              <DropdownMenuRadioGroup
                value={locale}
                onValueChange={(val) => {
                  if (val === "en" || val === "ar") {
                    setLocale(val);
                    syncAppearanceToDb({ language: val });
                  }
                }}
              >
                <DropdownMenuRadioItem value="en">
                  <Languages className="size-3.5" />
                  <span>English (LTR)</span>
                </DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="ar">
                  <Languages className="size-3.5" />
                  <span>العربية (RTL)</span>
                </DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>

              <DropdownMenuSeparator />

              <DropdownMenuItem asChild>
                <Link href="/pricing">
                  <Sparkles className="text-primary size-4" />
                  <span>{t.nav.pricing}</span>
                </Link>
              </DropdownMenuItem>

              {accountUsage.isAdmin && (
                <DropdownMenuItem asChild>
                  <Link href="/admin">
                    <ShieldCheck className="text-accent-blue size-4" />
                    <span>{t.nav.admin}</span>
                  </Link>
                </DropdownMenuItem>
              )}

              {userProfile.isAuthenticated && (
                <DropdownMenuItem onSelect={() => setConnectorDialogOpen(true)}>
                  <GitBranch className="size-4" />
                  <span>{t.connectors.openDialogLabel}</span>
                </DropdownMenuItem>
              )}

              <DropdownMenuItem onSelect={() => setSettingsOpen(true)}>
                <Settings className="size-4" />
                <span>{t.nav.settings}</span>
              </DropdownMenuItem>

              <DropdownMenuSeparator />

              {userProfile.isAuthenticated ? (
                <DropdownMenuItem
                  variant="destructive"
                  disabled={isSigningOut}
                  onSelect={() => startSignOut(() => signOutAction())}
                >
                  <LogOut className="size-4 rtl:rotate-180" />
                  <span>{t.profile.signOut}</span>
                </DropdownMenuItem>
              ) : (
                <>
                  <DropdownMenuItem asChild>
                    <Link href="/login">
                      <LogIn className="size-4 rtl:rotate-180" />
                      <span>{t.profile.signIn}</span>
                    </Link>
                  </DropdownMenuItem>
                  <DropdownMenuItem asChild>
                    <Link href="/signup">
                      <UserPlus className="size-4" />
                      <span>{t.profile.createAccount}</span>
                    </Link>
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      <RenameConversationDialog
        conversation={renamingOpen ? activeConversation : null}
        onClose={() => setRenamingOpen(false)}
        onRename={renameConversation}
      />

      <DeleteConversationDialog
        conversation={deletingOpen ? activeConversation : null}
        onClose={() => setDeletingOpen(false)}
        onConfirmDelete={deleteConversation}
      />
    </header>
      {trialBannerText && (
        <div className="border-border/60 bg-primary/5 flex shrink-0 items-center justify-between gap-2 border-b px-3 py-1 text-xs sm:px-5">
          <div className="flex min-w-0 items-center gap-1.5">
            <Clock
              className={
                trialExpiredLocally
                  ? "text-destructive size-3.5 shrink-0"
                  : "text-primary size-3.5 shrink-0"
              }
            />
            <span className="truncate font-medium text-foreground/90">
              {trialBannerText}
            </span>
          </div>
          <Link
            href="/pricing"
            className="text-primary hover:text-primary/80 shrink-0 font-semibold underline-offset-2 hover:underline"
          >
            {t.header.upgradeToPro}
          </Link>
        </div>
      )}
    </>
  );
}
