import { Suspense } from "react";
import { connection } from "next/server";

import {
  AdminDashboardClient,
  AdminForbiddenView,
} from "@/components/settings/admin-dashboard";
import { Skeleton } from "@/components/ui/skeleton";
import { isAdminEmail, isConfigured } from "@/lib/security/env";
import { getAuthenticatedUser } from "@/lib/supabase/server";

async function ProtectedAdminContent() {
  await connection();
  const { configured, user } = await getAuthenticatedUser();

  // Strict server-side authorization: only verified Supabase sessions whose email
  // matches `ADMIN_EMAILS` may access the admin console; everyone else gets 403 UI.
  if (!configured || !user || !isAdminEmail(user.email)) {
    return <AdminForbiddenView />;
  }

  return (
    <AdminDashboardClient
      serviceRoleConfigured={isConfigured.supabaseAdmin()}
    />
  );
}

function AdminLoadingFallback() {
  return (
    <div className="flex h-dvh flex-1 flex-col gap-6 p-6">
      <Skeleton className="h-10 w-64 rounded-xl" />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Skeleton className="h-24 rounded-2xl" />
        <Skeleton className="h-24 rounded-2xl" />
        <Skeleton className="h-24 rounded-2xl" />
        <Skeleton className="h-24 rounded-2xl" />
      </div>
      <Skeleton className="h-48 w-full rounded-2xl" />
    </div>
  );
}

export default function AdminPage() {
  return (
    <Suspense fallback={<AdminLoadingFallback />}>
      <ProtectedAdminContent />
    </Suspense>
  );
}
