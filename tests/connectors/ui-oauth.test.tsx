// @vitest-environment jsdom
import "./ui-matchers";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resetConnectionStore } from "@/components/connectors/connection-store";
import { GitHubConnectDialog } from "@/components/connectors/github-connect-dialog";
import {
  consumeGitHubOAuthCallbackParams,
  parseGitHubOAuthCallback,
} from "@/components/connectors/oauth-callback";
import { LocaleProvider } from "@/components/providers/locale-provider";
import { buildDefaultAccountUsage } from "@/config/plans";
import { dictionaries } from "@/config/i18n";
import {
  NexaWorkspaceProvider,
  useNexaWorkspace,
  type NexaWorkspaceContextValue,
} from "@/hooks/use-nexa-workspace";

import { CONNECTED, DISCONNECTED, mockFetchRoutes, renderWithLocale } from "./ui-helpers";

const en = dictionaries.en.connectors;
const ar = dictionaries.ar.connectors;
const STATUS = "GET /api/connectors/github/status";
const CONNECT = "POST /api/connectors/github/connect";
const SECRET = "github_pat_SUPER_SECRET_VALUE_1234567890";

beforeEach(() => {
  resetConnectionStore();
  window.history.replaceState(null, "", "/");
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

const openDialog = (locale: "en" | "ar" = "en") =>
  renderWithLocale(<GitHubConnectDialog open onOpenChange={vi.fn()} />, locale);

describe("GitHub connect dialog — one-click OAuth", () => {
  it("oauthAvailable: true shows a primary Connect with GitHub link and hides the PAT form behind a collapsible", async () => {
    const user = userEvent.setup();
    const net = mockFetchRoutes({
      [STATUS]: () => ({ body: { ...DISCONNECTED, authType: null, oauthAvailable: true } }),
      [CONNECT]: () => ({ body: { ...CONNECTED, authType: "pat", oauthAvailable: true } }),
    });
    await openDialog();

    const link = await screen.findByRole("link", { name: en.oauthConnectButton });
    expect(link.getAttribute("href")).toBe("/api/connectors/github/oauth/start?returnTo=%2F");
    const hint = document.getElementById(link.getAttribute("aria-describedby")!);
    expect(hint).toHaveTextContent(en.oauthHint);
    expect(screen.getByTestId("github-disconnected")).toHaveTextContent(en.statusDisconnected);

    // Manual PAT flow is collapsed by default.
    const toggle = screen.getByRole("button", { name: en.manualToggle });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByLabelText(en.tokenLabel)).toBeNull();
    expect(screen.queryByText(en.permContents)).toBeNull();

    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    const section = screen.getByTestId("github-manual-section");
    expect(toggle.getAttribute("aria-controls")).toBe(section.id);
    const input = screen.getByLabelText(en.tokenLabel);
    expect(input).toHaveAttribute("type", "password");
    expect(screen.getByText(en.permContents)).toBeInTheDocument();
    expect(screen.getByText(en.permissionNote)).toBeInTheDocument();

    // The fallback still connects with a token.
    await user.type(input, SECRET);
    await user.click(screen.getByRole("button", { name: en.connectButton }));
    expect(await screen.findByTestId("github-connected")).toBeInTheDocument();
    expect(net.countOf("POST", "/api/connectors/github/connect")).toBe(1);

    // Once connected, the OAuth/manual chooser is replaced by the account card.
    expect(screen.queryByRole("button", { name: en.manualToggle })).toBeNull();
  });

  it("passes the current internal path (minus callback params) as returnTo", async () => {
    window.history.replaceState(null, "", "/c/abc?x=1&github_oauth=error&reason=state_invalid");
    mockFetchRoutes({ [STATUS]: () => ({ body: { ...DISCONNECTED, oauthAvailable: true } }) });
    await openDialog();
    const link = await screen.findByRole("link", { name: en.oauthConnectButton });
    const href = new URL(link.getAttribute("href")!, "http://localhost");
    expect(href.pathname).toBe("/api/connectors/github/oauth/start");
    expect(href.searchParams.get("returnTo")).toBe("/c/abc?x=1");
  });

  it("shows a redirecting state after the OAuth link is activated and blocks double activation", async () => {
    mockFetchRoutes({ [STATUS]: () => ({ body: { ...DISCONNECTED, oauthAvailable: true } }) });
    await openDialog();
    const link = await screen.findByRole("link", { name: en.oauthConnectButton });
    // Prevent jsdom navigation while still exercising the React handler.
    link.addEventListener("click", (e) => e.preventDefault());
    await act(async () => link.click());
    expect(link).toHaveTextContent(en.oauthRedirecting);
    expect(link).toHaveAttribute("aria-disabled", "true");
  });

  it("is fully localized and RTL in Arabic", async () => {
    const user = userEvent.setup();
    mockFetchRoutes({ [STATUS]: () => ({ body: { ...DISCONNECTED, oauthAvailable: true } }) });
    await openDialog("ar");
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveAttribute("dir", "rtl");
    expect(await screen.findByRole("link", { name: ar.oauthConnectButton })).toBeInTheDocument();
    expect(ar.oauthConnectButton).toBe("الربط السريع عبر GitHub");
    expect(ar.manualToggle).toBe("أو الربط يدوياً عبر Token");
    await user.click(screen.getByRole("button", { name: ar.manualToggle }));
    expect(screen.getByLabelText(ar.tokenLabel)).toHaveAttribute("dir", "ltr");
  });

  it("oauthAvailable: false renders the manual PAT flow directly with no OAuth button", async () => {
    mockFetchRoutes({ [STATUS]: () => ({ body: { ...DISCONNECTED, authType: null, oauthAvailable: false } }) });
    await openDialog();
    expect(await screen.findByLabelText(en.tokenLabel)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: en.oauthConnectButton })).toBeNull();
    expect(screen.queryByRole("button", { name: en.manualToggle })).toBeNull();
    expect(screen.queryByText(en.oauthConnectButton)).toBeNull();
    expect(screen.getByText(en.permContents)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: en.connectButton })).toBeInTheDocument();
  });

  it("treats a status without oauthAvailable (older server) as manual-only", async () => {
    mockFetchRoutes({ [STATUS]: () => ({ body: DISCONNECTED }) });
    await openDialog();
    expect(await screen.findByLabelText(en.tokenLabel)).toBeInTheDocument();
    expect(screen.queryByRole("link")).toBeNull();
  });
});

describe("OAuth callback query params", () => {
  it("parses known outcomes and never trusts unknown reasons", () => {
    expect(parseGitHubOAuthCallback("?github_oauth=connected")).toEqual({ status: "connected" });
    expect(parseGitHubOAuthCallback("?github_oauth=error&reason=access_denied")).toEqual({
      status: "error",
      reason: "access_denied",
    });
    expect(parseGitHubOAuthCallback("?github_oauth=error&reason=%3Cscript%3E")).toEqual({
      status: "error",
      reason: "unknown",
    });
    expect(parseGitHubOAuthCallback("?other=1")).toBeNull();
  });

  it("strips github_oauth/reason with replaceState and keeps other params", () => {
    window.history.replaceState({ keep: true }, "", "/c/1?a=1&github_oauth=error&reason=state_expired#h");
    const spy = vi.spyOn(window.history, "replaceState");
    expect(consumeGitHubOAuthCallbackParams()).toEqual({ status: "error", reason: "state_expired" });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(`${window.location.pathname}${window.location.search}${window.location.hash}`).toBe("/c/1?a=1#h");
    expect(window.history.state).toEqual({ keep: true });
    expect(consumeGitHubOAuthCallbackParams()).toBeNull();
    spy.mockRestore();
  });
});

describe("workspace: OAuth callback banner", () => {
  let ws!: NexaWorkspaceContextValue;
  function Probe() {
    const value = useNexaWorkspace();
    useEffect(() => {
      ws = value;
    });
    return null;
  }

  async function mount() {
    await act(async () => {
      render(
        <LocaleProvider>
          <NexaWorkspaceProvider
            bootstrap={{
              supabaseConfigured: true,
              userProfile: { displayName: "T", email: null, isAuthenticated: true },
              initialConversations: [],
              initialAccountUsage: buildDefaultAccountUsage(),
              dbPreferences: null,
            }}
          >
            <Probe />
          </NexaWorkspaceProvider>
        </LocaleProvider>,
      );
    });
  }

  function stubStatus(status: unknown) {
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL(String(input), "http://localhost");
        calls.push(url.pathname);
        const body = url.pathname === "/api/connectors/github/status" ? status : {};
        return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
      }),
    );
    return calls;
  }

  beforeEach(() => window.localStorage.clear());

  it("connected: refreshes the connection store, shows a success banner, and cleans the URL", async () => {
    const calls = stubStatus({ ...CONNECTED, authType: "oauth", oauthAvailable: true });
    window.history.replaceState(null, "", "/?keep=1&github_oauth=connected");
    await mount();
    await waitFor(() => expect(ws.banner?.description).toBe(en.oauthConnected));
    expect(ws.banner).toMatchObject({ tone: "info", title: en.bannerTitle });
    expect(calls).toContain("/api/connectors/github/status");
    expect(window.location.search).toBe("?keep=1");
  });

  it("error: shows a localized reason banner with a reconnect action and cleans the URL", async () => {
    stubStatus({ ...DISCONNECTED, oauthAvailable: true });
    window.history.replaceState(null, "", "/?github_oauth=error&reason=insufficient_scope");
    await mount();
    await waitFor(() => expect(ws.banner?.description).toBe(en.oauthErrorScope));
    expect(ws.banner).toMatchObject({
      tone: "warning",
      title: en.oauthErrorTitle,
      actionKind: "connect-github",
      actionLabel: en.bannerAction,
    });
    expect(window.location.search).toBe("");
  });

  it("unknown reasons fall back to a generic message and are never echoed", async () => {
    stubStatus(DISCONNECTED);
    window.history.replaceState(null, "", "/?github_oauth=error&reason=%3Cimg%20src%3Dx%3E");
    await mount();
    await waitFor(() => expect(ws.banner?.description).toBe(en.oauthErrorGeneric));
    expect(JSON.stringify(ws.banner)).not.toContain("img");
    expect(window.location.search).toBe("");
  });

  it("does nothing without callback params", async () => {
    const calls = stubStatus(DISCONNECTED);
    await mount();
    await act(async () => undefined);
    expect(ws.banner).toBeNull();
    expect(calls).not.toContain("/api/connectors/github/status");
  });
});
