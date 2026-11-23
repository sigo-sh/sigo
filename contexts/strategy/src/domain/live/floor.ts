import BigNumber from "bignumber.js";

import type { StoredPosition } from "../ledger/ledgerSnapshot";
import type { LiveLedger } from "./ledger";

// 实盘保底止损（SIGLA-2270，spec §11.2，2026-11-12 大佬确认）：开仓后在交易所上挂一张止损，让仓位的最大亏损不依赖平台与委托
// key 是否可用（部署暂停、委托失效、kill switch 期间不再求值；回撤上限只在收盘判，1d 最长等一天）。
// - 保底价 = 部署权益回撤到「回撤上限」的那个价：权益随价格线性变化，equity(p) = equity(开仓价) ± 数量 ×（p − 开仓价），
//   解 equity(p) = 最高权益 ×（1 − 上限），挂单时往现价方向取整（`ensureLiveExitOrders`）。不计平仓手续费与触发后的滑点
//  （市价触发滑点上限 10%），所以实际停在线附近。
// - 只在开仓、加减仓时重算：之后最高权益涨了保底线不跟着上移（比回撤上限宽），收盘判回撤照旧兜底；免得每根收盘撤换一次。
// - 并进仓位级止损（`positionTpsl` 的 SL，跟随全仓、清零自动撤），和脚本止损取离现价近的（`ensureLiveExitOrders`）；被它
//   平掉 = 回撤上限触发，部署停止（对账按这个归属认）。模拟与回测不做（只在收盘判回撤），口径差写进「和回测的差别」。

/** 保底止损在止损归属里的 id（脚本的离场声明 id 由脚本起，不会撞上这个保留名）。 */
export const LIVE_FLOOR_STOP_ID = "drawdown_floor";

/** 当前仓位的保底止损：按哪一版仓位（开仓时刻 + 数量）算的；算不出（≤ 0、开仓时已在线下、没设上限）为 null。 */
export interface LiveFloorStop {
  readonly entryTime: number;
  readonly size: string;
  readonly price: string | null;
}

/** 回撤上限的输入：运行以来的最高权益、上限（%，实盘必填）。 */
export interface DrawdownCap {
  readonly peakEquity: string;
  readonly maxDrawdownPct: string | null;
}

/** 仓位没变沿用 `previous`；开仓、加减仓时按此刻的最高权益与回撤上限重算；空仓没有保底止损（null）。 */
export function nextFloorStop(
  previous: LiveFloorStop | null | undefined,
  ledger: LiveLedger,
  cap: DrawdownCap,
): LiveFloorStop | null {
  const position = ledger.snapshot().position;
  if (position === null) return null;
  if (previous?.entryTime === position.entryTime && previous.size === position.size)
    return previous;
  return {
    entryTime: position.entryTime,
    size: position.size,
    price: floorPrice(ledger, position, cap),
  };
}

function floorPrice(ledger: LiveLedger, position: StoredPosition, cap: DrawdownCap): string | null {
  if (cap.maxDrawdownPct === null) return null;
  const target = new BigNumber(cap.peakEquity).times(
    new BigNumber(1).minus(new BigNumber(cap.maxDrawdownPct).div(100)),
  );
  const atEntry = ledger.equity(position.entryPrice);
  // 开仓那一刻权益已经不高于线：收盘判回撤会停，这里不挂（挂了会立刻触发）
  if (!target.lt(atEntry)) return null;
  const move = atEntry.minus(target).div(position.size);
  const price =
    position.direction === "long"
      ? new BigNumber(position.entryPrice).minus(move)
      : new BigNumber(position.entryPrice).plus(move);
  return price.gt(0) ? price.toFixed() : null;
}
