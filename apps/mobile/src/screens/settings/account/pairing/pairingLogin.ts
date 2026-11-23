// 扫码登录电脑的一次编排（ADR-0208 §1 §4）：扫码 → 读链上就绪 → 金库原生确认窗一次点击签批。中间不出 JS 确认页，
// 结果只有四种落点：完成（回原页 + toast）· 原生窗取消（回原页，配对作废）· 例外页 · 扫码页就地说明。
// React-free：会话、pairingId 与金库上下文由调用方绑进 deps。
import { classifyWalletError } from "@sigla/account/shell";
import type { PairingReadiness, PairingScan, PhonePairingResult } from "@sigla/users";
import { UserApiError } from "@sigla/users/shell";

import { pairingProblemOf, type PairingProblem } from "./pairingProblem";

/** 例外才出 JS 页（ADR-0208 §4）：手机未登录 · 链上没有可顶替的名额。 */
export type PairingGate = "no-session" | "no-room";

export type PairingLoginOutcome =
  | { readonly kind: "done"; readonly computer: string; readonly tradingEnabled: boolean }
  | { readonly kind: "cancelled" }
  | { readonly kind: "gate"; readonly gate: PairingGate }
  | { readonly kind: "problem"; readonly problem: PairingProblem };

export interface PairingLoginDeps {
  readonly scan: () => Promise<PairingScan>;
  readonly readiness: () => Promise<PairingReadiness>;
  /** 金库原生确认窗 + user presence 签完整批，交 server。 */
  readonly approve: (scan: PairingScan, readiness: PairingReadiness) => Promise<PhonePairingResult>;
  /** 手机取消：作废配对，Web 自动换码（ADR-0208 §5）。 */
  readonly decline: (scan: PairingScan) => Promise<unknown>;
  /** 扫码重试的定时器与时钟，测试注入；缺省走 `setTimeout` / `Date.now`。 */
  readonly sleep?: (ms: number) => Promise<void>;
  readonly now?: () => number;
}

/**
 * 电脑本机当帧出码、后台登记（ADR-0207 修订 2026-11-06）：码可能先于登记出现在屏幕上。
 * 扫到 `PAIRING_NOT_FOUND` 先静默等登记追上——每 500 ms 重试一次、自首扫起 3 秒窗口（按时钟截止，
 * 请求往返计入窗口，不按次数累加）；用尽才按「找不到」说明。
 */
const NOT_FOUND_RETRY_INTERVAL_MS = 500;
const NOT_FOUND_RETRY_WINDOW_MS = 3_000;

export async function runPairingLogin(deps: PairingLoginDeps): Promise<PairingLoginOutcome> {
  try {
    const scan = await scanAwaitingRegistration(deps);
    if (scan.noRoom) {
      // 例外页之后只能重扫：这张码作废，Web 立刻换新码。
      await voidPairing(deps, scan);
      return { kind: "gate", gate: "no-room" };
    }
    return await confirmAndApprove(deps, scan);
  } catch (error) {
    const problem = pairingProblemOf(error);
    if (problem === null) throw error;
    return { kind: "problem", problem };
  }
}

/** 只有 NOT_FOUND 重试：其余拒绝（过期 / 已扫 / 作废 / 无权限）与网络错误立即交给调用方。 */
async function scanAwaitingRegistration(deps: PairingLoginDeps): Promise<PairingScan> {
  const sleep = deps.sleep ?? defaultSleep;
  const now = deps.now ?? Date.now;
  const deadline = now() + NOT_FOUND_RETRY_WINDOW_MS;
  for (;;) {
    try {
      return await deps.scan();
    } catch (error) {
      // 下一次重试会落在窗口外 ⇒ 不再等，直接说明。
      if (!isNotFound(error) || now() + NOT_FOUND_RETRY_INTERVAL_MS > deadline) throw error;
    }
    await sleep(NOT_FOUND_RETRY_INTERVAL_MS);
  }
}

function isNotFound(error: unknown): boolean {
  return error instanceof UserApiError && error.serverCode === "PAIRING_NOT_FOUND";
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function confirmAndApprove(
  deps: PairingLoginDeps,
  scan: PairingScan,
): Promise<PairingLoginOutcome> {
  const readiness = await deps.readiness();
  try {
    const result = await deps.approve(scan, readiness);
    return { kind: "done", computer: scan.device.label, tradingEnabled: result.tradingEnabled };
  } catch (error) {
    if (classifyWalletError(error) !== "userRejected") throw error;
    await voidPairing(deps, scan);
    return { kind: "cancelled" };
  }
}

/** 尽力作废：失败不挡退出（配对 2 分钟后自然过期）。 */
function voidPairing(deps: PairingLoginDeps, scan: PairingScan): Promise<void> {
  return deps.decline(scan).then(
    () => undefined,
    () => undefined,
  );
}
