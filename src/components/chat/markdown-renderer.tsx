"use client";

import { Check, Copy } from "lucide-react";
import { useState, type ComponentPropsWithoutRef } from "react";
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

function CodeBlock({
  language,
  code,
}: {
  readonly language: string;
  readonly code: string;
}) {
  const { t } = useLocale();
  const [copied, setCopied] = useState(false);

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
        <code>{code}</code>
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
            const langMatch = /language-([\w-]+)/.exec(codeClassName ?? "");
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
