// @vitest-environment jsdom
import "./ui-matchers";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resetConnectionStore } from "@/components/connectors/connection-store";
import { safePullRequestUrl } from "@/components/connectors/github-api";
import { ProposalCards } from "@/components/connectors/proposal-cards";
import { collectProposalSeeds } from "@/components/connectors/proposal-data";
import { dictionaries } from "@/config/i18n";
import type { ToolInvocation } from "@/types/chat";

import {
  PROPOSAL_ID,
  mockFetchRoutes,
  proposalDto,
  proposalInvocation,
  renderWithLocale,
  type RouteHandler,
} from "./ui-helpers";

const en = dictionaries.en.connectors;
const ar = dictionaries.ar.connectors;
const PR_URL = "https://github.com/octo/demo/pull/42";
const GET = `GET /api/connectors/github/proposals/${PROPOSAL_ID}`;
const APPLY = `POST /api/connectors/github/proposals/${PROPOSAL_ID}/apply`;
const REJECT = `POST /api/connectors/github/proposals/${PROPOSAL_ID}/reject`;

const invocations = [proposalInvocation()] as unknown as ToolInvocation[];

async function renderCards(
  routes: Record<string, RouteHandler>,
  locale: "en" | "ar" = "en",
  handlers: { onRequestFresh?: () => void; onReconnect?: () => void } = {},
) {
  const net = mockFetchRoutes({ [GET]: () => ({ body: proposalDto() }), ...routes });
  const onRequestFresh = handlers.onRequestFresh ?? vi.fn();
  const onReconnect = handlers.onReconnect ?? vi.fn();
  const view = await renderWithLocale(
    <ProposalCards invocations={invocations} onRequestFresh={onRequestFresh} onReconnect={onReconnect} />,
    locale,
  );
  await screen.findByText(en.proposalApprove).catch(() => undefined);
  return { net, onRequestFresh, onReconnect, view };
}

beforeEach(() => resetConnectionStore());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("structured proposal data (no prose parsing)", () => {
  it("builds seeds only from successful connector_proposal data with a UUID id", () => {
    expect(collectProposalSeeds(invocations)).toHaveLength(1);
    const bad: ToolInvocation[] = [
      { callId: "1", toolName: "x", args: {}, status: "success", summary: `Proposal [${PROPOSAL_ID}]` },
      { ...(proposalInvocation() as unknown as ToolInvocation), status: "error" },
      proposalInvocation({ proposalId: "not-a-uuid" }) as unknown as ToolInvocation,
      proposalInvocation({ kind: "other" }) as unknown as ToolInvocation,
    ];
    expect(collectProposalSeeds(bad)).toHaveLength(0);
  });

  it("renders nothing for messages without a structured proposal", async () => {
    const net = mockFetchRoutes({});
    const view = await renderWithLocale(
      <ProposalCards invocations={[]} onRequestFresh={vi.fn()} onReconnect={vi.fn()} />,
    );
    expect(view.container.querySelector("[data-testid=proposal-card]")).toBeNull();
    expect(net.fn).not.toHaveBeenCalled();
  });
});

describe("hydration and rendering", () => {
  it("shows a loading state, then hydrates PR title, repo, base branch and files from GET /proposals/[id]", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    mockFetchRoutes({
      [GET]: async () => {
        await gate;
        return { body: proposalDto() };
      },
    });
    await renderWithLocale(
      <ProposalCards invocations={invocations} onRequestFresh={vi.fn()} onReconnect={vi.fn()} />,
    );
    expect(screen.getByRole("status")).toHaveTextContent(en.proposalLoading);
    // Approval is impossible until the diff has been loaded.
    expect(screen.queryByRole("button", { name: en.proposalApprove })).toBeNull();
    release();

    expect(await screen.findByRole("button", { name: en.proposalApprove })).toBeEnabled();
    expect(screen.getByText("Update app constant")).toBeInTheDocument();
    expect(screen.getByText("octo/demo")).toBeInTheDocument();
    expect(screen.getByText("main")).toBeInTheDocument();
    expect(screen.getAllByTestId("proposal-file")).toHaveLength(2);
    expect(screen.getByTestId("proposal-status")).toHaveTextContent(en.proposalStatusPending);
  });

  it("never auto-executes: rendering and hydrating issue no apply/reject request", async () => {
    const { net } = await renderCards({});
    expect(net.countOf("GET", `/api/connectors/github/proposals/${PROPOSAL_ID}`)).toBe(1);
    expect(net.calls.filter((c) => c.method === "POST")).toHaveLength(0);
  });

  it("expands a file into a unified diff with +/- lines inside a dir=ltr block", async () => {
    const user = userEvent.setup();
    await renderCards({});
    const toggle = screen.getByRole("button", { name: /src\/app\.ts/ });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");

    const block = screen.getByLabelText("src/app.ts");
    expect(block).toHaveAttribute("dir", "ltr");
    expect(within(block).getByText("+const b = 3;")).toHaveAttribute("data-diff-line", "added");
    expect(within(block).getByText("-const b = 2;")).toHaveAttribute("data-diff-line", "removed");
    expect(within(block).getByText("@@ -1,2 +1,2 @@")).toHaveAttribute("data-diff-line", "hunk");
  });

  it("flags sensitive files with an explicit badge and warning", async () => {
    const user = userEvent.setup();
    await renderCards({});
    const badges = screen.getAllByTestId("sensitive-badge");
    expect(badges).toHaveLength(1);
    expect(badges[0]).toHaveTextContent(en.proposalSensitiveBadge);
    await user.click(screen.getByRole("button", { name: /\.github\/workflows\/ci\.yml/ }));
    expect(screen.getByRole("note")).toHaveTextContent(en.proposalSensitiveWarning);
  });

  it("disables approval and shows a tamper warning when integrity failed (reject stays available)", async () => {
    await renderCards({ [GET]: () => ({ body: proposalDto({ integrity: "failed" }) }) });
    expect(await screen.findByTestId("integrity-warning")).toHaveTextContent(en.proposalIntegrityFailed);
    expect(screen.getByRole("button", { name: en.proposalApprove })).toBeDisabled();
    expect(screen.getByRole("button", { name: en.proposalReject })).toBeEnabled();
  });

  it("shows a retryable error when hydration fails and recovers on retry", async () => {
    const user = userEvent.setup();
    let attempts = 0;
    await renderCards({
      [GET]: () => (++attempts === 1 ? { status: 500, body: { error: "DB_READ_FAILED" } } : { body: proposalDto() }),
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(en.proposalLoadError);
    await user.click(screen.getByRole("button", { name: en.retryButton }));
    expect(await screen.findByRole("button", { name: en.proposalApprove })).toBeEnabled();
  });

  it("reflects a server-reported applied status with a validated PR link on reload", async () => {
    await renderCards({
      [GET]: () => ({ body: proposalDto({ status: "applied", prUrl: PR_URL, prNumber: 42 }) }),
    });
    const link = await screen.findByRole("link", { name: /42/ });
    expect(link).toHaveAttribute("href", PR_URL);
    expect(screen.queryByRole("button", { name: en.proposalApprove })).toBeNull();
  });
});

describe("explicit approve / reject", () => {
  it("200: approve calls /apply once, then shows the PR link with safe attributes", async () => {
    const user = userEvent.setup();
    const { net } = await renderCards({
      [APPLY]: () => ({ body: { proposalId: PROPOSAL_ID, status: "applied", prUrl: PR_URL, prNumber: 42 } }),
    });
    await user.click(screen.getByRole("button", { name: en.proposalApprove }));

    const link = await screen.findByRole("link", { name: /42/ });
    expect(link).toHaveAttribute("href", PR_URL);
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(screen.getByTestId("proposal-status")).toHaveTextContent(en.proposalStatusApplied);
    expect(net.countOf("POST", `/api/connectors/github/proposals/${PROPOSAL_ID}/apply`)).toBe(1);
    expect(screen.queryByRole("button", { name: en.proposalApprove })).toBeNull();
  });

  it("never renders an href for a PR URL that fails the strict pattern", async () => {
    const user = userEvent.setup();
    await renderCards({
      [APPLY]: () => ({
        body: { proposalId: PROPOSAL_ID, status: "applied", prUrl: "https://evil.example/octo/demo/pull/1", prNumber: 1 },
      }),
    });
    await user.click(screen.getByRole("button", { name: en.proposalApprove }));
    await waitFor(() => expect(screen.getByTestId("proposal-status")).toHaveTextContent(en.proposalStatusApplied));
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("validates PR URLs with the exact github.com pull-request pattern", () => {
    expect(safePullRequestUrl(PR_URL)).toBe(PR_URL);
    for (const bad of [
      "http://github.com/o/r/pull/1",
      "https://github.com/o/r/pull/abc",
      "https://github.com/o/r/pull/1/files",
      "https://github.com/o/r/issues/1",
      "https://github.com.evil.com/o/r/pull/1",
      "javascript:alert(1)",
      "https://github.com/o/r/pull/1 ",
      "https://github.com/o/r/pull/1\n",
      null,
      42,
    ]) {
      expect(safePullRequestUrl(bad)).toBeNull();
    }
  });

  it("202 applied_unpersisted: shows the PR link plus an unpersisted-status notice", async () => {
    const user = userEvent.setup();
    await renderCards({
      [APPLY]: () => ({
        status: 202,
        body: { proposalId: PROPOSAL_ID, status: "applied_unpersisted", prUrl: PR_URL, prNumber: 42 },
      }),
    });
    await user.click(screen.getByRole("button", { name: en.proposalApprove }));
    expect(await screen.findByRole("link", { name: /42/ })).toHaveAttribute("href", PR_URL);
    expect(screen.getByTestId("unpersisted-notice")).toHaveTextContent(en.proposalUnpersistedNotice);
    expect(screen.getByTestId("proposal-card")).toHaveAttribute("data-status", "applied_unpersisted");
  });

  it("disables both buttons while in flight so duplicate clicks send one request", async () => {
    const user = userEvent.setup();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const { net } = await renderCards({
      [APPLY]: async () => {
        await gate;
        return { body: { proposalId: PROPOSAL_ID, status: "applied", prUrl: PR_URL, prNumber: 42 } };
      },
    });
    const approve = screen.getByRole("button", { name: en.proposalApprove });
    await user.click(approve);
    await user.click(approve);
    await user.dblClick(approve);

    expect(screen.getByRole("button", { name: en.proposalApproving })).toBeDisabled();
    expect(screen.getByRole("button", { name: en.proposalReject })).toBeDisabled();
    expect(net.countOf("POST", `/api/connectors/github/proposals/${PROPOSAL_ID}/apply`)).toBe(1);
    release();
    await screen.findByRole("link", { name: /42/ });
  });

  it("409 CONNECTOR_AUTH_INVALID: prompts reconnect and allows an explicit retry", async () => {
    const user = userEvent.setup();
    let calls = 0;
    const { onReconnect } = await renderCards({
      [APPLY]: () =>
        ++calls === 1
          ? { status: 409, body: { error: "CONNECTOR_AUTH_INVALID", message: "x", retryable: true } }
          : { body: { proposalId: PROPOSAL_ID, status: "applied", prUrl: PR_URL, prNumber: 7 } },
    });
    await user.click(screen.getByRole("button", { name: en.proposalApprove }));
    expect(await screen.findByTestId("proposal-error")).toHaveTextContent(en.proposalReconnectPrompt);

    await user.click(screen.getByRole("button", { name: en.proposalReconnect }));
    expect(onReconnect).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: en.proposalRetry }));
    expect(await screen.findByRole("link", { name: /7/ })).toBeInTheDocument();
    expect(calls).toBe(2);
  });

  it("409 CONNECTOR_NOT_CONNECTED: prompts reconnect", async () => {
    const user = userEvent.setup();
    await renderCards({
      [APPLY]: () => ({ status: 409, body: { error: "CONNECTOR_NOT_CONNECTED", message: "x", retryable: true } }),
    });
    await user.click(screen.getByRole("button", { name: en.proposalApprove }));
    expect(await screen.findByRole("button", { name: en.proposalReconnect })).toBeInTheDocument();
  });

  it("410 PROPOSAL_EXPIRED: offers a fresh proposal instead of retry", async () => {
    const user = userEvent.setup();
    const { onRequestFresh } = await renderCards({
      [APPLY]: () => ({ status: 410, body: { error: "PROPOSAL_EXPIRED", message: "old", retryable: false } }),
    });
    await user.click(screen.getByRole("button", { name: en.proposalApprove }));
    expect(await screen.findByTestId("proposal-error")).toHaveTextContent(en.proposalExpired);
    expect(screen.queryByRole("button", { name: en.proposalRetry })).toBeNull();
    expect(screen.queryByRole("button", { name: en.proposalApprove })).toBeNull();

    await user.click(screen.getByRole("button", { name: en.proposalRequestFresh }));
    expect(onRequestFresh).toHaveBeenCalledWith({ title: "Update app constant", baseBranch: "main" });
  });

  it("retryable:false (BASE_SHA_DRIFT): offers a fresh proposal and never a retry", async () => {
    const user = userEvent.setup();
    const { net } = await renderCards({
      [APPLY]: () => ({ status: 409, body: { error: "BASE_SHA_DRIFT", message: "drift", retryable: false } }),
    });
    await user.click(screen.getByRole("button", { name: en.proposalApprove }));
    expect(await screen.findByTestId("proposal-error")).toHaveTextContent(en.proposalNotRetryable);
    expect(screen.getByRole("button", { name: en.proposalRequestFresh })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: en.proposalRetry })).toBeNull();
    expect(screen.queryByRole("button", { name: en.proposalApprove })).toBeNull();
    expect(net.countOf("POST", `/api/connectors/github/proposals/${PROPOSAL_ID}/apply`)).toBe(1);
  });

  it("retryable generic failure keeps Approve available via an explicit Retry", async () => {
    const user = userEvent.setup();
    let calls = 0;
    await renderCards({
      [APPLY]: () =>
        ++calls === 1
          ? { status: 502, body: { error: "CONNECTOR_UPSTREAM_ERROR", message: "GitHub is down", retryable: true } }
          : { body: { proposalId: PROPOSAL_ID, status: "applied", prUrl: PR_URL, prNumber: 3 } },
    });
    await user.click(screen.getByRole("button", { name: en.proposalApprove }));
    expect(await screen.findByTestId("proposal-error")).toHaveTextContent("GitHub is down");
    await user.click(screen.getByRole("button", { name: en.proposalRetry }));
    expect(await screen.findByRole("link", { name: /3/ })).toBeInTheDocument();
  });

  it("reject: calls /reject once and shows the server-confirmed rejected state", async () => {
    const user = userEvent.setup();
    const { net } = await renderCards({
      [REJECT]: () => ({ body: { proposalId: PROPOSAL_ID, status: "rejected", replayed: false } }),
    });
    await user.click(screen.getByRole("button", { name: en.proposalReject }));
    expect(await screen.findByText(en.proposalRejectedNotice)).toBeInTheDocument();
    expect(screen.getByTestId("proposal-status")).toHaveTextContent(en.proposalStatusRejected);
    expect(net.countOf("POST", `/api/connectors/github/proposals/${PROPOSAL_ID}/reject`)).toBe(1);
    expect(net.countOf("POST", `/api/connectors/github/proposals/${PROPOSAL_ID}/apply`)).toBe(0);
  });

  it("does not claim success on a failed reject (no optimistic state)", async () => {
    const user = userEvent.setup();
    await renderCards({
      [REJECT]: () => ({ status: 500, body: { error: "DB_WRITE_FAILED", message: "Connector storage request failed." } }),
    });
    await user.click(screen.getByRole("button", { name: en.proposalReject }));
    expect(await screen.findByTestId("proposal-error")).toBeInTheDocument();
    expect(screen.getByTestId("proposal-status")).toHaveTextContent(en.proposalStatusPending);
  });
});

describe("keyboard, RTL and mobile basics", () => {
  it("is operable by keyboard: file toggles and actions are focusable buttons", async () => {
    const user = userEvent.setup();
    await renderCards({});
    await user.tab();
    expect(screen.getByRole("button", { name: /src\/app\.ts/ })).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("button", { name: /src\/app\.ts/ })).toHaveAttribute("aria-expanded", "true");
    // The scrollable diff block itself is keyboard-reachable.
    await user.tab();
    expect(screen.getByLabelText("src/app.ts")).toHaveFocus();
  });

  it("Arabic: card is RTL with Arabic labels and buttons; diff and repo stay LTR", async () => {
    const user = userEvent.setup();
    await renderCards({}, "ar");
    const card = await screen.findByTestId("proposal-card");
    expect(card).toHaveAttribute("dir", "rtl");
    expect(await screen.findByRole("button", { name: ar.proposalApprove })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: ar.proposalReject })).toBeInTheDocument();
    expect(screen.getByText("octo/demo")).toHaveAttribute("dir", "ltr");

    await user.click(screen.getByRole("button", { name: /src\/app\.ts/ }));
    expect(screen.getByLabelText("src/app.ts")).toHaveAttribute("dir", "ltr");
  });

  it("mobile: action buttons stack full-width on small screens (flex-col) and have 40px touch height", async () => {
    await renderCards({});
    const approve = screen.getByRole("button", { name: en.proposalApprove });
    expect(approve.className).toContain("h-10");
    expect(approve.parentElement?.className).toContain("flex-col");
    expect(approve.parentElement?.className).toContain("sm:flex-row");
  });
});
