"use client";

import { Laptop, Moon, Sun, Trash2 } from "lucide-react";
import { useTheme } from "next-themes";
import { useState } from "react";

import { useLocale } from "@/components/providers/locale-provider";
import { LegalFooterLinks } from "@/components/settings/legal-document-view";
import { TelegramAutoReplySettings } from "@/components/settings/telegram-auto-reply-settings";
import { SettingsUsageSummaryCard } from "@/components/settings/usage-meter-card";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { AI_MODELS, isAllowedModelId } from "@/config/models";
import { useNexaWorkspace } from "@/hooks/use-nexa-workspace";
import { cn } from "@/lib/utils";
import { PersonaStudioTrigger } from "@/components/persona/PersonaStudio";

export function SettingsPanel() {
  const { locale, setLocale, t } = useLocale();
  const { theme, setTheme } = useTheme();
  const {
    preferences,
    updatePreferences,
    syncAppearanceToDb,
    conversations,
    clearLocalWorkspace,
    setSettingsOpen,
  } = useNexaWorkspace();

  const [systemDraft, setSystemDraft] = useState(preferences.systemInstruction);
  const currentTheme = theme ?? "dark";

  return (
    <Tabs defaultValue="general" className="w-full">
      <TabsList className="w-full justify-start overflow-x-auto">
        <TabsTrigger value="general">{t.settings.tabGeneral}</TabsTrigger>
        <TabsTrigger value="appearance">{t.settings.tabAppearance}</TabsTrigger>
        <TabsTrigger value="telegram">{t.settings.tabTelegram}</TabsTrigger>
        <TabsTrigger value="data">{t.settings.tabData}</TabsTrigger>
      </TabsList>

      {/* General tab */}
      <TabsContent value="general" className="mt-4 space-y-5">
        <SettingsUsageSummaryCard
          onNavigate={() => setSettingsOpen(false)}
        />

        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
          <div className="space-y-0.5">
            <p className="text-sm font-medium text-foreground">
              {t.settings.defaultModelLabel}
            </p>
            <p className="text-muted-foreground text-xs">
              {t.settings.defaultModelHint}
            </p>
          </div>

          <Select
            value={preferences.defaultModelId}
            onValueChange={(val) => {
              if (isAllowedModelId(val)) {
                updatePreferences({ defaultModelId: val });
              }
            }}
          >
            <SelectTrigger className="w-full sm:w-56">
              <SelectValue />
            </SelectTrigger>
            <SelectContent position="popper">
              {AI_MODELS.map((model) => (
                <SelectItem key={model.id} value={model.id}>
                  {model.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="border-border space-y-2 border-t pt-4">
          <div className="space-y-0.5">
            <label
              htmlFor="system-instruction-textarea"
              className="text-sm font-medium text-foreground"
            >
              {t.settings.systemInstructionLabel}
            </label>
            <p className="text-muted-foreground text-xs">
              {t.settings.systemInstructionHint}
            </p>
          </div>
          <Textarea
            id="system-instruction-textarea"
            value={systemDraft}
            onChange={(e) => setSystemDraft(e.target.value)}
            placeholder={t.settings.systemInstructionPlaceholder}
            maxLength={8000}
            rows={3}
            dir="auto"
          />
          <div className="flex justify-end">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={systemDraft === preferences.systemInstruction}
              onClick={() =>
                updatePreferences({ systemInstruction: systemDraft })
              }
            >
              {t.settings.saveSystemInstruction}
            </Button>
          </div>
        </div>

        <div className="border-border flex items-center justify-between gap-4 border-t pt-4">
          <div className="space-y-0.5">
            <label
              htmlFor="centered-composer-switch"
              className="text-sm font-medium text-foreground"
            >
              {t.settings.centeredComposerSetting}
            </label>
            <p className="text-muted-foreground text-xs">
              {t.settings.centeredComposerHint}
            </p>
          </div>
          <Switch
            id="centered-composer-switch"
            checked={preferences.centeredWelcomeComposer}
            onCheckedChange={(checked) =>
              updatePreferences({ centeredWelcomeComposer: checked })
            }
          />
        </div>

        <div className="border-border flex items-center justify-between gap-4 border-t pt-4">
          <div className="space-y-0.5">
            <label
              htmlFor="enter-to-send-switch"
              className="text-sm font-medium text-foreground"
            >
              {t.settings.enterToSendSetting}
            </label>
            <p className="text-muted-foreground text-xs">
              {t.settings.enterToSendHint}
            </p>
          </div>
          <Switch
            id="enter-to-send-switch"
            checked={preferences.enterToSend}
            onCheckedChange={(checked) =>
              updatePreferences({ enterToSend: checked })
            }
          />
        </div>

        <div className="border-border flex items-center justify-between gap-4 border-t pt-4">
          <div className="space-y-0.5">
            <p className="text-sm font-medium text-foreground">
              {t.persona.studioTitle}
            </p>
            <p className="text-muted-foreground text-xs">
              {t.persona.studioDescription}
            </p>
          </div>
          <PersonaStudioTrigger />
        </div>
      </TabsContent>

      {/* Appearance & Language tab */}
      <TabsContent value="appearance" className="mt-4 space-y-5">
        <div className="space-y-2.5">
          <div>
            <p className="text-sm font-medium text-foreground">
              {t.settings.themeLabel}
            </p>
            <p className="text-muted-foreground text-xs">
              {t.settings.themeHint}
            </p>
          </div>

          <div className="grid grid-cols-3 gap-2">
            {(
              [
                { id: "dark", label: t.profile.themeDark, Icon: Moon },
                { id: "light", label: t.profile.themeLight, Icon: Sun },
                { id: "system", label: t.profile.themeSystem, Icon: Laptop },
              ] as const
            ).map(({ id, label, Icon }) => {
              const active = currentTheme === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    setTheme(id);
                    syncAppearanceToDb({ theme: id });
                  }}
                  className={cn(
                    "border-border flex items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-xs font-medium transition-colors",
                    active
                      ? "border-primary bg-primary/10 text-foreground"
                      : "bg-card hover:bg-muted text-muted-foreground hover:text-foreground",
                  )}
                >
                  <Icon className="size-3.5" />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="border-border space-y-2.5 border-t pt-4">
          <div>
            <p className="text-sm font-medium text-foreground">
              {t.settings.languageLabel}
            </p>
            <p className="text-muted-foreground text-xs">
              {t.settings.languageHint}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-2">
            {(
              [
                { id: "en", label: "English (LTR)" },
                { id: "ar", label: "العربية (RTL)" },
              ] as const
            ).map(({ id, label }) => {
              const active = locale === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    setLocale(id);
                    syncAppearanceToDb({ language: id });
                  }}
                  className={cn(
                    "border-border flex items-center justify-center rounded-xl border px-3 py-2.5 text-xs font-medium transition-colors",
                    active
                      ? "border-primary bg-primary/10 text-foreground"
                      : "bg-card hover:bg-muted text-muted-foreground hover:text-foreground",
                  )}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>
      </TabsContent>

      {/* Telegram auto-reply tab (loads its data only when opened) */}
      <TabsContent value="telegram" className="mt-4">
        <TelegramAutoReplySettings onNavigate={() => setSettingsOpen(false)} />
      </TabsContent>

      {/* Workspace Data tab */}
      <TabsContent value="data" className="mt-4 space-y-4">
        <div className="bg-card border-border flex flex-col justify-between gap-3 rounded-xl border p-4 sm:flex-row sm:items-center">
          <div className="space-y-0.5">
            <p className="text-sm font-medium text-foreground">
              {t.settings.clearWorkspaceLabel}
            </p>
            <p className="text-muted-foreground text-xs">
              {t.settings.clearWorkspaceHint}
            </p>
          </div>

          <Button
            type="button"
            variant="destructive"
            size="sm"
            disabled={conversations.length === 0}
            onClick={clearLocalWorkspace}
            className="shrink-0"
          >
            <Trash2 className="size-3.5" />
            <span>{t.settings.clearWorkspaceAction}</span>
          </Button>
        </div>

        <LegalFooterLinks
          onNavigate={() => setSettingsOpen(false)}
          className="border-border justify-start border-t pt-4"
        />
      </TabsContent>
    </Tabs>
  );
}
