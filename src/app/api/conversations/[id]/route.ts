import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";

import { requireApiAuth } from "@/lib/supabase/auth-guard";
import type { StoredAttachmentJson } from "@/lib/supabase/database.types";
import {
  appendMessageSchema,
  updateConversationSchema,
} from "@/lib/validation/conversations";

const uuidParamSchema = z.uuid();

interface RouteContext {
  readonly params: Promise<{ id: string }>;
}

export async function PATCH(request: NextRequest, context: RouteContext) {
  const auth = await requireApiAuth();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  if (!uuidParamSchema.safeParse(id).success) {
    return NextResponse.json({ error: "INVALID_ID" }, { status: 400 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "INVALID_JSON" }, { status: 400 });
  }

  const parsed = updateConversationSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "VALIDATION_ERROR",
        message: parsed.error.issues[0]?.message ?? "Invalid update payload.",
      },
      { status: 400 },
    );
  }

  const { user, supabase } = auth;
  const { data, error } = await supabase
    .from("conversations")
    .update(parsed.data)
    .eq("id", id)
    .eq("user_id", user.id)
    .select("id, user_id, title, model, pinned, created_at, updated_at")
    .maybeSingle();

  if (error || !data) {
    return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  }

  return NextResponse.json({ conversation: data });
}

export async function POST(request: NextRequest, context: RouteContext) {
  const auth = await requireApiAuth();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  if (!uuidParamSchema.safeParse(id).success) {
    return NextResponse.json({ error: "INVALID_ID" }, { status: 400 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "INVALID_JSON" }, { status: 400 });
  }

  const parsed = appendMessageSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "VALIDATION_ERROR",
        message: parsed.error.issues[0]?.message ?? "Invalid message payload.",
      },
      { status: 400 },
    );
  }

  const { user, supabase } = auth;

  // Verify conversation belongs to the authenticated user before inserting.
  const { data: ownedConv } = await supabase
    .from("conversations")
    .select("id")
    .eq("id", id)
    .eq("user_id", user.id)
    .maybeSingle();

  if (!ownedConv) {
    return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  }

  const attachmentsJson: StoredAttachmentJson[] = parsed.data.attachments;

  const { data: msg, error } = await supabase
    .from("messages")
    .insert({
      conversation_id: id,
      user_id: user.id,
      role: parsed.data.role,
      content: parsed.data.content,
      attachments: attachmentsJson,
    })
    .select("id, conversation_id, user_id, role, content, attachments, created_at")
    .single();

  if (error || !msg) {
    return NextResponse.json(
      { error: "DB_WRITE_FAILED", message: "Failed to persist message." },
      { status: 500 },
    );
  }

  return NextResponse.json({ message: msg }, { status: 201 });
}

export async function DELETE(_request: NextRequest, context: RouteContext) {
  const auth = await requireApiAuth();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  if (!uuidParamSchema.safeParse(id).success) {
    return NextResponse.json({ error: "INVALID_ID" }, { status: 400 });
  }

  const { user, supabase } = auth;
  const { error } = await supabase
    .from("conversations")
    .delete()
    .eq("id", id)
    .eq("user_id", user.id);

  if (error) {
    return NextResponse.json({ error: "DB_DELETE_FAILED" }, { status: 500 });
  }

  return NextResponse.json({ deleted: true });
}
