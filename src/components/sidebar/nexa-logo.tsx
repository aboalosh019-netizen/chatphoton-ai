import { cn } from "@/lib/utils";

interface NexaLogoProps {
  readonly showWordmark?: boolean;
  readonly size?: "sm" | "md" | "lg";
  readonly className?: string;
}

export function NexaLogo({
  showWordmark = true,
  size = "md",
  className,
}: NexaLogoProps) {
  const boxSize =
    size === "sm" ? "size-7 rounded-lg" : size === "lg" ? "size-11 rounded-2xl" : "size-8 rounded-xl";
  const svgSize =
    size === "sm" ? "size-3.5" : size === "lg" ? "size-5" : "size-4";
  const textSize =
    size === "sm" ? "text-sm" : size === "lg" ? "text-xl" : "text-base";

  return (
    <span className={cn("inline-flex items-center gap-2.5 select-none", className)}>
      <span
        aria-hidden="true"
        className={cn(
          "bg-card border-border text-primary shadow-subtle inline-flex shrink-0 items-center justify-center border",
          boxSize,
        )}
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          className={svgSize}
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M7 19V5h5.5a4 4 0 0 1 0 8H7" />
          <circle
            cx="18.5"
            cy="6.5"
            r="2"
            fill="var(--accent-blue)"
            stroke="none"
          />
        </svg>
      </span>
      {showWordmark && (
        <span className={cn("font-semibold tracking-tight text-foreground", textSize)}>
          ChatPhoton <span className="text-primary">AI</span>
        </span>
      )}
    </span>
  );
}
