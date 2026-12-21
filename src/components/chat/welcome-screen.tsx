"use client";

import { ArrowUpRight, PanelBottom, Rows2 } from "lucide-react";
import { useSyncExternalStore } from "react";

import { ChatComposer } from "@/components/chat/chat-composer";
import { useLocale } from "@/components/providers/locale-provider";
import { NexaLogo } from "@/components/sidebar/nexa-logo";
import { siteConfig } from "@/config/site";
import { useNexaWorkspace } from "@/hooks/use-nexa-workspace";

function subscribeNoop(): () => void {
  return () => {};
}

function getClientDayPeriod(): "morning" | "afternoon" | "evening" {
  if (typeof window === "undefined") return "morning";
  const hour = new Date().getHours();
  if (hour < 12) return "morning";
  if (hour < 18) return "afternoon";
  return "evening";
}

function getServerDayPeriod(): "morning" | "afternoon" | "evening" {
  return "morning";
}

export function WelcomeScreen() {
  const { t } = useLocale();
  const { preferences, updatePreferences, applySuggestedPrompt } =
    useNexaWorkspace();

  const period = useSyncExternalStore(
    subscribeNoop,
    getClientDayPeriod,
    getServerDayPeriod,
  );

  const greeting =
    period === "morning"
      ? t.welcome.greetingMorning
      : period === "afternoon"
        ? t.welcome.greetingAfternoon
        : t.welcome.greetingEvening;

  return (
    <div className="flex flex-1 flex-col items-center px-4 py-8 sm:px-6">
      <div className="relative m-auto flex w-full max-w-3xl flex-col items-center gap-8">
        <div aria-hidden="true" className="cp-workspace-backdrop pointer-events-none absolute -inset-x-[50vw] -top-24 -z-20 h-[480px]" />
        {/* Brand + Personalized Greeting + Tagline */}
        <div className="flex flex-col items-center gap-3 text-center">
          <div className="relative flex flex-col items-center gap-2">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute left-1/2 top-1/2 -z-10 size-40 -translate-x-1/2 -translate-y-1/2 rounded-full opacity-70 blur-2xl"
              style={{
                background:
                  "radial-gradient(circle, var(--photon-halo) 0%, transparent 70%)",
              }}
            />
            <NexaLogo showWordmark={false} size="lg" />
            <span className="text-foreground text-sm font-semibold tracking-tight">
              {siteConfig.name}
            </span>
          </div>

          <div className="space-y-1.5">
            <p className="text-accent-blue text-xs font-medium tracking-wide uppercase rtl:tracking-normal">
              {greeting}
            </p>
            <h1 className="text-3xl font-semibold tracking-tight text-foreground sm:text-4xl ltr:from-foreground ltr:to-accent-blue ltr:bg-gradient-to-r ltr:bg-clip-text ltr:text-transparent">
              {t.welcome.tagline}
            </h1>
            <p className="text-muted-foreground max-w-lg text-sm leading-relaxed">
              {t.welcome.subtitle}
            </p>
          </div>

          {/* Centered vs Bottom composer layout toggle */}
          <button
            type="button"
            onClick={() =>
              updatePreferences({
                centeredWelcomeComposer: !preferences.centeredWelcomeComposer,
              })
            }
            className="cp-surface text-muted-foreground hover:text-foreground hover:border-foreground/20 mt-1 inline-flex min-h-9 items-center gap-1.5 rounded-full px-3.5 py-1 text-[11px] transition-colors"
          >
            {preferences.centeredWelcomeComposer ? (
              <>
                <PanelBottom className="size-3" />
                <span>{t.welcome.dockedComposerLabel}</span>
              </>
            ) : (
              <>
                <Rows2 className="size-3" />
                <span>{t.welcome.centeredComposerLabel}</span>
              </>
            )}
          </button>
        </div>

        {/* Centered composer option */}
        {preferences.centeredWelcomeComposer && (
          <ChatComposer layoutMode="centered" />
        )}

        {/* Clickable suggested prompt cards */}
        <section
          aria-label={t.welcome.promptsHeading}
          className="w-full space-y-2.5"
        >
          <h2 className="text-muted-foreground px-1 text-xs font-medium">
            {t.welcome.promptsHeading}
          </h2>
          <div className="flex snap-x snap-mandatory gap-2.5 overflow-x-auto sm:grid sm:grid-cols-2 sm:overflow-visible">
            {t.welcome.suggestedPrompts.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => applySuggestedPrompt(item.prompt)}
                className="cp-surface cp-lift hover:bg-accent/40 w-[78%] shrink-0 snap-start sm:w-auto group flex min-h-24 flex-col justify-between gap-2 rounded-2xl p-4 text-start"
              >
                <div className="flex w-full items-center justify-between gap-2">
                  <span className="bg-primary/10 text-primary rounded-full px-2 py-0.5 text-[11px] font-medium">
                    {item.category}
                  </span>
                  <ArrowUpRight className="text-muted-foreground group-hover:text-foreground size-3.5 shrink-0 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5 rtl:-scale-x-100 rtl:group-hover:-translate-x-0.5" />
                </div>
                <p className="text-sm font-medium text-foreground">
                  {item.title}
                </p>
                <p className="text-muted-foreground line-clamp-2 text-xs leading-relaxed">
                  {item.prompt}
                </p>
              </button>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
