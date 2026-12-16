import type { Metadata } from "next";

import { StudioWorkspace } from "@/components/studio/studio-workspace";

export const metadata: Metadata = {
  title: "Project Studio",
  robots: { index: false, follow: false },
};

/**
 * Standalone Project Builder studio. Auth is enforced by `src/proxy.ts`
 * (unauthenticated visitors are redirected to `/login`).
 */
export default function StudioPage() {
  return <StudioWorkspace />;
}
