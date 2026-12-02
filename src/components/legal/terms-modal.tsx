"use client";

import { useEffect, useState } from "react";

const TERMS_STORAGE_KEY = "chatphoton_terms_accepted_v1";

export function TermsModal() {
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

  if (accepted) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="terms-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
    >
      <div
        dir="rtl"
        className="w-full max-w-md rounded-2xl border border-zinc-800 bg-zinc-950 p-6 text-zinc-100 shadow-2xl"
      >
        <h2
          id="terms-modal-title"
          className="mb-3 text-xl font-bold text-white"
        >
          شروط الاستخدام وإخلاء المسؤولية
        </h2>

        <div className="mb-5 space-y-2.5 text-sm leading-relaxed text-zinc-300">
          <p>
            يوفر <strong>ChatPhoton AI</strong> واجهة للوصول إلى نماذج ذكاء
            اصطناعي متنوعة، بما في ذلك نماذج مفتوحة المصدر ذات قيود مخففة.
          </p>
          <ul className="list-disc space-y-1.5 pr-5 text-zinc-400">
            <li>
              إدارة الموقع <strong>غير مسؤولة نهائياً</strong> عن أي سوء استخدام
              للنماذج أو عن أي محتوى يتم توليده بناءً على أوامر المستخدم.
            </li>
            <li>
              يتحمل المستخدم وحده كامل المسؤولية القانونية والأخلاقية عن جميع
              الأوامر والنتائج وطريقة استخدامها.
            </li>
            <li>
              يُمنع استخدام المنصة في أي نشاط غير قانوني أو يلحق ضرراً
              بالآخرين.
            </li>
          </ul>
          <p dir="ltr" className="pt-1 text-xs text-zinc-500">
            By continuing, you acknowledge that ChatPhoton AI is not liable for
            any misuse or AI-generated outputs; you bear full responsibility.
          </p>
        </div>

        <label className="mb-5 flex cursor-pointer items-start gap-2.5 text-sm text-zinc-200">
          <input
            type="checkbox"
            checked={checked}
            onChange={(e) => setChecked(e.target.checked)}
            className="mt-0.5 h-4 w-4 accent-emerald-500"
          />
          <span>قرأت الشروط وأتحمل كامل المسؤولية عن استخدامي للموقع.</span>
        </label>

        <button
          type="button"
          onClick={handleAccept}
          disabled={!checked}
          className="w-full rounded-xl bg-emerald-600 py-2.5 text-sm font-semibold text-white transition hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-40"
        >
          أوافق وأدخل إلى المحادثة
        </button>
      </div>
    </div>
  );
}
