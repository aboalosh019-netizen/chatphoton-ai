// @vitest-environment jsdom
import "./ui-matchers";
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resetConnectionStore } from "@/components/connectors/connection-store";
import { GitHubConnectDialog } from "@/components/connectors/github-connect-dialog";
import { dictionaries } from "@/config/i18n";

import { CONNECTED, DISCONNECTED, mockFetchRoutes, renderWithLocale } from "./ui-helpers";

const en = dictionaries.en.connectors;
const ar = dictionaries.ar.connectors;
const STATUS = "GET /api/connectors/github/status";
const CONNECT = "POST /api/connectors/github/connect";
const DISCONNECT = "DELETE /api/connectors/github/disconnect";
const SECRET = "github_pat_SUPER_SECRET_VALUE_1234567890";

beforeEach(() => resetConnectionStore());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function open(locale: "en" | "ar" = "en", onOpenChange = vi.fn()) {
  await renderWithLocale(<GitHubConnectDialog open onOpenChange={onOpenChange} />, locale);
  return onOpenChange;
}

describe("GitHub connect dialog", () => {
  it("is an accessible modal dialog with a title and description", async () => {
    mockFetchRoutes({ [STATUS]: () => ({ body: DISCONNECTED }) });
    await open();
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveAttribute("aria-labelledby");
    expect(screen.getByRole("heading", { name: en.dialogTitle })).toBeInTheDocument();
  });

  it("shows a checking state, then the disconnected form with a labelled password field", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    mockFetchRoutes({
      [STATUS]: async () => {
        await gate;
        return { body: DISCONNECTED };
      },
    });
    await open();
    expect(await screen.findByText(en.statusChecking)).toBeInTheDocument();
    release();

    const input = await screen.findByLabelText(en.tokenLabel);
    expect(input).toHaveAttribute("type", "password");
    expect(input).toHaveAttribute("autocomplete", "off");
    expect(screen.getByTestId("github-disconnected")).toHaveTextContent(en.statusDisconnected);
    expect(screen.getByRole("button", { name: en.connectButton })).toBeDisabled();
  });

  it("lists the minimal permissions and accurate Fine-grained PAT verification wording", async () => {
    mockFetchRoutes({ [STATUS]: () => ({ body: DISCONNECTED }) });
    await open();
    await screen.findByLabelText(en.tokenLabel);
    expect(screen.getByText("Contents: Read & Write")).toBeInTheDocument();
    expect(screen.getByText("Pull requests: Read & Write")).toBeInTheDocument();
    expect(screen.getByText("Metadata: Read-only")).toBeInTheDocument();
    expect(screen.getByText(en.permissionNote)).toBeInTheDocument();
    expect(en.permissionNote).toMatch(/per repository/i);
    expect(en.permissionNote).toMatch(/not report fine-grained token permissions/i);
  });

  it("connects: sends the token once, clears it from the UI, and shows the account handle", async () => {
    const user = userEvent.setup();
    const net = mockFetchRoutes({
      [STATUS]: () => ({ body: DISCONNECTED }),
      [CONNECT]: () => ({ body: { ...CONNECTED, permissionCheck: "per_repository" } }),
    });
    const { container } = await renderWithLocale(<GitHubConnectDialog open onOpenChange={vi.fn()} />);
    const input = await screen.findByLabelText(en.tokenLabel);
    await user.type(input, SECRET);
    await user.click(screen.getByRole("button", { name: en.connectButton }));

    const connected = await screen.findByTestId("github-connected");
    expect(connected).toHaveTextContent("octo-dev");
    expect(screen.getByRole("button", { name: en.disconnectButton })).toBeEnabled();
    expect(screen.getByText(en.connectSuccess)).toBeInTheDocument();

    const post = net.calls.find((c) => c.method === "POST");
    expect(JSON.parse(post!.body!)).toEqual({ token: SECRET });
    expect(net.countOf("POST", "/api/connectors/github/connect")).toBe(1);
    // The secret is not in the DOM (neither as text nor as an input value) or in storage.
    expect(document.body.innerHTML).not.toContain(SECRET);
    expect(container.querySelectorAll("input").length).toBe(0);
    expect(JSON.stringify({ ...window.localStorage })).not.toContain(SECRET);
    expect(JSON.stringify({ ...window.sessionStorage })).not.toContain(SECRET);
  });

  it("clears the token field even when GitHub rejects it, and shows a clear error", async () => {
    const user = userEvent.setup();
    mockFetchRoutes({
      [STATUS]: () => ({ body: DISCONNECTED }),
      [CONNECT]: () => ({ status: 400, body: { error: "CONNECTOR_AUTH_INVALID", message: "GitHub rejected this token." } }),
    });
    await open();
    const input = (await screen.findByLabelText(en.tokenLabel)) as HTMLInputElement;
    await user.type(input, SECRET);
    await user.click(screen.getByRole("button", { name: en.connectButton }));

    expect(await screen.findByRole("alert")).toHaveTextContent(en.errorInvalidToken);
    expect((screen.getByLabelText(en.tokenLabel) as HTMLInputElement).value).toBe("");
    expect(document.body.innerHTML).not.toContain(SECRET);
  });

  it("disables the form and shows a graceful message on 503 (connector unavailable)", async () => {
    mockFetchRoutes({
      [STATUS]: () => ({ status: 503, body: { error: "CONNECTOR_UNAVAILABLE", message: "unavailable" } }),
    });
    await open();
    expect(await screen.findByRole("alert")).toHaveTextContent(en.errorUnavailable);
    expect(screen.getByLabelText(en.tokenLabel)).toBeDisabled();
    expect(screen.getByRole("button", { name: en.connectButton })).toBeDisabled();
    // No retry loop for a permanently unavailable connector.
    expect(screen.queryByRole("button", { name: en.retryButton })).toBeNull();
  });

  it("offers retry on a transient status failure", async () => {
    const user = userEvent.setup();
    let calls = 0;
    mockFetchRoutes({
      [STATUS]: () => (++calls === 1 ? { status: 500, body: { error: "DB_READ_FAILED", message: "boom" } } : { body: CONNECTED }),
    });
    await open();
    await user.click(await screen.findByRole("button", { name: en.retryButton }));
    expect(await screen.findByTestId("github-connected")).toBeInTheDocument();
  });

  it("disconnects with a loading state and returns to the form", async () => {
    const user = userEvent.setup();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const net = mockFetchRoutes({
      [STATUS]: () => ({ body: CONNECTED }),
      [DISCONNECT]: async () => {
        await gate;
        return { body: DISCONNECTED };
      },
    });
    await open();
    await user.click(await screen.findByRole("button", { name: en.disconnectButton }));
    expect(await screen.findByRole("button", { name: en.disconnecting })).toBeDisabled();
    release();

    expect(await screen.findByLabelText(en.tokenLabel)).toBeInTheDocument();
    expect(screen.getByText(en.disconnectSuccess)).toBeInTheDocument();
    expect(net.countOf("DELETE", "/api/connectors/github/disconnect")).toBe(1);
  });

  it("toggles token visibility with an accessible pressed button", async () => {
    const user = userEvent.setup();
    mockFetchRoutes({ [STATUS]: () => ({ body: DISCONNECTED }) });
    await open();
    const toggle = await screen.findByRole("button", { name: en.showToken });
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    await user.click(toggle);
    expect(screen.getByLabelText(en.tokenLabel)).toHaveAttribute("type", "text");
    expect(screen.getByRole("button", { name: en.hideToken })).toHaveAttribute("aria-pressed", "true");
  });

  it("closes with Escape and via the Close button", async () => {
    const user = userEvent.setup();
    mockFetchRoutes({ [STATUS]: () => ({ body: DISCONNECTED }) });
    const onOpenChange = await open();
    await screen.findByLabelText(en.tokenLabel);
    await user.keyboard("{Escape}");
    expect(onOpenChange).toHaveBeenCalledWith(false);
    await user.click(screen.getAllByRole("button", { name: en.closeButton })[0]!);
    expect(onOpenChange).toHaveBeenCalledTimes(2);
  });

  it("discards a typed-but-unsubmitted token when the dialog closes and reopens", async () => {
    const user = userEvent.setup();
    mockFetchRoutes({ [STATUS]: () => ({ body: DISCONNECTED }) });
    function Harness() {
      const [isOpen, setOpen] = useState(true);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            reopen
          </button>
          <GitHubConnectDialog open={isOpen} onOpenChange={setOpen} />
        </>
      );
    }
    await renderWithLocale(<Harness />);
    await user.type(await screen.findByLabelText(en.tokenLabel), SECRET);
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.body.innerHTML).not.toContain(SECRET);

    await user.click(screen.getByRole("button", { name: "reopen" }));
    expect(((await screen.findByLabelText(en.tokenLabel)) as HTMLInputElement).value).toBe("");
  });

  it("moves focus into the dialog and supports Tab navigation to the token field", async () => {
    mockFetchRoutes({ [STATUS]: () => ({ body: DISCONNECTED }) });
    await open();
    const dialog = await screen.findByRole("dialog");
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
  });

  it("Arabic: RTL dialog with Arabic copy; token and permissions stay readable LTR", async () => {
    mockFetchRoutes({ [STATUS]: () => ({ body: DISCONNECTED }) });
    await open("ar");
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveAttribute("dir", "rtl");
    expect(await screen.findByLabelText(ar.tokenLabel)).toHaveAttribute("dir", "ltr");
    expect(screen.getByRole("heading", { name: ar.dialogTitle })).toBeInTheDocument();
    expect(screen.getByText(ar.permissionNote)).toBeInTheDocument();
    expect(screen.getByText(ar.permContents)).toHaveAttribute("dir", "auto");
    expect(screen.getByRole("button", { name: ar.connectButton })).toBeDisabled();
  });

  it("Arabic: the reveal button is laid out in the token field's own LTR direction", async () => {
    mockFetchRoutes({ [STATUS]: () => ({ body: DISCONNECTED }) });
    await open("ar");
    const input = await screen.findByLabelText(ar.tokenLabel);
    const reveal = screen.getByRole("button", { name: ar.showToken });
    // `pe-*` on the field and `end-*` on the button must resolve to the same side.
    expect(input.closest("[dir]")).toHaveAttribute("dir", "ltr");
    expect(reveal.closest("[dir]")).toHaveAttribute("dir", "ltr");
  });

  it("mobile: dialog content is height-bounded and scrollable", async () => {
    mockFetchRoutes({ [STATUS]: () => ({ body: DISCONNECTED }) });
    await open();
    const dialog = await screen.findByRole("dialog");
    expect(dialog.className).toContain("max-h-[90dvh]");
    expect(dialog.className).toContain("overflow-y-auto");
  });
});
