"use client";

import { useState, type FormEvent } from "react";

import { useLocale } from "@/components/providers/locale-provider";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { Conversation } from "@/types/chat";

interface RenameDialogProps {
  readonly conversation: Conversation | null;
  readonly onClose: () => void;
  readonly onRename: (conversationId: string, nextTitle: string) => void;
}

function RenameForm({
  conversation,
  onClose,
  onRename,
}: {
  readonly conversation: Conversation;
  readonly onClose: () => void;
  readonly onRename: (conversationId: string, nextTitle: string) => void;
}) {
  const { t } = useLocale();
  const [title, setTitle] = useState(conversation.title);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = title.trim();
    if (!trimmed) return;
    onRename(conversation.id, trimmed);
    onClose();
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
      <Input
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder={t.dialogs.renamePlaceholder}
        dir="auto"
        maxLength={100}
        autoFocus
      />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          {t.dialogs.cancel}
        </Button>
        <Button type="submit" disabled={!title.trim()}>
          {t.dialogs.save}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function RenameConversationDialog({
  conversation,
  onClose,
  onRename,
}: RenameDialogProps) {
  const { t } = useLocale();

  return (
    <Dialog open={conversation !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t.dialogs.renameTitle}</DialogTitle>
          <DialogDescription>{t.dialogs.renameDescription}</DialogDescription>
        </DialogHeader>
        {conversation && (
          <RenameForm
            key={conversation.id}
            conversation={conversation}
            onClose={onClose}
            onRename={onRename}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

interface DeleteDialogProps {
  readonly conversation: Conversation | null;
  readonly onClose: () => void;
  readonly onConfirmDelete: (conversationId: string) => void;
}

export function DeleteConversationDialog({
  conversation,
  onClose,
  onConfirmDelete,
}: DeleteDialogProps) {
  const { t } = useLocale();

  return (
    <Dialog open={conversation !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t.dialogs.deleteTitle}</DialogTitle>
          <DialogDescription>{t.dialogs.deleteDescription}</DialogDescription>
        </DialogHeader>
        {conversation && (
          <p
            dir="auto"
            className="bg-muted/60 border-border truncate rounded-lg border px-3 py-2 text-xs font-medium text-foreground"
          >
            {conversation.title}
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            {t.dialogs.cancel}
          </Button>
          <Button
            type="button"
            variant="destructive"
            onClick={() => {
              if (conversation) {
                onConfirmDelete(conversation.id);
              }
              onClose();
            }}
          >
            {t.dialogs.confirmDelete}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
