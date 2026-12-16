import "server-only";

import {
  AIProviderError,
  buildNexaSystemInstruction,
  type AIMessage,
  type AIProvider,
  type GenerateStreamOptions,
  type StreamEvent,
} from "@/lib/ai/types";
import {
  DEFAULT_VENICE_BASE_URL,
  getMissingEnvKeys,
  getServerEnv,
  type EnvKey,
  type ServerEnv,
} from "@/lib/security/env";

export { DEFAULT_VENICE_BASE_URL };

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);

const BLOCKED_HOSTNAMES = new Set([
  "0.0.0.0",
  "::",
  "metadata",
  "metadata.google.internal",
  "instance-data",
]);

/**
 * Default upstream OpenAI-compatible cloud model identifiers (OpenRouter).
 */
export const DEFAULT_CLOUD_MODEL_UPSTREAM_IDS = {
  "deepseek-v3": "nvidia/nemotron-3-ultra-550b-a55b:free",
  "qwen-2.5-72b": "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free",
  "hermes-3-70b-uncensored": "nvidia/nemotron-3-ultra-550b-a55b:free",
  "dolphin-venice-24b": "nvidia/nemotron-3.5-lightning:free",
  "qwen-2.5-3b": "baidu/ernie-5.5-flash-preview:free",
  "qwen-2.5-3b-uncensored": "recursive/flint-v1.0:free",
  "dolphin-2.9.3-12b": "openrouter/free",
  // NVIDIA NIM (`https://integrate.api.nvidia.com/v1`) model ID; set OPENAI_COMPAT_BASE_URL accordingly.
  "nemotron-3-ultra-550b": "nvidia/nemotron-3-ultra-550b-a55b",
} as const;

/**
 * Dedicated upstream model identifiers routed directly to Venice AI (`https://api.venice.ai/api/v1`).
 */
export const VENICE_MODEL_UPSTREAM_IDS = {
  "venice-uncensored-1-2": "venice-uncensored-1-2",
} as const;

export const DEFAULT_UNLEASHED_BASE_URL = "https://api.unleashedapi.com/v1";

/**
 * Dedicated upstream model identifiers routed to UnleashedAPI.
 */
export const UNLEASHED_MODEL_UPSTREAM_IDS = {
  "deepseek-v4.1-flash-abliterated": "deepseek-v4.1-flash-abliterated",
  "deepseek-v4.1-flash-fast": "deepseek-v4.1-flash-fast",
  "minimax-m3.1-flash": "minimax-m3.1-flash",
} as const;

export type CloudCatalogModelId = keyof typeof DEFAULT_CLOUD_MODEL_UPSTREAM_IDS;
export type VeniceCatalogModelId = keyof typeof VENICE_MODEL_UPSTREAM_IDS;
export type UnleashedCatalogModelId = keyof typeof UNLEASHED_MODEL_UPSTREAM_IDS;

export function isVeniceCatalogModelId(
  modelId: string,
): modelId is VeniceCatalogModelId {
  return modelId in VENICE_MODEL_UPSTREAM_IDS;
}

export function isUnleashedCatalogModelId(
  modelId: string,
): modelId is UnleashedCatalogModelId {
  return modelId in UNLEASHED_MODEL_UPSTREAM_IDS;
}

export function resolveUpstreamCloudModelId(
  modelId: string,
  envOverrides?: Partial<
    Pick<
      ServerEnv,
      | "CLOUD_MODEL_QWEN_3B"
      | "CLOUD_MODEL_QWEN_3B_UNCENSORED"
      | "CLOUD_MODEL_DOLPHIN_12B"
    >
  >,
): string {
  const env = envOverrides ?? getServerEnv();
  if (isVeniceCatalogModelId(modelId)) {
    return VENICE_MODEL_UPSTREAM_IDS[modelId];
  }
  if (isUnleashedCatalogModelId(modelId)) {
    return UNLEASHED_MODEL_UPSTREAM_IDS[modelId];
  }
  if (modelId === "qwen-2.5-3b") {
    return (
      env.CLOUD_MODEL_QWEN_3B ?? DEFAULT_CLOUD_MODEL_UPSTREAM_IDS["qwen-2.5-3b"]
    );
  }
  if (modelId === "qwen-2.5-3b-uncensored") {
    return (
      env.CLOUD_MODEL_QWEN_3B_UNCENSORED ??
      DEFAULT_CLOUD_MODEL_UPSTREAM_IDS["qwen-2.5-3b-uncensored"]
    );
  }
  if (modelId === "dolphin-2.9.3-12b") {
    return (
      env.CLOUD_MODEL_DOLPHIN_12B ??
      DEFAULT_CLOUD_MODEL_UPSTREAM_IDS["dolphin-2.9.3-12b"]
    );
  }
  if (modelId in DEFAULT_CLOUD_MODEL_UPSTREAM_IDS) {
    return DEFAULT_CLOUD_MODEL_UPSTREAM_IDS[modelId as CloudCatalogModelId];
  }
  return modelId;
}

function stripIpv6Brackets(hostname: string): string {
  return hostname.startsWith("[") && hostname.endsWith("]")
    ? hostname.slice(1, -1).toLowerCase()
    : hostname.toLowerCase();
}

function isLoopbackUrlString(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    const host = stripIpv6Brackets(parsed.hostname);
    return (
      LOOPBACK_HOSTS.has(host) ||
      host.endsWith(".localhost") ||
      host.startsWith("127.") ||
      host === "0:0:0:0:0:0:0:1"
    );
  } catch {
    return false;
  }
}

function isPrivateOrReservedIpv4(host: string): {
  readonly isIpv4: boolean;
  readonly isLoopback: boolean;
  readonly isBlockedPrivate: boolean;
} {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!match) {
    return { isIpv4: false, isLoopback: false, isBlockedPrivate: false };
  }

  const octets: readonly [number, number, number, number] = [
    Number(match[1]),
    Number(match[2]),
    Number(match[3]),
    Number(match[4]),
  ];
  if (octets.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return { isIpv4: false, isLoopback: false, isBlockedPrivate: true };
  }

  const [a, b] = octets;

  if (a === 127) {
    return { isIpv4: true, isLoopback: true, isBlockedPrivate: false };
  }

  const isPrivate =
    a === 0 ||
    a === 10 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 169 && b === 254) ||
    (a === 100 && b >= 64 && b <= 127) ||
    a >= 224;

  return { isIpv4: true, isLoopback: false, isBlockedPrivate: isPrivate };
}

function isBlockedIpv6(host: string): {
  readonly isLoopback: boolean;
  readonly isBlockedPrivate: boolean;
} {
  if (!host.includes(":")) {
    return { isLoopback: false, isBlockedPrivate: false };
  }

  const normalized = host.toLowerCase();
  if (normalized === "::1" || normalized === "0:0:0:0:0:0:0:1") {
    return { isLoopback: true, isBlockedPrivate: false };
  }
  if (normalized === "::" || normalized === "0:0:0:0:0:0:0") {
    return { isLoopback: false, isBlockedPrivate: true };
  }
  if (
    normalized.startsWith("fc") ||
    normalized.startsWith("fd") ||
    normalized.startsWith("fe8") ||
    normalized.startsWith("fe9") ||
    normalized.startsWith("fea") ||
    normalized.startsWith("feb") ||
    normalized.startsWith("::ffff:")
  ) {
    return { isLoopback: false, isBlockedPrivate: true };
  }

  return { isLoopback: false, isBlockedPrivate: false };
}

export function validateOpenAICompatBaseUrl(
  rawUrl: string,
  nodeEnv: string = process.env.NODE_ENV ?? "development",
): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new AIProviderError(
      "INVALID_PROVIDER_URL",
      "OpenAI-compatible base URL is not a valid URL.",
      500,
    );
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new AIProviderError(
      "INVALID_PROVIDER_URL",
      "OpenAI-compatible base URL must use https (or http for localhost in development).",
      500,
    );
  }

  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new AIProviderError(
      "INVALID_PROVIDER_URL",
      "OpenAI-compatible base URL must not contain credentials, query parameters, or fragments.",
      500,
    );
  }

  const host = stripIpv6Brackets(parsed.hostname);

  if (
    !host ||
    BLOCKED_HOSTNAMES.has(host) ||
    host.endsWith(".internal") ||
    host.endsWith(".local")
  ) {
    throw new AIProviderError(
      "INVALID_PROVIDER_URL",
      "OpenAI-compatible base URL points to a restricted internal host.",
      500,
    );
  }

  const ipv4 = isPrivateOrReservedIpv4(host);
  const ipv6 = isBlockedIpv6(host);

  if (ipv4.isBlockedPrivate || ipv6.isBlockedPrivate) {
    throw new AIProviderError(
      "INVALID_PROVIDER_URL",
      "OpenAI-compatible base URL cannot target private, link-local, or metadata IP ranges.",
      500,
    );
  }

  const isLoopback =
    LOOPBACK_HOSTS.has(host) ||
    host.endsWith(".localhost") ||
    ipv4.isLoopback ||
    ipv6.isLoopback;

  const isProduction = nodeEnv === "production";

  if (isLoopback) {
    if (isProduction) {
      throw new AIProviderError(
        "INVALID_PROVIDER_URL",
        "Loopback OpenAI-compatible endpoints are prohibited in production.",
        500,
      );
    }
    return parsed;
  }

  if (parsed.protocol !== "https:") {
    throw new AIProviderError(
      "INVALID_PROVIDER_URL",
      "Remote OpenAI-compatible endpoints must use HTTPS.",
      500,
    );
  }

  return parsed;
}

export function resolveChatCompletionsEndpoint(validatedBaseUrl: URL): string {
  const base = validatedBaseUrl.toString().replace(/\/+$/, "");
  const pathname = validatedBaseUrl.pathname.replace(/\/+$/, "");

  if (pathname.endsWith("/chat/completions")) {
    return base;
  }
  if (!pathname || pathname === "") {
    return `${base}/v1/chat/completions`;
  }
  return `${base}/chat/completions`;
}

type OpenAIContentPart =
  | { readonly type: "text"; readonly text: string }
  | {
      readonly type: "image_url";
      readonly image_url: { readonly url: string };
    };

interface OpenAIChatMessage {
  readonly role: "system" | "user" | "assistant";
  readonly content: string | readonly OpenAIContentPart[];
}

function buildOpenAIMessages(
  messages: readonly AIMessage[],
  systemInstruction?: string,
  trustedSystemInstruction?: string,
): OpenAIChatMessage[] {
  const formatted: OpenAIChatMessage[] = [
    {
      role: "system",
      content: buildNexaSystemInstruction(
        systemInstruction,
        false,
        trustedSystemInstruction,
      ),
    },
  ];

  for (const msg of messages) {
    const attachments = msg.attachments ?? [];
    const imageAttachments = attachments.filter(
      (att) => Boolean(att.dataBase64) && att.mimeType.startsWith("image/"),
    );

    const textNotes = attachments
      .filter((att) => !att.mimeType.startsWith("image/") || !att.dataBase64)
      .map((att) =>
        att.textContent
          ? `\n\n--- Attached file: ${att.name} (${att.mimeType}) ---\n${att.textContent}`
          : `\n\n[Attached file: ${att.name} (${att.mimeType})]`,
      )
      .join("");

    const combinedText = `${msg.content}${textNotes}`.trim();

    if (msg.role === "user" && imageAttachments.length > 0) {
      const parts: OpenAIContentPart[] = [];
      if (combinedText.length > 0) {
        parts.push({ type: "text", text: combinedText });
      }
      for (const img of imageAttachments) {
        parts.push({
          type: "image_url",
          image_url: {
            url: `data:${img.mimeType};base64,${img.dataBase64}`,
          },
        });
      }
      formatted.push({ role: "user", content: parts });
    } else {
      formatted.push({
        role: msg.role,
        content: combinedText || " ",
      });
    }
  }

  return formatted;
}

/**
 * Finish reason reported when the upstream connection closes without a `[DONE]`
 * sentinel or an explicit `finish_reason`, i.e. the reply may have been cut off.
 */
export const INCOMPLETE_FINISH_REASON = "INCOMPLETE";

const THINK_OPEN_TAG = "<think>";
const THINK_CLOSE_TAG = "</think>";

interface SseStreamState {
  finishReason?: string;
  /** Inside a leading inline `<think>…</think>` block. */
  inThink: boolean;
  /** Possible partial tag held back until the next chunk. */
  carry: string;
  /** Visible (non-whitespace) answer text has started; stop filtering tags. */
  visibleStarted: boolean;
}

function createSseStreamState(): SseStreamState {
  return { inThink: false, carry: "", visibleStarted: false };
}

function partialTagSuffixLength(text: string, tag: string): number {
  for (let k = Math.min(tag.length - 1, text.length); k > 0; k -= 1) {
    if (tag.startsWith(text.slice(-k))) return k;
  }
  return 0;
}

/**
 * Removes a leading inline `<think>…</think>` reasoning block (emitted by some
 * reasoning models inside `content`) across chunk boundaries. Filtering stops once
 * visible answer text begins, so literal tags inside generated code are untouched.
 */
function stripLeadingThinkBlock(text: string, state: SseStreamState): string {
  if (state.visibleStarted) return text;
  let input = state.carry + text;
  state.carry = "";
  let out = "";
  while (input.length > 0) {
    const tag = state.inThink ? THINK_CLOSE_TAG : THINK_OPEN_TAG;
    const idx = input.indexOf(tag);
    const keep = idx === -1 ? partialTagSuffixLength(input, tag) : 0;
    if (!state.inThink) {
      const before =
        idx === -1 ? input.slice(0, input.length - keep) : input.slice(0, idx);
      if (/\S/.test(before)) {
        // Answer text precedes any think tag: pass everything through.
        state.visibleStarted = true;
        out += input;
        break;
      }
    }
    if (idx !== -1) {
      if (!state.inThink) out += input.slice(0, idx);
      input = input.slice(idx + tag.length);
      state.inThink = !state.inThink;
      continue;
    }
    if (!state.inThink) out += input.slice(0, input.length - keep);
    state.carry = input.slice(input.length - keep);
    break;
  }
  return out;
}

function flushThinkCarry(state: SseStreamState): StreamEvent | null {
  const pending = state.inThink ? "" : state.carry;
  state.carry = "";
  return pending ? { type: "delta", text: pending } : null;
}

/** Empty delta used as a liveness signal while the model streams hidden reasoning. */
const REASONING_HEARTBEAT: StreamEvent = { type: "delta", text: "" };

type SseLineResult =
  | { readonly kind: "skip" }
  | { readonly kind: "done" }
  | { readonly kind: "event"; readonly event: StreamEvent; readonly terminal: boolean };

function parseOpenAICompatSseLine(
  rawLine: string,
  state: SseStreamState,
): SseLineResult {
  const line = rawLine.trim();
  if (!line || line.startsWith(":") || !line.startsWith("data:")) {
    return { kind: "skip" };
  }

  const payload = line.slice(5).trim();
  if (!payload) return { kind: "skip" };
  if (payload === "[DONE]") return { kind: "done" };

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(payload) as Record<string, unknown>;
  } catch {
    return { kind: "skip" };
  }

  if (parsed.error && typeof parsed.error === "object") {
    return {
      kind: "event",
      terminal: true,
      event: {
        type: "error",
        code: "UPSTREAM_ERROR",
        message: "The upstream AI provider reported an error while streaming.",
      },
    };
  }

  const choices = Array.isArray(parsed.choices) ? parsed.choices : [];
  const firstChoice = choices[0] as Record<string, unknown> | undefined;
  if (!firstChoice) return { kind: "skip" };

  if (typeof firstChoice.finish_reason === "string" && firstChoice.finish_reason) {
    state.finishReason = firstChoice.finish_reason;
  }

  const delta = firstChoice.delta as Record<string, unknown> | undefined;
  if (!delta) return { kind: "skip" };

  if (typeof delta.content === "string" && delta.content.length > 0) {
    const visible = stripLeadingThinkBlock(delta.content, state);
    return {
      kind: "event",
      terminal: false,
      event: visible ? { type: "delta", text: visible } : REASONING_HEARTBEAT,
    };
  }

  // Reasoning models (e.g. NVIDIA Nemotron via NIM) stream hidden chain-of-thought in
  // `reasoning_content` / `reasoning`. Never forward it; emit an empty heartbeat so
  // long thinking phases don't trip the upstream idle timeout.
  const reasoning = delta.reasoning_content ?? delta.reasoning;
  if (typeof reasoning === "string" && reasoning.length > 0) {
    return { kind: "event", terminal: false, event: REASONING_HEARTBEAT };
  }
  return { kind: "skip" };
}

export async function* parseOpenAICompatSseStream(
  body: ReadableStream<Uint8Array>,
  signal?: AbortSignal,
): AsyncGenerator<StreamEvent, void, unknown> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const state = createSseStreamState();

  try {
    while (true) {
      if (signal?.aborted) {
        return;
      }

      const { value, done } = await reader.read();
      if (done) {
        // Flush any trailing bytes/line that arrived without a terminating newline.
        buffer += decoder.decode();
        break;
      }

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? "";

      for (const rawLine of lines) {
        const result = parseOpenAICompatSseLine(rawLine, state);
        if (result.kind === "done") {
          const flushed = flushThinkCarry(state);
          if (flushed) yield flushed;
          yield { type: "done", finishReason: state.finishReason ?? "stop" };
          return;
        }
        if (result.kind === "event") {
          yield result.event;
          if (result.terminal) return;
        }
      }
    }

    for (const rawLine of buffer.split(/\r?\n/)) {
      const result = parseOpenAICompatSseLine(rawLine, state);
      if (result.kind === "done") {
        const flushed = flushThinkCarry(state);
        if (flushed) yield flushed;
        yield { type: "done", finishReason: state.finishReason ?? "stop" };
        return;
      }
      if (result.kind === "event") {
        yield result.event;
        if (result.terminal) return;
      }
    }

    const flushed = flushThinkCarry(state);
    if (flushed) yield flushed;

    // Connection closed without `[DONE]`: only trust an explicit upstream finish reason.
    yield {
      type: "done",
      finishReason: state.finishReason ?? INCOMPLETE_FINISH_REASON,
    };
  } finally {
    reader.releaseLock();
  }
}

export interface OpenAICompatibleProviderConfig {
  readonly baseUrl?: string;
  readonly apiKey?: string;
  readonly veniceBaseUrl?: string;
  readonly veniceApiKey?: string;
  readonly nodeEnv?: string;
  readonly fetchImpl?: typeof fetch;
  readonly modelOverrides?: Partial<
    Pick<
      ServerEnv,
      | "CLOUD_MODEL_QWEN_3B"
      | "CLOUD_MODEL_QWEN_3B_UNCENSORED"
      | "CLOUD_MODEL_DOLPHIN_12B"
    >
  >;
}

export class OpenAICompatibleProvider implements AIProvider {
  readonly id = "openai-compatible" as const;
  readonly supportsBeforeUpstreamRequestHook = true as const;
  private readonly customConfig?: OpenAICompatibleProviderConfig;

  constructor(config?: OpenAICompatibleProviderConfig) {
    this.customConfig = config;
  }

  isConfigured(modelId?: string): boolean {
    if (this.customConfig?.baseUrl) {
      return this.customConfig.baseUrl.trim().length > 0;
    }

    const env = getServerEnv();
    const hasOpenAICompat = Boolean(
      env.OPENAI_COMPAT_BASE_URL &&
        (isLoopbackUrlString(env.OPENAI_COMPAT_BASE_URL) ||
          env.OPENAI_COMPAT_API_KEY),
    );
    const hasVenice = Boolean(
      (this.customConfig?.veniceApiKey ?? env.VENICE_API_KEY)?.trim(),
    );
    const hasUnleashed = Boolean(env.UNLEASHED_API_KEY);

    if (modelId) {
      if (isVeniceCatalogModelId(modelId)) {
        return hasVenice;
      }
      if (isUnleashedCatalogModelId(modelId)) {
        return hasUnleashed;
      }
      return hasOpenAICompat;
    }

    return hasOpenAICompat || hasVenice || hasUnleashed;
  }

  getMissingEnvKeys(modelId?: string): readonly string[] {
    if (this.customConfig?.baseUrl) return [];

    if (modelId && isVeniceCatalogModelId(modelId)) {
      if (this.customConfig?.veniceApiKey?.trim()) return [];
      return getMissingEnvKeys("venice");
    }

    if (modelId && isUnleashedCatalogModelId(modelId)) {
      return getMissingEnvKeys("unleashed");
    }

    const env = getServerEnv();
    const missing: EnvKey[] = [...getMissingEnvKeys("openaiCompat")];
    if (
      (!env.OPENAI_COMPAT_BASE_URL ||
        !isLoopbackUrlString(env.OPENAI_COMPAT_BASE_URL)) &&
      !env.OPENAI_COMPAT_API_KEY
    ) {
      missing.push("OPENAI_COMPAT_API_KEY");
    }
    return missing;
  }

  async *generateStream(
    options: GenerateStreamOptions,
  ): AsyncGenerator<StreamEvent, void, unknown> {
    const env = getServerEnv();
    const isVeniceModel = isVeniceCatalogModelId(options.model);
    const useVeniceEndpoint = !this.customConfig?.baseUrl && isVeniceModel;
    const useUnleashed =
      !this.customConfig?.baseUrl &&
      !useVeniceEndpoint &&
      isUnleashedCatalogModelId(options.model);

    const rawBaseUrl = useVeniceEndpoint
      ? (this.customConfig?.veniceBaseUrl ??
        env.VENICE_BASE_URL ??
        DEFAULT_VENICE_BASE_URL)
      : useUnleashed
        ? (env.UNLEASHED_BASE_URL ?? DEFAULT_UNLEASHED_BASE_URL)
        : (this.customConfig?.baseUrl ?? env.OPENAI_COMPAT_BASE_URL);

    if (!rawBaseUrl) {
      yield {
        type: "error",
        code: "PROVIDER_NOT_CONFIGURED",
        message:
          "Cloud OpenAI-compatible provider is not configured on the server (missing OPENAI_COMPAT_BASE_URL).",
      };
      return;
    }

    let endpoint: string;
    try {
      const validated = validateOpenAICompatBaseUrl(
        rawBaseUrl,
        this.customConfig?.nodeEnv,
      );
      endpoint = resolveChatCompletionsEndpoint(validated);
    } catch (err) {
      const message =
        err instanceof AIProviderError
          ? err.message
          : "Invalid OpenAI-compatible provider URL configuration.";
      yield {
        type: "error",
        code: "INVALID_PROVIDER_URL",
        message,
      };
      return;
    }

    const apiKey = useVeniceEndpoint
      ? (this.customConfig?.veniceApiKey ?? env.VENICE_API_KEY)
      : useUnleashed
        ? env.UNLEASHED_API_KEY
        : (this.customConfig?.apiKey ?? env.OPENAI_COMPAT_API_KEY);

    if (useVeniceEndpoint && !apiKey) {
      yield {
        type: "error",
        code: "PROVIDER_NOT_CONFIGURED",
        message:
          "Venice AI API key is not configured on the server (missing VENICE_API_KEY).",
      };
      return;
    }

    if (useUnleashed && !apiKey) {
      yield {
        type: "error",
        code: "PROVIDER_NOT_CONFIGURED",
        message:
          "UnleashedAPI key is not configured on the server (missing UNLEASHED_API_KEY).",
      };
      return;
    }

    if (
      !useVeniceEndpoint &&
      !useUnleashed &&
      !this.customConfig?.baseUrl &&
      !isLoopbackUrlString(rawBaseUrl) &&
      !apiKey
    ) {
      yield {
        type: "error",
        code: "PROVIDER_NOT_CONFIGURED",
        message:
          "Cloud OpenAI-compatible API key is not configured on the server (missing OPENAI_COMPAT_API_KEY).",
      };
      return;
    }

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Accept: "text/event-stream",
    };
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }
    if (endpoint.includes("openrouter.ai")) {
      headers["HTTP-Referer"] =
        process.env.NEXT_PUBLIC_APP_URL ||
        process.env.NEXT_PUBLIC_SITE_URL ||
        "https://chatphoton.ai";
      headers["X-Title"] = "ChatPhoton AI";
    }

    const upstreamModelId = resolveUpstreamCloudModelId(
      options.model,
      this.customConfig?.modelOverrides,
    );

    const fetchFn = this.customConfig?.fetchImpl ?? fetch;
    const requestBody = JSON.stringify({
      model: upstreamModelId,
      stream: true,
      messages: buildOpenAIMessages(
        options.messages,
        options.systemInstruction,
        options.trustedSystemInstruction,
      ),
      max_tokens: options.maxOutputTokens ?? 2000,
      ...(options.temperature !== undefined
        ? { temperature: options.temperature }
        : {}),
      ...(isVeniceModel
        ? {
            venice_parameters: {
              include_venice_system_prompt: false,
            },
          }
        : {}),
    });

    if (options.signal?.aborted) {
      return;
    }

    if (options.beforeUpstreamRequest) {
      await options.beforeUpstreamRequest();
      if (options.signal?.aborted) {
        return;
      }
    }

    let response: Response;
    try {
      response = await fetchFn(endpoint, {
        method: "POST",
        headers,
        signal: options.signal,
        body: requestBody,
      });
    } catch (err) {
      if (
        options.signal?.aborted ||
        (err instanceof Error && err.name === "AbortError")
      ) {
        return;
      }
      yield {
        type: "error",
        code: "UPSTREAM_ERROR",
        message: "Could not reach the configured AI provider endpoint.",
      };
      return;
    }

    if (!response.ok || !response.body) {
      if (response.status === 429) {
        yield {
          type: "error",
          code: "RATE_LIMITED",
          message:
            "Upstream AI provider rate limit reached. Please wait a moment and try again.",
        };
        return;
      }
      yield {
        type: "error",
        code: "UPSTREAM_ERROR",
        message: `AI provider request failed with HTTP ${response.status}.`,
      };
      return;
    }

    try {
      yield* parseOpenAICompatSseStream(response.body, options.signal);
    } catch (err) {
      if (
        options.signal?.aborted ||
        (err instanceof Error && err.name === "AbortError")
      ) {
        return;
      }
      yield {
        type: "error",
        code: "UPSTREAM_ERROR",
        message: "The AI response stream ended unexpectedly.",
      };
    }
  }
}
