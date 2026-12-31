import "server-only";

import { createServerClient } from "@supabase/ssr";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { connection } from "next/server";

import { DEFAULT_MODEL_ID, getModelById } from "@/config/models";
import {
  buildDefaultAccountUsage,
  type AccountUsageSnapshot,
} from "@/config/plans";
import { getServerEnv, isConfigured } from "@/lib/security/env";
import type {
  ConversationRow,
  Database,
  MessageRow,
  UserPreferencesRow,
} from "@/lib/supabase/database.types";
import { loadAccountUsageSnapshot } from "@/lib/supabase/quotas";
import { hydrateConversationsAttachmentUrls } from "@/lib/supabase/storage";
import type {
  ChatMessage,
  Conversation,
  GroundingCitation,
  MessageAttachment,
  ToolInvocation,
  UserProfileSummary,
} from "@/types/chat";

/**
 * Creates a request-scoped server Supabase client wired to Next.js `cookies()`.
 * Returns `null` gracefully when Supabase environment variables are absent so
 * `npm run build` and unconfigured local previews succeed cleanly.
 */
export async function createSupabaseServerClient(options?: {
  /** Tags emailed links with their PKCE flow, so several can be pending at once. */
  readonly tagEmailLinks?: boolean;
}): Promise<SupabaseClient<Database> | null> {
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
      ...(options?.tagEmailLinks
        ? { auth: { experimental: { appendPkceFlowIdToRedirects: true } } }
        : {}),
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

function parseAttachmentsJson(
  raw: unknown,
): readonly MessageAttachment[] | undefined {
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
        ...(typeof rec.storagePath === "string" && rec.storagePath.length > 0
          ? { storagePath: rec.storagePath }
          : {}),
        ...(typeof rec.textExcerpt === "string" && rec.textExcerpt.length > 0
          ? { textExcerpt: rec.textExcerpt }
          : {}),
      });
    }
  }
  return parsed.length > 0 ? parsed : undefined;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function parseMessageMetadataJson(raw: unknown): {
  readonly toolInvocations?: readonly ToolInvocation[];
  readonly citations?: readonly GroundingCitation[];
  readonly searchQueries?: readonly string[];
} {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {};
  }
  const rec = raw as Record<string, unknown>;

  let toolInvocations: ToolInvocation[] | undefined;
  if (Array.isArray(rec.toolInvocations)) {
    const validCalls: ToolInvocation[] = [];
    for (const entry of rec.toolInvocations) {
      if (!entry || typeof entry !== "object") continue;
      const call = entry as Record<string, unknown>;
      if (
        typeof call.callId === "string" &&
        typeof call.toolName === "string"
      ) {
        const status =
          call.status === "error"
            ? "error"
            : call.status === "running"
              ? "running"
              : "success";
        validCalls.push({
          callId: call.callId,
          toolName: call.toolName,
          args:
            call.args &&
            typeof call.args === "object" &&
            !Array.isArray(call.args)
              ? (call.args as Record<string, unknown>)
              : {},
          status,
          ...(typeof call.summary === "string" ? { summary: call.summary } : {}),
          ...(typeof call.durationMs === "number"
            ? { durationMs: call.durationMs }
            : {}),
          ...(isPlainRecord(call.data) ? { data: call.data } : {}),
          ...(typeof call.errorCode === "string" &&
          /^[A-Z][A-Z0-9_]{2,63}$/.test(call.errorCode)
            ? { errorCode: call.errorCode }
            : {}),
        });
      }
    }
    if (validCalls.length > 0) toolInvocations = validCalls;
  }

  let citations: GroundingCitation[] | undefined;
  if (Array.isArray(rec.citations)) {
    const validCitations: GroundingCitation[] = [];
    for (const entry of rec.citations) {
      if (!entry || typeof entry !== "object") continue;
      const cit = entry as Record<string, unknown>;
      if (typeof cit.url === "string" && typeof cit.title === "string") {
        validCitations.push({
          title: cit.title,
          url: cit.url,
          ...(typeof cit.domain === "string" ? { domain: cit.domain } : {}),
        });
      }
    }
    if (validCitations.length > 0) citations = validCitations;
  }

  let searchQueries: string[] | undefined;
  if (Array.isArray(rec.searchQueries)) {
    const validQueries = rec.searchQueries.filter(
      (q): q is string => typeof q === "string" && q.trim().length > 0,
    );
    if (validQueries.length > 0) searchQueries = validQueries;
  }

  return { toolInvocations, citations, searchQueries };
}

export function mapDbConversationToUi(
  conv: ConversationRow,
  messages: readonly MessageRow[],
): Conversation {
  const model = getModelById(conv.model);
  const mappedMessages: ChatMessage[] = messages
    .filter((m) => m.role === "user" || m.role === "assistant")
    .map((m) => {
      const meta = parseMessageMetadataJson(m.metadata);
      return {
        id: m.id,
        conversationId: m.conversation_id,
        role: m.role === "assistant" ? "assistant" : "user",
        content: m.content,
        createdAt: m.created_at,
        modelId: model.id,
        attachments: parseAttachmentsJson(m.attachments),
        ...(meta.toolInvocations
          ? { toolInvocations: meta.toolInvocations }
          : {}),
        ...(meta.citations ? { citations: meta.citations } : {}),
        ...(meta.searchQueries ? { searchQueries: meta.searchQueries } : {}),
        status: "complete",
      };
    });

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
  readonly initialAccountUsage: AccountUsageSnapshot;
  readonly dbPreferences: {
    readonly theme: "dark" | "light" | "system";
    readonly defaultModelId: string;
    readonly language: "en" | "ar";
    readonly systemInstruction: string;
  } | null;
}

/**
 * Loads the verified user profile, plan/quota usage, preferences, and recent conversations on
 * the server under PostgreSQL RLS. Must be called inside a `<Suspense>` boundary
 * when `cacheComponents: true` is active.
 */
export async function loadWorkspaceBootstrap(): Promise<WorkspaceServerBootstrap> {
  await connection();
  const { configured, user, supabase } = await getAuthenticatedUser();
  if (!configured || !supabase || !user) {
    return {
      supabaseConfigured: configured,
      userProfile: null,
      initialConversations: [],
      initialAccountUsage: buildDefaultAccountUsage(),
      dbPreferences: null,
    };
  }

  const [profileRes, prefsRes, convsRes, accountUsage] = await Promise.all([
    supabase
      .from("profiles")
      .select("id, display_name, avatar_url, created_at")
      .eq("id", user.id)
      .maybeSingle(),
    supabase
      .from("user_preferences")
      .select(
        "id, user_id, theme, default_model, language, system_instruction, created_at",
      )
      .eq("user_id", user.id)
      .maybeSingle(),
    supabase
      .from("conversations")
      .select("id, user_id, title, model, pinned, created_at, updated_at")
      .eq("user_id", user.id)
      .order("pinned", { ascending: false })
      .order("updated_at", { ascending: false })
      .limit(50),
    loadAccountUsageSnapshot({
      supabase,
      userId: user.id,
      userEmail: user.email,
    }),
  ]);

  const profile = profileRes.data ?? null;
  const prefs: UserPreferencesRow | null = prefsRes.data ?? null;
  const convRows: ConversationRow[] = convsRes.data ?? [];

  let messagesByConv = new Map<string, MessageRow[]>();
  if (convRows.length > 0) {
    const convIds = convRows.map((c) => c.id);
    // Query `metadata` when Migration 002 is applied; fall back gracefully if only Migration 001 is present.
    let msgsData: MessageRow[] | null = null;
    const withMetaRes = await supabase
      .from("messages")
      .select(
        "id, conversation_id, user_id, role, content, attachments, metadata, created_at",
      )
      .in("conversation_id", convIds)
      .order("created_at", { ascending: true });

    if (withMetaRes.error) {
      const legacyRes = await supabase
        .from("messages")
        .select(
          "id, conversation_id, user_id, role, content, attachments, created_at",
        )
        .in("conversation_id", convIds)
        .order("created_at", { ascending: true });
      msgsData = legacyRes.data ?? [];
    } else {
      msgsData = withMetaRes.data ?? [];
    }

    messagesByConv = new Map<string, MessageRow[]>();
    for (const msg of msgsData) {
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

  const mappedConversations = convRows.map((c) =>
    mapDbConversationToUi(c, messagesByConv.get(c.id) ?? []),
  );
  const hydratedConversations = await hydrateConversationsAttachmentUrls(
    supabase,
    user.id,
    mappedConversations,
  );

  return {
    supabaseConfigured: true,
    userProfile,
    initialConversations: hydratedConversations,
    initialAccountUsage: accountUsage,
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
