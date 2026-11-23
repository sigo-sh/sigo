import BigNumber from "bignumber.js";

import { safeBN } from "@sigla/shared-kernel/server";

// 云电脑用量的两壳读模型（SIGLA-2201，ADR-0255 §3）：零运行时依赖，经 `.` 门给两壳用，壳只格式化。对外只给时长与比例，不给美元数。

const SECONDS_PER_MINUTE = 60;

/** 本文件只读的用量字段（bot 的 `ModelUsageView` 满足它，execution-target 不依赖 bot 的聊天协议）。 */
export interface ComputerUsageView {
  readonly computerRunSecondsToday: string | null;
  readonly exhausted: boolean;
  readonly resetsAt: string;
}

/** 本文件只读的额度视图（bot 的 `ModelAccessView` 满足它）。 */
export interface ComputerAccessView {
  readonly mode: string;
  readonly usage: ComputerUsageView;
}

/**
 * 用量页「今日云电脑运行 N 分钟」的 N：不足一分钟进一（跑过就不显示 0），没跑过为 0；没有云电脑权益（服务端给 null）→ null，那一行不显示。
 */
export function computerMinutesToday(usage: ComputerUsageView): number | null {
  if (usage.computerRunSecondsToday === null) return null;
  return safeBN(usage.computerRunSecondsToday)
    .div(SECONDS_PER_MINUTE)
    .integerValue(BigNumber.ROUND_CEIL)
    .toNumber();
}

export interface ComputerAllowanceNoticeState {
  /** 平台额度下一次重置（ISO）。 */
  readonly resetsAt: string;
}

/**
 * 线程里「云电脑」场景的 Usage 已用尽卡（ADR-0255 §3，稿 `web-bot-chat` / `mobile-bot-chat` · `allowance=computerExhausted`，
 * access=byok）：BYOK 所有者的模型调用不扣平台额度，额度耗尽只可能是云电脑扣的——对话照常、只是云电脑停到重置，所以不锁输入栏。
 * 托管所有者耗尽时模型调用同样停（ADR-0239 §4），走「回答」场景的阻断卡（{@link chatAllowanceBlock}），这里回 null。
 * 没有云电脑权益（`computerRunSecondsToday` 为 null）也不出。
 */
export function computerAllowanceNotice(
  access: ComputerAccessView | undefined,
): ComputerAllowanceNoticeState | null {
  if (access?.mode !== "byok" || !access.usage.exhausted) return null;
  if (access.usage.computerRunSecondsToday === null) return null;
  return { resetsAt: access.usage.resetsAt };
}
