import { Sparkles } from "lucide-react";

import { siteConfig } from "@/config/site";

export default function Home() {
  return (
    <main className="pt-safe pb-safe flex flex-1 flex-col items-center justify-center px-6">
      <div className="flex max-w-md flex-col items-center gap-6 text-center">
        <div className="bg-card shadow-raised flex size-14 items-center justify-center rounded-2xl border">
          <Sparkles className="text-primary size-6" aria-hidden="true" />
        </div>

        <div className="flex flex-col gap-3">
          <h1 className="text-4xl font-semibold sm:text-5xl">
            NEXA <span className="text-primary">AI</span>
          </h1>
          <p className="text-muted-foreground text-lg">{siteConfig.tagline}</p>
        </div>

        <p className="text-muted-foreground/80 text-sm">
          {siteConfig.description}
        </p>

        <div
          aria-hidden="true"
          className="from-primary/0 via-accent-blue/60 to-primary/0 h-px w-24 bg-gradient-to-r"
        />
      </div>
    </main>
  );
}
