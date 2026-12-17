import { redirect } from "next/navigation";
import { Suspense, type ReactNode } from "react";

import { SettingsDialog } from "@/components/settings/settings-dialog";
import { ProUpgradeDialog } from "@/components/settings/usage-meter-card";
import { AppSidebar, MobileSidebar } from "@/components/sidebar/app-sidebar";
import { Skeleton } from "@/components/ui/skeleton";
import { NexaWorkspaceProvider } from "@/hooks/use-nexa-workspace";
import { loadWorkspaceBootstrap } from "@/lib/supabase/server";

async function AuthenticatedWorkspaceShell({
  children,
}: {
  readonly children: ReactNode;
}) {
  const bootstrap = await loadWorkspaceBootstrap();

  // Defense-in-depth server check alongside `src/proxy.ts`: when Supabase is
  // configured, require an authenticated server-verified session.
  if (bootstrap.supabaseConfigured && !bootstrap.userProfile) {
    redirect("/login");
  }

  return (
    <NexaWorkspaceProvider bootstrap={bootstrap}>
      <div className="bg-background text-foreground flex min-h-dvh w-full overflow-hidden">
        <AppSidebar />
        <MobileSidebar />
        <main id="main-content" tabIndex={-1} className="flex min-w-0 flex-1 flex-col outline-none">{children}</main>
        <SettingsDialog />
        <ProUpgradeDialog />
      </div>
    </NexaWorkspaceProvider>
  );
}

function DashboardShellFallback() {
  return (
    <div className="bg-background flex min-h-dvh w-full overflow-hidden">
      <div className="bg-sidebar border-sidebar-border hidden w-72 shrink-0 flex-col gap-3 border-e p-4 md:flex">
        <Skeleton className="h-8 w-32 rounded-lg" />
        <Skeleton className="h-9 w-full rounded-lg" />
        <Skeleton className="h-8 w-full rounded-lg" />
      </div>
      <div className="flex flex-1 flex-col">
        <div className="border-border flex h-14 items-center justify-between border-b px-4">
          <Skeleton className="h-5 w-28" />
          <Skeleton className="h-8 w-36 rounded-lg" />
        </div>
        <div className="flex flex-1 items-center justify-center p-6">
          <Skeleton className="h-32 w-full max-w-xl rounded-2xl" />
        </div>
      </div>
    </div>
  );
}

/**
 * Wraps dynamic cookie/session loading inside `<Suspense>` so Next.js 16
 * `cacheComponents: true` prerenders the static shell cleanly and streams
 * authenticated session data per request.
 */
export default function DashboardLayout({
  children,
}: Readonly<{ children: ReactNode }>) {
  return (
    <Suspense fallback={<DashboardShellFallback />}>
      <AuthenticatedWorkspaceShell>{children}</AuthenticatedWorkspaceShell>
    </Suspense>
  );
}
