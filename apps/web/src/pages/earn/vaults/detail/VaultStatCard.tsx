import { cn, StatTile } from "@sigla/uikit";

interface StatCardProps {
  readonly testId?: string;
  readonly label: React.ReactNode;
  readonly value: React.ReactNode;
  readonly tone?: "positive" | "negative" | "neutral";
  readonly caption?: React.ReactNode;
}

/** Vault 详情统计格：StatTile 的领域适配（涨跌 tone 由调用方按领域符号决定），须放在 `StatTileGroup` 内。 */
export function StatCard({
  testId,
  label,
  value,
  tone = "neutral",
  caption,
}: StatCardProps): React.ReactElement {
  return (
    <StatTile
      data-testid={testId}
      label={label}
      value={
        <span
          className={cn(tone === "positive" && "text-long", tone === "negative" && "text-short")}
        >
          {value}
        </span>
      }
      change={caption}
    />
  );
}
