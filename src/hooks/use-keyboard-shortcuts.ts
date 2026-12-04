"use client";

import { useEffect } from "react";

interface ShortcutHandlers {
  readonly onNewChat: () => void;
  readonly onToggleSidebar?: () => void;
  readonly onOpenPalette: () => void;
}

/**
 * Registers workspace-level keyboard shortcuts:
 * - `Cmd/Ctrl + K`: Open Command Palette
 * - `Shift + Cmd/Ctrl + K`: Start a new conversation
 * - `Cmd/Ctrl + B`: Toggle desktop sidebar collapse
 */
export function useKeyboardShortcuts({
  onNewChat,
  onToggleSidebar,
  onOpenPalette,
}: ShortcutHandlers): void {
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing) return;
      const mod = event.metaKey || event.ctrlKey;
      if (!mod || event.altKey) return;

      const key = event.key.toLowerCase();
      if (key === "k" && !event.shiftKey && onOpenPalette) {
        event.preventDefault();
        onOpenPalette();
        return;
      }

      if (key === "k" && event.shiftKey) {
        event.preventDefault();
        onNewChat();
        return;
      }

      if (key === "b" && !event.shiftKey && onToggleSidebar) {
        event.preventDefault();
        onToggleSidebar();
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onNewChat, onToggleSidebar, onOpenPalette]);
}