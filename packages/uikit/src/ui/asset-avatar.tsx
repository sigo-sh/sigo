import { cn } from "@sigla/uikit/lib/utils";

/** 稿的色板：USDC = info、HYPE = long，其余资产按符号稳定落进 accent / muted 两档。 */
function toneOf(symbol: string): string {
  switch (symbol.toUpperCase()) {
    case "USDC":
      return "bg-info text-primary-foreground";
    case "HYPE":
      return "bg-long text-primary-foreground";
    default:
      return symbol.length % 2 === 0 ? "bg-fill text-foreground" : "bg-fill-2 text-foreground";
  }
}

/** 资产头像：无图标源时的字母圆（稿 `tokenOf` 的 av 兜底）；size 单位 px，字号随尺寸。 */
function AssetAvatar({
  symbol,
  size = 32,
  className,
}: {
  readonly symbol: string;
  readonly size?: number;
  readonly className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      data-slot="asset-avatar"
      style={{ width: size, height: size, fontSize: size >= 30 ? 11 : 10 }}
      className={cn(
        "flex shrink-0 items-center justify-center rounded-full font-bold",
        toneOf(symbol),
        className,
      )}
    >
      {symbol.slice(0, 2)}
    </span>
  );
}

export { AssetAvatar };
