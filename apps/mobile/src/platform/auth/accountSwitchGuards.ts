// 账户切换前置闸的两个输入（SIGLA-1437 / ADR-0173 决策 5）—— 叶子模块，只依赖内核包：
// 写意图门（`TradingWriteIntentProvider`）与 Chase 生命周期 adapter 都往这里登记，
// 账户切换命令（`accountSwitch.ts`）从这里读；三方互不 import，免得把账户切换命令的依赖闭包拖进交易面。
import type { ChaseSessionsPort } from "@sigla/account";
import { createInFlightWrites } from "@sigla/account/shell";
import { countActiveChaseSessions, type ChaseSession } from "@sigla/trading-kernel";

/** 在途交易写动作：写意图门的 `captureReadiness` 租约从放行持有到结局落定。 */
export const tradingWritesInFlight = createInFlightWrites();

/** 本机驱动的 Chase runner（perps / spot 各一条）在切换闸眼里只需这三样。 */
export interface SwitchGuardedChaseRunner {
  sessionsSnapshot(): ReadonlyArray<ChaseSession>;
  subscribe(listener: () => void): () => void;
  stopAll(): void;
}

const chaseRunners = new Set<SwitchGuardedChaseRunner>();
const chaseListeners = new Set<() => void>();

function emitChase(): void {
  for (const listener of chaseListeners) listener();
}

/** Chase 生命周期 adapter 登记当前 runner；runner 随签名身份重建时先注销旧的。 */
export function registerChaseRunner(runner: SwitchGuardedChaseRunner): () => void {
  chaseRunners.add(runner);
  const release = runner.subscribe(emitChase);
  emitChase();
  return () => {
    release();
    chaseRunners.delete(runner);
    emitChase();
  };
}

/** perps + spot 两条 runner 合成的 Chase port（活跃数是两个市场类型合计，与五单上限同口径）。 */
export const chaseSessionsPort: ChaseSessionsPort = {
  activeCount: () =>
    [...chaseRunners].reduce(
      (total, runner) => total + countActiveChaseSessions(runner.sessionsSnapshot()),
      0,
    ),
  stopAll: () => {
    for (const runner of chaseRunners) runner.stopAll();
  },
  subscribe: (listener) => {
    chaseListeners.add(listener);
    return () => {
      chaseListeners.delete(listener);
    };
  },
};
