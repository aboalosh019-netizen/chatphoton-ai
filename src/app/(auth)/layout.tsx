import type { ReactNode } from "react";

export default function AuthLayout({
  children,
}: Readonly<{ children: ReactNode }>) {
  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="bg-background text-foreground pt-safe pb-safe flex min-h-dvh flex-col items-center justify-center px-4 py-10 outline-none"
    >
      {children}
    </main>
  );
}
