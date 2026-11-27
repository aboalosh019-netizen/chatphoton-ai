"use client";

import { LogIn, Settings, User } from "lucide-react";
import Link from "next/link";

import { useLocale } from "@/components/providers/locale-provider";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import type { UserProfileSummary } from "@/types/chat";

interface UserProfileCardProps {
  readonly profile: UserProfileSummary;
  readonly collapsed?: boolean;
  readonly onOpenSettings: () => void;
  readonly onNavigate?: () => void;
}

export function UserProfileCard({
  profile,
  collapsed = false,
  onOpenSettings,
  onNavigate,
}: UserProfileCardProps) {
  const { t } = useLocale();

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
              <AvatarFallback className="bg-primary/15 text-primary">
                <User className="size-3.5" />
              </AvatarFallback>
            </Avatar>
          </button>
        </TooltipTrigger>
        <TooltipContent side="right">{profile.displayName}</TooltipContent>
      </Tooltip>
    );
  }

  return (
    <div className="bg-card/60 border-sidebar-border flex items-center gap-2.5 rounded-xl border p-2.5">
      <Avatar>
        <AvatarFallback className="bg-primary/15 text-primary font-medium">
          <User className="size-4" />
        </AvatarFallback>
      </Avatar>

      <div className="min-w-0 flex-1">
        <p className="truncate text-xs font-medium text-sidebar-foreground">
          {profile.displayName}
        </p>
        <p className="text-muted-foreground truncate text-[11px]">
          {profile.email ?? t.profile.guestStatus}
        </p>
      </div>

      {!profile.isAuthenticated ? (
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
      ) : (
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={onOpenSettings}
          aria-label={t.nav.settings}
        >
          <Settings className="size-4" />
        </Button>
      )}
    </div>
  );
}
