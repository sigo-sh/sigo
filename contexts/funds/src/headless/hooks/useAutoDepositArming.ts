/**
 * useAutoDepositArming — embedded 自动桥轮询的武装态（ADR-0155 决策 5）。
 *
 * 入口（弹窗）第一次打开即为当前账户武装，关掉入口后保持，登出 / 切账户解除；推进规则见纯函数
 * `nextAutoDepositArmedAccount`。宿主须常驻（web 挂 layout），武装态不落盘：刷新后要重新打开入口。
 * 「桥已发出」不在这里解除——`useEmbeddedAutoDeposit` 的 mutation 离开 idle 后自己停轮询。
 */
import { useState } from "react";

import { nextAutoDepositArmedAccount, type AutoDepositArmingInput } from "./autoDepositState";

export interface AutoDepositArming {
  readonly armed: boolean;
  /** 收尾：解除武装，下次打开入口再重新武装。 */
  disarm: () => void;
}

export function useAutoDepositArming(input: AutoDepositArmingInput): AutoDepositArming {
  const [armedAccount, setArmedAccount] = useState<string | null>(null);
  // 按上一轮的值推进（React「随 props 调整 state」写法），不走 effect。
  const next = nextAutoDepositArmedAccount(armedAccount, input);
  if (next !== armedAccount) setArmedAccount(next);
  return { armed: next !== null, disarm: () => setArmedAccount(null) };
}
