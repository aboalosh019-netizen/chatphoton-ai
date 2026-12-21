import "server-only";

import { createHash, createHmac, hkdfSync, timingSafeEqual } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import {
  extractStudioProject,
  isCodeTruncated,
  stitchContinuedCode,
} from "@/components/studio/studio-code-extractor";
import {
  CONTINUATION_TAIL_LINES,
  buildContinuationPrompt,
} from "@/components/studio/studio-versions";
import type { Database } from "@/lib/supabase/database.types";

/**
 * Server-verified continuation of a cut-off Studio build.
 *
 * The browser only signals "continue"; the prompt is rebuilt here from a record
 * saved with the cut-off reply. Users can write their own `messages` rows under
 * RLS, so the record is sealed with a server-only key and bound to the user,
 * the conversation and the exact project code. Nothing the client sends, or
 * writes to the database, can add text that skips the plan's input limit.
 */

/** Total continuations of one request (two automatic rounds, then one manual retry). */
export const STUDIO_MAX_CONTINUATIONS = 4;
const MAX_TAIL_CHARS = 6_000;
const MAX_PROMPT_CHARS = 600;
const EDIT_REQUEST_LABEL = "\nEdit request:\n";
const DOCUMENT_START = /<!doctype html|<html[\s>]/i;
const DOCUMENT_END = /<\/html\s*>/i;

const cutoffRecordSchema = z
  .object({
    v: z.literal(1),
    /** The user's own request, already accepted under the input limit. */
    prompt: z.string().max(MAX_PROMPT_CHARS),
    /** Last lines the model generated. */
    tail: z.string().min(1).max(MAX_TAIL_CHARS),
    /** Continuations already used for this request. */
    attempt: z.number().int().min(0),
    /** SHA-256 of the project code being edited; `null` for a first build. */
    baseHash: z.string().nullable(),
    mac: z.string().regex(/^[0-9a-f]{64}$/),
  })
  .strict();

export type StudioCutoffRecord = z.infer<typeof cutoffRecordSchema>;

interface Owner {
  readonly userId: string;
  readonly conversationId: string;
}

/** Key derived for this purpose only; `null` when the server secret is not configured. */
function sealingKey(): Buffer | null {
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!secret) return null;
  return Buffer.from(hkdfSync("sha256", secret, "", "chatphoton:studio-continuation:v1", 32));
}

function computeMac(key: Buffer, owner: Owner, record: Omit<StudioCutoffRecord, "mac">): Buffer {
  return createHmac("sha256", key)
    .update(
      JSON.stringify([
        owner.userId,
        owner.conversationId,
        record.v,
        record.prompt,
        record.tail,
        record.attempt,
        record.baseHash,
      ]),
    )
    .digest();
}

/** Drops half of a surrogate pair left by slicing; PostgreSQL JSON rejects it. */
const trimBrokenPairs = (text: string): string =>
  text.replace(/^[\uDC00-\uDFFF]/, "").replace(/[\uD800-\uDBFF]$/, "");

const hashCode = (code: string | null): string | null =>
  code === null ? null : createHash("sha256").update(code).digest("hex");

/** The typed request, without the project brief a session handoff puts before it. */
function userRequest(content: string): string {
  const at = content.lastIndexOf(EDIT_REQUEST_LABEL);
  const text = at >= 0 ? content.slice(at + EDIT_REQUEST_LABEL.length) : content;
  return trimBrokenPairs(text.trim().slice(0, MAX_PROMPT_CHARS));
}

/**
 * Sealed record for a Studio reply that ended before `</html>`, or `null` when
 * it is complete. `previous` is the verified record this reply continued.
 */
export function createCutoffRecord(
  params: Owner & {
    readonly requestContent: string;
    readonly replyText: string;
    readonly baseCode: string | null;
    readonly previous: StudioCutoffRecord | null;
  },
): StudioCutoffRecord | null {
  const { previous, replyText } = params;
  let code: string;
  if (previous) {
    code = stitchContinuedCode(previous.tail, replyText);
    if (DOCUMENT_END.test(code)) return null;
  } else {
    const project = extractStudioProject(replyText);
    if (!project || !DOCUMENT_START.test(replyText) || !isCodeTruncated(replyText, project.html)) {
      return null;
    }
    code = project.html;
  }

  const lastLines = code.split("\n").slice(-CONTINUATION_TAIL_LINES).join("\n");
  const tail = trimBrokenPairs(lastLines.slice(-MAX_TAIL_CHARS));
  const key = sealingKey();
  if (!key || !tail.trim()) return null;
  const record = {
    v: 1 as const,
    prompt: previous ? previous.prompt : userRequest(params.requestContent),
    tail,
    attempt: previous ? previous.attempt + 1 : 0,
    baseHash: hashCode(params.baseCode),
  };
  return { ...record, mac: computeMac(key, params, record).toString("hex") };
}

/** Parses and authenticates a stored record; `null` for anything not sealed for this owner. */
export function openCutoffRecord(value: unknown, owner: Owner): StudioCutoffRecord | null {
  const parsed = cutoffRecordSchema.safeParse(value);
  const key = sealingKey();
  if (!parsed.success || !key) return null;
  const expected = computeMac(key, owner, parsed.data);
  return timingSafeEqual(expected, Buffer.from(parsed.data.mac, "hex")) ? parsed.data : null;
}

export type ResolveContinuationResult =
  | { readonly ok: true; readonly record: StudioCutoffRecord; readonly prompt: string }
  | { readonly ok: false; readonly status: number; readonly code: string; readonly message: string };

/**
 * Verifies that the latest reply in the user's own conversation was cut off
 * while building exactly `baseCode`, and returns the server-built prompt.
 */
export async function resolveStudioContinuation(
  params: Owner & {
    readonly supabase: SupabaseClient<Database>;
    readonly baseCode: string | null;
    readonly locale: "en" | "ar";
  },
): Promise<ResolveContinuationResult> {
  const ar = params.locale === "ar";
  const { data } = await params.supabase
    .from("messages")
    .select("metadata")
    .eq("conversation_id", params.conversationId)
    .eq("user_id", params.userId)
    .eq("role", "assistant")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  const metadata = data?.metadata as { studioCutoff?: unknown } | null | undefined;
  const record = openCutoffRecord(metadata?.studioCutoff, params);
  if (!record || record.baseHash !== hashCode(params.baseCode)) {
    return {
      ok: false,
      status: 409,
      code: "STUDIO_CONTINUE_INVALID",
      message: ar
        ? "لا يوجد بناء غير مكتمل يمكن متابعته هنا. أرسل طلبك مرة أخرى."
        : "There is no unfinished build to continue here. Please send your request again.",
    };
  }
  if (record.attempt >= STUDIO_MAX_CONTINUATIONS) {
    return {
      ok: false,
      status: 409,
      code: "STUDIO_CONTINUE_LIMIT",
      message: ar
        ? "ما زال هذا البناء غير مكتمل بعد عدة محاولات للمتابعة. جرّب طلباً أصغر."
        : "This build is still unfinished after several continuations. Try a smaller request.",
    };
  }
  return {
    ok: true,
    record,
    prompt: buildContinuationPrompt(record.prompt, record.tail, record.baseHash !== null),
  };
}
