import "server-only";

import { createServerClient } from "@supabase/ssr";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import { cookies } from "next/headers";

import { DEFAULT_MODEL_ID, getModelById } from "@/config/models";
import { getServerEnv, isConfigured } from "@/lib/security/env";
import type {
  ConversationRow,
  Database,
  MessageRow,
  ProfileRow,
  UserPreferencesRow,
} from "@/lib/supabase/database.types";
import type {
  ChatMessage,
  Conversation,
  MessageAttachment,
  UserProfileSummary,
} from "@/types/chat";

/**
 * Creates a request-scoped server Supabase client wired to Next.js `cookies()`.
 * Returns `null` gracefully when Supabase environment variables are absent so
 * `npm run build` and unconfigured local previews succeed cleanly.
 */
export async function createSupabaseServerClient(): Promise<SupabaseClient<Database> | null> {
  if (!isConfigured.supabase()) {
    return null;
  }

  const env = getServerEnv();
  if (!env.NEXT_PUBLIC_SUPABASE_URL || !env.NEXT_PUBLIC_SUPABASE_ANON_KEY) {
    return null;
  }

  const cookieStore = await cookies();

  return createServerClient<Database>(
    env.NEXT_PUBLIC_SUPABASE_URL,
    env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            for (const { name, value, options } of cookiesToSet) {
              cookieStore.set(name, value, options);
            }
          } catch {
            // `set` throws inside read-only Server Components; session refresh
            // cookies are persisted by `src/proxy.ts` and Server Actions/Routes.
          }
        },
      },
    },
  );
}

/**
 * Verifies the authenticated user on the server via `supabase.auth.getUser()`.
 * Never relies on unverified cookie payloads (`getSession()`).
 */
export async function getAuthenticatedUser(): Promise<{
  readonly configured: boolean;
  readonly user: User | null;
  readonly supabase: SupabaseClient<Database> | null;
}> {
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return { configured: false, user: null, supabase: null };
  }

  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) {
    return { configured: true, user: null, supabase };
  }

  return { configured: true, user: data.user, supabase };
}

function parseAttachmentsJson(raw: unknown): readonly MessageAttachment[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const parsed: MessageAttachment[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    if (
      typeof rec.id === "string" &&
      typeof rec.name === "string" &&
      typeof rec.mimeType === "string" &&
      typeof rec.sizeBytes === "number" &&
      (rec.kind === "image" || rec.kind === "document" || rec.kind === "code")
    ) {
      parsed.push({
        id: rec.id,
        name: rec.name,
        mimeType: rec.mimeType,
        sizeBytes: rec.sizeBytes,
        kind: rec.kind,
      });
    }
  }
  return parsed.length > 0 ? parsed : undefined;
}

export function mapDbConversationToUi(
  conv: ConversationRow,
  messages: readonly MessageRow[],
): Conversation {
  const model = getModelById(conv.model);
  const mappedMessages: ChatMessage[] = messages
    .filter((m) => m.role === "user" || m.role === "assistant")
    .map((m) => ({
      id: m.id,
      conversationId: m.conversation_id,
      role: m.role === "assistant" ? "assistant" : "user",
      content: m.content,
      createdAt: m.created_at,
      modelId: model.id,
      attachments: parseAttachmentsJson(m.attachments),
      status: "complete",
    }));

  return {
    id: conv.id,
    title: conv.title,
    createdAt: conv.created_at,
    updatedAt: conv.updated_at,
    pinned: conv.pinned,
    modelId: model.id,
    messages: mappedMessages,
  };
}

export interface WorkspaceServerBootstrap {
  readonly supabaseConfigured: boolean;
  readonly userProfile: UserProfileSummary | null;
  readonly initialConversations: readonly Conversation[];
  readonly dbPreferences: {
    readonly theme: "dark" | "light" | "system";
    readonly defaultModelId: string;
    readonly language: "en" | "ar";
    readonly systemInstruction: string;
  } | null;
}

/**
 * Loads the verified user profile, preferences, and recent conversations on
 * the server under PostgreSQL RLS. Must be called inside a `<Suspense>` boundary
 * when `cacheComponents: true` is active.
 */
export async function loadWorkspaceBootstrap(): Promise<WorkspaceServerBootstrap> {
  const { configured, user, supabase } = await getAuthenticatedUser();
  if (!configured || !supabase || !user) {
    return {
      supabaseConfigured: configured,
      userProfile: null,
      initialConversations: [],
      dbPreferences: null,
    };
  }

  const [profileRes, prefsRes, convsRes] = await Promise.all([
    supabase
      .from("profiles")
      .select("id, display_name, avatar_url, created_at")
      .eq("id", user.id)
      .maybeSingle(),
    supabase
      .from("user_preferences")
      .select("id, user_id, theme, default_model, language, system_instruction, created_at")
      .eq("user_id", user.id)
      .maybeSingle(),
    supabase
      .from("conversations")
      .select("id, user_id, title, model, pinned, created_at, updated_at")
      .eq("user_id", user.id)
      .order("pinned", { ascending: false })
      .order("updated_at", { ascending: false })
      .limit(50),
  ]);

  const profile: ProfileRow | null = profileRes.data ?? null;
  const prefs: UserPreferencesRow | null = prefsRes.data ?? null;
  const convRows: ConversationRow[] = convsRes.data ?? [];

  let messagesByConv = new Map<string, MessageRow[]>();
  if (convRows.length > 0) {
    const convIds = convRows.map((c) => c.id);
    const msgsRes = await supabase
      .from("messages")
      .select("id, conversation_id, user_id, role, content, attachments, created_at")
      .in("conversation_id", convIds)
      .order("created_at", { ascending: true });

    messagesByConv = new Map<string, MessageRow[]>();
    for (const msg of msgsRes.data ?? []) {
      const bucket = messagesByConv.get(msg.conversation_id) ?? [];
      bucket.push(msg);
      messagesByConv.set(msg.conversation_id, bucket);
    }
  }

  const fallbackName =
    (typeof user.user_metadata?.display_name === "string" &&
      user.user_metadata.display_name.trim()) ||
    user.email?.split("@")[0] ||
    "ChatPhoton User";

  const userProfile: UserProfileSummary = {
    displayName: profile?.display_name?.trim() || fallbackName,
    email: user.email ?? null,
    avatarUrl: profile?.avatar_url ?? null,
    isAuthenticated: true,
  };

  return {
    supabaseConfigured: true,
    userProfile,
    initialConversations: convRows.map((c) =>
      mapDbConversationToUi(c, messagesByConv.get(c.id) ?? []),
    ),
    dbPreferences: prefs
      ? {
          theme: prefs.theme,
          defaultModelId: getModelById(prefs.default_model).id,
          language: prefs.language,
          systemInstruction: prefs.system_instruction,
        }
      : {
          theme: "dark",
          defaultModelId: DEFAULT_MODEL_ID,
          language: "en",
          systemInstruction: "",
        },
  };
}
