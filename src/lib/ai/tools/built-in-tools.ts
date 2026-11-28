import "server-only";

import { createHash } from "node:crypto";
import { Type } from "@google/genai";
import { z } from "zod";

import { evaluateMathExpression } from "@/lib/ai/tools/math-engine";
import type { ServerFunctionTool } from "@/lib/ai/tools/types";
import { fetchSafePublicUrl } from "@/lib/ai/tools/url-reader";

const calculatorArgsSchema = z
  .object({
    expression: z.string().min(1).max(1_000),
  })
  .strict();

export const calculatorTool: ServerFunctionTool<
  z.infer<typeof calculatorArgsSchema>
> = {
  id: "calculator",
  functionName: "evaluate_math",
  declaration: {
    name: "evaluate_math",
    description:
      "Evaluates an exact mathematical or scientific expression deterministically. Supports +, -, *, /, %, ^, parentheses, constants (pi, e, tau), and functions (sqrt, cbrt, abs, round, floor, ceil, sin, cos, tan, asin, acos, atan, ln, log, log2, exp, pow, min, max, hypot). Use whenever exact arithmetic, percentages, financial math, or scientific formulas are needed.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        expression: {
          type: Type.STRING,
          description:
            "Mathematical expression to evaluate, e.g. '(1450 * 1.15) / 12' or 'sqrt(2) * pi'.",
        },
      },
      required: ["expression"],
    },
  },
  argsSchema: calculatorArgsSchema,
  async execute(args) {
    const res = evaluateMathExpression(args.expression);
    if (!res.ok) {
      return {
        ok: false,
        output: { error: res.error, expression: args.expression },
        summary: res.error,
      };
    }
    return {
      ok: true,
      output: {
        expression: args.expression,
        result: res.result,
        formatted: res.formatted,
      },
      summary: `${args.expression} = ${res.formatted}`,
    };
  },
};

const datetimeArgsSchema = z
  .object({
    timezone: z.string().max(80).optional(),
    compareIsoDate: z.string().max(64).optional(),
  })
  .strict();

export const datetimeTool: ServerFunctionTool<
  z.infer<typeof datetimeArgsSchema>
> = {
  id: "datetime",
  functionName: "get_current_datetime",
  declaration: {
    name: "get_current_datetime",
    description:
      "Returns the authoritative current UTC timestamp, Unix epoch seconds, and formatted local date/time in any IANA timezone (e.g. 'UTC', 'Asia/Riyadh', 'America/New_York', 'Europe/London'), plus optional day/hour delta against an ISO date.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        timezone: {
          type: Type.STRING,
          description:
            "Optional IANA timezone identifier such as 'UTC', 'Asia/Riyadh', 'Asia/Dubai', or 'America/New_York'. Defaults to 'UTC'.",
        },
        compareIsoDate: {
          type: Type.STRING,
          description:
            "Optional ISO-8601 date/timestamp to compute elapsed/remaining days relative to now.",
        },
      },
    },
  },
  argsSchema: datetimeArgsSchema,
  async execute(args) {
    const now = new Date();
    const tz = args.timezone?.trim() || "UTC";

    let formattedInZone: string;
    let resolvedTimezone = tz;
    try {
      formattedInZone = new Intl.DateTimeFormat("en-US", {
        timeZone: tz,
        dateStyle: "full",
        timeStyle: "long",
      }).format(now);
    } catch {
      resolvedTimezone = "UTC";
      formattedInZone = new Intl.DateTimeFormat("en-US", {
        timeZone: "UTC",
        dateStyle: "full",
        timeStyle: "long",
      }).format(now);
    }

    let deltaDays: number | undefined;
    if (args.compareIsoDate) {
      const parsedTarget = Date.parse(args.compareIsoDate);
      if (!Number.isNaN(parsedTarget)) {
        deltaDays = Number(
          ((parsedTarget - now.getTime()) / (1000 * 60 * 60 * 24)).toFixed(2),
        );
      }
    }

    return {
      ok: true,
      output: {
        isoUtc: now.toISOString(),
        unixSeconds: Math.floor(now.getTime() / 1000),
        timezone: resolvedTimezone,
        formatted: formattedInZone,
        ...(deltaDays !== undefined ? { daysUntilCompareDate: deltaDays } : {}),
      },
      summary: `${formattedInZone} (${resolvedTimezone})`,
    };
  },
};

const urlReaderArgsSchema = z
  .object({
    url: z.string().min(8).max(2048),
  })
  .strict();

export const urlReaderTool: ServerFunctionTool<
  z.infer<typeof urlReaderArgsSchema>
> = {
  id: "url_reader",
  functionName: "read_public_url",
  declaration: {
    name: "read_public_url",
    description:
      "Fetches and extracts readable text content from a public https:// URL provided by the user or needed for documentation verification. Enforces strict SSRF protection (blocks private/loopback IPs and non-HTTPS schemes).",
    parameters: {
      type: Type.OBJECT,
      properties: {
        url: {
          type: Type.STRING,
          description: "Full public https:// URL to read.",
        },
      },
      required: ["url"],
    },
  },
  argsSchema: urlReaderArgsSchema,
  async execute(args, context) {
    const fetched = await fetchSafePublicUrl(args.url, {
      signal: context.signal,
    });
    if (!fetched.ok) {
      return {
        ok: false,
        output: { error: fetched.error, url: args.url },
        summary: fetched.error,
      };
    }

    return {
      ok: true,
      output: {
        url: fetched.url,
        title: fetched.title,
        contentType: fetched.contentType,
        truncated: fetched.truncated,
        content: fetched.content,
      },
      summary: `${fetched.title} (${fetched.domain})`,
      citation: {
        title: fetched.title,
        url: fetched.url,
        domain: fetched.domain,
      },
    };
  },
};

const structuredAnalyzerArgsSchema = z
  .object({
    content: z.string().min(1).max(120_000),
    parseAsJson: z.boolean().optional(),
  })
  .strict();

export const structuredAnalyzerTool: ServerFunctionTool<
  z.infer<typeof structuredAnalyzerArgsSchema>
> = {
  id: "structured_analyzer",
  functionName: "inspect_structured_data",
  declaration: {
    name: "inspect_structured_data",
    description:
      "Computes exact UTF-8 byte length, character count, word count, line count, SHA-256 hash, and optional JSON syntax/structure validation on a text, payload, or code snippet.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        content: {
          type: Type.STRING,
          description: "Text, JSON payload, or code snippet to inspect.",
        },
        parseAsJson: {
          type: Type.BOOLEAN,
          description: "Set true to validate JSON syntax and inspect top-level keys/shape.",
        },
      },
      required: ["content"],
    },
  },
  argsSchema: structuredAnalyzerArgsSchema,
  async execute(args) {
    const utf8Bytes = Buffer.byteLength(args.content, "utf8");
    const charCount = Array.from(args.content).length;
    const lineCount = args.content.split(/\r?\n/).length;
    const wordCount = args.content.trim()
      ? args.content.trim().split(/\s+/).length
      : 0;
    const sha256 = createHash("sha256").update(args.content, "utf8").digest("hex");

    let jsonReport: Record<string, unknown> | undefined;
    if (args.parseAsJson) {
      try {
        const parsed: unknown = JSON.parse(args.content);
        const rootType = Array.isArray(parsed)
          ? "array"
          : parsed === null
            ? "null"
            : typeof parsed;
        jsonReport = {
          validJson: true,
          rootType,
          ...(Array.isArray(parsed) ? { itemCount: parsed.length } : {}),
          ...(parsed && typeof parsed === "object" && !Array.isArray(parsed)
            ? { topLevelKeys: Object.keys(parsed).slice(0, 50) }
            : {}),
        };
      } catch (err) {
        jsonReport = {
          validJson: false,
          parseError: err instanceof Error ? err.message : "Invalid JSON",
        };
      }
    }

    const summaryParts = [
      `${charCount} chars`,
      `${wordCount} words`,
      `${utf8Bytes} B`,
    ];
    if (jsonReport) {
      summaryParts.push(jsonReport.validJson ? "valid JSON" : "invalid JSON");
    }

    return {
      ok: true,
      output: {
        characters: charCount,
        words: wordCount,
        lines: lineCount,
        utf8Bytes,
        sha256,
        ...(jsonReport ? { json: jsonReport } : {}),
      },
      summary: summaryParts.join(" · "),
    };
  },
};

export const BUILT_IN_FUNCTION_TOOLS: readonly ServerFunctionTool<never>[] = [
  urlReaderTool as unknown as ServerFunctionTool<never>,
  calculatorTool as unknown as ServerFunctionTool<never>,
  datetimeTool as unknown as ServerFunctionTool<never>,
  structuredAnalyzerTool as unknown as ServerFunctionTool<never>,
];
