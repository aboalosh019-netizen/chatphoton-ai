"use client";

import {
  Bot,
  Search,
  MessageSquarePlus,
  Settings,
  PanelLeftClose,
  Moon,
  Sun,
  Laptop,
  Languages,
  Trash2,
  LogIn,
  LogOut,
  Sparkles,
  KeyRound,
  ShieldCheck,
  ChevronRight,
  Brain,
  Zap,
  Flame,
  Crown,
  User,
  X,
} from "lucide-react";
import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import { useLocale } from "@/components/providers/locale-provider";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useNexaWorkspace } from "@/hooks/use-nexa-workspace";
import { cn } from "@/lib/utils";
import type { Conversation } from "@/types/chat";
import { getModelById, type AIModelConfig } from "@/config/models";
import { signOutAction } from "@/app/(auth)/actions";

interface SearchableItem {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly icon: React.ReactNode;
  readonly shortcut?: string;
  readonly section: string;
  readonly action: () => void;
  readonly keywords: string[];
  readonly isConversation?: boolean;
  readonly conversation?: Conversation;
  readonly modelIcon?: React.ReactNode;
}

interface CommandPaletteProps {
  readonly open: boolean;
  readonly onClose: () => void;
}

function scoreMatch(query: string, item: SearchableItem): number {
  const q = query.toLowerCase().trim();
  if (!q) return 1;

  const haystack = [item.label, item.description, ...item.keywords].join(" ").toLowerCase();

  if (haystack.startsWith(q)) return 1000;

  const words = haystack.split(/\s+/);
  if (words.some((w) => w.startsWith(q))) return 500;

  if (haystack.includes(q)) return 200;

  let score = 0;
  let idx = 0;
  for (const char of q) {
    const found = haystack.indexOf(char, idx);
    if (found === -1) return 0;
    score += 10 / (found - idx + 1);
    idx = found + 1;
  }
  return score + 10;
}

function formatRelativeTime(dateString: string, locale: "en" | "ar"): string {
  const date = new Date(dateString);
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffMins = Math.floor(diffMs / 60000);
  const diffHours = Math.floor(diffMs / 3600000);
  const diffDays = Math.floor(diffMs / 86400000);

  if (locale === "ar") {
    if (diffMins < 1) return "الآن";
    if (diffMins < 60) return `منذ ${diffMins} دقيقة`;
    if (diffHours < 24) return `منذ ${diffHours} ساعة`;
    if (diffDays < 7) return `منذ ${diffDays} يوم`;
    return date.toLocaleDateString("ar-SA", { day: "numeric", month: "short" });
  }

  if (diffMins < 1) return "Just now";
  if (diffMins < 60) return `${diffMins}m ago`;
  if (diffHours < 24) return `${diffHours}h ago`;
  if (diffDays < 7) return `${diffDays}d ago`;
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function CategoryIcon({ category, uncensored }: { readonly category: AIModelConfig["category"]; readonly uncensored?: boolean }) {
  if (uncensored) return <Flame className="text-accent-blue size-3.5" />;
  if (category === "fast") return <Zap className="text-accent-blue size-3.5" />;
  if (category === "reasoning" || category === "preview") return <Brain className="text-primary size-3.5" />;
  return <Sparkles className="text-primary size-3.5" />;
}

export function CommandPalette({ open, onClose }: CommandPaletteProps) {
  const router = useRouter();
  const { t, locale, setLocale } = useLocale();
  const { theme, setTheme } = useTheme();
  const {
    conversations,
    selectConversation,
    startNewChat,
    toggleSidebarCollapsed,
    sidebarCollapsed,
    userProfile,
    accountUsage,
    setSettingsOpen,
    clearLocalWorkspace,
    openPersonaStudio,
    setActivePersona,
  } = useNexaWorkspace();

  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const prevOpenRef = useRef(open);

  const buildBaseItems = useCallback((): SearchableItem[] => {
    const items: SearchableItem[] = [];

    items.push(
      {
        id: "new-chat",
        label: t.commandPalette.actions.newChat,
        description: t.nav.newChat,
        icon: <MessageSquarePlus className="size-4" />,
        shortcut: "⇧⌘K",
        section: t.commandPalette.sections.navigation,
        action: () => { startNewChat(); onClose(); },
        keywords: ["new", "chat", "conversation", "start"],
      },
      {
        id: "search-conversations",
        label: t.commandPalette.actions.searchConversations,
        description: t.nav.searchPlaceholder,
        icon: <Search className="size-4" />,
        shortcut: "⌘P",
        section: t.commandPalette.sections.navigation,
        action: () => { onClose(); },
        keywords: ["search", "find", "history", "conversations"],
      },
      {
        id: "settings",
        label: t.nav.settings,
        description: t.nav.settings,
        icon: <Settings className="size-4" />,
        shortcut: "⌘,",
        section: t.commandPalette.sections.navigation,
        action: () => { setSettingsOpen(true); onClose(); },
        keywords: ["settings", "preferences", "config"],
      },
      {
        id: "pricing",
        label: t.commandPalette.actions.upgradePro,
        description: t.nav.pricing,
        icon: <Sparkles className="size-4" />,
        section: t.commandPalette.sections.navigation,
        action: () => { router.push("/pricing"); onClose(); },
        keywords: ["pricing", "plans", "upgrade", "redeem", "pro", "billing"],
      }
    );

    if (accountUsage.isAdmin) {
      items.push({
        id: "admin",
        label: t.commandPalette.actions.openAdmin,
        description: t.nav.admin,
        icon: <ShieldCheck className="size-4" />,
        section: t.commandPalette.sections.navigation,
        action: () => { router.push("/admin"); onClose(); },
        keywords: ["admin", "console", "monetization", "analytics"],
      });
    }

    items.push(
      {
        id: "toggle-sidebar",
        label: t.commandPalette.actions.toggleSidebar,
        description: sidebarCollapsed ? t.nav.expandSidebar : t.nav.collapseSidebar,
        icon: <PanelLeftClose className="size-4" />,
        shortcut: "⌘B",
        section: t.commandPalette.sections.workspace,
        action: () => { toggleSidebarCollapsed(); onClose(); },
        keywords: ["sidebar", "collapse", "expand", "toggle", "panel"],
      },
      {
        id: "toggle-theme",
        label: t.commandPalette.actions.toggleTheme,
        description: theme === "dark" ? t.profile.themeDark : theme === "light" ? t.profile.themeLight : t.profile.themeSystem,
        icon: theme === "dark" ? <Moon className="size-4" /> : theme === "light" ? <Sun className="size-4" /> : <Laptop className="size-4" />,
        section: t.commandPalette.sections.workspace,
        action: () => {
          const next = theme === "dark" ? "light" : theme === "light" ? "system" : "dark";
          setTheme(next);
          onClose();
        },
        keywords: ["theme", "dark", "light", "system", "appearance", "color"],
      },
      {
        id: "toggle-language",
        label: t.commandPalette.actions.toggleLanguage,
        description: locale === "en" ? t.profile.language : t.profile.language,
        icon: <Languages className="size-4" />,
        section: t.commandPalette.sections.workspace,
        action: () => { setLocale(locale === "en" ? "ar" : "en"); onClose(); },
        keywords: ["language", "english", "arabic", "rtl", "ltr", "locale"],
      },
      {
        id: "clear-conversations",
        label: t.commandPalette.actions.clearConversations,
        description: t.settings.clearWorkspaceHint,
        icon: <Trash2 className="size-4" />,
        section: t.commandPalette.sections.workspace,
        action: () => { if (confirm(t.settings.clearWorkspaceHint)) { clearLocalWorkspace(); onClose(); } },
        keywords: ["clear", "reset", "workspace", "local", "conversations", "history"],
      }
    );

    items.push(
      {
        id: "open-persona-studio",
        label: t.persona.studioTitle,
        description: t.persona.studioDescription,
        icon: <Bot className="size-4" />,
        section: t.commandPalette.sections.workspace,
        action: () => { openPersonaStudio(); onClose(); },
        keywords: ["persona", "personas", "studio", "custom", "assistant", "character"],
      },
      {
        id: "clear-active-persona",
        label: t.persona.clearPersona,
        description: t.persona.noActivePersona,
        icon: <X className="size-4" />,
        section: t.commandPalette.sections.workspace,
        action: () => { setActivePersona(null); onClose(); },
        keywords: ["persona", "clear", "disable", "deactivate", "remove"],
      }
    );

    items.push(
      {
        id: "theme-dark",
        label: t.commandPalette.actions.themeDark,
        description: t.profile.themeDark,
        icon: <Moon className="size-4" />,
        section: t.commandPalette.sections.appearance,
        action: () => { setTheme("dark"); onClose(); },
        keywords: ["dark", "theme", "night"],
      },
      {
        id: "theme-light",
        label: t.commandPalette.actions.themeLight,
        description: t.profile.themeLight,
        icon: <Sun className="size-4" />,
        section: t.commandPalette.sections.appearance,
        action: () => { setTheme("light"); onClose(); },
        keywords: ["light", "theme", "day"],
      },
      {
        id: "theme-system",
        label: t.commandPalette.actions.themeSystem,
        description: t.profile.themeSystem,
        icon: <Laptop className="size-4" />,
        section: t.commandPalette.sections.appearance,
        action: () => { setTheme("system"); onClose(); },
        keywords: ["system", "theme", "auto", "automatic"],
      },
      {
        id: "language-en",
        label: t.commandPalette.actions.languageEn,
        description: "English (LTR)",
        icon: <Languages className="size-4" />,
        section: t.commandPalette.sections.appearance,
        action: () => { setLocale("en"); onClose(); },
        keywords: ["english", "en", "ltr", "language"],
      },
      {
        id: "language-ar",
        label: t.commandPalette.actions.languageAr,
        description: "العربية (RTL)",
        icon: <Languages className="size-4" />,
        section: t.commandPalette.sections.appearance,
        action: () => { setLocale("ar"); onClose(); },
        keywords: ["arabic", "ar", "rtl", "language", "العربية"],
      }
    );

    if (!userProfile.isAuthenticated) {
      items.push(
        {
          id: "sign-in",
          label: t.commandPalette.actions.signIn,
          description: t.profile.signIn,
          icon: <LogIn className="size-4" />,
          section: t.commandPalette.sections.account,
          action: () => { router.push("/login"); onClose(); },
          keywords: ["signin", "login", "auth", "sign in"],
        },
        {
          id: "create-account",
          label: t.profile.createAccount,
          description: t.profile.createAccount,
          icon: <User className="size-4" />,
          section: t.commandPalette.sections.account,
          action: () => { router.push("/signup"); onClose(); },
          keywords: ["signup", "register", "create", "account"],
        }
      );
    } else {
      items.push(
        {
          id: "sign-out",
          label: t.commandPalette.actions.signOut,
          description: t.profile.signOut,
          icon: <LogOut className="size-4" />,
          section: t.commandPalette.sections.account,
          action: () => { signOutAction(); onClose(); },
          keywords: ["signout", "logout", "sign out"],
        }
      );
    }

    if (accountUsage.plan !== "pro") {
      items.push(
        {
          id: "upgrade-pro",
          label: t.commandPalette.actions.upgradePro,
          description: t.billing.upgradeToProCta,
          icon: <Crown className="size-4" />,
          section: t.commandPalette.sections.account,
          action: () => { router.push("/pricing"); onClose(); },
          keywords: ["upgrade", "pro", "subscription", "premium"],
        },
        {
          id: "redeem-code",
          label: t.commandPalette.actions.redeemCode,
          description: t.billing.redeemSubheading,
          icon: <KeyRound className="size-4" />,
          section: t.commandPalette.sections.account,
          action: () => { router.push("/pricing"); onClose(); },
          keywords: ["redeem", "code", "activate", "activation", "photon"],
        }
      );
    }

    if (accountUsage.isAdmin) {
      items.push({
        id: "open-admin",
        label: t.commandPalette.actions.openAdmin,
        description: t.nav.admin,
        icon: <ShieldCheck className="size-4" />,
        section: t.commandPalette.sections.admin,
        action: () => { router.push("/admin"); onClose(); },
        keywords: ["admin", "console", "monetization", "analytics"],
      });
    }

    return items;
  }, [
    t,
    locale,
    accountUsage.plan,
    accountUsage.isAdmin,
    sidebarCollapsed,
    theme,
    userProfile.isAuthenticated,
    startNewChat,
    toggleSidebarCollapsed,
    setTheme,
    setLocale,
    setSettingsOpen,
    clearLocalWorkspace,
    router,
    onClose,
    openPersonaStudio,
    setActivePersona,
  ]);

  const baseItems = useMemo(() => buildBaseItems(), [buildBaseItems]);

  const recentConversations = useMemo((): SearchableItem[] => {
    return conversations.slice(0, 10).map((conv): SearchableItem => {
      const model = getModelById(conv.modelId);
      return {
        id: `conv-${conv.id}`,
        label: conv.title,
        description: `${model.shortLabel} • ${formatRelativeTime(conv.updatedAt, locale)}`,
        icon: <MessageSquarePlus className="size-4" />,
        section: t.commandPalette.sections.navigation,
        action: () => { selectConversation(conv.id); onClose(); },
        keywords: [conv.title, model.shortLabel, model.label, "conversation", "chat"],
        isConversation: true,
        conversation: conv,
        modelIcon: (
          <CategoryIcon category={model.category} uncensored={model.uncensored} />
        ),
      };
    });
  }, [conversations, t, locale, onClose, selectConversation]);

  const allItems = useMemo(() => [...baseItems, ...recentConversations], [baseItems, recentConversations]);

  const filteredItems = useMemo((): SearchableItem[] => {
    return allItems
      .map((item) => ({ item, score: scoreMatch(query, item) }))
      .filter(({ score }) => score > 0)
      .sort((a, b) => b.score - a.score)
      .map(({ item }) => item);
  }, [query, allItems]);

  useEffect(() => {
    const wasOpen = prevOpenRef.current;
    prevOpenRef.current = open;
    if (open && !wasOpen) {
      setQuery("");
      setSelectedIndex(0);
      setTimeout(() => searchInputRef.current?.focus(), 50);
    }
  }, [open]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!open) return;
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setSelectedIndex((i) => Math.min(i + 1, filteredItems.length - 1));
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        setSelectedIndex((i) => Math.max(i - 1, 0));
        return;
      }
      if (event.key === "Enter") {
        event.preventDefault();
        const selected = filteredItems[selectedIndex];
        if (selected) {
          selected.action();
        }
        return;
      }
      if (event.key === "Tab") {
        event.preventDefault();
        const sections = [...new Set(filteredItems.map((i) => i.section))];
        const currentSection = filteredItems[selectedIndex]?.section;
        const currentSectionIdx = sections.indexOf(currentSection ?? "");
        const nextSectionIdx = (currentSectionIdx + 1) % sections.length;
        const nextSectionItem = filteredItems.find((i) => i.section === sections[nextSectionIdx]);
        if (nextSectionItem) {
          setSelectedIndex(filteredItems.indexOf(nextSectionItem));
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, filteredItems, selectedIndex, onClose]);

  const scrollToSelected = useCallback(() => {
    const ref = itemRefs.current[selectedIndex];
    if (ref) {
      ref.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }, [selectedIndex]);

  useEffect(() => {
    scrollToSelected();
  }, [selectedIndex, scrollToSelected]);

  if (!open) return null;

  const sections = [...new Set(filteredItems.map((i) => i.section))];

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-[600px] max-h-[85vh] w-[90vw] p-0 overflow-hidden">
        <div className="border-border flex h-full flex-col">
          <div className="relative bg-card border-b border-border px-4 py-3">
            <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input
              ref={searchInputRef}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t.commandPalette.placeholder}
              className="bg-background/60 pl-10 pr-10 h-10 text-sm"
              aria-label={t.commandPalette.open}
              autoFocus
            />
            <kbd className="absolute right-3 top-1/2 -translate-y-1/2 bg-muted border-border text-muted-foreground text-[10px] font-mono px-2 py-0.5 rounded">
              ⌘K
            </kbd>
          </div>

          <ScrollArea className="flex-1 overflow-y-auto">
            {filteredItems.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2 px-4 py-12 text-center">
                <Search className="text-muted-foreground size-8" />
                <p className="text-muted-foreground text-sm">{t.commandPalette.noResults}</p>
                <p className="text-muted-foreground/70 text-xs max-w-[200px]">
                  {locale === "ar"
                    ? "جرب كلمات مختلفة أو اختصارات مثل ⌘B للشريط الجانبي"
                    : "Try different keywords or shortcuts like ⌘B for sidebar"}
                </p>
              </div>
            ) : (
              <div className="p-2 space-y-3">
                {sections.map((section) => {
                  const sectionItems = filteredItems.filter((i) => i.section === section);
                  return (
                    <div key={section} className="space-y-1">
                      <h3 className="text-muted-foreground px-3 py-1.5 text-[11px] font-medium tracking-wide uppercase">
                        {section}
                      </h3>
                      {sectionItems.map((item, _itemIdx) => {
                        const globalIdx = filteredItems.indexOf(item);
                        const isSelected = globalIdx === selectedIndex;
                        return (
                          <button
                            key={item.id}
                            ref={(el) => { itemRefs.current[globalIdx] = el; }}
                            type="button"
                            onClick={item.action}
                            className={cn(
                              "w-full flex items-center gap-3 rounded-lg px-3 py-2.5 text-start transition-colors",
                              isSelected
                                ? "bg-accent/50 text-accent-foreground"
                                : "text-sidebar-foreground/85 hover:bg-sidebar-accent/60"
                            )}
                            style={{ outline: "none" }}
                          >
                            <span className="flex size-8 shrink-0 items-center justify-center" aria-hidden="true">
                              {item.modelIcon ?? item.icon}
                            </span>
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-sm font-medium">{item.label}</p>
                              <p className="truncate text-[11px] text-muted-foreground">{item.description}</p>
                            </div>
                            {item.shortcut && (
                              <kbd className="bg-muted border-border text-muted-foreground shrink-0 rounded px-2 py-0.5 font-mono text-[10px]">
                                {item.shortcut}
                              </kbd>
                            )}
                            {isSelected && (
                              <ChevronRight className="text-accent-blue size-4 shrink-0" />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  );
                })}
              </div>
            )}
          </ScrollArea>

          <div className="border-border bg-card/95 border-t px-3 py-2 text-center text-xs text-muted-foreground">
            <kbd className="bg-muted border-border px-1.5 py-0.5 rounded">↑</kbd>
            <kbd className="bg-muted border-border px-1.5 py-0.5 rounded">↓</kbd>
            {' '}Navigate{' '}
            <kbd className="bg-muted border-border px-1.5 py-0.5 rounded">Enter</kbd>
            {' '}Execute{' '}
            <kbd className="bg-muted border-border px-1.5 py-0.5 rounded">Esc</kbd>
            {' '}Close{' '}
            <kbd className="bg-muted border-border px-1.5 py-0.5 rounded">Tab</kbd>
            {' '}Next Section
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}