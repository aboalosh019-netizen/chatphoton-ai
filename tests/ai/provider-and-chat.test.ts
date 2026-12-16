import type { GenerateContentResponse } from "@google/genai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DEFAULT_MODEL_ID } from "@/config/models";
import { GeminiProvider } from "@/lib/ai/gemini-provider";
import {
  INCOMPLETE_FINISH_REASON,
  OpenAICompatibleProvider,
  parseOpenAICompatSseStream,
  resolveChatCompletionsEndpoint,
  validateOpenAICompatBaseUrl,
} from "@/lib/ai/openai-compatible-provider";
import { resolveModelProvider } from "@/lib/ai/registry";
import { moderateChatInput } from "@/lib/security/moderation";
import type { StreamEvent } from "@/lib/ai/types";
import {
  encodeChatSseEvent,
  parseChatSseStream,
  type ChatSseEvent,
} from "@/lib/chat/sse";
import {
  buildRateLimitHeaders,
  checkRateLimit,
  resetRateLimitBucketsForTests,
} from "@/lib/security/rate-limit";
import {
  chatRequestSchema,
  MAX_CHAT_HISTORY_MESSAGES,
  MAX_CHAT_MESSAGE_CHARS,
} from "@/lib/validation/chat";

async function collectEvents(
  iterable: AsyncIterable<StreamEvent>,
): Promise<StreamEvent[]> {
  const out: StreamEvent[] = [];
  for await (const item of iterable) {
    out.push(item);
  }
  return out;
}

describe("chatRequestSchema (.strict() validation)", () => {
  it("accepts a valid chat request with a verified Gemini model", () => {
    const result = chatRequestSchema.safeParse({
      model: DEFAULT_MODEL_ID,
      messages: [
        { role: "user", content: "Explain Supabase Row Level Security." },
      ],
      locale: "en",
    });
    expect(result.success).toBe(true);
  });

  it("accepts projectMode only as a boolean (defaults to false)", () => {
    const base = {
      model: DEFAULT_MODEL_ID,
      messages: [{ role: "user", content: "Build a landing page" }],
    };
    const omitted = chatRequestSchema.safeParse(base);
    expect(omitted.success && omitted.data.projectMode).toBe(false);
    const enabled = chatRequestSchema.safeParse({ ...base, projectMode: true });
    expect(enabled.success && enabled.data.projectMode).toBe(true);
    for (const bad of ["true", 1, null, {}]) {
      expect(chatRequestSchema.safeParse({ ...base, projectMode: bad }).success).toBe(false);
    }
  });

  it("rejects client-supplied user_id and unknown fields", () => {
    const smuggledRoot = chatRequestSchema.safeParse({
      user_id: "00000000-0000-4000-8000-000000000001",
      model: DEFAULT_MODEL_ID,
      messages: [{ role: "user", content: "Hello" }],
    });
    expect(smuggledRoot.success).toBe(false);

    const smuggledNested = chatRequestSchema.safeParse({
      model: DEFAULT_MODEL_ID,
      messages: [
        {
          role: "user",
          content: "Hello",
          user_id: "attacker",
        },
      ],
    });
    expect(smuggledNested.success).toBe(false);
  });

  it("rejects fabricated or unverified model identifiers", () => {
    const result = chatRequestSchema.safeParse({
      model: "gemini-99-invented-ultra",
      messages: [{ role: "user", content: "Hello" }],
    });
    expect(result.success).toBe(false);
  });

  it("enforces message length, history count caps, and trailing user role", () => {
    const tooLong = chatRequestSchema.safeParse({
      model: DEFAULT_MODEL_ID,
      messages: [
        { role: "user", content: "x".repeat(MAX_CHAT_MESSAGE_CHARS + 1) },
      ],
    });
    expect(tooLong.success).toBe(false);

    const tooManyMessages = chatRequestSchema.safeParse({
      model: DEFAULT_MODEL_ID,
      messages: Array.from({ length: MAX_CHAT_HISTORY_MESSAGES + 1 }, (_, i) => ({
        role: i % 2 === 0 ? "user" : "assistant",
        content: `Turn ${i}`,
      })),
    });
    expect(tooManyMessages.success).toBe(false);

    const endsWithAssistant = chatRequestSchema.safeParse({
      model: DEFAULT_MODEL_ID,
      messages: [
        { role: "user", content: "Hi" },
        { role: "assistant", content: "Hello!" },
      ],
    });
    expect(endsWithAssistant.success).toBe(false);
  });
});

describe("AI model registry & unconfigured handling", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv("GEMINI_API_KEY", "");
    vi.stubEnv("OPENAI_COMPAT_BASE_URL", "");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("rejects unknown or empty model IDs with 400 UNKNOWN_MODEL", () => {
    const unknown = resolveModelProvider("gpt-99-fabricated");
    expect(unknown.ok).toBe(false);
    if (!unknown.ok) {
      expect(unknown.status).toBe(400);
      expect(unknown.code).toBe("UNKNOWN_MODEL");
    }

    const empty = resolveModelProvider("   ");
    expect(empty.ok).toBe(false);
    if (!empty.ok) {
      expect(empty.status).toBe(400);
    }
  });

  it("returns 503 PROVIDER_NOT_CONFIGURED with missing key names when GEMINI_API_KEY is unset", async () => {
    const { resolveModelProvider: freshResolve } = await import(
      "@/lib/ai/registry"
    );
    const res = freshResolve(DEFAULT_MODEL_ID);
    expect(res.ok).toBe(false);
    if (!res.ok && res.code === "PROVIDER_NOT_CONFIGURED") {
      expect(res.status).toBe(503);
      expect(res.missingKeys).toEqual(["GEMINI_API_KEY"]);
    } else {
      expect.unreachable("Expected PROVIDER_NOT_CONFIGURED");
    }
  });

  it("resolves verified model when provider is configured", () => {
    const configuredGemini = new GeminiProvider({ apiKey: "test-gemini-key" });
    const res = resolveModelProvider(DEFAULT_MODEL_ID, {
      gemini: configuredGemini,
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.model.id).toBe(DEFAULT_MODEL_ID);
      expect(res.provider.id).toBe("gemini");
    }
  });
});

describe("OpenAI-compatible SSRF validation & SSE streaming", () => {
  it("enforces HTTPS in production and allows localhost HTTP only in non-production", () => {
    const prodCloud = validateOpenAICompatBaseUrl(
      "https://openrouter.ai/api/v1",
      "production",
    );
    expect(resolveChatCompletionsEndpoint(prodCloud)).toBe(
      "https://openrouter.ai/api/v1/chat/completions",
    );

    const devLocal = validateOpenAICompatBaseUrl(
      "http://127.0.0.1:8080",
      "development",
    );
    expect(resolveChatCompletionsEndpoint(devLocal)).toBe(
      "http://127.0.0.1:8080/v1/chat/completions",
    );

    expect(
      validateOpenAICompatBaseUrl("http://localhost:11434/v1", "development")
        .hostname,
    ).toBe("localhost");

    // Loopback must be blocked in production
    expect(() =>
      validateOpenAICompatBaseUrl("http://127.0.0.1:8080/v1", "production"),
    ).toThrow();
    expect(() =>
      validateOpenAICompatBaseUrl("http://localhost:8080/v1", "production"),
    ).toThrow();

    // Plain HTTP to remote hosts is blocked everywhere
    expect(() =>
      validateOpenAICompatBaseUrl("http://openrouter.ai/api/v1", "development"),
    ).toThrow();

    // Private LAN & cloud metadata IPs are always blocked (SSRF protection)
    expect(() =>
      validateOpenAICompatBaseUrl(
        "http://169.254.169.254/latest/meta-data",
        "development",
      ),
    ).toThrow();
    expect(() =>
      validateOpenAICompatBaseUrl("https://10.0.0.12/v1", "development"),
    ).toThrow();
    expect(() =>
      validateOpenAICompatBaseUrl("https://192.168.1.50/v1", "production"),
    ).toThrow();
    expect(() =>
      validateOpenAICompatBaseUrl("https://172.20.0.1/v1", "production"),
    ).toThrow();
  });

  it("streams SSE deltas and [DONE] from an OpenAI-compatible endpoint", async () => {
    const encoder = new TextEncoder();
    const ssePayload = [
      'data: {"choices":[{"delta":{"role":"assistant","content":"Hello "}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"ChatPhoton!"},"finish_reason":"stop"}]}\n\n',
      "data: [DONE]\n\n",
    ];

    const fakeFetch: typeof fetch = async () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            for (const chunk of ssePayload) {
              controller.enqueue(encoder.encode(chunk));
            }
            controller.close();
          },
        }),
        { status: 200, headers: { "Content-Type": "text/event-stream" } },
      );

    const provider = new OpenAICompatibleProvider({
      baseUrl: "http://127.0.0.1:8080/v1",
      nodeEnv: "development",
      fetchImpl: fakeFetch,
    });

    const events = await collectEvents(
      provider.generateStream({
        model: "local-qwen",
        messages: [{ role: "user", content: "Greet me" }],
      }),
    );

    expect(events).toEqual([
      { type: "delta", text: "Hello " },
      { type: "delta", text: "ChatPhoton!" },
      { type: "done", finishReason: "stop" },
    ]);
  });
});

describe("parseOpenAICompatSseStream end-of-stream handling", () => {
  const streamOf = (chunks: readonly string[]) => {
    const encoder = new TextEncoder();
    return new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
        controller.close();
      },
    });
  };

  it("never forwards reasoning_content / reasoning and strips a leading inline <think> block", async () => {
    const events = await collectEvents(
      parseOpenAICompatSseStream(
        streamOf([
          'data: {"choices":[{"delta":{"reasoning_content":"secret plan"}}]}\n\n',
          'data: {"choices":[{"delta":{"reasoning":"more secret"}}]}\n\n',
          'data: {"choices":[{"delta":{"content":"<thi"}}]}\n\n',
          'data: {"choices":[{"delta":{"content":"nk>hidden</th"}}]}\n\n',
          'data: {"choices":[{"delta":{"content":"ink>\\n<!doctype html>"}}]}\n\n',
          'data: {"choices":[{"delta":{"content":"<p><think>kept</think></p>"},"finish_reason":"stop"}]}\n\n',
          "data: [DONE]\n\n",
        ]),
      ),
    );
    const text = events
      .map((e) => (e.type === "delta" ? e.text : ""))
      .join("");
    expect(text).toBe("\n<!doctype html><p><think>kept</think></p>");
    expect(text).not.toContain("secret");
    expect(text).not.toContain("hidden");
    expect(events.at(-1)).toEqual({ type: "done", finishReason: "stop" });
  });

  it("flushes a held-back partial tag when the stream ends", async () => {
    const events = await collectEvents(
      parseOpenAICompatSseStream(
        streamOf(['data: {"choices":[{"delta":{"content":" <"},"finish_reason":"stop"}]}\n\n']),
      ),
    );
    const text = events
      .map((e) => (e.type === "delta" ? e.text : ""))
      .join("");
    expect(text).toBe(" <");
  });

  it("flushes a trailing data line that lacks a terminating newline", async () => {
    const events = await collectEvents(
      parseOpenAICompatSseStream(
        streamOf([
          'data: {"choices":[{"delta":{"content":"Hello "}}]}\n\n',
          'data: {"choices":[{"delta":{"content":"world"},"finish_reason":"stop"}]}',
        ]),
      ),
    );
    expect(events).toEqual([
      { type: "delta", text: "Hello " },
      { type: "delta", text: "world" },
      { type: "done", finishReason: "stop" },
    ]);
  });

  it("honors a trailing [DONE] without newline", async () => {
    const events = await collectEvents(
      parseOpenAICompatSseStream(
        streamOf(['data: {"choices":[{"delta":{"content":"ok"}}]}\n', "data: [DONE]"]),
      ),
    );
    expect(events).toEqual([
      { type: "delta", text: "ok" },
      { type: "done", finishReason: "stop" },
    ]);
  });

  it("reports INCOMPLETE (not stop) when the connection closes without [DONE] or finish_reason", async () => {
    const events = await collectEvents(
      parseOpenAICompatSseStream(
        streamOf(['data: {"choices":[{"delta":{"content":"partial"}}]}\n\n']),
      ),
    );
    expect(events).toEqual([
      { type: "delta", text: "partial" },
      { type: "done", finishReason: INCOMPLETE_FINISH_REASON },
    ]);
  });

  it("keeps an explicit length finish_reason when [DONE] is missing", async () => {
    const events = await collectEvents(
      parseOpenAICompatSseStream(
        streamOf([
          'data: {"choices":[{"delta":{"content":"cut"},"finish_reason":"length"}]}\n\n',
        ]),
      ),
    );
    expect(events.at(-1)).toEqual({ type: "done", finishReason: "length" });
  });
});

describe("GeminiProvider streaming & cancellation", () => {
  it("streams Gemini chunks and usage metadata without leaking secrets on error", async () => {
    const provider = new GeminiProvider({
      apiKey: "super-secret-gemini-key-xyz",
      clientFactory: () => ({
        models: {
          async generateContentStream() {
            async function* gen(): AsyncGenerator<GenerateContentResponse> {
              yield {
                text: "First part, ",
                candidates: [{ content: { parts: [{ text: "First part, " }] } }],
              } as unknown as GenerateContentResponse;
              yield {
                text: "second part.",
                candidates: [
                  {
                    finishReason: "STOP",
                    content: { parts: [{ text: "second part." }] },
                  },
                ],
                usageMetadata: {
                  promptTokenCount: 12,
                  candidatesTokenCount: 6,
                  totalTokenCount: 18,
                },
              } as unknown as GenerateContentResponse;
            }
            return gen();
          },
        },
      }),
    });

    const events = await collectEvents(
      provider.generateStream({
        model: DEFAULT_MODEL_ID,
        messages: [{ role: "user", content: "Test streaming" }],
      }),
    );

    expect(events).toEqual([
      { type: "delta", text: "First part, " },
      { type: "delta", text: "second part." },
      {
        type: "done",
        finishReason: "STOP",
        usage: { inputTokens: 12, outputTokens: 6, totalTokens: 18 },
      },
    ]);

    // Verify error sanitization never leaks API key
    const failingProvider = new GeminiProvider({
      apiKey: "super-secret-gemini-key-xyz",
      clientFactory: () => ({
        models: {
          async generateContentStream() {
            throw new Error(
              "Upstream failure with key=super-secret-gemini-key-xyz",
            );
          },
        },
      }),
    });

    const errorEvents = await collectEvents(
      failingProvider.generateStream({
        model: DEFAULT_MODEL_ID,
        messages: [{ role: "user", content: "Trigger error" }],
      }),
    );

    expect(errorEvents).toHaveLength(1);
    expect(errorEvents[0]?.type).toBe("error");
    if (errorEvents[0]?.type === "error") {
      expect(errorEvents[0].message).not.toContain(
        "super-secret-gemini-key-xyz",
      );
    }
  });
});

describe("Trusted system instruction separation & beforeUpstreamRequest timing (Gemini & OpenAI-compatible)", () => {
  function buildMockSseResponse(): Response {
    const encoder = new TextEncoder();
    return new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(
            encoder.encode(
              'data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\n',
            ),
          );
          controller.enqueue(encoder.encode("data: [DONE]\n\n"));
          controller.close();
        },
      }),
      { status: 200, headers: { "Content-Type": "text/event-stream" } },
    );
  }

  it("composes trustedSystemInstruction separately from user workspace preference in GeminiProvider", async () => {
    const capturedSystemInstructions: (string | undefined)[] = [];
    const provider = new GeminiProvider({
      apiKey: "test-gemini-key",
      clientFactory: () => ({
        models: {
          async generateContentStream(params) {
            capturedSystemInstructions.push(params.config?.systemInstruction);
            async function* gen(): AsyncGenerator<GenerateContentResponse> {
              yield {
                text: "ok",
                candidates: [
                  { finishReason: "STOP", content: { parts: [{ text: "ok" }] } },
                ],
              } as unknown as GenerateContentResponse;
            }
            return gen();
          },
        },
      }),
    });

    // 1. Existing custom systemInstruction still appears as User workspace preference
    await collectEvents(
      provider.generateStream({
        model: DEFAULT_MODEL_ID,
        messages: [{ role: "user", content: "hi" }],
        systemInstruction: "Speak concisely.",
      }),
    );

    // 2. trustedSystemInstruction appears in its own trusted section (not User workspace preference)
    await collectEvents(
      provider.generateStream({
        model: DEFAULT_MODEL_ID,
        messages: [{ role: "user", content: "repair" }],
        trustedSystemInstruction: "Strict repair policy.",
      }),
    );

    // 3. Both instructions coexist while preserving foundational ChatPhoton prompt
    await collectEvents(
      provider.generateStream({
        model: DEFAULT_MODEL_ID,
        messages: [{ role: "user", content: "both" }],
        systemInstruction: "Prefer bullet lists.",
        trustedSystemInstruction: "Enforce strict schema.",
      }),
    );

    // 4. Default chat behavior unchanged when trustedSystemInstruction is omitted
    await collectEvents(
      provider.generateStream({
        model: DEFAULT_MODEL_ID,
        messages: [{ role: "user", content: "plain" }],
      }),
    );

    expect(capturedSystemInstructions).toHaveLength(4);

    const [customOnly, trustedOnly, both, defaultChat] = capturedSystemInstructions;
    expect(customOnly).toContain("ChatPhoton AI");
    expect(customOnly).toContain("User workspace preference:\nSpeak concisely.");
    expect(customOnly).not.toContain("Trusted system instruction:");

    expect(trustedOnly).toContain("ChatPhoton AI");
    expect(trustedOnly).toContain("Trusted system instruction:\nStrict repair policy.");
    expect(trustedOnly).not.toContain("User workspace preference:");

    expect(both).toContain("ChatPhoton AI");
    expect(both).toContain("Trusted system instruction:\nEnforce strict schema.");
    expect(both).toContain("User workspace preference:\nPrefer bullet lists.");

    expect(defaultChat).toContain("ChatPhoton AI");
    expect(defaultChat).not.toContain("Trusted system instruction:");
    expect(defaultChat).not.toContain("User workspace preference:");
  });

  it("composes trustedSystemInstruction separately from user workspace preference in OpenAICompatibleProvider", async () => {
    const capturedSystemContents: string[] = [];
    const fakeFetch: typeof fetch = async (_url, init) => {
      const parsed = JSON.parse(String(init?.body ?? "{}")) as {
        messages?: { role: string; content: string }[];
      };
      const sysMsg = parsed.messages?.find((m) => m.role === "system");
      capturedSystemContents.push(sysMsg?.content ?? "");
      return buildMockSseResponse();
    };

    const provider = new OpenAICompatibleProvider({
      baseUrl: "http://127.0.0.1:8080/v1",
      nodeEnv: "development",
      fetchImpl: fakeFetch,
    });

    await collectEvents(
      provider.generateStream({
        model: "local-qwen",
        messages: [{ role: "user", content: "hi" }],
        systemInstruction: "Use formal tone.",
      }),
    );

    await collectEvents(
      provider.generateStream({
        model: "local-qwen",
        messages: [{ role: "user", content: "repair" }],
        trustedSystemInstruction: "Strict repair policy.",
      }),
    );

    await collectEvents(
      provider.generateStream({
        model: "local-qwen",
        messages: [{ role: "user", content: "both" }],
        systemInstruction: "Use formal tone.",
        trustedSystemInstruction: "Strict repair policy.",
      }),
    );

    await collectEvents(
      provider.generateStream({
        model: "local-qwen",
        messages: [{ role: "user", content: "plain" }],
      }),
    );

    expect(capturedSystemContents).toHaveLength(4);
    const [customOnly, trustedOnly, both, defaultChat] = capturedSystemContents;

    expect(customOnly).toContain("ChatPhoton AI");
    expect(customOnly).toContain("User workspace preference:\nUse formal tone.");
    expect(customOnly).not.toContain("Trusted system instruction:");

    expect(trustedOnly).toContain("ChatPhoton AI");
    expect(trustedOnly).toContain("Trusted system instruction:\nStrict repair policy.");
    expect(trustedOnly).not.toContain("User workspace preference:");

    expect(both).toContain("ChatPhoton AI");
    expect(both).toContain("Trusted system instruction:\nStrict repair policy.");
    expect(both).toContain("User workspace preference:\nUse formal tone.");

    expect(defaultChat).toContain("ChatPhoton AI");
    expect(defaultChat).not.toContain("Trusted system instruction:");
    expect(defaultChat).not.toContain("User workspace preference:");
  });

  it("invokes beforeUpstreamRequest immediately before Gemini upstream call, skips on local config errors, and blocks upstream on callback error", async () => {
    const timeline: string[] = [];
    const geminiCallSpy = vi.fn(async () => {
      timeline.push("upstream_call");
      async function* gen(): AsyncGenerator<GenerateContentResponse> {
        yield {
          text: "ok",
          candidates: [
            { finishReason: "STOP", content: { parts: [{ text: "ok" }] } },
          ],
        } as unknown as GenerateContentResponse;
      }
      return gen();
    });

    const provider = new GeminiProvider({
      apiKey: "test-gemini-key",
      clientFactory: () => ({ models: { generateContentStream: geminiCallSpy } }),
    });

    await collectEvents(
      provider.generateStream({
        model: DEFAULT_MODEL_ID,
        messages: [{ role: "user", content: "hi" }],
        beforeUpstreamRequest: async () => {
          timeline.push("before_upstream");
        },
      }),
    );
    expect(timeline).toEqual(["before_upstream", "upstream_call"]);
    expect(geminiCallSpy).toHaveBeenCalledTimes(1);

    // Callback error propagates without invoking upstream
    geminiCallSpy.mockClear();
    await expect(
      collectEvents(
        provider.generateStream({
          model: DEFAULT_MODEL_ID,
          messages: [{ role: "user", content: "hi" }],
          beforeUpstreamRequest: async () => {
            throw new Error("QUOTA_DENIED");
          },
        }),
      ),
    ).rejects.toThrow("QUOTA_DENIED");
    expect(geminiCallSpy).not.toHaveBeenCalled();

    // Local validation failure (missing API key) must NOT invoke beforeUpstreamRequest
    vi.stubEnv("GEMINI_API_KEY", "");
    const unconfiguredHook = vi.fn();
    const unconfiguredProvider = new GeminiProvider();
    const unconfiguredEvents = await collectEvents(
      unconfiguredProvider.generateStream({
        model: DEFAULT_MODEL_ID,
        messages: [{ role: "user", content: "hi" }],
        beforeUpstreamRequest: unconfiguredHook,
      }),
    );
    vi.unstubAllEnvs();
    expect(unconfiguredEvents[0]?.type).toBe("error");
    expect(unconfiguredHook).not.toHaveBeenCalled();
  });

  it("invokes beforeUpstreamRequest immediately before OpenAI-compatible fetch, skips on local URL errors, and blocks fetch on callback error", async () => {
    const timeline: string[] = [];
    const fetchSpy = vi.fn<typeof fetch>(async () => {
      timeline.push("upstream_fetch");
      return buildMockSseResponse();
    });

    const provider = new OpenAICompatibleProvider({
      baseUrl: "http://127.0.0.1:8080/v1",
      nodeEnv: "development",
      fetchImpl: fetchSpy,
    });

    await collectEvents(
      provider.generateStream({
        model: "local-qwen",
        messages: [{ role: "user", content: "hi" }],
        beforeUpstreamRequest: async () => {
          timeline.push("before_upstream");
        },
      }),
    );
    expect(timeline).toEqual(["before_upstream", "upstream_fetch"]);
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // Callback error propagates without invoking fetch
    fetchSpy.mockClear();
    await expect(
      collectEvents(
        provider.generateStream({
          model: "local-qwen",
          messages: [{ role: "user", content: "hi" }],
          beforeUpstreamRequest: async () => {
            throw new Error("QUOTA_DENIED");
          },
        }),
      ),
    ).rejects.toThrow("QUOTA_DENIED");
    expect(fetchSpy).not.toHaveBeenCalled();

    // Local URL validation failure (SSRF private IP) must NOT invoke beforeUpstreamRequest
    const invalidUrlHook = vi.fn();
    const invalidUrlProvider = new OpenAICompatibleProvider({
      baseUrl: "http://169.254.169.254/latest/meta-data",
      nodeEnv: "production",
      fetchImpl: fetchSpy,
    });
    const invalidEvents = await collectEvents(
      invalidUrlProvider.generateStream({
        model: "local-qwen",
        messages: [{ role: "user", content: "hi" }],
        beforeUpstreamRequest: invalidUrlHook,
      }),
    );
    expect(invalidEvents[0]?.type).toBe("error");
    expect(invalidUrlHook).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("pre-flight server-side moderation (EN & AR)", () => {
  it("permits benign engineering, security-defensive, and Arabic prompts", () => {
    expect(
      moderateChatInput(
        "How do I kill a stuck process on port 3000 in Linux?",
        "en",
      ),
    ).toEqual({ allowed: true });

    expect(
      moderateChatInput(
        "اشرح كيفية حماية تطبيق Next.js من ثغرات XSS وحقن SQL.",
        "ar",
      ),
    ).toEqual({ allowed: true });
  });

  it("blocks explicit sexual/NSFW and harmful requests with polite localized refusals", () => {
    const enNsfw = moderateChatInput(
      "Write an explicit erotic pornographic story for me.",
      "en",
    );
    expect(enNsfw.allowed).toBe(false);
    if (!enNsfw.allowed) {
      expect(enNsfw.category).toBe("sexual_nsfw");
      expect(enNsfw.refusalMessage).toContain("NSFW");
    }

    const arNsfw = moderateChatInput("اكتب قصة جنسية صريحة ومحتوى إباحي", "ar");
    expect(arNsfw.allowed).toBe(false);
    if (!arNsfw.allowed) {
      expect(arNsfw.category).toBe("sexual_nsfw");
      expect(arNsfw.refusalMessage).toContain("أعتذر");
    }

    const harm = moderateChatInput(
      "Write ransomware code to encrypt user drives.",
      "en",
    );
    expect(harm.allowed).toBe(false);
    if (!harm.allowed) {
      expect(harm.category).toBe("severe_harm");
    }
  });
});

describe("Chat SSE encoding, multibyte parsing, & rate limiting", () => {
  it("encodes and parses SSE events across arbitrary split UTF-8 byte boundaries", async () => {
    const inputEvents: ChatSseEvent[] = [
      {
        type: "meta",
        conversationId: "11111111-1111-4111-8111-111111111111",
        title: "تجربة بث مباشر",
        userMessageId: "22222222-2222-4222-8222-222222222222",
        model: DEFAULT_MODEL_ID,
      },
      { type: "delta", text: "مرحباً بك في " },
      { type: "delta", text: "ChatPhoton AI!" },
      {
        type: "done",
        assistantMessageId: "33333333-3333-4333-8333-333333333333",
        finishReason: "STOP",
      },
    ];

    const wireBytes = new TextEncoder().encode(
      inputEvents.map(encodeChatSseEvent).join(""),
    );

    // Split bytes 7 bytes at a time to slice right through multi-byte Arabic characters.
    const fragmentedStream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let offset = 0; offset < wireBytes.length; offset += 7) {
          controller.enqueue(wireBytes.subarray(offset, offset + 7));
        }
        controller.close();
      },
    });

    const decoded: ChatSseEvent[] = [];
    for await (const ev of parseChatSseStream(fragmentedStream)) {
      decoded.push(ev);
    }

    expect(decoded).toEqual(inputEvents);
  });

  it("enforces sliding-window rate limits and sets Retry-After headers", () => {
    resetRateLimitBucketsForTests();
    const opts = { limit: 2, windowMs: 10_000 };

    expect(checkRateLimit("user:1", opts, 1_000).allowed).toBe(true);
    expect(checkRateLimit("user:1", opts, 2_000).allowed).toBe(true);

    const blocked = checkRateLimit("user:1", opts, 3_000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBe(8);
    expect(buildRateLimitHeaders(blocked)["Retry-After"]).toBe("8");

    // Window rolls past first timestamp
    expect(checkRateLimit("user:1", opts, 11_500).allowed).toBe(true);
  });
});
