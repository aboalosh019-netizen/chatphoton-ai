import type { Content, GenerateContentResponse, Tool } from "@google/genai";
import { describe, expect, it } from "vitest";

import { DEFAULT_MODEL_ID } from "@/config/models";
import { GeminiProvider } from "@/lib/ai/gemini-provider";
import { evaluateMathExpression } from "@/lib/ai/tools/math-engine";
import {
  executeRegisteredToolCall,
  resolveToolSet,
} from "@/lib/ai/tools/registry";
import {
  fetchSafePublicUrl,
  validatePublicHttpsUrl,
} from "@/lib/ai/tools/url-reader";
import type { StreamEvent } from "@/lib/ai/types";
import { chatRequestSchema } from "@/lib/validation/chat";

async function collectStream(
  iterable: AsyncIterable<StreamEvent>,
): Promise<StreamEvent[]> {
  const events: StreamEvent[] = [];
  for await (const ev of iterable) {
    events.push(ev);
  }
  return events;
}

describe("Precision Math Engine (zero-eval parser)", () => {
  it("evaluates arithmetic, right-associative exponents, constants, and functions", () => {
    expect(evaluateMathExpression("(1450 * 1.15) / 5")).toEqual({
      ok: true,
      result: 333.5,
      formatted: "333.5",
    });

    // Right-associative power: 2 ^ 3 ^ 2 = 2 ^ 9 = 512
    expect(evaluateMathExpression("2 ^ 3 ^ 2")).toEqual({
      ok: true,
      result: 512,
      formatted: "512",
    });

    // Floating point normalization: 0.1 + 0.2 === 0.3
    expect(evaluateMathExpression("0.1 + 0.2")).toEqual({
      ok: true,
      result: 0.3,
      formatted: "0.3",
    });

    const trig = evaluateMathExpression("round(sin(pi / 2) * sqrt(144), 2)");
    expect(trig).toEqual({
      ok: true,
      result: 12,
      formatted: "12",
    });
  });

  it("rejects division by zero and malformed expressions safely", () => {
    const divZero = evaluateMathExpression("42 / (5 - 5)");
    expect(divZero.ok).toBe(false);

    const unknownIdent = evaluateMathExpression("process.exit(1)");
    expect(unknownIdent.ok).toBe(false);
  });
});

describe("SSRF-hardened URL Reader tool", () => {
  it("blocks non-HTTPS, credentials, custom ports, and private/metadata IPs", () => {
    expect(() => validatePublicHttpsUrl("http://example.com/docs")).toThrow();
    expect(() =>
      validatePublicHttpsUrl("https://user:pass@example.com/docs"),
    ).toThrow();
    expect(() => validatePublicHttpsUrl("https://example.com:8443/")).toThrow();
    expect(() =>
      validatePublicHttpsUrl("https://169.254.169.254/latest/meta-data"),
    ).toThrow();
    expect(() => validatePublicHttpsUrl("https://127.0.0.1/admin")).toThrow();
    expect(() => validatePublicHttpsUrl("https://[::1]/admin")).toThrow();
    expect(() =>
      validatePublicHttpsUrl("https://[::ffff:10.0.0.1]/internal"),
    ).toThrow();
  });

  it("blocks DNS rebinding to private IPs and extracts readable HTML on valid public hosts", async () => {
    const rebindAttempt = await fetchSafePublicUrl("https://evil.example.com", {
      dnsLookup: async () => ["192.168.1.25"],
      fetchImpl: async () => new Response("should never be called"),
    });
    expect(rebindAttempt.ok).toBe(false);
    if (!rebindAttempt.ok) {
      expect(rebindAttempt.error).toContain("restricted");
    }

    const redirectToInternal = await fetchSafePublicUrl(
      "https://docs.example.com/start",
      {
        dnsLookup: async () => ["93.184.216.34"],
        fetchImpl: async () =>
          new Response(null, {
            status: 302,
            headers: { Location: "http://127.0.0.1:8080/secret" },
          }),
      },
    );
    expect(redirectToInternal.ok).toBe(false);

    const htmlPayload = `
      <!doctype html>
      <html>
        <head>
          <title>ChatPhoton Architecture Docs</title>
          <script>window.steal = true;</script>
          <style>body { color: red; }</style>
        </head>
        <body>
          <h1>Row Level Security</h1>
          <p>All tenant queries enforce auth.uid() checks.</p>
        </body>
      </html>
    `;

    const cleanRead = await fetchSafePublicUrl(
      "https://docs.example.com/rls",
      {
        dnsLookup: async () => ["93.184.216.34"],
        fetchImpl: async () =>
          new Response(htmlPayload, {
            status: 200,
            headers: { "Content-Type": "text/html; charset=utf-8" },
          }),
      },
    );

    expect(cleanRead.ok).toBe(true);
    if (cleanRead.ok) {
      expect(cleanRead.title).toBe("ChatPhoton Architecture Docs");
      expect(cleanRead.content).toContain("Row Level Security");
      expect(cleanRead.content).not.toContain("window.steal");
    }
  });
});

describe("Modular Tool Registry & Gemini multi-step tool loop", () => {
  it("executes structured_analyzer and datetime deterministically and blocks disabled tools", async () => {
    const toolSet = resolveToolSet(["structured_analyzer", "datetime"]);

    const jsonRes = await executeRegisteredToolCall({
      toolSet,
      functionName: "inspect_structured_data",
      rawArgs: {
        content: '{"project":"ChatPhoton AI","phase":5}',
        parseAsJson: true,
      },
      context: { locale: "en" },
    });
    expect(jsonRes.ok).toBe(true);
    expect(jsonRes.output.utf8Bytes).toBe(37);
    expect(jsonRes.output.json).toEqual({
      validJson: true,
      rootType: "object",
      topLevelKeys: ["project", "phase"],
    });

    const disabledRes = await executeRegisteredToolCall({
      toolSet,
      functionName: "evaluate_math",
      rawArgs: { expression: "2 + 2" },
      context: { locale: "en" },
    });
    expect(disabledRes.ok).toBe(false);
  });

  it("runs multi-step Gemini function calling (preserving thoughtSignature) and emits citations", async () => {
    const capturedCalls: Array<{ contents: Content[]; tools?: Tool[] }> = [];
    let callCount = 0;

    const provider = new GeminiProvider({
      apiKey: "test-gemini-key",
      clientFactory: () => ({
        models: {
          async generateContentStream(params) {
            capturedCalls.push({
              contents: structuredClone(params.contents),
              tools: params.config?.tools,
            });
            callCount += 1;

            if (callCount === 1) {
              async function* roundOne(): AsyncGenerator<GenerateContentResponse> {
                yield {
                  candidates: [
                    {
                      content: {
                        role: "model",
                        parts: [
                          {
                            thought: true,
                            text: "Need exact calculation.",
                            thoughtSignature: "sig_abc_123",
                          },
                          {
                            functionCall: {
                              id: "fc_1",
                              name: "evaluate_math",
                              args: { expression: "256 * 1024" },
                            },
                          },
                        ],
                      },
                    },
                  ],
                } as unknown as GenerateContentResponse;
              }
              return roundOne();
            }

            async function* roundTwo(): AsyncGenerator<GenerateContentResponse> {
              yield {
                candidates: [
                  {
                    finishReason: "STOP",
                    groundingMetadata: {
                      webSearchQueries: ["256 kibibytes in bytes"],
                      groundingChunks: [
                        {
                          web: {
                            title: "Binary Prefixes Reference",
                            uri: "https://example.org/binary-prefixes",
                          },
                        },
                      ],
                    },
                    content: {
                      role: "model",
                      parts: [{ text: "The exact product is **262,144**." }],
                    },
                  },
                ],
              } as unknown as GenerateContentResponse;
            }
            return roundTwo();
          },
        },
      }),
    });

    const events = await collectStream(
      provider.generateStream({
        model: DEFAULT_MODEL_ID,
        messages: [{ role: "user", content: "Compute 256 * 1024" }],
        enabledTools: ["calculator", "web_search"],
      }),
    );

    // Round 2 must include the model's exact thoughtSignature part + our functionResponse part
    expect(capturedCalls).toHaveLength(2);
    const secondCallContents = capturedCalls[1]!.contents;
    expect(secondCallContents[1]?.role).toBe("model");
    expect(secondCallContents[1]?.parts?.[0]?.thoughtSignature).toBe(
      "sig_abc_123",
    );
    expect(secondCallContents[2]?.role).toBe("user");
    expect(secondCallContents[2]?.parts?.[0]?.functionResponse).toEqual({
      id: "fc_1",
      name: "evaluate_math",
      response: {
        expression: "256 * 1024",
        result: 262144,
        formatted: "262144",
      },
    });

    // Verify streamed events include tool_call, tool_result, delta, citations, and done
    expect(events.some((e) => e.type === "tool_call" && e.toolName === "calculator")).toBe(
      true,
    );
    expect(
      events.some(
        (e) =>
          e.type === "tool_result" &&
          e.toolName === "calculator" &&
          e.ok &&
          e.summary.includes("262144"),
      ),
    ).toBe(true);
    expect(
      events.some(
        (e) =>
          e.type === "citations" &&
          e.citations[0]?.url === "https://example.org/binary-prefixes",
      ),
    ).toBe(true);
    expect(
      events.some(
        (e) => e.type === "delta" && e.text.includes("262,144"),
      ),
    ).toBe(true);
  });

  it("validates enabledTools and storagePath in chatRequestSchema", () => {
    const valid = chatRequestSchema.safeParse({
      model: DEFAULT_MODEL_ID,
      enabledTools: ["web_search", "calculator"],
      messages: [
        {
          role: "user",
          content: "Analyze this diagram",
          attachments: [
            {
              id: "att-1",
              name: "diagram.png",
              mimeType: "image/png",
              sizeBytes: 4096,
              kind: "image",
              storagePath: "user-123/staged/att-1-diagram.png",
            },
          ],
        },
      ],
    });
    expect(valid.success).toBe(true);

    const invalidTool = chatRequestSchema.safeParse({
      model: DEFAULT_MODEL_ID,
      enabledTools: ["arbitrary_shell_exec"],
      messages: [{ role: "user", content: "Hi" }],
    });
    expect(invalidTool.success).toBe(false);
  });
});
