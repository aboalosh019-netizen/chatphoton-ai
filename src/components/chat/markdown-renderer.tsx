"use client";

import { Check, Copy, Layout, ListOrdered, Type, WrapText } from "lucide-react";
import {
  memo,
  useEffect,
  useMemo,
  useState,
  type ComponentPropsWithoutRef,
} from "react";
import ReactMarkdown, { type Components } from "react-markdown";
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

type TokenKind = "plain" | "comment" | "string" | "keyword" | "number" | "type";

interface CodeToken {
  readonly kind: TokenKind;
  readonly text: string;
}

const COMMON_KEYWORDS = [
  "break",
  "case",
  "catch",
  "class",
  "const",
  "continue",
  "default",
  "do",
  "else",
  "enum",
  "export",
  "extends",
  "false",
  "finally",
  "for",
  "from",
  "function",
  "if",
  "implements",
  "import",
  "in",
  "interface",
  "let",
  "new",
  "null",
  "return",
  "static",
  "switch",
  "this",
  "throw",
  "true",
  "try",
  "type",
  "typeof",
  "undefined",
  "var",
  "void",
  "while",
  "yield",
  "async",
  "await",
  "private",
  "protected",
  "public",
  "readonly",
];

const PYTHON_KEYWORDS = [
  "and",
  "as",
  "assert",
  "async",
  "await",
  "break",
  "class",
  "continue",
  "def",
  "del",
  "elif",
  "else",
  "except",
  "false",
  "finally",
  "for",
  "from",
  "global",
  "if",
  "import",
  "in",
  "is",
  "lambda",
  "none",
  "not",
  "or",
  "pass",
  "raise",
  "return",
  "self",
  "true",
  "try",
  "while",
  "with",
  "yield",
];

const SHELL_KEYWORDS = [
  "case",
  "do",
  "done",
  "elif",
  "else",
  "esac",
  "export",
  "fi",
  "for",
  "function",
  "if",
  "in",
  "local",
  "return",
  "then",
  "while",
];

const SQL_KEYWORDS = [
  "alter",
  "and",
  "as",
  "by",
  "create",
  "delete",
  "drop",
  "enable",
  "from",
  "grant",
  "group",
  "index",
  "insert",
  "into",
  "join",
  "key",
  "not",
  "null",
  "on",
  "or",
  "order",
  "policy",
  "primary",
  "references",
  "returns",
  "row",
  "security",
  "select",
  "set",
  "table",
  "to",
  "union",
  "unique",
  "update",
  "using",
  "values",
  "where",
  "with",
];

const RUST_GO_KEYWORDS = [
  "as",
  "break",
  "const",
  "continue",
  "else",
  "enum",
  "false",
  "fn",
  "for",
  "func",
  "if",
  "impl",
  "import",
  "in",
  "let",
  "loop",
  "match",
  "mod",
  "mut",
  "package",
  "pub",
  "return",
  "self",
  "static",
  "struct",
  "trait",
  "true",
  "type",
  "use",
  "var",
  "where",
  "while",
];

type CommentStyle = "slash" | "hash" | "dash";

interface LanguageProfile {
  readonly keywords: ReadonlySet<string>;
  readonly comments: readonly CommentStyle[];
}

const SLASH_LANGS =
  "javascript js jsx typescript ts tsx java c cpp csharp cs kotlin swift php dart json jsonc".split(
    " ",
  );

const PROFILES: Record<string, LanguageProfile> = {};
for (const l of SLASH_LANGS) {
  PROFILES[l] = { keywords: new Set(COMMON_KEYWORDS), comments: ["slash"] };
}
for (const l of ["python", "py"]) {
  PROFILES[l] = { keywords: new Set(PYTHON_KEYWORDS), comments: ["hash"] };
}
for (const l of ["yaml", "yml", "toml", "ini"]) {
  PROFILES[l] = {
    keywords: new Set(["true", "false", "null"]),
    comments: ["hash"],
  };
}
for (const l of ["sh", "bash", "shell", "zsh"]) {
  PROFILES[l] = { keywords: new Set(SHELL_KEYWORDS), comments: ["hash"] };
}
for (const l of ["sql", "pgsql", "postgresql"]) {
  PROFILES[l] = {
    keywords: new Set(SQL_KEYWORDS),
    comments: ["dash", "slash"],
  };
}
for (const l of ["rust", "rs", "go", "golang"]) {
  PROFILES[l] = { keywords: new Set(RUST_GO_KEYWORDS), comments: ["slash"] };
}
for (const l of ["css", "scss", "html", "htm", "xml", "svg"]) {
  PROFILES[l] = { keywords: new Set(), comments: ["slash"] };
}
const FALLBACK_PROFILE: LanguageProfile = {
  keywords: new Set(COMMON_KEYWORDS),
  comments: ["slash"],
};

const COMMENT_SOURCES: Record<CommentStyle, string> = {
  slash: String.raw`\/\/[^\n]*|\/\*[\s\S]*?\*\/`,
  hash: String.raw`#[^\n]*`,
  dash: String.raw`--[^\n]*`,
};

const STRING_SOURCE =
  String.raw`("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|` + "`(?:\\\\.|[^`\\\\])*`)";
const NUMBER_SOURCE = String.raw`\b(0x[0-9a-fA-F]+|\d+(?:\.\d+)?)\b`;
const NUMBER_HEX_SOURCE = String.raw`(#[0-9a-fA-F]{3,8}\b|\b0x[0-9a-fA-F]+\b|\b\d+(?:\.\d+)?\b)`;

const REGEX_CACHE = new Map<string, RegExp>();

function getTokenRegex(profile: LanguageProfile, hexColors: boolean): RegExp {
  const key = profile.comments.join(",") + (hexColors ? "|hex" : "");
  const cached = REGEX_CACHE.get(key);
  if (cached) return cached;
  const commentSrc = profile.comments.map((c) => COMMENT_SOURCES[c]).join("|");
  const parts = [
    `(${commentSrc})`,
    STRING_SOURCE,
    hexColors ? NUMBER_HEX_SOURCE : NUMBER_SOURCE,
    String.raw`\b([A-Z][A-Za-z0-9_]*)\b`,
    String.raw`\b([a-zA-Z_][a-zA-Z0-9_]*)\b`,
  ];
  const re = new RegExp(parts.join("|"), "g");
  REGEX_CACHE.set(key, re);
  return re;
}

const MAX_HIGHLIGHT_CHARS = 24_000;

/**
 * Pure React token highlighter — produces typed token arrays rendered strictly
 * as React `<span>` nodes (never `dangerouslySetInnerHTML`, zero XSS surface).
 * Comment syntax and keyword sets are scoped per language.
 */
function tokenizeCode(code: string, language: string): CodeToken[] {
  if (
    !language ||
    language === "text" ||
    language === "plaintext" ||
    code.length > MAX_HIGHLIGHT_CHARS
  ) {
    return [{ kind: "plain", text: code }];
  }

  const profile = PROFILES[language] ?? FALLBACK_PROFILE;
  const isCss = language === "css" || language === "scss";
  const regex = getTokenRegex(profile, isCss);
  const tokens: CodeToken[] = [];
  let lastIndex = 0;

  regex.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(code)) !== null) {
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
      if (profile.keywords.has(pascalIdent.toLowerCase())) {
        tokens.push({ kind: "keyword", text: full });
      } else {
        tokens.push({ kind: "type", text: full });
      }
    } else if (
      ident !== undefined &&
      profile.keywords.has(ident.toLowerCase())
    ) {
      tokens.push({ kind: "keyword", text: full });
    } else {
      tokens.push({ kind: "plain", text: full });
    }

    lastIndex = regex.lastIndex;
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

const CODE_LINE_NUMBERS_KEY = "cp:code:lineNumbers";
const CODE_WRAP_LINES_KEY = "cp:code:wrapLines";

function writeCodePreference(key: string, value: boolean): void {
  try {
    localStorage.setItem(key, String(value));
  } catch {
    // Ignore storage failures.
  }
}

interface CodeBlockProps {
  readonly language: string;
  readonly code: string;
  readonly onPreview?: (code: string, language: string) => void;
}

function CodeBlock({ language, code, onPreview }: CodeBlockProps) {
  const { t } = useLocale();
  const [copied, setCopied] = useState(false);
  // Server and first client render share these defaults; stored preferences
  // and the viewport are applied after mount to avoid a hydration mismatch.
  const [showLineNumbers, setShowLineNumbers] = useState(true);
  const [wrapLines, setWrapLines] = useState(false);

  useEffect(() => {
    let lineNumbers = true;
    let wrap = window.innerWidth < 640;
    try {
      lineNumbers = localStorage.getItem(CODE_LINE_NUMBERS_KEY) !== "false";
      const storedWrap = localStorage.getItem(CODE_WRAP_LINES_KEY);
      if (storedWrap !== null) wrap = storedWrap === "true";
    } catch {
      // Storage may be unavailable (private mode); keep the defaults.
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- post-mount read of client-only state
    setShowLineNumbers(lineNumbers);
    setWrapLines(wrap);
  }, []);

  const toggleWrapLines = () => {
    const next = !wrapLines;
    setWrapLines(next);
    writeCodePreference(CODE_WRAP_LINES_KEY, next);
  };

  const toggleLineNumbers = () => {
    const next = !showLineNumbers;
    setShowLineNumbers(next);
    writeCodePreference(CODE_LINE_NUMBERS_KEY, next);
  };

  const tokens = useMemo(
    () => tokenizeCode(code, language.toLowerCase()),
    [code, language],
  );

  const lines = code.split("\n");
  const isSingleLine = lines.length === 1 && code.length < 80;
  const shouldShowNumbers = showLineNumbers && !isSingleLine && !wrapLines;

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
      className="cp-code-frame my-3 overflow-hidden rounded-xl border text-start"
    >
      <div className="border-border/80 flex items-center justify-between border-b px-3.5 py-1.5 text-xs">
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
              className="size-9 rounded sm:size-7"
            >
              <Layout className="size-3.5" />
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={toggleWrapLines}
            aria-label={wrapLines ? t.chat.unwrapLines : t.chat.wrapLines}
            title={wrapLines ? t.chat.unwrapLines : t.chat.wrapLines}
            className={cn(
              "size-9 rounded sm:size-7",
              wrapLines && "bg-primary/10 text-primary",
            )}
          >
            {wrapLines ? (
              <Type className="size-3.5" />
            ) : (
              <WrapText className="size-3.5" />
            )}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={toggleLineNumbers}
            aria-label={
              showLineNumbers ? t.chat.hideLineNumbers : t.chat.showLineNumbers
            }
            title={
              showLineNumbers ? t.chat.hideLineNumbers : t.chat.showLineNumbers
            }
            className={cn(
              "size-9 rounded sm:size-7",
              !showLineNumbers && "text-muted-foreground/50",
            )}
            disabled={isSingleLine}
          >
            <ListOrdered
              className={cn("size-3.5", isSingleLine && "opacity-30")}
            />
          </Button>
          <button
            type="button"
            onClick={handleCopy}
            aria-label={t.chat.copyCode}
            className={cn(
              "inline-flex min-h-9 items-center gap-1 rounded-md border px-2.5 py-0.5 text-[11px] sm:min-h-7 font-medium transition-[color,background-color,border-color,transform] duration-150 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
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
      <pre
        className={cn(
          "relative flex overflow-x-auto p-3.5 font-mono text-xs leading-relaxed text-foreground",
          wrapLines && "whitespace-pre-wrap",
        )}
      >
        {shouldShowNumbers && (
          <span
            className="bg-[var(--surface-sunken)] border-border/30 text-muted-foreground/60 pe-3 sticky start-0 z-10 me-3 shrink-0 border-e text-end text-xs leading-relaxed select-none"
            aria-hidden="true"
          >
            {lines.map((_, i) => (
              <div key={i}>{i + 1}</div>
            ))}
          </span>
        )}
        <code className="min-w-0 flex-1">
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

type PreviewHandler = ((code: string, language: string) => void) | undefined;

/**
 * Builds the ReactMarkdown `components` map. Memoized by `onPreview` identity at the call site so
 * component types stay referentially stable across streamed tokens (no code-block remounts).
 */
function createMarkdownComponents(onPreview: PreviewHandler): Components {
  return {
    p: ({ children }) => <p className="leading-relaxed">{children}</p>,
    h1: ({ children }) => (
      <h1 className="mt-4 text-lg font-semibold">{children}</h1>
    ),
    h2: ({ children }) => (
      <h2 className="mt-4 text-base font-semibold">{children}</h2>
    ),
    h3: ({ children }) => (
      <h3 className="mt-3 text-[15px] font-semibold">{children}</h3>
    ),
    ul: ({ children }) => (
      <ul className="list-disc space-y-1 ps-5">{children}</ul>
    ),
    ol: ({ children }) => (
      <ol className="list-decimal space-y-1 ps-5">{children}</ol>
    ),
    blockquote: ({ children }) => (
      <blockquote className="border-primary/50 text-muted-foreground border-s-2 ps-3.5 not-italic">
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
          className="text-accent-blue underline underline-offset-4 hover:opacity-80"
        >
          {children}
        </a>
      );
    },
    table: ({ children }) => (
      <div className="border-border my-3 overflow-x-auto rounded-lg border">
        <table className="w-full border-collapse text-[13px]">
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
            onPreview={onPreview}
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
  };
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
function MarkdownRendererImpl({
  content,
  className,
  onPreviewCodeBlock,
}: MarkdownRendererProps) {
  const components = useMemo(
    () => createMarkdownComponents(onPreviewCodeBlock),
    [onPreviewCodeBlock],
  );
  return (
    <div
      dir="auto"
      className={cn(
        "cp-prose space-y-3 text-[0.9375rem] leading-relaxed break-words text-foreground md:text-base",
        className,
      )}
    >
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        skipHtml
        components={components}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}

export const MarkdownRenderer = memo(MarkdownRendererImpl);
