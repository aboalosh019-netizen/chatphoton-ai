// @vitest-environment jsdom
import "../connectors/ui-matchers";
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TermsModal } from "@/components/legal/terms-modal";
import { dictionaries } from "@/config/i18n";

import { renderWithLocale } from "../connectors/ui-helpers";

let pathname = "/login";
vi.mock("next/navigation", () => ({ usePathname: () => pathname }));

const en = dictionaries.en.termsConsent;
const ar = dictionaries.ar.termsConsent;
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

beforeEach(() => {
  pathname = "/login";
  window.localStorage.clear();
});
afterEach(cleanup);

describe("TermsModal", () => {
  it.each(["/terms", "/privacy"])("does not cover %s", async (path) => {
    pathname = path;
    await renderWithLocale(<TermsModal />);
    await settle();
    expect(screen.queryByRole("dialog")).toBe(null);
  });

  it.each([
    ["en", en, ar],
    ["ar", ar, en],
  ] as const)("shows only %s copy", async (locale, shown, other) => {
    await renderWithLocale(<TermsModal />, locale);
    const dialog = await screen.findByRole("dialog", { name: shown.title });
    expect(dialog).toHaveTextContent(shown.liabilityEmphasis);
    expect(dialog.textContent).not.toContain(other.liabilityEmphasis);
    expect(dialog.textContent).not.toContain(other.accept);
  });

  it("links to both legal pages and can switch language in place", async () => {
    await renderWithLocale(<TermsModal />);
    await screen.findByRole("dialog", { name: en.title });
    expect(screen.getByRole("link", { name: en.termsLink })).toHaveAttribute("href", "/terms");
    expect(screen.getByRole("link", { name: en.privacyLink })).toHaveAttribute("href", "/privacy");
    await userEvent.click(
      screen.getByRole("button", { name: dictionaries.en.switchLanguageLabel }),
    );
    await screen.findByRole("dialog", { name: ar.title });
  });

  it("requires the checkbox, then remembers acceptance", async () => {
    const { unmount } = await renderWithLocale(<TermsModal />);
    const accept = await screen.findByRole("button", { name: en.accept });
    expect(accept).toBeDisabled();
    await userEvent.click(screen.getByRole("checkbox", { name: en.checkbox }));
    await userEvent.click(accept);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBe(null));
    unmount();
    await renderWithLocale(<TermsModal />);
    await settle();
    expect(screen.queryByRole("dialog")).toBe(null);
  });
});
