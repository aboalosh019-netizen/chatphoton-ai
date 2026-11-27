import type { ReactNode } from "react";

import { SettingsDialog } from "@/components/settings/settings-dialog";
import { AppSidebar, MobileSidebar } from "@/components/sidebar/app-sidebar";
import { NexaWorkspaceProvider } from "@/hooks/use-nexa-workspace";

export default function DashboardLayout({
  children,
}: Readonly<{ children: ReactNode }>) {
  return (
    <NexaWorkspaceProvider>
      <div className="bg-background text-foreground flex min-h-dvh w-full overflow-hidden">
        <AppSidebar />
        <MobileSidebar />
        <main className="flex min-w-0 flex-1 flex-col">{children}</main>
        <SettingsDialog />
      </div>
    </NexaWorkspaceProvider>
  );
}
