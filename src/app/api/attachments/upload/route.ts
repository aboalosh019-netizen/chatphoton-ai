import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";

import {
  validateBinaryAttachment,
  validateTextAttachment,
} from "@/lib/security/attachment-validator";
import {
  buildRateLimitHeaders,
  checkDistributedRateLimit,
} from "@/lib/security/rate-limit";
import { requireApiAuth } from "@/lib/supabase/auth-guard";
import { uploadAttachmentToStorage } from "@/lib/supabase/storage";

const BINARY_CANDIDATE_MIMES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "application/pdf",
]);

function looksLikeBinaryExtension(name: string): boolean {
  const lower = name.toLowerCase();
  return (
    lower.endsWith(".png") ||
    lower.endsWith(".jpg") ||
    lower.endsWith(".jpeg") ||
    lower.endsWith(".webp") ||
    lower.endsWith(".gif") ||
    lower.endsWith(".pdf")
  );
}

export async function POST(request: NextRequest) {
  const auth = await requireApiAuth();
  if (!auth.ok) return auth.response;

  const { user, supabase } = auth;

  const rateDecision = await checkDistributedRateLimit(`upload:user:${user.id}`, {
    limit: 30,
    windowMs: 60_000,
  });
  const rateHeaders = buildRateLimitHeaders(rateDecision);
  if (!rateDecision.allowed) {
    return NextResponse.json(
      {
        error: "RATE_LIMITED",
        message: "Too many attachment uploads. Please wait a moment and try again.",
        retryAfterSeconds: rateDecision.retryAfterSeconds,
      },
      { status: 429, headers: rateHeaders },
    );
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json(
      {
        error: "INVALID_FORM_DATA",
        message: "Expected multipart/form-data with a 'file' field.",
      },
      { status: 400, headers: rateHeaders },
    );
  }

  const entry = formData.get("file");
  if (!(entry instanceof File)) {
    return NextResponse.json(
      {
        error: "MISSING_FILE",
        message: "No file provided under 'file'.",
      },
      { status: 400, headers: rateHeaders },
    );
  }

  const rawBytes = new Uint8Array(await entry.arrayBuffer());
  const normalizedMime = entry.type.toLowerCase().split(";")[0] ?? "";
  const isBinaryCandidate =
    BINARY_CANDIDATE_MIMES.has(normalizedMime) ||
    looksLikeBinaryExtension(entry.name);

  const validation = isBinaryCandidate
    ? validateBinaryAttachment({ name: entry.name, bytes: rawBytes })
    : validateTextAttachment({
        name: entry.name,
        declaredMime: entry.type || "text/plain",
        textContent: new TextDecoder("utf-8", { fatal: false }).decode(rawBytes),
      });

  if (!validation.ok) {
    return NextResponse.json(
      {
        error: validation.code,
        message: validation.message,
      },
      { status: 400, headers: rateHeaders },
    );
  }

  const attachmentId = randomUUID();
  const { attachment } = validation;

  const uploaded = await uploadAttachmentToStorage(supabase, {
    userId: user.id,
    scopeSegment: "staged",
    attachmentId,
    safeName: attachment.safeName,
    mimeType: attachment.mimeType,
    bytes: attachment.bytes,
  });

  if (!uploaded) {
    return NextResponse.json(
      {
        error: "STORAGE_UNAVAILABLE",
        message:
          "Supabase Storage bucket 'chat-attachments' is not provisioned yet. Run supabase/migrations/002_storage_and_phase5.sql.",
      },
      { status: 503, headers: rateHeaders },
    );
  }

  return NextResponse.json(
    {
      attachment: {
        id: attachmentId,
        name: attachment.safeName,
        mimeType: attachment.mimeType,
        sizeBytes: attachment.sizeBytes,
        kind: attachment.kind,
        storagePath: uploaded.storagePath,
        signedUrl: uploaded.signedUrl ?? null,
        textExcerpt: attachment.textExcerpt ?? null,
      },
    },
    {
      status: 201,
      headers: {
        ...rateHeaders,
        "X-Content-Type-Options": "nosniff",
      },
    },
  );
}
