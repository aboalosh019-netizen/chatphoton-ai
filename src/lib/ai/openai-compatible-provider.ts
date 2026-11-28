import "server-only";

import {
  AIProviderError,
  buildNexaSystemInstruction,
  type AIMessage,
  type AIProvider,
  type GenerateStreamOptions,
  type StreamEvent,
} from "@/lib/ai/types";
import { getMissingEnvKeys, getServerEnv } from "@/lib/security/env";

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);

const BLOCKED_HOSTNAMES = new Set([
  "0.0.0.0",
  "::",
  "metadata",
  "metadata.google.internal",
  "instance-data",
]);

function stripIpv6Brackets(hostname: string): string {
  return hostname.startsWith("[") && hostname.endsWith("]")
    ? hostname.slice(1, -1).toLowerCase()
    : hostname.toLowerCase();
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
  if (normalized === "::" || normalized === "0:0:0:0:0:0:0:0") {
    return { isLoopback: false, isBlockedPrivate: true };
  }
  // Unique-local (fc00::/7), link-local (fe80::/10), or IPv4-mapped IPv6 (::ffff:...)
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

/**
 * Validates `OPENAI_COMPAT_BASE_URL` to prevent Server-Side Request Forgery (SSRF):
 * - Rejects non-http(s) protocols, embedded credentials, query strings, and fragments.
 * - Blocks private LAN, link-local, cloud metadata (`169.254.169.254`), and unspecified IPs in all environments.
 * - Requires `https:` in production (`NODE_ENV === "production"`), blocking loopback there.
 * - Permits `http://127.0.0.1`, `http://localhost`, and `http://[::1]` ONLY outside production.
 */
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
): OpenAIChatMessage[] {
  const formatted: OpenAIChatMessage[] = [
    {
      role: "system",
      content: buildNexaSystemInstruction(systemInstruction),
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
 * Parses an OpenAI `/v1/chat/completions` `text/event-stream` response body
 * into normalized NEXA `StreamEvent` items.
 */
export async function* parseOpenAICompatSseStream(
  body: ReadableStream<Uint8Array>,
  signal?: AbortSignal,
): AsyncGenerator<StreamEvent, void, unknown> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let finishReason: string | undefined;

  try {
    while (true) {
      if (signal?.aborted) {
        return;
      }

      const { value, done } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? "";

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line || line.startsWith(":")) continue;
        if (!line.startsWith("data:")) continue;

        const payload = line.slice(5).trim();
        if (!payload) continue;

        if (payload === "[DONE]") {
          yield { type: "done", finishReason: finishReason ?? "stop" };
          return;
        }

        let parsed: Record<string, unknown>;
        try {
          parsed = JSON.parse(payload) as Record<string, unknown>;
        } catch {
          continue;
        }

        if (parsed.error && typeof parsed.error === "object") {
          yield {
            type: "error",
            code: "UPSTREAM_ERROR",
            message:
              "The upstream AI provider reported an error while streaming.",
          };
          return;
        }

        const choices = Array.isArray(parsed.choices) ? parsed.choices : [];
        const firstChoice = choices[0] as Record<string, unknown> | undefined;
        if (!firstChoice) continue;

        if (typeof firstChoice.finish_reason === "string") {
          finishReason = firstChoice.finish_reason;
        }

        const delta = firstChoice.delta as Record<string, unknown> | undefined;
        if (delta && typeof delta.content === "string" && delta.content.length > 0) {
          yield { type: "delta", text: delta.content };
        }
      }
    }

    yield { type: "done", finishReason: finishReason ?? "stop" };
  } finally {
    reader.releaseLock();
  }
}

export interface OpenAICompatibleProviderConfig {
  readonly baseUrl?: string;
  readonly apiKey?: string;
  readonly nodeEnv?: string;
  readonly fetchImpl?: typeof fetch;
}

export class OpenAICompatibleProvider implements AIProvider {
  readonly id = "openai-compatible" as const;
  private readonly customConfig?: OpenAICompatibleProviderConfig;

  constructor(config?: OpenAICompatibleProviderConfig) {
    this.customConfig = config;
  }

  isConfigured(): boolean {
    const baseUrl =
      this.customConfig?.baseUrl ?? getServerEnv().OPENAI_COMPAT_BASE_URL;
    return Boolean(baseUrl && baseUrl.trim().length > 0);
  }

  getMissingEnvKeys(): readonly string[] {
    if (this.customConfig?.baseUrl) return [];
    return getMissingEnvKeys("openaiCompat");
  }

  async *generateStream(
    options: GenerateStreamOptions,
  ): AsyncGenerator<StreamEvent, void, unknown> {
    const env = getServerEnv();
    const rawBaseUrl = this.customConfig?.baseUrl ?? env.OPENAI_COMPAT_BASE_URL;

    if (!rawBaseUrl) {
      yield {
        type: "error",
        code: "PROVIDER_NOT_CONFIGURED",
        message:
          "OpenAI-compatible provider is not configured on the server (missing OPENAI_COMPAT_BASE_URL).",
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

    const apiKey = this.customConfig?.apiKey ?? env.OPENAI_COMPAT_API_KEY;
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Accept: "text/event-stream",
    };
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }

    const fetchFn = this.customConfig?.fetchImpl ?? fetch;

    let response: Response;
    try {
      response = await fetchFn(endpoint, {
        method: "POST",
        headers,
        signal: options.signal,
        body: JSON.stringify({
          model: options.model,
          stream: true,
          messages: buildOpenAIMessages(
            options.messages,
            options.systemInstruction,
          ),
          ...(options.temperature !== undefined
            ? { temperature: options.temperature }
            : {}),
          ...(options.maxOutputTokens !== undefined
            ? { max_tokens: options.maxOutputTokens }
            : {}),
        }),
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
