"use client";

import { Check, Copy } from "lucide-react";
import { useMemo, useState, type ComponentPropsWithoutRef } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { toast } from "sonner";

import { useLocale } from "@/components/providers/locale-provider";
import { cn } from "@/lib/utils";

const SAFE_URL_PROTOCOLS = new Set(["http:", "https:", "mailto:"]);

function sanitizeHref(rawHref: string | undefined): string | undefined {
  if (!rawHref) return undefined;
  const trimmed = rawHref.trim();
  if (trimmed.startsWith("#") || trimmed.startsWith("/")) return trimmed;
  try {
    const parsed = new URL(trimmed);
    return SAFE_URL_PROTOCOLS.has(parsed.protocol) ? trimmed : undefined;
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

function CodeBlock({
  language,
  code,
}: {
  readonly language: string;
  readonly code: string;
}) {
  const { t } = useLocale();
  const [copied, setCopied] = useState(false);

  const tokens = useMemo(
    () => tokenizeCode(code, language.toLowerCase()),
    [code, language],
  );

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
      className="bg-card border-border my-3 overflow-hidden rounded-xl border text-start"
    >
      <div className="bg-muted/60 border-border flex items-center justify-between border-b px-3.5 py-1.5 text-xs">
        <span className="text-muted-foreground font-mono text-[11px]">
          {language || "text"}
        </span>
        <button
          type="button"
          onClick={handleCopy}
          aria-label={t.chat.copyCode}
          className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] transition-colors"
        >
          {copied ? (
            <Check className="text-success size-3.5" />
          ) : (
            <Copy className="size-3.5" />
          )}
          <span>{t.chat.copyCode}</span>
        </button>
      </div>
      <pre className="overflow-x-auto p-3.5 font-mono text-xs leading-relaxed text-foreground">
        <code>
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
                <CodeBlock language={langMatch?.[1] ?? ""} code={raw} />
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
