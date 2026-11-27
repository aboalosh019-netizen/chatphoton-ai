import { NextResponse, type NextRequest } from "next/server";

import { requireApiAuth } from "@/lib/supabase/auth-guard";
import type {
  ConversationRow,
  MessageRow,
  StoredAttachmentJson,
} from "@/lib/supabase/database.types";
import { mapDbConversationToUi } from "@/lib/supabase/server";
import { createConversationSchema } from "@/lib/validation/conversations";

export async function GET() {
  const auth = await requireApiAuth();
  if (!auth.ok) return auth.response;

  const { user, supabase } = auth;

  const { data: convRows, error: convErr } = await supabase
    .from("conversations")
    .select("id, user_id, title, model, pinned, created_at, updated_at")
    .eq("user_id", user.id)
    .order("pinned", { ascending: false })
    .order("updated_at", { ascending: false })
    .limit(50);

  if (convErr) {
    return NextResponse.json(
      { error: "DB_READ_FAILED", message: "Failed to load conversations." },
      { status: 500 },
    );
  }

  const rows: ConversationRow[] = convRows ?? [];
  const messagesByConv = new Map<string, MessageRow[]>();

  if (rows.length > 0) {
    const { data: msgRows } = await supabase
      .from("messages")
      .select("id, conversation_id, user_id, role, content, attachments, created_at")
      .in(
        "conversation_id",
        rows.map((r) => r.id),
      )
      .order("created_at", { ascending: true });

    for (const msg of msgRows ?? []) {
      const bucket = messagesByConv.get(msg.conversation_id) ?? [];
      bucket.push(msg);
      messagesByConv.set(msg.conversation_id, bucket);
    }
  }

  return NextResponse.json({
    conversations: rows.map((row) =>
      mapDbConversationToUi(row, messagesByConv.get(row.id) ?? []),
    ),
  });
}

export async function POST(request: NextRequest) {
  const auth = await requireApiAuth();
  if (!auth.ok) return auth.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "INVALID_JSON", message: "Request body must be valid JSON." },
      { status: 400 },
    );
  }

  const parsed = createConversationSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "VALIDATION_ERROR",
        message: parsed.error.issues[0]?.message ?? "Invalid payload.",
      },
      { status: 400 },
    );
  }

  const { user, supabase } = auth;

  const { data: createdConv, error: convErr } = await supabase
    .from("conversations")
    .insert({
      user_id: user.id,
      title: parsed.data.title,
      model: parsed.data.model,
      pinned: parsed.data.pinned,
    })
    .select("id, user_id, title, model, pinned, created_at, updated_at")
    .single();

  if (convErr || !createdConv) {
    return NextResponse.json(
      { error: "DB_WRITE_FAILED", message: "Failed to create conversation." },
      { status: 500 },
    );
  }

  const insertedMessages: MessageRow[] = [];

  if (parsed.data.initialMessage) {
    const attachmentsJson: StoredAttachmentJson[] =
      parsed.data.initialMessage.attachments ?? [];

    const { data: createdMsg } = await supabase
      .from("messages")
      .insert({
        conversation_id: createdConv.id,
        user_id: user.id,
        role: "user",
        content: parsed.data.initialMessage.content,
        attachments: attachmentsJson,
      })
      .select("id, conversation_id, user_id, role, content, attachments, created_at")
      .single();

    if (createdMsg) {
      insertedMessages.push(createdMsg);
    }
  }

  return NextResponse.json(
    { conversation: mapDbConversationToUi(createdConv, insertedMessages) },
    { status: 201 },
  );
}
