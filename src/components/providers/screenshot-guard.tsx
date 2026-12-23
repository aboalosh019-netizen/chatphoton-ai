"use client";

import { useEffect } from "react";

import { useLocale } from "@/components/providers/locale-provider";

const SHIELD_ATTRIBUTE = "data-capture-shield";
/** Long enough to outlast an instant capture after the shortcut is released. */
const SHORTCUT_HOLD_MS = 3000;
const FOCUS_POLL_MS = 250;
const CAPTURE_CODES = new Set(["Digit3", "Digit4", "Digit5", "KeyS"]);

/**
 * Screenshot deterrent. Browsers expose no API to block captures, so this only
 * covers the page when one is likely: a capture shortcut, or the window losing
 * focus (snipping tools, app switcher). It cannot see phone hardware buttons,
 * browser extensions, or an external camera.
 *
 * The shield is a root attribute rather than React state so it applies
 * synchronously, before the next paint.
 */
export function ScreenshotGuard() {
  const { t } = useLocale();
  const notice = t.screenshotsBlockedLabel;

  useEffect(() => {
    const root = document.documentElement;
    let holdTimer: number | undefined;
    let focusPoll: number | undefined;

    const show = () => root.setAttribute(SHIELD_ATTRIBUTE, "");
    const hide = () => {
      window.clearTimeout(holdTimer);
      window.clearInterval(focusPoll);
      root.removeAttribute(SHIELD_ATTRIBUTE);
    };
    const showForShortcut = () => {
      show();
      window.clearTimeout(holdTimer);
      holdTimer = window.setTimeout(() => {
        if (document.hasFocus()) hide();
      }, SHORTCUT_HOLD_MS);
    };

    // When focus sits in a preview iframe, the parent window gets no blur or
    // focus events as the user leaves and returns, so poll until it is back.
    const syncWithFocus = () => {
      if (document.hasFocus()) root.removeAttribute(SHIELD_ATTRIBUTE);
      else show();
    };
    const onBlur = () => {
      syncWithFocus();
      window.clearInterval(focusPoll);
      focusPoll = window.setInterval(syncWithFocus, FOCUS_POLL_MS);
    };

    // Returning to a visible page always reveals it: some mobile browsers skip
    // the window `focus` event, which would leave the shield stuck.
    const onVisibilityChange = () => (document.hidden ? show() : hide());

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "PrintScreen") {
        showForShortcut();
        return;
      }
      // macOS and Windows swallow the final key of Cmd+Shift+4 / Win+Shift+S,
      // so the held modifiers are the only signal the page receives.
      const modifiersOnly =
        event.metaKey &&
        event.shiftKey &&
        (event.key === "Meta" || event.key === "Shift");
      const captureKey =
        event.shiftKey &&
        ((event.metaKey && CAPTURE_CODES.has(event.code)) ||
          (event.ctrlKey && event.code === "KeyS"));
      if (modifiersOnly || captureKey) showForShortcut();
      else hide();
    };

    // Windows reports PrintScreen on key-up only, after the image has already
    // reached the clipboard, so replace it.
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key !== "PrintScreen") return;
      showForShortcut();
      navigator.clipboard?.writeText(notice).catch(() => {});
    };

    window.addEventListener("blur", onBlur);
    window.addEventListener("focus", hide);
    window.addEventListener("pointerdown", hide, true);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", onKeyUp, true);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("focus", hide);
      window.removeEventListener("pointerdown", hide, true);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("keyup", onKeyUp, true);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      hide();
    };
  }, [notice]);

  return (
    <div aria-hidden="true" className="cp-capture-shield">
      <p>{notice}</p>
    </div>
  );
}
