import type { VerifiedModelId } from "@/config/models";
import type { Json } from "@/lib/supabase/database.types";
import type { GroundingCitation, MessageAttachment } from "@/types/chat";

export type ChatSseEvent =
  | {
      readonly type: "meta";
      readonly conversationId: string;
      readonly title: string;
      readonly userMessageId: string | null;
      readonly model: VerifiedModelId;
      readonly attachments?: readonly MessageAttachment[];
    }
  | {
      readonly type: "delta";
      readonly text: string;
    }
  | {
      readonly type: "tool_call";
      readonly callId: string;
      readonly toolName: string;
      readonly args: Readonly<Record<string, unknown>>;
    }
  | {
      readonly type: "tool_result";
      readonly callId: string;
      readonly toolName: string;
      readonly ok: boolean;
      readonly summary: string;
      readonly durationMs: number;
      /**
       * Optional UI-only structured payload (e.g. a connector proposal card).
       * Never contains the raw model-facing tool output.
       */
      readonly data?: Record<string, Json>;
      /** Optional stable machine-readable failure code (e.g. `CONNECTOR_AUTH_INVALID`). */
      readonly errorCode?: string;
    }
  | {
      readonly type: "citations";
      readonly citations: readonly GroundingCitation[];
      readonly searchQueries?: readonly string[];
    }
  | {
      readonly type: "done";
      readonly assistantMessageId: string | null;
      readonly finishReason?: string;
      readonly moderated?: boolean;
    }
  | {
      readonly type: "error";
      readonly code: string;
      readonly message: string;
    };

/**
 * Encodes a structured `ChatSseEvent` into a standard `text/event-stream` frame.
 */
export function encodeChatSseEvent(event: ChatSseEvent): string {
  return `data: ${JSON.stringify(event)}\n\n`;
}

/**
 * Incrementally parses a `text/event-stream` `ReadableStream<Uint8Array>` into
 * typed `ChatSseEvent` objects, safely handling split UTF-8 multibyte chunks
 * (such as streamed Arabic characters) across network packet boundaries.
 */
export async function* parseChatSseStream(
  body: ReadableStream<Uint8Array>,
  signal?: AbortSignal,
): AsyncGenerator<ChatSseEvent, void, unknown> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  const parseBlock = (block: string): ChatSseEvent | null => {
    const dataLines: string[] = [];
    for (const rawLine of block.split(/\r?\n/)) {
      if (rawLine.startsWith(":")) continue;
      if (rawLine.startsWith("data:")) {
        dataLines.push(rawLine.slice(5).trimStart());
      }
    }
    if (dataLines.length === 0) return null;
    const rawJson = dataLines.join("\n").trim();
    if (!rawJson) return null;

    try {
      const parsed = JSON.parse(rawJson) as Record<string, unknown>;
      if (typeof parsed.type !== "string") return null;
      return parsed as unknown as ChatSseEvent;
    } catch {
      return null;
    }
  };

  try {
    while (true) {
      if (signal?.aborted) return;
      const { value, done } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const frames = buffer.split(/\r?\n\r?\n/);
      buffer = frames.pop() ?? "";

      for (const frame of frames) {
        const event = parseBlock(frame);
        if (event) yield event;
      }
    }

    buffer += decoder.decode();
    if (buffer.trim().length > 0) {
      const event = parseBlock(buffer);
      if (event) yield event;
    }
  } finally {
    reader.releaseLock();
  }
}
