// @vitest-environment jsdom
import "../connectors/ui-matchers";
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TelegramAutoReplySettings } from "@/components/settings/telegram-auto-reply-settings";
import { dictionaries } from "@/config/i18n";
import type { TelegramStatusDto } from "@/config/telegram";

import { mockFetchRoutes, renderWithLocale } from "../connectors/ui-helpers";

const en = dictionaries.en.telegram;
const GET = "GET /api/connectors/telegram";
const PATCH = "PATCH /api/connectors/telegram";

const status = (overrides: Partial<TelegramStatusDto> = {}): TelegramStatusDto => ({
  botUsername: "photon_test_bot",
  isPro: true,
  linkedName: "Ali",
  botConnected: true,
  canReply: true,
  settings: { enabled: false, tone: "friendly", instructions: "", showNotice: true },
  ...overrides,
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Telegram settings", () => {
  it("says when the server does not offer the feature", async () => {
    mockFetchRoutes({ [GET]: () => ({ status: 503 }) });
    await renderWithLocale(<TelegramAutoReplySettings />);
    expect(await screen.findByText(en.unavailable)).toBeInTheDocument();
  });

  it("offers the upgrade to free users", async () => {
    mockFetchRoutes({ [GET]: () => ({ body: status({ isPro: false, linkedName: null }) }) });
    await renderWithLocale(<TelegramAutoReplySettings />);
    expect(await screen.findByRole("link", { name: en.upgrade })).toHaveAttribute("href", "/pricing");
    expect(screen.queryByRole("button", { name: en.linkButton })).toBeNull();
  });

  it("creates a link, then picks up the linked account when the user returns", async () => {
    let linked = false;
    mockFetchRoutes({
      [GET]: () => ({
        body: status(linked ? { botConnected: false } : { linkedName: null, botConnected: false }),
      }),
      "POST /api/connectors/telegram/link": () => ({ body: { url: "https://t.me/photon_test_bot?start=x" } }),
    });
    await renderWithLocale(<TelegramAutoReplySettings />);
    await userEvent.click(await screen.findByRole("button", { name: en.linkButton }));
    expect(await screen.findByRole("link", { name: en.openTelegram })).toHaveAttribute(
      "href",
      "https://t.me/photon_test_bot?start=x",
    );
    linked = true;
    window.dispatchEvent(new Event("focus"));
    expect(await screen.findByText(en.connectTitle)).toBeInTheDocument();
    expect(screen.getByText(en.linkedAs.replace("{name}", "Ali"))).toBeInTheDocument();
  });

  it("saves the switch at once and keeps unsaved text", async () => {
    const { calls } = mockFetchRoutes({
      [GET]: () => ({ body: status() }),
      [PATCH]: (_url, init) => ({
        body: status({ settings: { ...status().settings, ...JSON.parse(String(init?.body)) } }),
      }),
    });
    await renderWithLocale(<TelegramAutoReplySettings />);
    const text = await screen.findByLabelText(en.instructionsLabel);
    await userEvent.type(text, "Bags cost $20");
    await userEvent.click(screen.getByRole("switch", { name: en.enabledLabel }));
    await waitFor(() =>
      expect(screen.getByRole("switch", { name: en.enabledLabel })).toHaveAttribute("aria-checked", "true"),
    );
    expect((text as HTMLTextAreaElement).value).toBe("Bags cost $20");

    await userEvent.click(screen.getByRole("button", { name: en.save }));
    await waitFor(() => expect(screen.getByRole("button", { name: en.save })).toBeDisabled());
    expect(calls.filter((c) => c.method === "PATCH").map((c) => JSON.parse(c.body!))).toEqual([
      { enabled: true },
      { tone: "friendly", instructions: "Bags cost $20", showNotice: true },
    ]);
  });

  it("explains a missing reply permission, in Arabic too", async () => {
    mockFetchRoutes({ [GET]: () => ({ body: status({ canReply: false }) }) });
    await renderWithLocale(<TelegramAutoReplySettings />, "ar");
    expect(await screen.findByText(dictionaries.ar.telegram.cannotReply)).toBeInTheDocument();
  });
});
