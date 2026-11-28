import { z } from "zod";

import { terminalReferenceSchema, type TerminalReference } from "./reference.ts";

// 接力（Handoff，ADR-0007）：桌面焦点在一个终端上停留超过 HANDOFF_DWELL_MS，之后电脑锁屏或空闲超过
// HANDOFF_IDLE_MS 就算「已离开」；此后 HANDOFF_TTL_MS 内 Inbox 流带上接力条目，手机 Inbox 顶部显示
// 「刚离开 某电脑 · 接着看 某终端」。在别的设备上打开过这个终端或回到电脑后，条目消失。

/** 焦点至少停留这么久，离开时才产生接力；只扫一眼不算。 */
export const HANDOFF_DWELL_MS: number = 30_000;
/** 系统空闲这么久算离开（锁屏立即算）。 */
export const HANDOFF_IDLE_MS: number = 5 * 60_000;
/** 离开后接力条目保留这么久。 */
export const HANDOFF_TTL_MS: number = 2 * 60 * 60_000;

/** Inbox 流里的接力条目：离开电脑时聚焦的终端。电脑名由手机按账号的「我的电脑」显示。 */
export interface Handoff {
  reference: TerminalReference;
  /** 终端名：Agent 用 `status.title`，否则依次用终端名、终端标题、地址。 */
  title: string;
  /** 离开电脑的时间（毫秒）。 */
  leftAt: number;
  /** 到这个时间条目消失。 */
  expiresAt: number;
}

const timestamp = z.number().int().nonnegative();

export const handoffSchema: z.ZodType<Handoff> = z.object({
  reference: terminalReferenceSchema,
  title: z.string().max(64 * 1024),
  leftAt: timestamp,
  expiresAt: timestamp,
});

/** 接力上报端点（ADR-0007、ADR-0014）：只对本机主人开放。 */
export const HANDOFF_PATHS: {
  readonly focus: "/api/handoff/focus";
  readonly presence: "/api/handoff/presence";
} = {
  focus: "/api/handoff/focus",
  presence: "/api/handoff/presence",
};

/**
 * 本机主人报告最后聚焦的终端（`POST /api/handoff/focus`，ADR-0014）：没有聚焦任何终端时为 null，
 * `since` 是聚焦起点（毫秒）。Companion 重启后客户端按原起点补报，接力结果不变。
 */
export interface HandoffFocus {
  terminal: Pick<TerminalReference, "coreId" | "address"> | null;
  since: number;
}

export const handoffFocusSchema: z.ZodType<HandoffFocus> = z.object({
  terminal: terminalReferenceSchema.pick({ coreId: true, address: true }).nullable(),
  since: timestamp,
});

/** 本机主人报告电脑锁屏 / 空闲（away）或用户回来，与发生时间（`POST /api/handoff/presence`）。 */
export interface HandoffPresence {
  away: boolean;
  at: number;
}

export const handoffPresenceSchema: z.ZodType<HandoffPresence> = z.object({
  away: z.boolean(),
  at: timestamp,
});
