/**
 * Telegram 身份索引 DO（ADR-0306 §3「反查索引」，SIGLA-2467）：DO 名 = `telegram:<from.id>`，只存这个 Telegram 账号绑给了哪个所有者。
 * 按名天然唯一、强一致（KV 做不到唯一，server D1 多一跳且把 bot 入站热路径挂在 server 上）。
 *
 * 所有者 DO 是权威、本 DO 只是索引：绑定、解绑由所有者 DO 发起、两边各写一次；webhook 入站按 `from.id` 先查这里、再交给所有者 DO，
 * 所有者 DO 还会核一遍自己记的身份——索引陈旧（所有者已解绑）不会让外人进来。不碰线程、凭证或任何金融状态。
 *
 * 入站闸门也住这里（SIGLA-2473，ADR-0306 §3 / §8）：它按 `from.id` 一个实例、强一致，且本来就在入站热路径上——
 * - 每身份每分钟条数（KV 可调的那一层，固定窗口计数）；超限这一分钟只提示一次；
 * - 未绑定 / 身份停用的固定话术按 `from.id` 每小时至多一次（免得被当成回声器）。
 * 解绑 = `release`：整个实例清空（索引与闸门状态一起），之后按未绑定处理。
 *
 * 绑定代次（review T5）：每次认领（含「本来就是你的」再认领）代次 +1。别的所有者释放陈旧索引只能 compare-and-release——读到的代次此刻仍是
 * 那一代才清；读与清之间原所有者重新绑过（代次变了）就不清。比较与清除在本 DO 的同一次调用里，没有窗口。
 */
import { DurableObject } from "cloudflare:workers";

import type { Env } from "../bindings";

const OWNER_KEY = "owner";
const GENERATION_KEY = "generation";
const WINDOW_KEY = "window";
const HINTED_AT_KEY = "unbound_hinted_at";

const MINUTE_MS = 60_000;
/** 固定话术的限频窗口（ADR-0306 §3：按 `from.id` 每小时至多一次）。 */
export const TELEGRAM_UNBOUND_HINT_INTERVAL_MS = 3_600_000;

/** 索引此刻指向谁、第几代认领（陈旧索引的 compare-and-release 用）。 */
export interface TelegramIdentityHolder {
  readonly ownerId: string;
  readonly generation: number;
}

/** 认领结论：`claimed` 新写入 / `already_yours` 本来就是你的 / `taken` 已绑给别的所有者（1:1，ADR-0306 §3）。 */
export type TelegramIdentityClaim = "claimed" | "already_yours" | "taken";

/**
 * 一条入站在索引这一层的结论：`unbound` 没绑（`hint` = 这一小时还没回过话术）/ `owner` 放行到所有者 DO / `throttled` 超限（`hint` =
 * 这一分钟还没提示过）。
 */
export type TelegramIdentityInbound =
  | { readonly kind: "unbound"; readonly hint: boolean }
  | { readonly kind: "owner"; readonly ownerId: string }
  | { readonly kind: "throttled"; readonly ownerId: string; readonly hint: boolean };

interface RateWindow {
  readonly startMs: number;
  readonly count: number;
  readonly hinted: boolean;
}

/** 身份 DO 的名字：一个 Telegram 数字 user id 一个实例。 */
export function telegramIdentityName(fromId: string): string {
  return `telegram:${fromId}`;
}

export class TelegramIdentity extends DurableObject<Env> {
  async claim(ownerId: string): Promise<TelegramIdentityClaim> {
    const current = await this.ctx.storage.get<string>(OWNER_KEY);
    if (current !== undefined && current !== ownerId) return "taken";
    const generation = (await this.ctx.storage.get<number>(GENERATION_KEY)) ?? 0;
    await this.ctx.storage.put({ [OWNER_KEY]: ownerId, [GENERATION_KEY]: generation + 1 });
    return current === ownerId ? "already_yours" : "claimed";
  }

  async ownerOf(): Promise<string | null> {
    return (await this.ctx.storage.get<string>(OWNER_KEY)) ?? null;
  }

  async holder(): Promise<TelegramIdentityHolder | null> {
    const ownerId = await this.ctx.storage.get<string>(OWNER_KEY);
    if (ownerId === undefined) return null;
    return { ownerId, generation: (await this.ctx.storage.get<number>(GENERATION_KEY)) ?? 0 };
  }

  /**
   * 释放陈旧索引（别的所有者 DO 已确认原所有者不再持有）：索引此刻仍是 `expected` 那一代才清空、回 true；之间被重新认领过 → 不动、回 false。
   */
  async releaseStale(expected: TelegramIdentityHolder): Promise<boolean> {
    const current = await this.holder();
    if (current?.ownerId !== expected.ownerId || current.generation !== expected.generation) {
      return false;
    }
    await this.ctx.storage.deleteAll();
    return true;
  }

  /** 解绑（ADR-0306 §12）：仍归 `ownerId` 才清空整个实例并回 true；已归别人 / 没绑 → 不动、回 false。 */
  async release(ownerId: string): Promise<boolean> {
    if ((await this.ctx.storage.get<string>(OWNER_KEY)) !== ownerId) return false;
    await this.ctx.storage.deleteAll();
    return true;
  }

  /**
   * 一条入站过闸：`perMinute` 是 KV 里的每分钟条数；`edgeExceeded` = Worker 的 `ratelimits` 硬顶已拒（同样按超限处理，只是不计数）。
   */
  async inbound(input: {
    readonly perMinute: number;
    readonly edgeExceeded: boolean;
  }): Promise<TelegramIdentityInbound> {
    const ownerId = await this.ownerOf();
    if (ownerId === null) return { kind: "unbound", hint: await this.unboundHint() };
    const now = Date.now();
    const current = await this.ctx.storage.get<RateWindow>(WINDOW_KEY);
    const window =
      current === undefined || now - current.startMs >= MINUTE_MS
        ? { startMs: now, count: 0, hinted: false }
        : current;
    if (!input.edgeExceeded && window.count < input.perMinute) {
      await this.ctx.storage.put(WINDOW_KEY, { ...window, count: window.count + 1 });
      return { kind: "owner", ownerId };
    }
    await this.ctx.storage.put(WINDOW_KEY, { ...window, hinted: true });
    return { kind: "throttled", ownerId, hint: !window.hinted };
  }

  /** 未绑定 / 身份停用的固定话术这一小时能不能回：能 → 记下时刻、回 true。 */
  async unboundHint(): Promise<boolean> {
    const now = Date.now();
    const last = await this.ctx.storage.get<number>(HINTED_AT_KEY);
    if (last !== undefined && now - last < TELEGRAM_UNBOUND_HINT_INTERVAL_MS) return false;
    await this.ctx.storage.put(HINTED_AT_KEY, now);
    return true;
  }
}
