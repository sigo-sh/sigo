import { cn } from "@sigla/uikit";

export function DetailRow({
  testId,
  label,
  value,
  tone = "neutral",
}: {
  readonly testId?: string;
  readonly label: React.ReactNode;
  readonly value: React.ReactNode;
  readonly tone?: "positive" | "negative" | "neutral";
}): React.ReactElement {
  return (
    <div
      className="border-border/70 flex items-center justify-between gap-4 border-t py-[11px] first:border-t-0"
      data-testid={testId}
    >
      <span className="text-muted-foreground text-label leading-4 font-medium">{label}</span>
      <span
        className={cn(
          "text-label font-mono leading-4 font-semibold tabular-nums",
          tone === "positive" && "text-long",
          tone === "negative" && "text-short",
          tone === "neutral" && "text-foreground",
        )}
      >
        {value}
      </span>
    </div>
  );
}
