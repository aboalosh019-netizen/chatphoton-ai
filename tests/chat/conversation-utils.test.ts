import { describe, expect, it } from "vitest";

import { DEFAULT_MODEL_ID } from "@/config/models";
import {
  deriveConversationTitle,
  formatFileSize,
  groupConversations,
  MAX_ATTACHMENT_BYTES,
  validateAttachmentFile,
} from "@/lib/chat/conversation-utils";
import type { Conversation } from "@/types/chat";

function makeConversation(
  overrides: Partial<Conversation> & { id: string; title: string },
): Conversation {
  return {
    createdAt: "2026-11-28T00:00:00.000Z",
    updatedAt: "2026-11-28T00:00:00.000Z",
    pinned: false,
    modelId: DEFAULT_MODEL_ID,
    messages: [],
    ...overrides,
  };
}

describe("deriveConversationTitle", () => {
  it("strips markdown tokens and caps long prompts", () => {
    expect(deriveConversationTitle("### **Hello**   world!", "Untitled")).toBe(
      "Hello world!",
    );
    const long = "a".repeat(80);
    const derived = deriveConversationTitle(long, "Untitled");
    expect(derived.length).toBeLessThanOrEqual(48);
    expect(derived.endsWith("…")).toBe(true);
  });

  it("falls back when prompt is blank", () => {
    expect(deriveConversationTitle("   ", "New conversation")).toBe(
      "New conversation",
    );
  });
});

describe("groupConversations", () => {
  const now = new Date("2026-11-28T12:00:00.000Z");

  const items: Conversation[] = [
    makeConversation({
      id: "1",
      title: "Pinned Architecture",
      pinned: true,
      updatedAt: "2026-11-01T10:00:00.000Z",
    }),
    makeConversation({
      id: "2",
      title: "Today's TypeScript Stream",
      updatedAt: "2026-11-28T09:00:00.000Z",
    }),
    makeConversation({
      id: "3",
      title: "Last Week Supabase RLS",
      updatedAt: "2026-11-24T09:00:00.000Z",
    }),
    makeConversation({
      id: "4",
      title: "October Release Notes",
      updatedAt: "2026-10-15T09:00:00.000Z",
    }),
  ];

  it("buckets conversations into pinned, today, previous7Days, and older", () => {
    const groups = groupConversations(items, "", now);
    expect(groups.map((g) => g.key)).toEqual([
      "pinned",
      "today",
      "previous7Days",
      "older",
    ]);
  });

  it("filters conversations by search query case-insensitively", () => {
    const groups = groupConversations(items, "supabase", now);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.items[0]?.id).toBe("3");
  });
});

describe("validateAttachmentFile & formatFileSize", () => {
  it("accepts safe images, PDFs, and code files", () => {
    expect(
      validateAttachmentFile({
        name: "diagram.png",
        type: "image/png",
        size: 2048,
      }),
    ).toEqual({ ok: true, kind: "image" });

    expect(
      validateAttachmentFile({
        name: "schema.sql",
        type: "",
        size: 512,
      }),
    ).toEqual({ ok: true, kind: "code" });
  });

  it("blocks executable extensions and oversized files", () => {
    expect(
      validateAttachmentFile({
        name: "payload.exe",
        type: "application/octet-stream",
        size: 1024,
      }),
    ).toEqual({ ok: false, code: "blocked-type" });

    expect(
      validateAttachmentFile({
        name: "huge.pdf",
        type: "application/pdf",
        size: MAX_ATTACHMENT_BYTES + 1,
      }),
    ).toEqual({ ok: false, code: "file-too-large" });
  });

  it("formats file sizes cleanly", () => {
    expect(formatFileSize(500)).toBe("500 B");
    expect(formatFileSize(2048)).toBe("2.0 KB");
    expect(formatFileSize(2 * 1024 * 1024)).toBe("2.0 MB");
  });
});
