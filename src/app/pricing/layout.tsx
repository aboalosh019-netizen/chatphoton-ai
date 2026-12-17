import { Suspense } from "react";

import { NexaWorkspaceProvider } from "@/hooks/use-nexa-workspace";
import { loadWorkspaceBootstrap } from "@/lib/supabase/server";

async function PublicPricingShell({
  children,
}: {
  readonly children: React.ReactNode;
}) {
  const bootstrap = await loadWorkspaceBootstrap();

  return (
    <NexaWorkspaceProvider bootstrap={bootstrap}>
      <div className="bg-background text-foreground flex min-h-dvh w-full overflow-hidden">
        <main id="main-content" tabIndex={-1} className="flex min-w-0 flex-1 flex-col outline-none">{children}</main>
      </div>
    </NexaWorkspaceProvider>
  );
}

function PricingShellFallback() {
  return (
    <div className="bg-background flex min-h-dvh w-full overflow-hidden">
      <div className="flex flex-1 flex-col">
        <div className="border-border flex h-14 items-center justify-between border-b px-4">
          <div className="h-5 w-28 bg-muted animate-pulse rounded-lg" />
        </div>
        <div className="flex flex-1 items-center justify-center p-6">
          <div className="h-32 w-full max-w-xl bg-muted animate-pulse rounded-2xl" />
        </div>
      </div>
    </div>
  );
}

export default function PublicPricingLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <Suspense fallback={<PricingShellFallback />}>
      <PublicPricingShell>{children}</PublicPricingShell>
    </Suspense>
  );
}