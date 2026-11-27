"use client";

import { ArrowLeft } from "lucide-react";
import Link from "next/link";

import { ChatHeader } from "@/components/chat/chat-header";
import { useLocale } from "@/components/providers/locale-provider";
import { SettingsPanel } from "@/components/settings/settings-panel";
import { Button } from "@/components/ui/button";

export default function SettingsPage() {
  const { t } = useLocale();

  return (
    <div className="flex h-dvh flex-1 flex-col overflow-hidden">
      <ChatHeader />

      <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-8">
        <div className="mx-auto max-w-2xl space-y-6">
          <div className="flex items-center justify-between gap-3">
            <div className="space-y-1">
              <h1 className="text-xl font-semibold text-foreground">
                {t.settings.title}
              </h1>
              <p className="text-muted-foreground text-xs">
                {t.settings.description}
              </p>
            </div>

            <Button asChild variant="outline" size="sm">
              <Link href="/">
                <ArrowLeft className="size-3.5 rtl:rotate-180" />
                <span>{t.settings.backToChat}</span>
              </Link>
            </Button>
          </div>

          <div className="bg-card border-border rounded-2xl border p-5">
            <SettingsPanel />
          </div>
        </div>
      </div>
    </div>
  );
}
