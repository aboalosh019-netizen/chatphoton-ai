import { act, render, type RenderResult } from "@testing-library/react";
import { useEffect, type ReactElement } from "react";
import { vi } from "vitest";

import { LocaleProvider, useLocale } from "@/components/providers/locale-provider";
import type { Locale } from "@/config/i18n";

function LocaleSwitch({ locale }: { readonly locale: Locale }) {
  const { setLocale } = useLocale();
  useEffect(() => {
    setLocale(locale);
  }, [locale, setLocale]);
  return null;
}

/** Renders inside the real LocaleProvider with a chosen UI language. */
export async function renderWithLocale(
  ui: ReactElement,
  locale: Locale = "en",
): Promise<RenderResult> {
  let result!: RenderResult;
  await act(async () => {
    result = render(
      <LocaleProvider>
        <LocaleSwitch locale={locale} />
        {ui}
      </LocaleProvider>,
    );
  });
  return result;
}

export type RouteResult = Response | { status?: number; body?: unknown; headers?: Record<string, string> };

export type RouteHandler = (
  url: URL,
  init: RequestInit | undefined,
) => RouteResult | Promise<RouteResult>;

export interface FetchCall {
  readonly method: string;
  readonly path: string;
  readonly search: string;
  readonly body: string | null;
}

/**
 * Stubs global `fetch` with `"METHOD /path"` routes. Unmatched requests fail the
 * test loudly so nothing silently reaches the network.
 */
export function mockFetchRoutes(routes: Record<string, RouteHandler>) {
  const calls: FetchCall[] = [];
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "http://localhost");
    const method = (init?.method ?? "GET").toUpperCase();
    calls.push({
      method,
      path: url.pathname,
      search: url.search,
      body: typeof init?.body === "string" ? init.body : null,
    });
    const handler = routes[`${method} ${url.pathname}`];
    if (!handler) throw new Error(`Unexpected fetch: ${method} ${url.pathname}${url.search}`);
    const out = await handler(url, init);
    if (out instanceof Response) return out;
    return new Response(JSON.stringify(out.body ?? {}), {
      status: out.status ?? 200,
      headers: { "Content-Type": "application/json", ...out.headers },
    });
  });
  vi.stubGlobal("fetch", fn);
  return { fn, calls, countOf: (method: string, path: string) =>
    calls.filter((c) => c.method === method && c.path === path).length };
}

export const PROPOSAL_ID = "a1c02773-2cb8-48cd-b0a9-250b88c3e9a3";

export const DISCONNECTED = {
  connected: false,
  accountLogin: null,
  avatarUrl: null,
  scopes: [],
  updatedAt: null,
};

export const CONNECTED = {
  connected: true,
  accountLogin: "octo-dev",
  avatarUrl: "https://avatars.githubusercontent.com/u/1?v=4",
  scopes: [],
  updatedAt: "2026-01-01T00:00:00.000Z",
};

export function proposalDto(overrides: Record<string, unknown> = {}) {
  return {
    id: PROPOSAL_ID,
    status: "pending",
    title: "Update app constant",
    description: "",
    baseBranch: "main",
    baseSha: "a".repeat(40),
    targetBranch: "photon-ai/update-app-constant-356bc6de",
    integrity: "valid",
    files: [
      {
        path: "src/app.ts",
        action: "update",
        diffPreview: "@@ -1,2 +1,2 @@\n const a = 1;\n-const b = 2;\n+const b = 3;",
        additions: 1,
        deletions: 1,
        sensitive: false,
      },
      {
        path: ".github/workflows/ci.yml",
        action: "update",
        diffPreview: "@@ -1 +1 @@\n-name: ci\n+name: CI",
        additions: 1,
        deletions: 1,
        sensitive: true,
      },
    ],
    ...overrides,
  };
}

export function proposalInvocation(overrides: Record<string, unknown> = {}) {
  return {
    callId: "call-1",
    toolName: "github_propose_edit",
    args: {},
    status: "success" as const,
    summary: "Proposal ready for review",
    data: {
      kind: "connector_proposal",
      proposalId: PROPOSAL_ID,
      owner: "octo",
      repo: "demo",
      title: "Update app constant",
      baseBranch: "main",
      targetBranch: "photon-ai/update-app-constant-356bc6de",
      files: [
        { path: "src/app.ts", action: "update", additions: 1, deletions: 1, sensitive: false },
        { path: ".github/workflows/ci.yml", action: "update", additions: 1, deletions: 1, sensitive: true },
      ],
      ...overrides,
    },
  };
}
