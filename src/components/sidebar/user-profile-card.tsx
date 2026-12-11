"use client";

import { LogIn, LogOut, User } from "lucide-react";
import Link from "next/link";
import { useTransition } from "react";

import { signOutAction } from "@/app/(auth)/actions";
import { useLocale } from "@/components/providers/locale-provider";
import { PlanBadge } from "@/components/settings/usage-meter-card";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useNexaWorkspace } from "@/hooks/use-nexa-workspace";
import type { UserProfileSummary } from "@/types/chat";

interface UserProfileCardProps {
  readonly profile: UserProfileSummary;
  readonly supabaseConfigured?: boolean;
  readonly collapsed?: boolean;
  readonly onOpenSettings: () => void;
  readonly onNavigate?: () => void;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "";
  if (parts.length === 1) return (parts[0]?.slice(0, 2) ?? "").toUpperCase();
  return `${parts[0]?.[0] ?? ""}${parts[parts.length - 1]?.[0] ?? ""}`.toUpperCase();
}

export function UserProfileCard({
  profile,
  supabaseConfigured = false,
  collapsed = false,
  onOpenSettings,
  onNavigate,
}: UserProfileCardProps) {
  const { t, dir } = useLocale();
  const { accountUsage } = useNexaWorkspace();
  const [isSigningOut, startSignOut] = useTransition();

  const initials = profile.isAuthenticated
    ? getInitials(profile.displayName)
    : "";

  const statusLine = profile.isAuthenticated
    ? (profile.email ?? "")
    : supabaseConfigured
      ? t.profile.guestStatus
      : t.profile.unconfiguredStatus;

  if (collapsed) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            onClick={onOpenSettings}
            aria-label={profile.displayName}
            className="hover:bg-sidebar-accent flex size-10 items-center justify-center rounded-xl transition-colors"
          >
            <Avatar size="sm">
              {profile.avatarUrl && (
                <AvatarImage src={profile.avatarUrl} alt={profile.displayName} />
              )}
              <AvatarFallback className="bg-primary/15 text-primary text-[10px] font-semibold">
                {initials || <User className="size-3.5" />}
              </AvatarFallback>
            </Avatar>
          </button>
        </TooltipTrigger>
        <TooltipContent side={dir === "rtl" ? "left" : "right"}>
          {profile.displayName} ·{" "}
          {accountUsage.plan === "pro"
            ? t.billing.planPro
            : t.billing.planFree}
        </TooltipContent>
      </Tooltip>
    );
  }

  return (
    <div className="bg-card/70 border-sidebar-border/90 hover:border-border shadow-subtle flex items-center gap-2.5 rounded-xl border p-2.5 transition-colors">
      <Avatar>
        {profile.avatarUrl && (
          <AvatarImage src={profile.avatarUrl} alt={profile.displayName} />
        )}
        <AvatarFallback className="bg-primary/15 text-primary text-xs font-semibold">
          {initials || <User className="size-4" />}
        </AvatarFallback>
      </Avatar>

      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <p className="truncate text-xs font-medium text-sidebar-foreground">
            {profile.displayName}
          </p>
          <PlanBadge plan={accountUsage.plan} className="shrink-0 px-1.5 py-0" />
        </div>
        <p className="text-muted-foreground truncate text-[11px]">{statusLine}</p>
      </div>

      {profile.isAuthenticated ? (
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          disabled={isSigningOut}
          onClick={() => startSignOut(() => signOutAction())}
          aria-label={t.profile.signOut}
          title={t.profile.signOut}
          className="text-muted-foreground hover:text-foreground shrink-0"
        >
          <LogOut className="size-4 rtl:rotate-180" />
        </Button>
      ) : (
        <Button
          asChild
          variant="ghost"
          size="icon-sm"
          className="text-muted-foreground hover:text-foreground shrink-0"
        >
          <Link
            href="/login"
            onClick={onNavigate}
            aria-label={t.profile.signIn}
            title={t.profile.signIn}
          >
            <LogIn className="size-4 rtl:rotate-180" />
          </Link>
        </Button>
      )}
    </div>
  );
}
