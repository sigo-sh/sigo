// 未登录时被登录门拦下的 Bot 动作（SIGLA-1952 web / SIGLA-1953 mobile，ADR-0239 §9 懒登录）：两壳共用。
// 登录门只把意图记在这里，bot 会话就绪、bot 列表到手后由壳的补执行 hook 取走一次（登录成功那一刻还没有 bot 会话）。
// 只活在内存：取消登录不留意图，草稿留在访客输入框。
// 访客草稿也住这里：登录弹层开合 / 会话恢复 / 建钱包页往返期间首页可能重挂，草稿不能跟着组件丢；补执行发出后清空。
// 有时效：登录后若 Bot 不可用（维护 / 连不上），过一阵再进来不该冷不丁替用户发出一条旧草稿。
import { create } from "zustand";

import type { TemplateKey } from "../../domain/value-objects/enums";

export type PendingBotIntent =
  /** 发一条消息：进默认 bot 的线程并自动发出（聊天不动钱，可自动发，与 ADR-0006 不冲突）。 */
  | { readonly kind: "send"; readonly text: string }
  /**
   * 带一句原话问 Bot（mobile 统一搜索的「Ask Bot」，SIGLA-2080）：同「发消息」进默认 bot 的线程，但原话只预填进
   * 输入栏、不自动发出——搜索词多半是「long btc 10x」这类半句指令，发不发由用户看过再定。
   */
  | { readonly kind: "ask"; readonly text: string }
  /** 启用一个模板。 */
  | { readonly kind: "template"; readonly templateKey: TemplateKey };

interface PendingBotIntentStore {
  readonly intent: PendingBotIntent | null;
  readonly recordedAt: number;
  /** 访客首页输入框的草稿。 */
  readonly guestDraft: string;
}

/** 登录成功到会话就绪通常几秒；超过这个时长的意图作废（web：登录成功时才记意图）。 */
export const PENDING_BOT_INTENT_TTL_MS = 2 * 60_000;

const usePendingBotIntentStore = create<PendingBotIntentStore>()(() => ({
  intent: null,
  recordedAt: 0,
  guestDraft: "",
}));

const selectIntent = (state: PendingBotIntentStore) => state.intent;

const selectGuestDraft = (state: PendingBotIntentStore) => state.guestDraft;

export type PendingBotIntentKind = PendingBotIntent["kind"];

export const usePendingBotIntent = () => usePendingBotIntentStore(selectIntent);
export const useGuestDraft = () => usePendingBotIntentStore(selectGuestDraft);

export function setGuestDraft(guestDraft: string): void {
  usePendingBotIntentStore.setState({ guestDraft });
}

export function setPendingBotIntent(intent: PendingBotIntent): void {
  usePendingBotIntentStore.setState({ intent, recordedAt: Date.now() });
}

/** 放弃意图（取消登录）：访客草稿不动。 */
export function clearPendingBotIntent(): void {
  usePendingBotIntentStore.setState({ intent: null });
}

/**
 * 取走意图（读即清）：同一意图只会被补执行一次；过期的取走即丢、返回 null。
 * `ttlMs`：意图从记下到可补执行的时效，默认 {@link PENDING_BOT_INTENT_TTL_MS}；登录要走完建钱包流程的壳（mobile）放宽。
 * `accepts`：本入口能否处理这条意图——判与取在这里一步完成，调用方写不出「先取后判」把意图吞掉。
 * 未过期但不能处理 ⇒ 不动 store（意图与访客草稿都留着，等能处理的入口来取）、返回 null；过期的无论能否处理都清掉。
 */
export function takePendingBotIntent({
  now = Date.now(),
  ttlMs = PENDING_BOT_INTENT_TTL_MS,
  accepts,
}: {
  readonly now?: number;
  readonly ttlMs?: number;
  /** 本入口能否处理；false ⇒ 不取、store 原样。缺省 = 全接。 */
  readonly accepts?: (intent: PendingBotIntent) => boolean;
} = {}): PendingBotIntent | null {
  const { intent, recordedAt } = usePendingBotIntentStore.getState();
  if (intent === null) return null;
  const expired = now - recordedAt > ttlMs;
  if (!expired && accepts !== undefined && !accepts(intent)) return null;
  // 发消息的意图被取走 = 草稿交给线程了，访客框清空
  usePendingBotIntentStore.setState(
    intent.kind === "send" ? { intent: null, guestDraft: "" } : { intent: null },
  );
  return expired ? null : intent;
}
