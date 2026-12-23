// @vitest-environment jsdom
import { cleanup, fireEvent } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ScreenshotGuard } from "@/components/providers/screenshot-guard";
import { dictionaries } from "@/config/i18n";

import { renderWithLocale } from "../connectors/ui-helpers";

const shielded = () => document.documentElement.hasAttribute("data-capture-shield");

let focused = true;
let hidden = false;
const writeText = vi.fn(async () => {});

beforeEach(async () => {
  focused = true;
  hidden = false;
  writeText.mockClear();
  vi.useFakeTimers();
  vi.spyOn(document, "hasFocus").mockImplementation(() => focused);
  vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("ScreenshotGuard", () => {
  it("covers the page while the window is unfocused", async () => {
    await renderWithLocale(<ScreenshotGuard />);
    expect(shielded()).toBe(false);
    focused = false;
    fireEvent.blur(window);
    expect(shielded()).toBe(true);
    focused = true;
    fireEvent.focus(window);
    expect(shielded()).toBe(false);
  });

  it("follows focus held by a preview iframe as the user leaves and returns", async () => {
    await renderWithLocale(<ScreenshotGuard />);
    fireEvent.blur(window);
    vi.advanceTimersByTime(1000);
    expect(shielded()).toBe(false);
    focused = false;
    vi.advanceTimersByTime(300);
    expect(shielded()).toBe(true);
    focused = true;
    vi.advanceTimersByTime(300);
    expect(shielded()).toBe(false);
  });

  it("reveals the page on return even without a focus event", async () => {
    await renderWithLocale(<ScreenshotGuard />);
    hidden = true;
    fireEvent(document, new Event("visibilitychange"));
    expect(shielded()).toBe(true);
    hidden = false;
    fireEvent(document, new Event("visibilitychange"));
    expect(shielded()).toBe(false);
  });

  it("covers on capture shortcuts and clears after the hold", async () => {
    await renderWithLocale(<ScreenshotGuard />);
    fireEvent.keyDown(window, { key: "Shift", metaKey: true, shiftKey: true });
    expect(shielded()).toBe(true);
    vi.advanceTimersByTime(3000);
    expect(shielded()).toBe(false);
  });

  it("does not cover for ordinary typing or other Cmd+Shift shortcuts", async () => {
    await renderWithLocale(<ScreenshotGuard />);
    fireEvent.keyDown(window, { key: "S", code: "KeyS", shiftKey: true });
    fireEvent.keyDown(window, { key: "c", code: "KeyC", metaKey: true });
    expect(shielded()).toBe(false);
    fireEvent.keyDown(window, { key: "Shift", metaKey: true, shiftKey: true });
    fireEvent.keyDown(window, { key: "z", code: "KeyZ", metaKey: true, shiftKey: true });
    expect(shielded()).toBe(false);
  });

  it("replaces a PrintScreen capture on the clipboard with the localized notice", async () => {
    await renderWithLocale(<ScreenshotGuard />, "ar");
    fireEvent.keyUp(window, { key: "PrintScreen" });
    expect(shielded()).toBe(true);
    expect(writeText).toHaveBeenCalledWith(dictionaries.ar.screenshotsBlockedLabel);
  });

  it("removes the shield and listeners on unmount", async () => {
    const { unmount } = await renderWithLocale(<ScreenshotGuard />);
    focused = false;
    fireEvent.blur(window);
    unmount();
    expect(shielded()).toBe(false);
    fireEvent.blur(window);
    expect(shielded()).toBe(false);
  });
});
