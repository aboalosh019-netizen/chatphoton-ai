"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

import { useLocale } from "@/components/providers/locale-provider";

const TERMS_STORAGE_KEY = "chatphoton_terms_accepted_v1";

/** Pages a visitor must be able to read before agreeing to them. */
const LEGAL_PATHS = new Set(["/terms", "/privacy"]);

export function TermsModal() {
  const pathname = usePathname();
  const { t, toggleLocale } = useLocale();
  const [accepted, setAccepted] = useState(true);
  const [checked, setChecked] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        const saved = window.localStorage.getItem(TERMS_STORAGE_KEY);
        if (saved !== "true") {
          setAccepted(false);
        }
      } catch {
        setAccepted(false);
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  const handleAccept = () => {
    try {
      window.localStorage.setItem(TERMS_STORAGE_KEY, "true");
    } catch {
      // Ignore storage quota errors in private mode.
    }
    setAccepted(true);
  };

  if (accepted || LEGAL_PATHS.has(pathname)) return null;

  const copy = t.termsConsent;
  const linkClassName =
    "rounded-sm text-emerald-400 underline underline-offset-4 hover:text-emerald-300";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="terms-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
    >
      <div className="max-h-full w-full max-w-md overflow-y-auto rounded-2xl border border-zinc-800 bg-zinc-950 p-6 text-zinc-100 shadow-2xl">
        <div className="mb-3 flex items-start justify-between gap-4">
          <h2 id="terms-modal-title" className="text-xl font-bold text-white">
            {copy.title}
          </h2>
          <button
            type="button"
            onClick={toggleLocale}
            className="shrink-0 rounded-lg border border-zinc-700 px-2.5 py-1 text-sm text-zinc-300 transition hover:bg-zinc-800 hover:text-white"
          >
            {t.switchLanguageLabel}
          </button>
        </div>

        <div className="mb-5 space-y-2.5 text-sm leading-relaxed text-zinc-300">
          <p>{copy.intro}</p>
          <ul className="list-disc space-y-1.5 ps-5 text-zinc-400">
            <li>
              {copy.liabilityBefore} <strong>{copy.liabilityEmphasis}</strong>{" "}
              {copy.liabilityAfter}
            </li>
            <li>{copy.responsibility}</li>
            <li>{copy.prohibitedUse}</li>
          </ul>
          <p className="flex flex-wrap gap-x-4 gap-y-1 pt-1">
            <Link href="/terms" className={linkClassName}>
              {copy.termsLink}
            </Link>
            <Link href="/privacy" className={linkClassName}>
              {copy.privacyLink}
            </Link>
          </p>
        </div>

        <label className="mb-5 flex cursor-pointer items-start gap-2.5 text-sm text-zinc-200">
          <input
            type="checkbox"
            checked={checked}
            onChange={(e) => setChecked(e.target.checked)}
            className="mt-0.5 h-4 w-4 shrink-0 accent-emerald-500"
          />
          <span>{copy.checkbox}</span>
        </label>

        <button
          type="button"
          onClick={handleAccept}
          disabled={!checked}
          className="w-full rounded-xl bg-emerald-600 py-2.5 text-sm font-semibold text-white transition hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {copy.accept}
        </button>
      </div>
    </div>
  );
}
