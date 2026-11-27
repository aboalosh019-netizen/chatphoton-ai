import { NextResponse, type NextRequest } from "next/server";

import { requireApiAuth } from "@/lib/supabase/auth-guard";
import { updatePreferencesSchema } from "@/lib/validation/conversations";

export async function PUT(request: NextRequest) {
  const auth = await requireApiAuth();
  if (!auth.ok) return auth.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "INVALID_JSON" }, { status: 400 });
  }

  const parsed = updatePreferencesSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "VALIDATION_ERROR",
        message:
          parsed.error.issues[0]?.message ?? "Invalid preferences payload.",
      },
      { status: 400 },
    );
  }

  const { user, supabase } = auth;

  if (parsed.data.displayName !== undefined) {
    await supabase.from("profiles").upsert(
      {
        id: user.id,
        display_name: parsed.data.displayName,
      },
      { onConflict: "id" },
    );
  }

  const prefsPatch: {
    user_id: string;
    theme?: "dark" | "light" | "system";
    default_model?: string;
    language?: "en" | "ar";
    system_instruction?: string;
  } = { user_id: user.id };

  if (parsed.data.theme !== undefined) prefsPatch.theme = parsed.data.theme;
  if (parsed.data.defaultModel !== undefined) {
    prefsPatch.default_model = parsed.data.defaultModel;
  }
  if (parsed.data.language !== undefined) {
    prefsPatch.language = parsed.data.language;
  }
  if (parsed.data.systemInstruction !== undefined) {
    prefsPatch.system_instruction = parsed.data.systemInstruction;
  }

  const { data, error } = await supabase
    .from("user_preferences")
    .upsert(prefsPatch, { onConflict: "user_id" })
    .select(
      "id, user_id, theme, default_model, language, system_instruction, created_at",
    )
    .single();

  if (error || !data) {
    return NextResponse.json(
      { error: "DB_WRITE_FAILED", message: "Failed to save preferences." },
      { status: 500 },
    );
  }

  return NextResponse.json({ preferences: data });
}
