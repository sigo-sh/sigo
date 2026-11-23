/**
 * useSpotDusting（headless）—— 账户级 Spot Dusting 开关（SIGLA-1023）。
 *
 * HL 每日 00:00 UTC 把小于 1 lot 且名义额 ≤ 1 USD 的 spot 余额兑换掉（HIP-1 Spot dust conversion）；
 * 用户可经 `spotUser.toggleSpotDusting` 退出 / 加入。这是**服务端账户级状态**，不是本机偏好：
 * - 读：webData3 `userState.optOutOfSpotDusting`（共享 transport，挂载期间订阅），不落 localStorage / kv-store；
 * - 写：agent 签名的 L1 action，经账户写意图门（差授权时点击开 Enable Trading 说明窗）。
 *
 * 乐观呈现：in-flight 期间显示目标值；成功后先按目标值落帧（不等 webData3 下一帧回读，免得开关闪回），
 * 下一帧到达即由服务端值接管；失败时 mutation 退出 pending，自然回落到服务端值。
 * **toast-free**：成功 / 失败反馈归壳（`run()` 成功 resolve、HL 拒绝原样抛出）。
 * ⚠️ 签名活路径——testnet QA 跑通方可上生产。
 * @see https://hyperliquid.gitbook.io/hyperliquid-docs/hyperliquid-improvement-proposals-hips/hip-1-native-token-standard
 */
import { useEffect, useState } from "react";
import { useMutation } from "@tanstack/react-query";

import {
  useTradingSigner,
  useTradingWriteIntent,
  type TradingWriteAction,
  type WriteActionVerdict,
} from "@sigla/account";
import { createTradingWriteAction } from "@sigla/account/server";
import type { Address } from "@sigla/shared-kernel";

import { useSpotExchangeRepo } from "../hooks/order/useSpotExchangeRepo";
import { useSpotRuntime } from "../providers/spotRuntimeSlot";

/** `loading` = 服务端当前值未到（无从判断切向）；`writerNotReady` = 门已开但 signer 尚在构建。 */
export type SpotDustingBlocker = "loading" | "writerNotReady";

export interface SpotDusting {
  /** 开关当前呈现值：`true` = 参与每日 dust 兑换（HL 默认）。`undefined` = 服务端值未到。 */
  readonly enabled: boolean | undefined;
  /** 开关不可操作（值未到 / 写入中 / signer 构建中）；与切向无关。差授权时**不**禁用，点击开门 UI。 */
  readonly disabled: boolean;
  /** 把开关切到 `enabled` 的成品写动作。 */
  readonly actionFor: (enabled: boolean) => TradingWriteAction<void, SpotDustingBlocker>;
}

interface DustingFrame {
  /** `${network}:${address}`——切网 / 换号后旧帧作废。 */
  readonly key: string;
  readonly enabled: boolean;
}

export function useSpotDusting(address: Address | undefined): SpotDusting {
  const runtime = useSpotRuntime();
  const intent = useTradingWriteIntent();
  const repo = useSpotExchangeRepo(useTradingSigner());
  const [frame, setFrame] = useState<DustingFrame>();
  const key = address === undefined ? undefined : `${runtime.network}:${address}`;

  useEffect(() => {
    if (address === undefined) return;
    const frameKey = `${runtime.network}:${address}`;
    return runtime.sub.subscribeSpotDusting(address, (enabled) => {
      setFrame({ key: frameKey, enabled });
    });
  }, [address, runtime]);

  const toggle = useMutation<void, Error, DustingFrame>({
    mutationFn: async ({ enabled }) => {
      if (!repo) throw new Error("useSpotDusting: trading is not enabled");
      await repo.setSpotDustingOptOut(!enabled);
    },
    onSuccess: (_result, target) => {
      setFrame(target);
    },
  });

  const serverEnabled = frame !== undefined && frame.key === key ? frame.enabled : undefined;
  const pendingTarget =
    toggle.isPending && toggle.variables.key === key ? toggle.variables : undefined;

  const actionFor = (enabled: boolean): TradingWriteAction<void, SpotDustingBlocker> => {
    const verdict: WriteActionVerdict<void, SpotDustingBlocker> =
      key === undefined || serverEnabled === undefined
        ? { canRun: false, reason: "loading", unavailable: true }
        : repo === undefined
          ? { canRun: false, reason: "writerNotReady" }
          : { canRun: true, run: () => toggle.mutateAsync({ key, enabled }) };
    return createTradingWriteAction({
      gateKind: intent.gateKind,
      guard: intent.guard,
      captureReadiness: intent.captureReadiness,
      verdict,
      isPending: toggle.isPending,
    });
  };

  const enabled = pendingTarget?.enabled ?? serverEnabled;
  return { enabled, disabled: actionFor(!(enabled ?? true)).disabled, actionFor };
}
