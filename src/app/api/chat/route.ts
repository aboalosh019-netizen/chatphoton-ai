import { NextResponse, type NextRequest } from "next/server";

import { isProModel, modelSupportsScopedTools } from "@/config/models";
import {
  buildQuotaExceededMessage,
  checkModelAccessForPlan,
} from "@/config/plans";
import { verifyUserAccess } from "@/lib/trialGuard";
import { trimConversationContext } from "@/lib/ai/context-trimmer";
import { resolveModelProvider } from "@/lib/ai/registry";
import type { AIAttachmentPayload, AIMessage } from "@/lib/ai/types";
import { deriveConversationTitle } from "@/lib/chat/conversation-utils";
import { encodeChatSseEvent } from "@/lib/chat/sse";
import {
  CONNECTOR_CHAT_RATE_LIMIT,
  CONNECTOR_UPSTREAM_IDLE_TIMEOUT_MS,
  prepareConnectorChatSession,
  resolveConnectorActivation,
  type ConnectorChatSession,
} from "@/lib/connectors/chat-tools";
import {
  validateChatAttachmentInput,
  type ValidatedServerAttachment,
} from "@/lib/security/attachment-validator";
import { isConfigured } from "@/lib/security/env";
import { moderateChatInput } from "@/lib/security/moderation";
import {
  buildRateLimitHeaders,
  checkDistributedRateLimit,
} from "@/lib/security/rate-limit";
import { acquireChatStreamLock } from "@/lib/security/stream-lock";
import { requireApiAuth } from "@/lib/supabase/auth-guard";
import type {
  Json,
  StoredAttachmentJson,
  StoredMessageMetadataJson,
  StoredToolInvocationJson,
} from "@/lib/supabase/database.types";
import {
  consumeUserDailyQuota,
  loadUserEffectivePlan,
} from "@/lib/supabase/quotas";
import {
  rehydrateStoredAttachmentForAI,
  uploadAttachmentToStorage,
} from "@/lib/supabase/storage";
import {
  createCutoffRecord,
  resolveStudioContinuation,
  type StudioCutoffRecord,
} from "@/lib/studio/continuation";
import {
  insertProjectState,
  resolveStudioProjectState,
  stripProjectCodeFromHistory,
  type StudioProjectState,
} from "@/lib/studio/project-context";
import {
  STUDIO_MAX_OUTPUT_TOKENS,
  getStudioSystemInstruction,
} from "@/lib/studio/prompt";
import {
  chatRequestSchema,
  studioContinueRequestSchema,
  type ValidatedChatRequest,
} from "@/lib/validation/chat";
import type { GroundingCitation, MessageAttachment } from "@/types/chat";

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

/** Abort the upstream provider if no event arrives within this window. */
const UPSTREAM_IDLE_TIMEOUT_MS = 40_000;
/** SSE comment keepalive cadence so proxies/clients don't drop idle connections. */
const SSE_KEEPALIVE_INTERVAL_MS = 15_000;
const SSE_KEEPALIVE_FRAME = ": ping\n\n";

class UpstreamIdleTimeoutError extends Error {
  constructor() {
    super("Upstream provider stalled.");
    this.name = "UpstreamIdleTimeoutError";
  }
}

/**
 * Iterates `source`, throwing `UpstreamIdleTimeoutError` (and invoking `onTimeout`)
 * if the gap between consecutive events exceeds `idleMs`.
 */
async function* iterateWithIdleTimeout<T>(
  source: AsyncIterable<T>,
  idleMs: number,
  onTimeout: () => void,
): AsyncGenerator<T, void, unknown> {
  const iterator = source[Symbol.asyncIterator]();
  try {
    while (true) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          onTimeout();
          reject(new UpstreamIdleTimeoutError());
        }, idleMs);
      });
      let step: IteratorResult<T>;
      try {
        step = await Promise.race([iterator.next(), timeout]);
      } finally {
        clearTimeout(timer);
      }
      if (step.done) return;
      yield step.value;
    }
  } finally {
    // Don't await: a stalled generator may never settle its pending `next()`.
    void Promise.resolve(iterator.return?.()).catch(() => {});
  }
}

export async function POST(request: NextRequest) {
  // 1. Authoritative server-side session verification (never trust client user_id).
  const auth = await requireApiAuth();
  if (!auth.ok) return auth.response;

  const { user, supabase } = auth;

  // 2. Per-user sliding-window rate limit.
  const rateDecision = await checkDistributedRateLimit(`chat:user:${user.id}`);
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
  //    A Studio "continue" signal has its own schema, which accepts no message text.
  const isContinueSignal =
    !!rawBody && typeof rawBody === "object" && "continueBuild" in rawBody;
  const parsed = isContinueSignal
    ? studioContinueRequestSchema.safeParse(rawBody)
    : chatRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    // A malformed attached repository on a normal chat is an explicit connector
    // error (never a silent fallback to plain chat).
    const firstIssue = parsed.error.issues[0];
    const isStudioBody =
      !!rawBody &&
      typeof rawBody === "object" &&
      (rawBody as Record<string, unknown>).projectMode === true;
    if (firstIssue?.path[0] === "connectorContext" && !isStudioBody) {
      return NextResponse.json(
        {
          error: "CONNECTOR_CONTEXT_INVALID",
          message: "The attached repository context is invalid.",
        },
        { status: 400, headers: rateHeaders },
      );
    }
    return NextResponse.json(
      {
        error: "VALIDATION_ERROR",
        message: parsed.error.issues[0]?.message ?? "Invalid chat request.",
      },
      { status: 400, headers: rateHeaders },
    );
  }

  const chatRequest: ValidatedChatRequest =
    "messages" in parsed.data
      ? parsed.data
      : {
          conversationId: parsed.data.conversationId,
          model: parsed.data.model,
          locale: parsed.data.locale,
          studioProject: parsed.data.studioProject,
          projectMode: true,
          regenerate: false,
          // Filled in below, once the cut-off reply has been verified.
          messages: [],
        };
  const {
    conversationId: requestedConversationId,
    model: requestedModelId,
    enabledTools,
    systemInstruction: clientSystemInstruction,
    locale,
    regenerate,
    projectMode,
    studioProject,
    connectorContext,
  } = chatRequest;
  let rawMessages = chatRequest.messages;

  // 5. Verify model allowlist & provider API key configuration before mutating DB or burning quota.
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

  // Studio only: resolve the authoritative project code, or refuse before the
  // stream lock, quota and DB writes when it cannot be sent in full.
  let studioState: StudioProjectState | null = null;
  if (projectMode) {
    const resolved = await resolveStudioProjectState({
      supabase,
      userId: user.id,
      input: studioProject,
      messages: rawMessages,
      model: verifiedModel,
      locale,
    });
    if (!resolved.ok) {
      return NextResponse.json(
        { error: resolved.code, message: resolved.message },
        { status: resolved.status, headers: rateHeaders },
      );
    }
    studioState = resolved.state;
  }

  // Studio "continue": trust nothing but our own sealed record of the cut-off
  // reply, again before the stream lock, quota and DB writes.
  let continuedRecord: StudioCutoffRecord | null = null;
  if (isContinueSignal && requestedConversationId) {
    const continuation = await resolveStudioContinuation({
      supabase,
      userId: user.id,
      conversationId: requestedConversationId,
      baseCode: studioState?.code ?? null,
      locale,
    });
    if (!continuation.ok) {
      return NextResponse.json(
        { error: continuation.code, message: continuation.message },
        { status: continuation.status, headers: rateHeaders },
      );
    }
    continuedRecord = continuation.record;
    rawMessages = [{ role: "user", content: continuation.prompt }];
    // The summary is client text, so it is not forwarded on this path.
    if (studioState) studioState = { ...studioState, summary: "" };
  }

  const latestUserMessage = rawMessages[rawMessages.length - 1];
  if (!latestUserMessage || latestUserMessage.role !== "user") {
    return NextResponse.json(
      {
        error: "VALIDATION_ERROR",
        message: "The final message must be a user message.",
      },
      { status: 400, headers: rateHeaders },
    );
  }

  // 5a. Optional GitHub connector: only for authenticated + valid context + normal chat (never Studio).
  //     Unattached chats and /studio make zero connector DB/API calls and get zero connector prompt/tools.
  let connectorSession: ConnectorChatSession | null = null;
  const connectorActivation = resolveConnectorActivation({
    userId: user.id,
    connectorContext,
    projectMode,
  });
  if (!connectorActivation.active && connectorActivation.reason === "INVALID_CONTEXT") {
    return NextResponse.json(
      {
        error: "CONNECTOR_CONTEXT_INVALID",
        message: "The attached repository context is invalid.",
      },
      { status: 400, headers: rateHeaders },
    );
  }
  if (!connectorActivation.active && connectorActivation.reason === "UNAUTHENTICATED") {
    return NextResponse.json(
      { error: "UNAUTHORIZED", message: "Sign in to use repository tools." },
      { status: 401, headers: rateHeaders },
    );
  }
  if (connectorActivation.active) {
    if (
      !modelSupportsScopedTools(verifiedModel) ||
      provider.supportsScopedTools !== true
    ) {
      return NextResponse.json(
        {
          error: "CONNECTOR_MODEL_UNSUPPORTED",
          message: "The selected model does not support repository tools. Choose a Gemini model.",
        },
        { status: 400, headers: rateHeaders },
      );
    }
    const connectorRate = await checkDistributedRateLimit(
      `connector:github:chat:${user.id}`,
      CONNECTOR_CHAT_RATE_LIMIT,
    );
    if (!connectorRate.allowed) {
      return NextResponse.json(
        {
          error: "CONNECTOR_RATE_LIMITED",
          message: "Too many repository chat turns. Please wait a moment and try again.",
          retryAfterSeconds: connectorRate.retryAfterSeconds,
        },
        {
          status: 429,
          headers: { ...rateHeaders, "Retry-After": String(connectorRate.retryAfterSeconds) },
        },
      );
    }
    const prepared = await prepareConnectorChatSession({
      supabase,
      userId: user.id,
      context: connectorActivation.context,
      provider: verifiedModel.provider,
    });
    if (!prepared.ok) {
      return NextResponse.json(
        { error: prepared.code, message: prepared.message },
        { status: prepared.status, headers: rateHeaders },
      );
    }
    connectorSession = prepared.session;
  }

  // 5b. Validate every attachment's magic bytes, text safety, and storage path ownership BEFORE DB writes.
  const latestValidatedInline = new Map<
    string,
    {
      readonly validated: ValidatedServerAttachment;
      readonly existingStoragePath?: string;
    }
  >();

  for (let mIdx = 0; mIdx < rawMessages.length; mIdx += 1) {
    const msg = rawMessages[mIdx]!;
    for (const att of msg.attachments ?? []) {
      const check = validateChatAttachmentInput(att, user.id);
      if (!check.ok) {
        return NextResponse.json(
          { error: check.code, message: check.message },
          { status: 400, headers: rateHeaders },
        );
      }
      if (mIdx === rawMessages.length - 1 && check.mode === "inline") {
        latestValidatedInline.set(att.id, {
          validated: check.validated,
          existingStoragePath: check.storagePath,
        });
      }
    }
  }

  // 5c. Enforce strict distributed concurrency lock (max 1 active AI stream per user at any moment)
  //     BEFORE consuming trial/daily quotas, creating conversations/messages, or calling upstream AI.
  const lockDecision = await acquireChatStreamLock({
    userId: user.id,
    supabase,
  });

  if (!lockDecision.acquired) {
    const concurrentHeaders: Record<string, string> = {
      ...rateHeaders,
      "Retry-After": String(lockDecision.retryAfterSeconds),
    };
    return NextResponse.json(
      {
        error: "CONCURRENT_STREAM_ACTIVE",
        message:
          locale === "ar"
            ? "يوجد رد ذكاء اصطناعي قيد التوليد حالياً في حسابك. يرجى انتظار اكتماله أو إيقافه قبل إرسال رسالة جديدة."
            : "Another AI response is currently streaming on your account. Please wait for it to finish or stop it before sending a new message.",
        retryAfterSeconds: lockDecision.retryAfterSeconds,
      },
      { status: 429, headers: concurrentHeaders },
    );
  }

  const streamLock = lockDecision.handle;
  let lockTransferredToStream = false;

  try {
    // 5d. Enforce subscription plan check, Fast-only 7-hour trial guard, input/image caps, & Pro model tier gating.
  const planResolution = await loadUserEffectivePlan(supabase, user.id);
  const effectivePlan = planResolution.plan;
  const isPaidPro = effectivePlan !== "free";
  const proModelBucket = isProModel(verifiedModel);
  const requiresProAccess =
    proModelBucket || !checkModelAccessForPlan("free", verifiedModel).allowed;

  const latestImageAttachmentCount = (latestUserMessage.attachments ?? []).filter(
    (att) => {
      const sniffed = latestValidatedInline.get(att.id);
      if (sniffed) {
        return sniffed.validated.kind === "image";
      }
      return (
        att.kind === "image" ||
        att.mimeType.trim().toLowerCase().startsWith("image/")
      );
    },
  ).length;

  const guardResult = await verifyUserAccess({
    req: request,
    user,
    isPaidPro,
    isProModel: requiresProAccess,
    modelLabel: verifiedModel.label,
    // The input limit covers what the user typed; a verified continuation has no typed text.
    lastMessageText: continuedRecord ? "" : latestUserMessage.content,
    imageAttachmentCount: latestImageAttachmentCount,
    locale,
  });

  if (!guardResult.allowed) {
    return NextResponse.json(
      {
        error: guardResult.code,
        message: guardResult.error,
        ...(guardResult.code === "PRO_REQUIRED" ? { requiredPlan: "pro" } : {}),
        currentPlan: effectivePlan,
        modelId: verifiedModel.id,
        upgradeUrl: "/pricing",
      },
      { status: guardResult.status, headers: rateHeaders },
    );
  }

  // 5d. Enforce atomic daily & rolling 30-day Fair-Use quota (429 QUOTA_EXCEEDED) for Pro & Free tiers.
  //     (Trial users are atomically capped at 15 Fast-only messages / 7h by trialGuard.)
  if (guardResult.tier !== "trial") {
    const quotaDecision = await consumeUserDailyQuota({
      supabase,
      userId: user.id,
      plan: effectivePlan,
      isProModel: proModelBucket,
      // Never fall back to per-instance memory counters when Supabase is the source of truth.
      failClosed: isConfigured.supabase(),
    });

    if (quotaDecision.rpc_failed) {
      return NextResponse.json(
        {
          error: "QUOTA_UNAVAILABLE",
          message:
            locale === "ar"
              ? "تعذّر التحقق من الحصة حاليًا. يرجى المحاولة بعد قليل."
              : "Unable to verify your usage quota right now. Please try again shortly.",
        },
        { status: 503, headers: { ...rateHeaders, "Retry-After": "2" } },
      );
    }

    if (!quotaDecision.allowed) {
      return NextResponse.json(
        {
          error: "QUOTA_EXCEEDED",
          message: buildQuotaExceededMessage({
            plan: effectivePlan,
            isProModelBucket: proModelBucket,
            limit: quotaDecision.limit,
            resetAt: quotaDecision.reset_at,
            locale,
            capPeriod: quotaDecision.cap_period,
            cycleLimit: quotaDecision.cycle_limit,
          }),
          plan: effectivePlan,
          bucket: proModelBucket ? "pro" : "fast",
          capPeriod: quotaDecision.cap_period ?? "daily",
          used: quotaDecision.used,
          limit: quotaDecision.limit,
          ...(quotaDecision.cycle_used !== undefined
            ? { cycleUsed: quotaDecision.cycle_used }
            : {}),
          ...(quotaDecision.cycle_limit !== undefined
            ? { cycleLimit: quotaDecision.cycle_limit }
            : {}),
          remaining: 0,
          resetAt: quotaDecision.reset_at,
          upgradeUrl: "/pricing",
        },
        { status: 429, headers: rateHeaders },
      );
    }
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

  // 7. Persist user message + upload inline attachments to private Supabase Storage,
  //    or prune trailing assistant reply when regenerating.
  let persistedUserMessageId: string | null = null;
  let metaHydratedAttachments: MessageAttachment[] | undefined;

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
    const storedAttachments: StoredAttachmentJson[] = [];
    const clientHydratedAttachments: MessageAttachment[] = [];

    for (const att of latestUserMessage.attachments ?? []) {
      const inlineEntry = latestValidatedInline.get(att.id);
      if (inlineEntry) {
        const { validated, existingStoragePath } = inlineEntry;
        let resolvedStoragePath = existingStoragePath;
        let signedUrl: string | undefined;

        if (!resolvedStoragePath) {
          const uploaded = await uploadAttachmentToStorage(supabase, {
            userId: user.id,
            scopeSegment: conversationId,
            attachmentId: att.id,
            safeName: validated.safeName,
            mimeType: validated.mimeType,
            bytes: validated.bytes,
          });
          if (uploaded) {
            resolvedStoragePath = uploaded.storagePath;
            signedUrl = uploaded.signedUrl;
          }
        }

        storedAttachments.push({
          id: att.id,
          name: validated.safeName,
          mimeType: validated.mimeType,
          sizeBytes: validated.sizeBytes,
          kind: validated.kind,
          ...(resolvedStoragePath ? { storagePath: resolvedStoragePath } : {}),
          ...(validated.textExcerpt ? { textExcerpt: validated.textExcerpt } : {}),
        });

        clientHydratedAttachments.push({
          id: att.id,
          name: validated.safeName,
          mimeType: validated.mimeType,
          sizeBytes: validated.sizeBytes,
          kind: validated.kind,
          ...(resolvedStoragePath ? { storagePath: resolvedStoragePath } : {}),
          ...(validated.textExcerpt ? { textExcerpt: validated.textExcerpt } : {}),
          ...(signedUrl && validated.kind === "image"
            ? { previewUrl: signedUrl }
            : {}),
          ...(signedUrl ? { downloadUrl: signedUrl } : {}),
        });
      } else {
        storedAttachments.push({
          id: att.id,
          name: att.name,
          mimeType: att.mimeType,
          sizeBytes: att.sizeBytes,
          kind: att.kind,
          ...(att.storagePath ? { storagePath: att.storagePath } : {}),
        });
      }
    }

    if (clientHydratedAttachments.length > 0) {
      metaHydratedAttachments = clientHydratedAttachments;
    }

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

  // 7b. Trim raw history window according to tier token/char ceiling BEFORE rehydrating heavy storage payloads
  //     (saves unnecessary Storage downloads on pruned older turns AND cuts upstream API token costs).
  const contextTrimPlan = guardResult.tier === "pro" ? "pro" : "free";
  const contextTrimOpts = {
    maxMessages: guardResult.contextWindow,
    maxChars: guardResult.maxContextChars,
    maxEstimatedTokens: guardResult.maxContextTokens,
  };
  const preTrimmedRawMessages = trimConversationContext(
    studioState ? stripProjectCodeFromHistory(rawMessages) : rawMessages,
    contextTrimPlan,
    contextTrimOpts,
  ).messages;

  // Re-hydrate any stored attachments (`storagePath` without inline `dataBase64`/`textContent`)
  // across kept conversation turns so multi-turn follow-ups and `Regenerate` retain full context.
  const hydratedMessagesForProvider: AIMessage[] = await Promise.all(
    preTrimmedRawMessages.map(async (msg, mIdx) => {
      const isFinalTurn = mIdx === preTrimmedRawMessages.length - 1;
      if (!msg.attachments || msg.attachments.length === 0) {
        return { role: msg.role, content: msg.content };
      }

      const resolvedAttachments: AIAttachmentPayload[] = [];
      for (const att of msg.attachments) {
        if (isFinalTurn) {
          const inlineEntry = latestValidatedInline.get(att.id);
          if (inlineEntry) {
            resolvedAttachments.push({
              id: att.id,
              name: inlineEntry.validated.safeName,
              mimeType: inlineEntry.validated.mimeType,
              sizeBytes: inlineEntry.validated.sizeBytes,
              kind: inlineEntry.validated.kind,
              dataBase64: inlineEntry.validated.dataBase64,
              textContent: inlineEntry.validated.textContent,
            });
            continue;
          }
        }

        if (att.dataBase64 || att.textContent) {
          resolvedAttachments.push({
            id: att.id,
            name: att.name,
            mimeType: att.mimeType,
            sizeBytes: att.sizeBytes,
            kind: att.kind,
            dataBase64: att.dataBase64,
            textContent: att.textContent,
          });
          continue;
        }

        if (att.storagePath) {
          const downloaded = await rehydrateStoredAttachmentForAI(
            supabase,
            user.id,
            {
              id: att.id,
              name: att.name,
              mimeType: att.mimeType,
              sizeBytes: att.sizeBytes,
              kind: att.kind,
              storagePath: att.storagePath,
            },
          );
          if (downloaded) {
            resolvedAttachments.push(downloaded);
            continue;
          }
        }

        resolvedAttachments.push({
          id: att.id,
          name: att.name,
          mimeType: att.mimeType,
          sizeBytes: att.sizeBytes,
          kind: att.kind,
        });
      }

      return {
        role: msg.role,
        content: msg.content,
        attachments: resolvedAttachments,
      };
    }),
  );

  // Enforce final character/token budget after attachment text hydration as well.
  let trimmedForProvider = trimConversationContext(
    hydratedMessagesForProvider,
    contextTrimPlan,
    contextTrimOpts,
  ).messages;
  if (guardResult.tier === "trial") {
    trimmedForProvider = trimmedForProvider.slice(-1);
  }
  // Added after trimming, so plan history limits can never drop the project code.
  if (studioState) {
    trimmedForProvider = insertProjectState(trimmedForProvider, studioState);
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

  if (guardResult.tier === "trial") {
    effectiveSystemInstruction =
      "You are ChatPhoton Pro (Trial Mode). Give a direct, concise, and complete answer strictly in the exact same language as the user's current message. Never output bilingual responses, avoid unnecessary introductions or repetition, and focus directly on answering the question.";
  }

  // 8. Pre-flight server-side moderation (bypassed when `verifiedModel.uncensored === true`
  //    while keeping auth, rate-limit, Zod, daily quota, and attachment safety active).
  const latestHydratedMsg =
    trimmedForProvider[trimmedForProvider.length - 1];
  const textToModerate = [
    latestUserMessage.content,
    ...(latestHydratedMsg?.attachments ?? []).map((a) => a.textContent ?? ""),
  ]
    .filter(Boolean)
    .join("\n");

  const moderation = moderateChatInput(textToModerate, locale, {
    uncensored: verifiedModel.uncensored === true,
  });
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
              ...(metaHydratedAttachments
                ? { attachments: metaHydratedAttachments }
                : {}),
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

    // 9. Stream live tokens & tool events via SSE with AbortSignal cancellation & PostgreSQL persistence.
    const streamAbortController = new AbortController();
    // Separate controller for the provider so an idle timeout can stop upstream
    // generation without being mistaken for a client disconnect.
    const upstreamAbortController = new AbortController();
    streamAbortController.signal.addEventListener(
      "abort",
      () => upstreamAbortController.abort(),
      { once: true },
    );
    let abortReleaseSafetyTimer: ReturnType<typeof setTimeout> | null = null;

    const clearAbortSafetyTimer = () => {
      if (abortReleaseSafetyTimer !== null) {
        clearTimeout(abortReleaseSafetyTimer);
        abortReleaseSafetyTimer = null;
      }
    };

    const onRequestAbort = () => {
      streamAbortController.abort();
      if (abortReleaseSafetyTimer === null) {
        abortReleaseSafetyTimer = setTimeout(() => {
          void streamLock.release();
        }, 2_000);
        abortReleaseSafetyTimer.unref?.();
      }
    };

    if (request.signal.aborted) {
      streamAbortController.abort();
    } else {
      request.signal.addEventListener("abort", onRequestAbort, { once: true });
    }

    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        let assistantText = "";
        let finishReason: string | undefined;
        let emittedError = false;
        const toolTraceMap = new Map<string, StoredToolInvocationJson>();
        let finalCitations: readonly GroundingCitation[] = [];
        let finalSearchQueries: readonly string[] = [];

        const isAborted = () =>
          request.signal.aborted || streamAbortController.signal.aborted;

        const safeEnqueue = (payload: string) => {
          if (isAborted()) return;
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
            ...(metaHydratedAttachments
              ? { attachments: metaHydratedAttachments }
              : {}),
          }),
        );

        const keepaliveTimer = setInterval(() => {
          safeEnqueue(SSE_KEEPALIVE_FRAME);
        }, SSE_KEEPALIVE_INTERVAL_MS);
        keepaliveTimer.unref?.();

        try {
          const trustedInstruction =
            getStudioSystemInstruction(projectMode) ??
            connectorSession?.systemPrompt;
          const providerStream = provider.generateStream({
            model: verifiedModel.id,
            messages: trimmedForProvider,
            systemInstruction: effectiveSystemInstruction,
            enabledTools,
            locale,
            signal: upstreamAbortController.signal,
            maxOutputTokens: projectMode
              ? Math.max(guardResult.maxTokens, STUDIO_MAX_OUTPUT_TOKENS)
              : guardResult.maxTokens,
            ...(trustedInstruction
              ? { trustedSystemInstruction: trustedInstruction }
              : {}),
            ...(connectorSession
              ? { scopedTools: connectorSession.toolSet }
              : {}),
          });

          for await (const event of iterateWithIdleTimeout(
            providerStream,
            connectorSession
              ? CONNECTOR_UPSTREAM_IDLE_TIMEOUT_MS
              : UPSTREAM_IDLE_TIMEOUT_MS,
            () => upstreamAbortController.abort(),
          )) {
            if (isAborted()) {
              finishReason = "ABORTED";
              break;
            }

            if (event.type === "delta") {
              // Empty deltas are provider heartbeats (e.g. hidden reasoning); drop them.
              if (!event.text) continue;
              assistantText += event.text;
              safeEnqueue(
                encodeChatSseEvent({
                  type: "delta",
                  text: event.text,
                }),
              );
            } else if (event.type === "tool_call") {
              toolTraceMap.set(event.callId, {
                callId: event.callId,
                toolName: event.toolName,
                args: event.args as { [key: string]: Json | undefined },
                status: "running",
              });
              safeEnqueue(
                encodeChatSseEvent({
                  type: "tool_call",
                  callId: event.callId,
                  toolName: event.toolName,
                  args: event.args,
                }),
              );
            } else if (event.type === "tool_result") {
              const existing = toolTraceMap.get(event.callId);
              toolTraceMap.set(event.callId, {
                callId: event.callId,
                toolName: event.toolName,
                args: existing?.args ?? {},
                status: event.ok ? "success" : "error",
                summary: event.summary,
                durationMs: event.durationMs,
                ...(event.data ? { data: event.data } : {}),
                ...(event.errorCode ? { errorCode: event.errorCode } : {}),
              });
              // UI-safe fields only: raw model-facing tool output is never forwarded.
              safeEnqueue(
                encodeChatSseEvent({
                  type: "tool_result",
                  callId: event.callId,
                  toolName: event.toolName,
                  ok: event.ok,
                  summary: event.summary,
                  durationMs: event.durationMs,
                  ...(event.data ? { data: event.data } : {}),
                  ...(event.errorCode ? { errorCode: event.errorCode } : {}),
                }),
              );
            } else if (event.type === "citations") {
              finalCitations = event.citations;
              finalSearchQueries = event.searchQueries ?? [];
              safeEnqueue(
                encodeChatSseEvent({
                  type: "citations",
                  citations: event.citations,
                  ...(event.searchQueries
                    ? { searchQueries: event.searchQueries }
                    : {}),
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
        } catch (err) {
          if (!isAborted()) {
            emittedError = true;
            const timedOut = err instanceof UpstreamIdleTimeoutError;
            safeEnqueue(
              encodeChatSseEvent({
                type: "error",
                code: timedOut ? "UPSTREAM_TIMEOUT" : "UPSTREAM_ERROR",
                message: timedOut
                  ? "The AI provider stopped responding. Please try again."
                  : "An unexpected error occurred while generating the response.",
              }),
            );
          }
        } finally {
          clearInterval(keepaliveTimer);
          request.signal.removeEventListener("abort", onRequestAbort);
          clearAbortSafetyTimer();

          // Upstream generation is over: release the stream lock now, in parallel
          // with persistence, so an immediate follow-up send doesn't hit 429.
          const lockReleasePromise = streamLock.release().catch(() => {});

          let persistedAssistantId: string | null = null;

          // Lets the server verify a later "continue" signal. A reply the user
          // stopped is not a cut-off reply.
          const studioCutoff =
            projectMode && !isAborted()
              ? createCutoffRecord({
                  userId: user.id,
                  conversationId,
                  requestContent: latestUserMessage.content,
                  replyText: assistantText,
                  baseCode: studioState?.code ?? null,
                  previous: continuedRecord,
                })
              : null;

          const insertAssistantMessage = async (): Promise<string | null> => {
            const metadataJson: StoredMessageMetadataJson = {
              ...(toolTraceMap.size > 0
                ? { toolInvocations: Array.from(toolTraceMap.values()) }
                : {}),
              ...(finalCitations.length > 0
                ? {
                    citations: finalCitations.map((c) => ({
                      title: c.title,
                      url: c.url,
                      ...(c.domain ? { domain: c.domain } : {}),
                    })),
                  }
                : {}),
              ...(finalSearchQueries.length > 0
                ? { searchQueries: [...finalSearchQueries] }
                : {}),
              ...(studioCutoff ? { studioCutoff } : {}),
            };

            const hasMetadata = Object.keys(metadataJson).length > 0;

            let savedId: string | null = null;
            if (hasMetadata) {
              const withMetaInsert = await supabase
                .from("messages")
                .insert({
                  conversation_id: conversationId,
                  user_id: user.id,
                  role: "assistant",
                  content: assistantText,
                  attachments: [],
                  metadata: metadataJson as unknown as Json,
                })
                .select("id")
                .single();

              if (withMetaInsert.error) {
                // Fallback if Migration 002 (`metadata` column) has not been applied yet.
                const legacyInsert = await supabase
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
                savedId = legacyInsert.data?.id ?? null;
              } else {
                savedId = withMetaInsert.data?.id ?? null;
              }
            } else {
              const plainInsert = await supabase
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
              savedId = plainInsert.data?.id ?? null;
            }

            return savedId;
          };

          // Persist completed or partially stopped assistant response + tool/citation metadata to PostgreSQL.
          // Serverless guardrail: all writes are awaited BEFORE the response stream closes.
          if (assistantText.trim().length > 0) {
            const [insertResult] = await Promise.allSettled([
              insertAssistantMessage(),
              supabase
                .from("conversations")
                .update({
                  model: verifiedModel.id,
                  updated_at: new Date().toISOString(),
                })
                .eq("id", conversationId)
                .eq("user_id", user.id),
            ]);
            // Never surface internal DB errors inside a closing stream.
            persistedAssistantId =
              insertResult.status === "fulfilled" ? insertResult.value : null;
          }
          await lockReleasePromise;

          if (!emittedError && !isAborted()) {
            safeEnqueue(
              encodeChatSseEvent({
                type: "done",
                assistantMessageId: persistedAssistantId,
                finishReason: finishReason ?? "INCOMPLETE",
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
      async cancel() {
        streamAbortController.abort();
        request.signal.removeEventListener("abort", onRequestAbort);
        clearAbortSafetyTimer();
        await streamLock.release();
      },
    });

    lockTransferredToStream = true;

    return new Response(stream, {
      status: 200,
      headers: { ...SSE_RESPONSE_HEADERS, ...rateHeaders },
    });
  } finally {
    if (!lockTransferredToStream) {
      await streamLock.release();
    }
  }
}
