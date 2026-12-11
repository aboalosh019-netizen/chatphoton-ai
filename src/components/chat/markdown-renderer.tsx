"use client";

import { Check, Copy, Layout, ListOrdered, Type, WrapText } from "lucide-react";
import { useEffect, useMemo, useState, type ComponentPropsWithoutRef } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { toast } from "sonner";

import { useLocale } from "@/components/providers/locale-provider";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const SAFE_URL_PROTOCOLS = new Set(["http:", "https:", "mailto:"]);
const RELATIVE_HREF_VALIDATION_ORIGIN = "https://chatphoton.local";
const HREF_FORBIDDEN_CHAR_REGEX = /[\u0000-\u001F\u007F\uFFFD]/;

export function sanitizeHref(rawHref: string | undefined): string | undefined {
  if (!rawHref) return undefined;
  if (HREF_FORBIDDEN_CHAR_REGEX.test(rawHref) || rawHref.includes("\\")) {
    return undefined;
  }

  const trimmed = rawHref.trim();
  if (!trimmed) return undefined;

  if (trimmed.startsWith("#")) {
    try {
      const decodedFragment = decodeURIComponent(trimmed);
      if (
        HREF_FORBIDDEN_CHAR_REGEX.test(decodedFragment) ||
        decodedFragment.includes("\\")
      ) {
        return undefined;
      }
      return trimmed;
    } catch {
      return undefined;
    }
  }

  if (trimmed.startsWith("/")) {
    if (trimmed.startsWith("//")) {
      return undefined;
    }
    try {
      const decodedRelative = decodeURIComponent(trimmed);
      if (
        HREF_FORBIDDEN_CHAR_REGEX.test(decodedRelative) ||
        decodedRelative.includes("\\")
      ) {
        return undefined;
      }
      const parsedRelative = new URL(trimmed, RELATIVE_HREF_VALIDATION_ORIGIN);
      const decodedPathname = decodeURIComponent(parsedRelative.pathname);
      if (
        parsedRelative.origin !== RELATIVE_HREF_VALIDATION_ORIGIN ||
        parsedRelative.username !== "" ||
        parsedRelative.password !== "" ||
        !parsedRelative.pathname.startsWith("/") ||
        parsedRelative.pathname.startsWith("//") ||
        parsedRelative.pathname.includes("\\") ||
        !decodedPathname.startsWith("/") ||
        decodedPathname.startsWith("//") ||
        decodedPathname.includes("\\") ||
        HREF_FORBIDDEN_CHAR_REGEX.test(decodedPathname)
      ) {
        return undefined;
      }
      return trimmed;
    } catch {
      return undefined;
    }
  }

  try {
    const parsed = new URL(trimmed);
    if (!SAFE_URL_PROTOCOLS.has(parsed.protocol)) {
      return undefined;
    }
    const decodedPathname = decodeURIComponent(parsed.pathname);
    if (
      decodedPathname.includes("\\") ||
      HREF_FORBIDDEN_CHAR_REGEX.test(decodedPathname)
    ) {
      return undefined;
    }
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      if (!/^https?:\/\//i.test(trimmed) || !parsed.hostname) {
        return undefined;
      }
    } else if (parsed.protocol === "mailto:") {
      if (!parsed.pathname.trim()) {
        return undefined;
      }
    }
    return trimmed;
  } catch {
    return undefined;
  }
}

type TokenKind =
  | "plain"
  | "comment"
  | "string"
  | "keyword"
  | "number"
  | "type";

interface CodeToken {
  readonly kind: TokenKind;
  readonly text: string;
}

const KEYWORDS = new Set([
  "async",
  "await",
  "break",
  "case",
  "catch",
  "class",
  "const",
  "continue",
  "create",
  "default",
  "def",
  "delete",
  "do",
  "elif",
  "else",
  "enable",
  "enum",
  "except",
  "export",
  "extends",
  "false",
  "finally",
  "fn",
  "for",
  "from",
  "function",
  "if",
  "impl",
  "implements",
  "import",
  "in",
  "insert",
  "interface",
  "into",
  "is",
  "join",
  "let",
  "match",
  "new",
  "none",
  "not",
  "null",
  "on",
  "or",
  "order",
  "package",
  "policy",
  "primary",
  "private",
  "protected",
  "pub",
  "public",
  "readonly",
  "references",
  "return",
  "returns",
  "security",
  "select",
  "self",
  "set",
  "static",
  "struct",
  "switch",
  "table",
  "then",
  "throw",
  "true",
  "try",
  "type",
  "typeof",
  "undefined",
  "union",
  "unique",
  "update",
  "use",
  "using",
  "values",
  "var",
  "void",
  "where",
  "while",
  "with",
  "yield",
]);

const TOKEN_REGEX =
  /(\/\/[^\n]*|\/\*[\s\S]*?\*\/|--[^\n]*|#[^\n]*)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|\b(0x[0-9a-fA-F]+|\d+(?:\.\d+)?)\b|\b([A-Z][A-Za-z0-9_]*)\b|\b([a-zA-Z_][a-zA-Z0-9_]*)\b/g;

const MAX_HIGHLIGHT_CHARS = 24_000;

/**
 * Pure React token highlighter — produces typed token arrays rendered strictly
 * as React `<span>` nodes (never `dangerouslySetInnerHTML`, zero XSS surface).
 */
function tokenizeCode(code: string, language: string): CodeToken[] {
  if (!language || language === "text" || language === "plaintext" || code.length > MAX_HIGHLIGHT_CHARS) {
    return [{ kind: "plain", text: code }];
  }

  const tokens: CodeToken[] = [];
  let lastIndex = 0;

  TOKEN_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = TOKEN_REGEX.exec(code)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({
        kind: "plain",
        text: code.slice(lastIndex, match.index),
      });
    }

    const full = match[0];
    const [, comment, str, num, pascalIdent, ident] = match;

    if (comment !== undefined) {
      tokens.push({ kind: "comment", text: full });
    } else if (str !== undefined) {
      tokens.push({ kind: "string", text: full });
    } else if (num !== undefined) {
      tokens.push({ kind: "number", text: full });
    } else if (pascalIdent !== undefined) {
      if (KEYWORDS.has(pascalIdent.toLowerCase())) {
        tokens.push({ kind: "keyword", text: full });
      } else {
        tokens.push({ kind: "type", text: full });
      }
    } else if (ident !== undefined && KEYWORDS.has(ident.toLowerCase())) {
      tokens.push({ kind: "keyword", text: full });
    } else {
      tokens.push({ kind: "plain", text: full });
    }

    lastIndex = TOKEN_REGEX.lastIndex;
  }

  if (lastIndex < code.length) {
    tokens.push({ kind: "plain", text: code.slice(lastIndex) });
  }

  return tokens;
}

const TOKEN_CLASSES: Record<TokenKind, string> = {
  plain: "",
  comment: "text-muted-foreground italic",
  string: "text-emerald-600 dark:text-emerald-400",
  keyword: "text-primary font-medium",
  number: "text-amber-600 dark:text-amber-400",
  type: "text-accent-blue",
};

interface CodeBlockProps {
  readonly language: string;
  readonly code: string;
  readonly onPreview?: (code: string, language: string) => void;
}

function CodeBlock({ language, code, onPreview }: CodeBlockProps) {
  const { t } = useLocale();
  const [copied, setCopied] = useState(false);
  const [showLineNumbers, setShowLineNumbers] = useState(() => {
    if (typeof window === "undefined") return true;
    return localStorage.getItem("cp:code:lineNumbers") !== "false";
  });
  const [wrapLines, setWrapLines] = useState(() => {
    if (typeof window === "undefined") return false;
    return localStorage.getItem("cp:code:wrapLines") === "true";
  });

  useEffect(() => {
    localStorage.setItem("cp:code:lineNumbers", String(showLineNumbers));
  }, [showLineNumbers]);

  useEffect(() => {
    localStorage.setItem("cp:code:wrapLines", String(wrapLines));
  }, [wrapLines]);

  const tokens = useMemo(
    () => tokenizeCode(code, language.toLowerCase()),
    [code, language],
  );

  const lines = code.split("\n");
  const isSingleLine = lines.length === 1 && code.length < 80;
  const shouldShowNumbers = showLineNumbers && !isSingleLine;

  const isPreviewable =
    language.toLowerCase() === "html" ||
    language.toLowerCase() === "htm" ||
    language.toLowerCase() === "svg";

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      toast.success(t.chat.copiedToast);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard may be unavailable in insecure contexts.
    }
  }

  return (
    <div
      dir="ltr"
      className="bg-card border-border/90 shadow-subtle my-3 overflow-hidden rounded-xl border text-start"
    >
      <div className="bg-muted/50 border-border/80 flex items-center justify-between border-b px-3.5 py-1.5 text-xs">
        <span className="text-muted-foreground font-mono text-[11px]">
          {language || "text"}
        </span>
        <div className="flex items-center gap-1">
          {isPreviewable && onPreview && (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={() => onPreview(code, language)}
              aria-label={t.chat.previewAria}
              title={t.chat.previewAria}
              className="size-6 rounded"
            >
              <Layout className="size-3.5" />
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={() => setWrapLines((w) => !w)}
            aria-label={wrapLines ? t.chat.unwrapLines : t.chat.wrapLines}
            title={wrapLines ? t.chat.unwrapLines : t.chat.wrapLines}
            className={cn("size-6 rounded", wrapLines && "bg-primary/10 text-primary")}
          >
            {wrapLines ? <Type className="size-3.5" /> : <WrapText className="size-3.5" />}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={() => setShowLineNumbers((n) => !n)}
            aria-label={showLineNumbers ? t.chat.hideLineNumbers : t.chat.showLineNumbers}
            title={showLineNumbers ? t.chat.hideLineNumbers : t.chat.showLineNumbers}
            className={cn("size-6 rounded", !showLineNumbers && "text-muted-foreground/50")}
            disabled={isSingleLine}
          >
            <ListOrdered className={cn("size-3.5", isSingleLine && "opacity-30")} />
          </Button>
          <button
            type="button"
            onClick={handleCopy}
            aria-label={t.chat.copyCode}
            className={cn(
              "inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium transition-[color,background-color,border-color,transform] duration-150 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
              copied
                ? "border-success/30 bg-success/10 text-success"
                : "border-transparent text-muted-foreground hover:border-border/80 hover:bg-background/70 hover:text-foreground",
            )}
          >
            {copied ? (
              <Check className="text-success size-3.5" />
            ) : (
              <Copy className="size-3.5" />
            )}
            <span>{t.chat.copyCode}</span>
          </button>
        </div>
      </div>
      <pre className={cn("overflow-x-auto p-3.5 font-mono text-xs leading-relaxed text-foreground relative", wrapLines && "whitespace-pre-wrap")}>
        {shouldShowNumbers && (
          <span
            className="absolute start-0 top-0 bottom-0 w-7 border-r border-border/30 text-right pr-2 text-muted-foreground/50 select-none font-mono text-[10px] leading-relaxed pointer-events-none"
            aria-hidden="true"
            style={{ lineHeight: "1.6" }}
          >
            {lines.map((_, i) => (
              <div key={i} style={{ height: "1.6em" }}>
                {i + 1}
              </div>
            ))}
          </span>
        )}
        <code style={{ marginInlineStart: shouldShowNumbers ? "2.5rem" : 0 }}>
          {tokens.map((token, idx) =>
            token.kind === "plain" ? (
              token.text
            ) : (
              <span key={idx} className={TOKEN_CLASSES[token.kind]}>
                {token.text}
              </span>
            ),
          )}
        </code>
      </pre>
    </div>
  );
}

interface MarkdownRendererProps {
  readonly content: string;
  readonly className?: string;
  readonly onPreviewCodeBlock?: (code: string, language: string) => void;
}

/**
 * XSS-safe Markdown renderer (AGENTS.md Rule 3):
 * - Uses `skipHtml` so raw HTML in model output is never interpreted or injected.
 * - Filters link protocols to `http:`, `https:`, and `mailto:` only.
 * - Never calls `dangerouslySetInnerHTML`.
 */
export function MarkdownRenderer({
  content,
  className,
  onPreviewCodeBlock,
}: MarkdownRendererProps) {
  return (
    <div
      dir="auto"
      className={cn(
        "space-y-3 text-sm leading-relaxed break-words text-foreground",
        className,
      )}
    >
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        skipHtml
        components={{
          p: ({ children }) => <p className="leading-relaxed">{children}</p>,
          h1: ({ children }) => (
            <h1 className="mt-4 text-lg font-semibold">{children}</h1>
          ),
          h2: ({ children }) => (
            <h2 className="mt-4 text-base font-semibold">{children}</h2>
          ),
          h3: ({ children }) => (
            <h3 className="mt-3 text-sm font-semibold">{children}</h3>
          ),
          ul: ({ children }) => (
            <ul className="list-disc space-y-1 ps-5">{children}</ul>
          ),
          ol: ({ children }) => (
            <ol className="list-decimal space-y-1 ps-5">{children}</ol>
          ),
          blockquote: ({ children }) => (
            <blockquote className="border-primary/50 text-muted-foreground border-s-2 ps-3.5 italic">
              {children}
            </blockquote>
          ),
          a: ({ href, children }) => {
            const safeHref = sanitizeHref(href);
            if (!safeHref) return <span>{children}</span>;
            return (
              <a
                href={safeHref}
                target="_blank"
                rel="noopener noreferrer"
                className="text-accent-blue underline underline-offset-4 hover:opacity-85"
              >
                {children}
              </a>
            );
          },
          table: ({ children }) => (
            <div className="border-border my-3 overflow-x-auto rounded-lg border">
              <table className="w-full border-collapse text-xs">
                {children}
              </table>
            </div>
          ),
          th: ({ children }) => (
            <th className="bg-muted/60 border-border border-b px-3 py-2 text-start font-medium">
              {children}
            </th>
          ),
          td: ({ children }) => (
            <td className="border-border border-t px-3 py-2 align-top">
              {children}
            </td>
          ),
          pre: ({ children }) => <>{children}</>,
          code: ({
            className: codeClassName,
            children,
            ...rest
          }: ComponentPropsWithoutRef<"code">) => {
            const raw = String(children ?? "").replace(/\n$/, "");
            const langMatch = /language-([\w+-]+)/.exec(codeClassName ?? "");
            const isBlock = Boolean(langMatch) || raw.includes("\n");

            if (isBlock) {
              return (
                <CodeBlock
                  language={langMatch?.[1] ?? ""}
                  code={raw}
                  onPreview={onPreviewCodeBlock}
                />
              );
            }

            return (
              <code
                {...rest}
                dir="ltr"
                className="bg-muted border-border rounded-md border px-1.5 py-0.5 font-mono text-[0.82em]"
              >
                {children}
              </code>
            );
          },
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
