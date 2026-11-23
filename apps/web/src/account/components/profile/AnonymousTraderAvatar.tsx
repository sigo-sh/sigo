// 匿名交易员头像（SIGLA-2114 / ADR-0251）：没有头像源时用身份键哈希挑一组主题色渐变，
// 同稿的冷色圆盘——只是装饰，不声称是真实头像（同 ⌘K 交易员行的口径）。
import { cn } from "@sigla/uikit";

const AVATAR_GRADIENTS = [
  "from-chart-1 to-chart-2",
  "from-chart-2 to-chart-3",
  "from-chart-3 to-chart-4",
  "from-chart-4 to-chart-5",
  "from-chart-5 to-chart-1",
] as const;

/** 同一身份键恒定同一组渐变（纯函数，无随机）。997 是质数，让相邻键尽量落到不同组。 */
function gradientOf(seed: string): string {
  let hash = 0;
  for (let index = 0; index < seed.length; index += 1) {
    hash = (hash * 31 + seed.charCodeAt(index)) % 997;
  }
  return AVATAR_GRADIENTS[hash % AVATAR_GRADIENTS.length] ?? AVATAR_GRADIENTS[0];
}

export function AnonymousTraderAvatar({
  seed,
  className,
  testId,
}: {
  /** 稳定身份键：交易员页传地址，⌘K 行传行键（`user:<id>` / `address:<0x…>`）。 */
  readonly seed: string;
  readonly className?: string;
  readonly testId?: string;
}) {
  return (
    <span
      aria-hidden="true"
      data-testid={testId}
      className={cn("block shrink-0 rounded-full bg-gradient-to-br", gradientOf(seed), className)}
    />
  );
}
