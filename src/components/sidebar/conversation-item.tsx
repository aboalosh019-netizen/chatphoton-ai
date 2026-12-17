"use client";

import {
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  Trash2,
} from "lucide-react";

import { useLocale } from "@/components/providers/locale-provider";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import type { Conversation } from "@/types/chat";

interface ConversationItemProps {
  readonly conversation: Conversation;
  readonly isActive: boolean;
  readonly onSelect: (conversationId: string) => void;
  readonly onTogglePin: (conversationId: string) => void;
  readonly onRequestRename: (conversation: Conversation) => void;
  readonly onRequestDelete: (conversation: Conversation) => void;
}

export function ConversationItem({
  conversation,
  isActive,
  onSelect,
  onTogglePin,
  onRequestRename,
  onRequestDelete,
}: ConversationItemProps) {
  const { t } = useLocale();

  return (
    <div
      className={cn(
        "group/conv relative flex min-h-11 items-center gap-1 rounded-lg border pe-1 transition-[color,background-color,border-color] duration-150 sm:min-h-10",
        isActive
          ? "bg-sidebar-accent text-sidebar-accent-foreground border-sidebar-border shadow-[inset_0_1px_0_var(--surface-highlight),var(--elevation-1)]"
          : "border-transparent text-sidebar-foreground/85 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground",
      )}
    >
      {isActive && (
        <span
          aria-hidden="true"
          className="absolute inset-y-2 start-0 w-0.5 rounded-full bg-gradient-to-b from-[var(--photon-cyan)] to-[var(--photon-violet)]"
        />
      )}

      <button
        type="button"
        onClick={() => onSelect(conversation.id)}
        className="flex min-w-0 flex-1 items-center gap-2 rounded-md py-2 ps-3 pe-1 text-start text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring/70"
      >
        {conversation.pinned && (
          <Pin
            className="text-accent-blue size-3 shrink-0"
            aria-hidden="true"
          />
        )}
        <span dir="auto" className="truncate font-normal">
          {conversation.title}
        </span>
      </button>

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={t.nav.conversationActions}
            className={cn(
              "size-7 shrink-0 text-muted-foreground hover:text-foreground",
              "opacity-100 md:opacity-0 md:group-hover/conv:opacity-100 md:group-focus-within/conv:opacity-100 data-[state=open]:opacity-100",
            )}
          >
            <MoreHorizontal className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-44">
          <DropdownMenuItem onSelect={() => onTogglePin(conversation.id)}>
            {conversation.pinned ? (
              <>
                <PinOff className="size-4" />
                <span>{t.nav.unpin}</span>
              </>
            ) : (
              <>
                <Pin className="size-4" />
                <span>{t.nav.pin}</span>
              </>
            )}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => onRequestRename(conversation)}>
            <Pencil className="size-4" />
            <span>{t.nav.rename}</span>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            variant="destructive"
            onSelect={() => onRequestDelete(conversation)}
          >
            <Trash2 className="size-4" />
            <span>{t.nav.delete}</span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
