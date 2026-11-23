// 群发言者的持仓徽章推导（ADR-0278 §12，SIGLA-2295）：显示时按地址现读的派生，不是 member / message 的字段。
// 规则只在这里判一次：
//  * 运营账号恒不显示（ADR-0283 §5：运营账号的公开交易表现恒关，这里再兜一层）；
//  * 自动群（asset / outcome）只显示该群绑定资产的仓位——绑定还没拿到（ADR-0280 的绑定归 SIGLA-2298）时不显示，
//    宁可没有徽章，也不把「这个人别的币的仓位」泄进一个币的群；
//  * 自建群 / 官方群从全部持仓里挑名义价值最大的那条（相等按 coin 升序，稳定可 diff）。
// 金融值全程 BigNumber（铁律 3）：名义价值的比较不落回 number。
import { safeBN } from "@sigla/shared-kernel";

import type { GroupOrigin } from "../social.types";

/** 一个地址的一条永续持仓（`clearinghouseState.assetPositions[*].position` 的最小投影）。 */
export interface GroupSpeakerPosition {
  readonly coin: string;
  /** 带方向的持仓量（`szi`，十进制串）。 */
  readonly size: string;
  /** 名义价值（USD，十进制串）；读不到时由解码层按 `|size| × entryPx` 补。 */
  readonly positionValue: string;
  /** 杠杆倍数（HL `leverage.value`）；读不到 / 非法 → null。 */
  readonly leverage: number | null;
}

/** 壳上渲染的一枚徽章：只格式化，不再做任何业务判断。 */
export interface GroupPositionBadge {
  readonly coin: string;
  readonly isLong: boolean;
  readonly leverage: number | null;
}

export interface GroupPositionBadgeInput {
  readonly origin: GroupOrigin;
  /** 本群绑定的市场（自动群用）；空 = 还没有绑定信息。 */
  readonly boundCoins: readonly string[];
  /** 发言者是运营账号（恒不显示）。 */
  readonly isOperator: boolean;
  readonly positions: readonly GroupSpeakerPosition[];
}

/** 自动群：绑定资产的仓位之外一律不看。 */
function isAutoGroup(origin: GroupOrigin): boolean {
  return origin === "asset" || origin === "outcome";
}

export function groupPositionBadgeOf(input: GroupPositionBadgeInput): GroupPositionBadge | null {
  if (input.isOperator) return null;
  const auto = isAutoGroup(input.origin);
  // 自动群还没有绑定（SIGLA-2298 之前）：不显示，免得把别的资产仓位露进这个币的群。
  if (auto && input.boundCoins.length === 0) return null;
  const allowed =
    auto && input.boundCoins.length > 0
      ? new Set(input.boundCoins.map((coin) => coin.toUpperCase()))
      : null;
  let best: {
    readonly badge: GroupPositionBadge;
    readonly notional: ReturnType<typeof safeBN>;
  } | null = null;
  for (const position of input.positions) {
    if (allowed !== null && !allowed.has(position.coin.toUpperCase())) continue;
    const size = safeBN(position.size);
    if (size.isZero()) continue;
    const notional = safeBN(position.positionValue).abs();
    const badge: GroupPositionBadge = {
      coin: position.coin,
      isLong: size.gt(0),
      leverage: position.leverage !== null && position.leverage > 0 ? position.leverage : null,
    };
    if (
      best === null ||
      notional.gt(best.notional) ||
      (notional.eq(best.notional) && badge.coin < best.badge.coin)
    )
      best = { badge, notional };
  }
  return best?.badge ?? null;
}
