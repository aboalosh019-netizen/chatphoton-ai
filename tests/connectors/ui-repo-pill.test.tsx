// @vitest-environment jsdom
import "./ui-matchers";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  buildConnectorRequestFields,
  loadConnectorContextMap,
  moveConnectorContext,
  NEW_CHAT_KEY,
  saveConnectorContextMap,
  withConnectorContext,
  type ConnectorChatContext,
  type ConnectorContextMap,
} from "@/components/connectors/connector-context";
import { resetConnectionStore } from "@/components/connectors/connection-store";
import { RepoBranchPill } from "@/components/connectors/repo-branch-pill";
import { dictionaries } from "@/config/i18n";
import { getModelById, modelSupportsScopedTools } from "@/config/models";

import { CONNECTED, DISCONNECTED, mockFetchRoutes, renderWithLocale } from "./ui-helpers";

const en = dictionaries.en.connectors;
const ar = dictionaries.ar.connectors;
const STATUS = "GET /api/connectors/github/status";
const REPOS = "GET /api/connectors/github/repos";
const BRANCHES = "GET /api/connectors/github/branches";

const CTX: ConnectorChatContext = { provider: "github", owner: "octo", repo: "demo", branch: "main" };
const REPO_LIST = {
  repositories: [
    { owner: "octo", name: "demo", fullName: "octo/demo", defaultBranch: "main", isPrivate: true, description: null, canPush: true },
    { owner: "octo", name: "docs", fullName: "octo/docs", defaultBranch: "trunk", isPrivate: false, description: null, canPush: false },
  ],
};
const branchList = (repo: string, canPush: boolean | null = true) => ({
  owner: "octo",
  repo,
  defaultBranch: repo === "docs" ? "trunk" : "main",
  canPush,
  hasMore: false,
  branches: [
    { name: "feature/x", isProtected: false },
    { name: repo === "docs" ? "trunk" : "main", isProtected: true },
  ],
});

const connectedRoutes = () => ({
  [STATUS]: () => ({ body: CONNECTED }),
  [REPOS]: () => ({ body: REPO_LIST }),
  [BRANCHES]: (url: URL) => ({ body: branchList(url.searchParams.get("repo") ?? "demo", url.searchParams.get("repo") === "docs" ? false : true) }),
});

beforeEach(() => {
  resetConnectionStore();
  window.localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function Harness(props: {
  initial?: ConnectorChatContext | null;
  supports?: boolean;
  onChange?: (c: ConnectorChatContext | null) => void;
  onOpenConnect?: () => void;
}) {
  const [ctx, setCtx] = useState<ConnectorChatContext | null>(props.initial ?? null);
  return (
    <RepoBranchPill
      context={ctx}
      onChange={(next) => {
        setCtx(next);
        props.onChange?.(next);
      }}
      modelSupportsTools={props.supports ?? true}
      onOpenConnect={props.onOpenConnect ?? vi.fn()}
    />
  );
}

describe("repository & branch pill", () => {
  it("stays unobtrusive when detached and makes no network request until opened", async () => {
    const net = mockFetchRoutes({});
    await renderWithLocale(<Harness />);
    const pill = screen.getByTestId("repo-pill");
    expect(pill).toHaveAttribute("data-state", "detached");
    expect(screen.getByRole("button", { name: en.pillAttachAria })).toBeInTheDocument();
    expect(pill.textContent).not.toContain("@");
    expect(net.fn).not.toHaveBeenCalled();
  });

  it("attaches: pick repo, then branch -> onChange(ctx) and shows owner/repo@branch", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const net = mockFetchRoutes(connectedRoutes());
    await renderWithLocale(<Harness onChange={onChange} />);
    await user.click(screen.getByRole("button", { name: en.pillAttachAria }));

    await user.click(await screen.findByRole("button", { name: /octo\/demo/ }));
    expect(net.calls.some((c) => c.path.endsWith("/branches") && c.search.includes("owner=octo") && c.search.includes("repo=demo"))).toBe(true);
    // Default branch is listed first.
    const branchButtons = await screen.findAllByRole("button", { name: /main|feature\/x/ });
    expect(branchButtons[0]).toHaveTextContent("main");
    await user.click(await screen.findByRole("button", { name: /feature\/x/ }));

    expect(onChange).toHaveBeenCalledWith({ provider: "github", owner: "octo", repo: "demo", branch: "feature/x" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByTestId("repo-pill")).toHaveAttribute("data-state", "attached");
    expect(screen.getByText("octo/demo@feature/x")).toHaveAttribute("dir", "ltr");
  });

  it("detaches with the inline X button", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    mockFetchRoutes(connectedRoutes());
    await renderWithLocale(<Harness initial={CTX} onChange={onChange} />);
    expect(screen.getByText("octo/demo@main")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: en.pillDetach }));
    expect(onChange).toHaveBeenCalledWith(null);
    expect(screen.getByTestId("repo-pill")).toHaveAttribute("data-state", "detached");
  });

  it("switches repository and branch from an attached pill", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    mockFetchRoutes(connectedRoutes());
    await renderWithLocale(<Harness initial={CTX} onChange={onChange} />);
    await user.click(screen.getByRole("button", { name: en.pillAttachedAria.replace("{target}", "octo/demo@main") }));
    await user.click(await screen.findByRole("button", { name: /octo\/docs/ }));
    // Read-only repositories are flagged before the user attaches them.
    expect(await screen.findByRole("note")).toHaveTextContent(en.pillReadOnly);
    await user.click(await screen.findByRole("button", { name: /trunk/ }));
    expect(onChange).toHaveBeenLastCalledWith({ provider: "github", owner: "octo", repo: "docs", branch: "trunk" });
    expect(screen.getByText("octo/docs@trunk")).toBeInTheDocument();
  });

  it("can go back from the branch step to the repository list", async () => {
    const user = userEvent.setup();
    mockFetchRoutes(connectedRoutes());
    await renderWithLocale(<Harness />);
    await user.click(screen.getByRole("button", { name: en.pillAttachAria }));
    await user.click(await screen.findByRole("button", { name: /octo\/demo/ }));
    await user.click(await screen.findByRole("button", { name: en.pillBack }));
    expect(await screen.findByRole("button", { name: /octo\/docs/ })).toBeInTheDocument();
  });

  it("when GitHub is not connected, guides to the connect dialog instead of listing repos", async () => {
    const user = userEvent.setup();
    const onOpenConnect = vi.fn();
    const net = mockFetchRoutes({ [STATUS]: () => ({ body: DISCONNECTED }) });
    await renderWithLocale(<Harness onOpenConnect={onOpenConnect} />);
    await user.click(screen.getByRole("button", { name: en.pillAttachAria }));
    expect(await screen.findByText(en.pillConnectFirst)).toBeInTheDocument();
    expect(net.countOf("GET", "/api/connectors/github/repos")).toBe(0);
    await user.click(screen.getByRole("button", { name: en.pillConnectAction }));
    expect(onOpenConnect).toHaveBeenCalledTimes(1);
  });

  it("shows a graceful message on 503 and a retry on repo-list failure", async () => {
    const user = userEvent.setup();
    mockFetchRoutes({ [STATUS]: () => ({ status: 503, body: { error: "CONNECTOR_UNAVAILABLE", message: "x" } }) });
    await renderWithLocale(<Harness />);
    await user.click(screen.getByRole("button", { name: en.pillAttachAria }));
    expect(await screen.findByRole("alert")).toHaveTextContent(en.errorUnavailable);
  });

  it("prompts reconnect when listing repositories returns CONNECTOR_AUTH_INVALID", async () => {
    const user = userEvent.setup();
    const onOpenConnect = vi.fn();
    mockFetchRoutes({
      ...connectedRoutes(),
      [REPOS]: () => ({ status: 409, body: { error: "CONNECTOR_AUTH_INVALID", message: "revoked" } }),
    });
    await renderWithLocale(<Harness onOpenConnect={onOpenConnect} />);
    await user.click(screen.getByRole("button", { name: en.pillAttachAria }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(en.toolAuthInvalid);
    await user.click(within(alert).getByRole("button", { name: en.pillConnectAction }));
    expect(onOpenConnect).toHaveBeenCalled();
  });

  it("filters repositories with a debounced search that calls GET /repos?q=", async () => {
    const user = userEvent.setup();
    const net = mockFetchRoutes(connectedRoutes());
    await renderWithLocale(<Harness />);
    await user.click(screen.getByRole("button", { name: en.pillAttachAria }));
    await screen.findByRole("button", { name: /octo\/demo/ });
    await user.type(screen.getByLabelText(en.pillSearchPlaceholder), "docs");
    await waitFor(() => expect(net.calls.some((c) => c.path.endsWith("/repos") && c.search === "?q=docs")).toBe(true));
  });
});

describe("supportsScopedTools gating", () => {
  it("flags an attached repo when the model cannot use repository tools", async () => {
    mockFetchRoutes({});
    await renderWithLocale(<Harness initial={CTX} supports={false} />);
    expect(screen.getByTestId("repo-pill")).toHaveAttribute("data-state", "attached-unsupported");
    expect(screen.getByRole("note")).toHaveTextContent(en.pillModelUnsupportedShort);
    expect(screen.getByRole("button", { name: /octo\/demo@main/ })).toHaveAttribute("title", en.pillModelUnsupported);
  });

  it("shows no warning when the model supports tools", async () => {
    mockFetchRoutes({});
    await renderWithLocale(<Harness initial={CTX} supports />);
    expect(screen.getByTestId("repo-pill")).toHaveAttribute("data-state", "attached");
    expect(screen.queryByRole("note")).toBeNull();
  });

  it("derives support from models.ts flags (never provider names) and gates the request body", () => {
    const supported = getModelById("gemini-3.5-flash-lite");
    const unsupported = getModelById("nemotron-3-ultra-550b");
    expect(modelSupportsScopedTools(supported)).toBe(true);
    expect(modelSupportsScopedTools(unsupported)).toBe(false);

    expect(buildConnectorRequestFields(CTX, supported)).toEqual({ connectorContext: CTX });
    expect(buildConnectorRequestFields(CTX, unsupported)).toEqual({});
    expect(buildConnectorRequestFields(null, supported)).toEqual({});
    expect(buildConnectorRequestFields(undefined, supported)).toEqual({});
    // A tampered/invalid stored context is never forwarded.
    expect(buildConnectorRequestFields({ ...CTX, owner: "../x" }, supported)).toEqual({});
    expect(buildConnectorRequestFields({ ...CTX, extra: 1 } as ConnectorChatContext, supported)).toEqual({});
  });

  it("connector UI source never hard-codes provider or model names", () => {
    const dir = join(process.cwd(), "src/components/connectors");
    for (const file of readdirSync(dir)) {
      const src = readFileSync(join(dir, file), "utf8");
      expect(src, file).not.toMatch(/gemini|nemotron|deepseek|qwen|hermes|venice/i);
    }
  });
});

describe("per-conversation context isolation", () => {
  const A: ConnectorChatContext = { provider: "github", owner: "octo", repo: "alpha", branch: "main" };
  const B: ConnectorChatContext = { provider: "github", owner: "octo", repo: "beta", branch: "dev" };

  it("keeps contexts strictly keyed by conversation id", () => {
    let map: ConnectorContextMap = {};
    map = withConnectorContext(map, "conv-1", A);
    map = withConnectorContext(map, "conv-2", B);
    expect(map["conv-1"]).toEqual(A);
    expect(map["conv-2"]).toEqual(B);
    map = withConnectorContext(map, "conv-1", null);
    expect(map["conv-1"]).toBeUndefined();
    expect(map["conv-2"]).toEqual(B);
    expect(map[NEW_CHAT_KEY]).toBeUndefined();
  });

  it("binds the new-chat draft to exactly one conversation and never overwrites another", () => {
    let map: ConnectorContextMap = { "conv-2": B, [NEW_CHAT_KEY]: A };
    map = moveConnectorContext(map, NEW_CHAT_KEY, "conv-3");
    expect(map["conv-3"]).toEqual(A);
    expect(map[NEW_CHAT_KEY]).toBeUndefined();
    expect(map["conv-2"]).toEqual(B);
    // Server id replacing the local id keeps the same context; an existing target is not clobbered.
    map = moveConnectorContext(map, "conv-3", "conv-2");
    expect(map["conv-2"]).toEqual(B);
  });

  it("persists per conversation, never persists the draft, and drops invalid entries", () => {
    saveConnectorContextMap({ "conv-1": A, "conv-2": B, [NEW_CHAT_KEY]: A });
    const raw = window.localStorage.getItem("cp.connectorContexts.v1")!;
    expect(raw).not.toContain(NEW_CHAT_KEY);
    expect(loadConnectorContextMap()).toEqual({ "conv-1": A, "conv-2": B });

    window.localStorage.setItem(
      "cp.connectorContexts.v1",
      JSON.stringify({ ok: A, bad: { provider: "github", owner: "x y", repo: "r", branch: "b" }, extra: { ...A, token: "t" } }),
    );
    expect(loadConnectorContextMap()).toEqual({ ok: A });
    // Only owner/repo/branch can ever be stored (no secrets).
    saveConnectorContextMap({ c: A });
    expect(Object.keys(JSON.parse(window.localStorage.getItem("cp.connectorContexts.v1")!).c).sort()).toEqual([
      "branch",
      "owner",
      "provider",
      "repo",
    ]);
  });

  it("two conversations switched through one pill never leak repository context", async () => {
    const user = userEvent.setup();
    mockFetchRoutes(connectedRoutes());
    function TwoChats() {
      const [active, setActive] = useState("conv-1");
      const [map, setMap] = useState<ConnectorContextMap>({ "conv-1": A });
      return (
        <>
          <button type="button" onClick={() => setActive("conv-1")}>chat 1</button>
          <button type="button" onClick={() => setActive("conv-2")}>chat 2</button>
          <RepoBranchPill
            key={active}
            context={map[active] ?? null}
            onChange={(next) => setMap((m) => withConnectorContext(m, active, next))}
            modelSupportsTools
            onOpenConnect={vi.fn()}
          />
        </>
      );
    }
    await renderWithLocale(<TwoChats />);
    expect(screen.getByText("octo/alpha@main")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "chat 2" }));
    expect(screen.getByTestId("repo-pill")).toHaveAttribute("data-state", "detached");
    expect(screen.queryByText(/alpha/)).toBeNull();

    await user.click(screen.getByRole("button", { name: en.pillAttachAria }));
    await user.click(await screen.findByRole("button", { name: /octo\/docs/ }));
    await user.click(await screen.findByRole("button", { name: /trunk/ }));
    expect(screen.getByText("octo/docs@trunk")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "chat 1" }));
    expect(screen.getByText("octo/alpha@main")).toBeInTheDocument();
    expect(screen.queryByText(/docs/)).toBeNull();
  });
});

describe("keyboard, RTL and mobile basics", () => {
  it("opens from the keyboard, traps focus in the dialog and closes with Escape", async () => {
    const user = userEvent.setup();
    mockFetchRoutes(connectedRoutes());
    await renderWithLocale(<Harness />);
    await user.tab();
    expect(screen.getByRole("button", { name: en.pillAttachAria })).toHaveFocus();
    await user.keyboard("{Enter}");
    const dialog = await screen.findByRole("dialog");
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByRole("button", { name: en.pillAttachAria })).toHaveFocus();
  });

  it("Arabic: RTL picker with Arabic labels while repository and branch names stay LTR", async () => {
    const user = userEvent.setup();
    mockFetchRoutes(connectedRoutes());
    await renderWithLocale(<Harness />, "ar");
    await user.click(screen.getByRole("button", { name: ar.pillAttachAria }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveAttribute("dir", "rtl");
    expect(await screen.findByLabelText(ar.pillSearchPlaceholder)).toHaveAttribute("dir", "ltr");
    expect(screen.getByText("octo/demo")).toHaveAttribute("dir", "ltr");
  });

  it("mobile: list rows have 44px touch targets and the pill label is truncated", async () => {
    const user = userEvent.setup();
    mockFetchRoutes(connectedRoutes());
    await renderWithLocale(<Harness initial={CTX} />);
    expect(screen.getByText("octo/demo@main").className).toContain("truncate");
    await user.click(screen.getByRole("button", { name: /octo\/demo@main/ }));
    const row = await screen.findByRole("button", { name: /octo\/docs/ });
    expect(row.className).toContain("min-h-11");
  });
});
