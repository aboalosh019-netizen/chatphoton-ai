"use client";

import {
  Bot,
  Command,
  Languages,
  MessageSquarePlus,
  PanelLeftOpen,
  Settings,
} from "lucide-react";

import { useLocale } from "@/components/providers/locale-provider";
import { NexaLogo } from "@/components/sidebar/nexa-logo";
import { SidebarPanel } from "@/components/sidebar/sidebar-panel";
import { UserProfileCard } from "@/components/sidebar/user-profile-card";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { siteConfig } from "@/config/site";
import { useNexaWorkspace } from "@/hooks/use-nexa-workspace";
import { cn } from "@/lib/utils";
import { PersonaStudioTrigger } from "@/components/persona/PersonaStudio";

export function AppSidebar() {
  const { t, dir, toggleLocale } = useLocale();
  const {
    sidebarCollapsed,
    toggleSidebarCollapsed,
    startNewChat,
    setSettingsOpen,
    userProfile,
    supabaseConfigured,
    openCommandPalette,
  } = useNexaWorkspace();

  const tooltipSide = dir === "rtl" ? "left" : "right";

  return (
    <aside
      aria-label={siteConfig.name}
      className={cn(
        "bg-sidebar text-sidebar-foreground border-sidebar-border hidden h-dvh shrink-0 flex-col border-e transition-[width] duration-200 ease-out md:flex",
        sidebarCollapsed ? "w-16" : "w-72",
      )}
    >
      {sidebarCollapsed ? (
        <div className="flex h-full flex-col items-center justify-between py-3">
          <div className="flex flex-col items-center gap-2">
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={toggleSidebarCollapsed}
                  aria-label={t.nav.expandSidebar}
                  className="hover:bg-sidebar-accent flex size-10 items-center justify-center rounded-xl transition-colors"
                >
                  <NexaLogo showWordmark={false} size="sm" />
                </button>
              </TooltipTrigger>
              <TooltipContent side={tooltipSide}>
                {t.nav.expandSidebar}
              </TooltipContent>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={toggleSidebarCollapsed}
                  aria-label={t.nav.expandSidebar}
                  className="text-muted-foreground hover:text-foreground size-9"
                >
                  <PanelLeftOpen className="size-4 rtl:rotate-180" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side={tooltipSide}>
                {t.nav.expandSidebar}
              </TooltipContent>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  size="icon"
                  onClick={startNewChat}
                  aria-label={t.nav.newChat}
                  className="size-9 shadow-subtle"
                >
                  <MessageSquarePlus className="size-4" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side={tooltipSide}>
                {t.nav.newChat} (⇧⌘K)
              </TooltipContent>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={openCommandPalette}
                  aria-label={t.commandPalette.open}
                  className="text-muted-foreground hover:text-foreground size-9"
                >
                  <Command className="size-4" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side={tooltipSide}>
                {t.commandPalette.open} (⌘K)
              </TooltipContent>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger asChild>
                <PersonaStudioTrigger />
              </TooltipTrigger>
              <TooltipContent side={tooltipSide}>
                {t.persona.studioTitle}
              </TooltipContent>
            </Tooltip>
          </div>

          <div className="flex flex-col items-center gap-2">
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={toggleLocale}
                  aria-label={t.switchLanguageLabel}
                  className="text-muted-foreground hover:text-foreground size-9"
                >
                  <Languages className="size-4" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side={tooltipSide}>
                {t.switchLanguageLabel}
              </TooltipContent>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={() => setSettingsOpen(true)}
                  aria-label={t.nav.settings}
                  className="text-muted-foreground hover:text-foreground size-9"
                >
                  <Settings className="size-4" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side={tooltipSide}>
                {t.nav.settings}
              </TooltipContent>
            </Tooltip>

            <UserProfileCard
              profile={userProfile}
              supabaseConfigured={supabaseConfigured}
              collapsed
              onOpenSettings={() => setSettingsOpen(true)}
            />
          </div>
        </div>
      ) : (
        <SidebarPanel mode="desktop" />
      )}
    </aside>
  );
}

export function MobileSidebar() {
  const { dir } = useLocale();
  const { mobileSidebarOpen, setMobileSidebarOpen } = useNexaWorkspace();

  return (
    <Sheet open={mobileSidebarOpen} onOpenChange={setMobileSidebarOpen}>
      <SheetContent
        side={dir === "rtl" ? "right" : "left"}
        showCloseButton={false}
        className="bg-sidebar text-sidebar-foreground border-sidebar-border pt-safe pb-safe w-[min(86vw,20rem)] gap-0 p-0"
      >
        <SheetTitle className="sr-only">{siteConfig.name}</SheetTitle>
        <SheetDescription className="sr-only">
          {siteConfig.tagline}
        </SheetDescription>
        <SidebarPanel
          mode="mobile"
          onRequestCloseMobile={() => setMobileSidebarOpen(false)}
        />
      </SheetContent>
    </Sheet>
  );
}
