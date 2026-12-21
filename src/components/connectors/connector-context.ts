import { modelSupportsScopedTools, type VerifiedModelConfig } from "@/config/models";
import { connectorContextSchema } from "@/lib/connectors/validation";

/** Strict shape accepted by `/api/chat` as `connectorContext`. */
export interface ConnectorChatContext {
  readonly provider: "github";
  readonly owner: string;
  readonly repo: string;
  readonly branch: string;
}

/** Map key for a chat that has no conversation id yet (never persisted). */
export const NEW_CHAT_KEY = "__new__";

export type ConnectorContextMap = Readonly<Record<string, ConnectorChatContext>>;

const STORAGE_KEY = "cp.connectorContexts.v1";
const MAX_PERSISTED_CONVERSATIONS = 200;

export function sanitizeConnectorContext(value: unknown): ConnectorChatContext | null {
  const parsed = connectorContextSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function formatConnectorTarget(ctx: ConnectorChatContext): string {
  return `${ctx.owner}/${ctx.repo}@${ctx.branch}`;
}

function getStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** Reads the persisted per-conversation map; invalid entries are dropped. */
export function loadConnectorContextMap(storage: Storage | null = getStorage()): ConnectorContextMap {
  if (!storage) return {};
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Record<string, ConnectorChatContext> = {};
    for (const [conversationId, value] of Object.entries(parsed)) {
      if (conversationId === NEW_CHAT_KEY || conversationId.length > 128) continue;
      const ctx = sanitizeConnectorContext(value);
      if (ctx) out[conversationId] = ctx;
    }
    return out;
  } catch {
    return {};
  }
}

/** Persists the map (never the draft key, never anything but owner/repo/branch). */
export function saveConnectorContextMap(
  map: ConnectorContextMap,
  storage: Storage | null = getStorage(),
): void {
  if (!storage) return;
  const entries = Object.entries(map)
    .filter(([key]) => key !== NEW_CHAT_KEY)
    .slice(-MAX_PERSISTED_CONVERSATIONS);
  try {
    if (entries.length === 0) storage.removeItem(STORAGE_KEY);
    else storage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // Storage may be full or blocked; the in-memory map still works.
  }
}

export function withConnectorContext(
  map: ConnectorContextMap,
  conversationKey: string,
  ctx: ConnectorChatContext | null,
): ConnectorContextMap {
  const next: Record<string, ConnectorChatContext> = { ...map };
  if (ctx) next[conversationKey] = ctx;
  else delete next[conversationKey];
  return next;
}

/** Moves a context between conversation keys (draft → id, or local id → server id). */
export function moveConnectorContext(
  map: ConnectorContextMap,
  from: string,
  to: string,
): ConnectorContextMap {
  if (from === to) return map;
  const ctx = map[from];
  if (!ctx) return map;
  const next: Record<string, ConnectorChatContext> = { ...map };
  delete next[from];
  if (!next[to]) next[to] = ctx;
  return next;
}

/**
 * Request fields for `/api/chat`. Returns `{}` (so the body is byte-identical to
 * a plain chat) unless a repository is attached AND the model supports tools.
 */
export function buildConnectorRequestFields(
  ctx: ConnectorChatContext | null | undefined,
  model: Pick<VerifiedModelConfig, "supportsScopedTools">,
): { readonly connectorContext?: ConnectorChatContext } {
  if (!ctx || !modelSupportsScopedTools(model)) return {};
  const clean = sanitizeConnectorContext(ctx);
  return clean ? { connectorContext: clean } : {};
}

/** Connector error codes that mean "the user must reconnect GitHub". */
export function isReconnectErrorCode(code: string | undefined | null): boolean {
  return code === "CONNECTOR_AUTH_INVALID" || code === "CONNECTOR_NOT_CONNECTED";
}
