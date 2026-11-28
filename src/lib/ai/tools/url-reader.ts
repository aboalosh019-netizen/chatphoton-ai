import "server-only";

import { lookup } from "node:dns/promises";

const MAX_RESPONSE_BYTES = 512 * 1024; // 512 KB cap
const MAX_EXTRACTED_CHARS = 16_000;
const MAX_REDIRECTS = 3;
const FETCH_TIMEOUT_MS = 8_000;

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "0.0.0.0",
  "127.0.0.1",
  "::1",
  "::",
  "metadata",
  "metadata.google.internal",
  "instance-data",
]);

function stripBrackets(hostname: string): string {
  return hostname.startsWith("[") && hostname.endsWith("]")
    ? hostname.slice(1, -1).toLowerCase()
    : hostname.toLowerCase();
}

export function isBlockedIpAddress(ip: string): boolean {
  const clean = stripBrackets(ip.trim());

  // IPv4 check
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(clean);
  if (v4) {
    const octets = [Number(v4[1]), Number(v4[2]), Number(v4[3]), Number(v4[4])];
    if (octets.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return true;
    const [a, b, c] = octets as [number, number, number, number];
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 192 && b === 0 && (c === 0 || c === 2)) ||
      (a === 198 && (b === 18 || b === 19)) ||
      (a === 198 && b === 51 && c === 100) ||
      (a === 203 && b === 0 && c === 113) ||
      a >= 224
    ) {
      return true;
    }
    return false;
  }

  // IPv6 check
  if (clean.includes(":")) {
    if (
      clean === "::1" ||
      clean === "::" ||
      clean === "0:0:0:0:0:0:0:1" ||
      clean === "0:0:0:0:0:0:0:0" ||
      clean.startsWith("fc") ||
      clean.startsWith("fd") ||
      clean.startsWith("fe8") ||
      clean.startsWith("fe9") ||
      clean.startsWith("fea") ||
      clean.startsWith("feb") ||
      clean.startsWith("ff") ||
      clean.startsWith("2001:db8")
    ) {
      return true;
    }
    if (
      clean.startsWith("::ffff:") ||
      clean.startsWith("0:0:0:0:0:ffff:")
    ) {
      return true;
    }
  }

  return false;
}

export function validatePublicHttpsUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error("Invalid URL syntax.");
  }

  if (parsed.protocol !== "https:") {
    throw new Error("Only public https:// URLs can be fetched.");
  }

  if (parsed.username || parsed.password) {
    throw new Error("URLs containing embedded credentials are blocked.");
  }

  if (parsed.port && parsed.port !== "443") {
    throw new Error("Non-standard HTTPS ports are blocked for security.");
  }

  const host = stripBrackets(parsed.hostname);
  if (
    !host ||
    BLOCKED_HOSTNAMES.has(host) ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".arpa")
  ) {
    throw new Error("Target hostname is restricted.");
  }

  if (isBlockedIpAddress(host)) {
    throw new Error("Private, loopback, link-local, and metadata IPs are blocked.");
  }

  return parsed;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#(\d+);/g, (_, dec: string) => {
      const code = Number(dec);
      return Number.isFinite(code) && code > 31 && code < 0x10ffff
        ? String.fromCodePoint(code)
        : "";
    });
}

export function extractReadableHtmlContent(rawHtml: string): {
  readonly title: string;
  readonly text: string;
} {
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(rawHtml);
  const title = titleMatch
    ? decodeHtmlEntities(titleMatch[1]!.replace(/\s+/g, " ").trim()).slice(0, 180)
    : "";

  const cleaned = rawHtml
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg|iframe|canvas|template)[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<\/(p|div|section|article|header|footer|li|tr|h[1-6]|blockquote|pre)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ");

  const decoded = decodeHtmlEntities(cleaned)
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n\n")
    .trim();

  return { title, text: decoded };
}

export interface SafeUrlReadOptions {
  readonly signal?: AbortSignal;
  readonly fetchImpl?: typeof fetch;
  readonly dnsLookup?: (hostname: string) => Promise<readonly string[]>;
}

export interface SafeUrlReadResult {
  readonly ok: true;
  readonly url: string;
  readonly domain: string;
  readonly title: string;
  readonly contentType: string;
  readonly content: string;
  readonly truncated: boolean;
}

export interface SafeUrlReadFailure {
  readonly ok: false;
  readonly error: string;
}

async function defaultDnsLookup(hostname: string): Promise<readonly string[]> {
  const records = await lookup(hostname, { all: true, verbatim: true });
  return records.map((r) => r.address);
}

/**
 * Fetches a public HTTPS web page or JSON/text document with full SSRF & DNS
 * rebinding protection, manual redirect re-validation, and strict byte/time caps.
 */
export async function fetchSafePublicUrl(
  rawUrl: string,
  options?: SafeUrlReadOptions,
): Promise<SafeUrlReadResult | SafeUrlReadFailure> {
  const fetchFn = options?.fetchImpl ?? fetch;
  const resolveIps = options?.dnsLookup ?? defaultDnsLookup;

  let currentUrl: URL;
  try {
    currentUrl = validatePublicHttpsUrl(rawUrl);
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Invalid URL.",
    };
  }

  const timeoutSignal = AbortSignal.timeout(FETCH_TIMEOUT_MS);
  const combinedSignal = options?.signal
    ? AbortSignal.any([options.signal, timeoutSignal])
    : timeoutSignal;

  try {
    let response: Response | null = null;

    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      const hostname = stripBrackets(currentUrl.hostname);

      // Verify all resolved DNS records are strictly public IPs before connecting.
      if (!/^\d+\.\d+\.\d+\.\d+$/.test(hostname) && !hostname.includes(":")) {
        const resolvedIps = await resolveIps(hostname);
        if (resolvedIps.length === 0) {
          return { ok: false, error: "Could not resolve target hostname." };
        }
        for (const ip of resolvedIps) {
          if (isBlockedIpAddress(ip)) {
            return {
              ok: false,
              error: "Hostname resolved to a restricted private or loopback IP address.",
            };
          }
        }
      }

      const hopResponse = await fetchFn(currentUrl.toString(), {
        method: "GET",
        redirect: "manual",
        signal: combinedSignal,
        headers: {
          Accept: "text/html,text/plain,text/markdown,application/json;q=0.9,*/*;q=0.1",
          "User-Agent": "ChatPhotonAI-UrlReader/1.0 (+https://chatphoton.ai)",
        },
      });

      if (
        hopResponse.status >= 300 &&
        hopResponse.status < 400 &&
        hopResponse.headers.get("location")
      ) {
        if (hop === MAX_REDIRECTS) {
          return { ok: false, error: "Too many URL redirects." };
        }
        const location = hopResponse.headers.get("location")!;
        const nextCandidate = new URL(location, currentUrl).toString();
        currentUrl = validatePublicHttpsUrl(nextCandidate);
        continue;
      }

      response = hopResponse;
      break;
    }

    if (!response) {
      return { ok: false, error: "Failed to receive response from URL." };
    }

    if (!response.ok) {
      return {
        ok: false,
        error: `Target URL returned HTTP ${response.status}.`,
      };
    }

    const contentType =
      (response.headers.get("content-type") ?? "text/plain")
        .toLowerCase()
        .split(";")[0]
        ?.trim() ?? "text/plain";

    const allowedContentType =
      contentType.startsWith("text/") ||
      contentType === "application/json" ||
      contentType === "application/xml" ||
      contentType === "application/xhtml+xml";

    if (!allowedContentType) {
      return {
        ok: false,
        error: `Unsupported content-type "${contentType}". Only HTML, text, Markdown, XML, and JSON pages are readable.`,
      };
    }

    if (!response.body) {
      return { ok: false, error: "Response body was empty." };
    }

    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    let byteTruncated = false;

    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value) {
          if (totalBytes + value.byteLength > MAX_RESPONSE_BYTES) {
            const remaining = MAX_RESPONSE_BYTES - totalBytes;
            if (remaining > 0) {
              chunks.push(value.subarray(0, remaining));
            }
            byteTruncated = true;
            await reader.cancel().catch(() => undefined);
            break;
          }
          chunks.push(value);
          totalBytes += value.byteLength;
        }
      }
    } finally {
      reader.releaseLock();
    }

    const merged = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }

    const rawText = new TextDecoder("utf-8", { fatal: false }).decode(merged);
    const domain = stripBrackets(currentUrl.hostname);

    if (contentType === "text/html" || contentType === "application/xhtml+xml") {
      const extracted = extractReadableHtmlContent(rawText);
      const truncated = byteTruncated || extracted.text.length > MAX_EXTRACTED_CHARS;
      return {
        ok: true,
        url: currentUrl.toString(),
        domain,
        title: extracted.title || domain,
        contentType,
        content: extracted.text.slice(0, MAX_EXTRACTED_CHARS),
        truncated,
      };
    }

    const truncated = byteTruncated || rawText.length > MAX_EXTRACTED_CHARS;
    return {
      ok: true,
      url: currentUrl.toString(),
      domain,
      title: domain,
      contentType,
      content: rawText.slice(0, MAX_EXTRACTED_CHARS),
      truncated,
    };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? err.name === "TimeoutError"
            ? "Timed out while reading target URL."
            : err.message
          : "Failed to fetch URL.",
    };
  }
}
