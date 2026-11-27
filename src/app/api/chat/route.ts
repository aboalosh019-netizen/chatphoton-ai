import { NextResponse, type NextRequest } from "next/server";

import { moderateChatInput } from "@/lib/ai/moderation";
import { resolveModelProvider } from "@/lib/ai/registry";
import { deriveConversationTitle } from "@/lib/chat/conversation-utils";
import { encodeChatSseEvent } from "@/lib/chat/sse";
import {
  buildRateLimitHeaders,
  checkRateLimit,
} from "@/lib/security/rate-limit";
import { requireApiAuth } from "@/lib/supabase/auth-guard";
import type { StoredAttachmentJson } from "@/lib/supabase/database.types";
import { chatRequestSchema } from "@/lib/validation/chat";

const DEFAULT_FALLBACK_TITLE: Record<"en" | "ar", string> = {
  en: "New conversation",
  ar: "محادثة جديدة",
};

const SSE_RESPONSE_HEADERS: Record<string, string> = {
  "Content-Type": "text/event-stream; charset=utf-8",
  "Cache-Control": "no-cache, no-transform",
  Connection: "keep-alive",
  "X-Accel-Buffering": "no",
};

export async function POST(request: NextRequest) {
  // 1. Authoritative server-side session verification (never trust client user_id).
  const auth = await requireApiAuth();
  if (!auth.ok) return auth.response;

  const { user, supabase } = auth;

  // 2. Per-user sliding-window rate limit.
  const rateDecision = checkRateLimit(`chat:user:${user.id}`);
  const rateHeaders = buildRateLimitHeaders(rateDecision);
  if (!rateDecision.allowed) {
    return NextResponse.json(
      {
        error: "RATE_LIMITED",
        message:
          "Too many chat requests in a short period. Please wait a moment and try again.",
        retryAfterSeconds: rateDecision.retryAfterSeconds,
      },
      { status: 429, headers: rateHeaders },
    );
  }

  // 3. Parse JSON body safely.
  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(
      { error: "INVALID_JSON", message: "Request body must be valid JSON." },
      { status: 400, headers: rateHeaders },
    );
  }

  // Explicitly surface UNKNOWN_MODEL (400) when a fabricated model ID is sent.
  if (
    rawBody &&
    typeof rawBody === "object" &&
    "model" in rawBody &&
    typeof (rawBody as Record<string, unknown>).model === "string"
  ) {
    const candidateModel = (rawBody as Record<string, unknown>).model as string;
    const preCheck = resolveModelProvider(candidateModel);
    if (!preCheck.ok && preCheck.code === "UNKNOWN_MODEL") {
      return NextResponse.json(
        { error: preCheck.code, message: preCheck.message },
        { status: 400, headers: rateHeaders },
      );
    }
  }

  // 4. Strict Zod validation (rejects smuggled `user_id`, enforces message/history caps).
  const parsed = chatRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "VALIDATION_ERROR",
        message: parsed.error.issues[0]?.message ?? "Invalid chat request.",
      },
      { status: 400, headers: rateHeaders },
    );
  }

  const {
    conversationId: requestedConversationId,
    model: requestedModelId,
    messages,
    systemInstruction: clientSystemInstruction,
    locale,
    regenerate,
  } = parsed.data;

  // 5. Verify model allowlist & provider API key configuration before mutating DB.
  const resolution = resolveModelProvider(requestedModelId);
  if (!resolution.ok) {
    return NextResponse.json(
      {
        error: resolution.code,
        message: resolution.message,
        ...(resolution.code === "PROVIDER_NOT_CONFIGURED"
          ? {
              provider: resolution.providerId,
              missingKeys: resolution.missingKeys,
            }
          : {}),
      },
      { status: resolution.status, headers: rateHeaders },
    );
  }

  const { model: verifiedModel, provider } = resolution;
  const latestUserMessage = messages[messages.length - 1];
  if (!latestUserMessage || latestUserMessage.role !== "user") {
    return NextResponse.json(
      {
        error: "VALIDATION_ERROR",
        message: "The final message must be a user message.",
      },
      { status: 400, headers: rateHeaders },
    );
  }

  // 6. Verify conversation ownership under RLS or atomically create a new conversation.
  let conversationId: string;
  let conversationTitle: string;

  if (requestedConversationId) {
    const { data: existingConv, error: convLookupErr } = await supabase
      .from("conversations")
      .select("id, title")
      .eq("id", requestedConversationId)
      .eq("user_id", user.id)
      .maybeSingle();

    if (convLookupErr) {
      return NextResponse.json(
        {
          error: "DB_READ_FAILED",
          message: "Failed to verify conversation ownership.",
        },
        { status: 500, headers: rateHeaders },
      );
    }

    if (!existingConv) {
      return NextResponse.json(
        { error: "NOT_FOUND", message: "Conversation not found." },
        { status: 404, headers: rateHeaders },
      );
    }

    conversationId = existingConv.id;
    conversationTitle = existingConv.title;
  } else {
    const firstTurnTitleSource =
      latestUserMessage.content.trim() ||
      latestUserMessage.attachments?.[0]?.name ||
      "";
    conversationTitle = deriveConversationTitle(
      firstTurnTitleSource,
      DEFAULT_FALLBACK_TITLE[locale],
    );

    const { data: createdConv, error: createErr } = await supabase
      .from("conversations")
      .insert({
        user_id: user.id,
        title: conversationTitle,
        model: verifiedModel.id,
        pinned: false,
      })
      .select("id, title")
      .single();

    if (createErr || !createdConv) {
      return NextResponse.json(
        {
          error: "DB_WRITE_FAILED",
          message: "Failed to create conversation.",
        },
        { status: 500, headers: rateHeaders },
      );
    }

    conversationId = createdConv.id;
    conversationTitle = createdConv.title;
  }

  // 7. Persist user message (or prune trailing assistant reply when regenerating).
  let persistedUserMessageId: string | null = null;

  if (regenerate && requestedConversationId) {
    const { data: latestDbMsg } = await supabase
      .from("messages")
      .select("id, role")
      .eq("conversation_id", conversationId)
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (latestDbMsg?.role === "assistant") {
      await supabase
        .from("messages")
        .delete()
        .eq("id", latestDbMsg.id)
        .eq("user_id", user.id);
    }
  } else {
    const storedAttachments: StoredAttachmentJson[] = (
      latestUserMessage.attachments ?? []
    ).map((att) => ({
      id: att.id,
      name: att.name,
      mimeType: att.mimeType,
      sizeBytes: att.sizeBytes,
      kind: att.kind,
    }));

    const { data: insertedUserMsg, error: userMsgErr } = await supabase
      .from("messages")
      .insert({
        conversation_id: conversationId,
        user_id: user.id,
        role: "user",
        content: latestUserMessage.content,
        attachments: storedAttachments,
      })
      .select("id")
      .single();

    if (userMsgErr || !insertedUserMsg) {
      return NextResponse.json(
        {
          error: "DB_WRITE_FAILED",
          message: "Failed to save message.",
        },
        { status: 500, headers: rateHeaders },
      );
    }

    persistedUserMessageId = insertedUserMsg.id;
  }

  // Resolve system instruction (prefer explicit request value, fallback to DB user_preferences).
  let effectiveSystemInstruction = clientSystemInstruction;
  if (effectiveSystemInstruction === undefined) {
    const { data: prefsRow } = await supabase
      .from("user_preferences")
      .select("system_instruction")
      .eq("user_id", user.id)
      .maybeSingle();
    if (prefsRow?.system_instruction) {
      effectiveSystemInstruction = prefsRow.system_instruction;
    }
  }

  // 8. Pre-flight server-side moderation (never calls paid upstream API when blocked).
  const textToModerate = [
    latestUserMessage.content,
    ...(latestUserMessage.attachments ?? []).map((a) => a.textContent ?? ""),
  ]
    .filter(Boolean)
    .join("\n");

  const moderation = moderateChatInput(textToModerate, locale);
  const encoder = new TextEncoder();

  if (!moderation.allowed) {
    const { data: refusalMsg } = await supabase
      .from("messages")
      .insert({
        conversation_id: conversationId,
        user_id: user.id,
        role: "assistant",
        content: moderation.refusalMessage,
        attachments: [],
      })
      .select("id")
      .single();

    await supabase
      .from("conversations")
      .update({
        model: verifiedModel.id,
        updated_at: new Date().toISOString(),
      })
      .eq("id", conversationId)
      .eq("user_id", user.id);

    const moderatedStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode(
            encodeChatSseEvent({
              type: "meta",
              conversationId,
              title: conversationTitle,
              userMessageId: persistedUserMessageId,
              model: verifiedModel.id,
            }),
          ),
        );
        controller.enqueue(
          encoder.encode(
            encodeChatSseEvent({
              type: "delta",
              text: moderation.refusalMessage,
            }),
          ),
        );
        controller.enqueue(
          encoder.encode(
            encodeChatSseEvent({
              type: "done",
              assistantMessageId: refusalMsg?.id ?? null,
              finishReason: "MODERATION_BLOCKED",
              moderated: true,
            }),
          ),
        );
        controller.close();
      },
    });

    return new Response(moderatedStream, {
      status: 200,
      headers: { ...SSE_RESPONSE_HEADERS, ...rateHeaders },
    });
  }

  // 9. Stream live tokens via SSE with AbortSignal cancellation & PostgreSQL persistence.
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let assistantText = "";
      let finishReason: string | undefined;
      let emittedError = false;

      const safeEnqueue = (payload: string) => {
        if (request.signal.aborted) return;
        try {
          controller.enqueue(encoder.encode(payload));
        } catch {
          // Stream already closed by client disconnect.
        }
      };

      safeEnqueue(
        encodeChatSseEvent({
          type: "meta",
          conversationId,
          title: conversationTitle,
          userMessageId: persistedUserMessageId,
          model: verifiedModel.id,
        }),
      );

      try {
        const providerStream = provider.generateStream({
          model: verifiedModel.id,
          messages,
          systemInstruction: effectiveSystemInstruction,
          signal: request.signal,
        });

        for await (const event of providerStream) {
          if (request.signal.aborted) {
            finishReason = "ABORTED";
            break;
          }

          if (event.type === "delta") {
            assistantText += event.text;
            safeEnqueue(
              encodeChatSseEvent({
                type: "delta",
                text: event.text,
              }),
            );
          } else if (event.type === "done") {
            finishReason = event.finishReason;
          } else if (event.type === "error") {
            emittedError = true;
            safeEnqueue(
              encodeChatSseEvent({
                type: "error",
                code: event.code,
                message: event.message,
              }),
            );
            break;
          }
        }
      } catch {
        if (!request.signal.aborted) {
          emittedError = true;
          safeEnqueue(
            encodeChatSseEvent({
              type: "error",
              code: "UPSTREAM_ERROR",
              message:
                "An unexpected error occurred while generating the response.",
            }),
          );
        }
      } finally {
        let persistedAssistantId: string | null = null;

        // Persist completed or partially stopped assistant response to PostgreSQL.
        if (assistantText.trim().length > 0) {
          try {
            const { data: savedAssistant } = await supabase
              .from("messages")
              .insert({
                conversation_id: conversationId,
                user_id: user.id,
                role: "assistant",
                content: assistantText,
                attachments: [],
              })
              .select("id")
              .single();

            persistedAssistantId = savedAssistant?.id ?? null;

            await supabase
              .from("conversations")
              .update({
                model: verifiedModel.id,
                updated_at: new Date().toISOString(),
              })
              .eq("id", conversationId)
              .eq("user_id", user.id);
          } catch {
            // Never surface internal DB errors inside a closing stream.
          }
        }

        if (!emittedError && !request.signal.aborted) {
          safeEnqueue(
            encodeChatSseEvent({
              type: "done",
              assistantMessageId: persistedAssistantId,
              finishReason: finishReason ?? "STOP",
            }),
          );
        }

        try {
          controller.close();
        } catch {
          // Ignore if already closed.
        }
      }
    },
  });

  return new Response(stream, {
    status: 200,
    headers: { ...SSE_RESPONSE_HEADERS, ...rateHeaders },
  });
}
