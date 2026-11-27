"use client";

import Link from "next/link";

import { useLocale } from "@/components/providers/locale-provider";
import { SettingsPanel } from "@/components/settings/settings-panel";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useNexaWorkspace } from "@/hooks/use-nexa-workspace";

export function SettingsDialog() {
  const { t } = useLocale();
  const { settingsOpen, setSettingsOpen } = useNexaWorkspace();

  return (
    <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t.settings.title}</DialogTitle>
          <DialogDescription>{t.settings.description}</DialogDescription>
        </DialogHeader>

        <SettingsPanel />

        <DialogFooter className="sm:justify-between">
          <Button
            asChild
            variant="ghost"
            size="sm"
            onClick={() => setSettingsOpen(false)}
          >
            <Link href="/settings">{t.nav.settings} ↗</Link>
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => setSettingsOpen(false)}
          >
            {t.dialogs.cancel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
