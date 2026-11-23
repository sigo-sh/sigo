// 推送深链 `sigla://bot?u=<user_id>&bot=<bot_id>&m=<message_id>[&to=delegation]`（SIGLA-1622 定形，SIGLA-1623 决策 6；
// `to=delegation` = 委托授权将到期的推送，点开进 Bot 设置页的授权卡，SIGLA-1829）的参数处理规划。
// Bot tab 常驻不卸载（ADR-0157），参数要按变化处理、处理完清掉，回到本 tab 不重复定位。
//
// SIGLA-1663 补齐：`u` 映射到本机账户靠推送订阅记录（订阅 = 设备 × user_id × 种类，带主钱包地址）——
// ① 目标账户在本机但不是当前账户 ⇒ 自动切换（不弹确认框）；② 订阅在、账户已不在本机 ⇒ 用管理凭据撤订、落 Bot 首页；
// ③ 当前所有者 = `u` ⇒ 选中 bot、定位到 `m` 那条消息。

import { botOwnerOf, type BotTabState } from "./botTabState";

export interface BotDeepLinkParams {
  readonly u?: string;
  readonly bot?: string;
  readonly m?: string;
  /** 要打开的所有者级页面（目前只有交易执行环境的授权卡 `DELEGATION_DEEP_LINK_TARGET`）；壳按值认页面。 */
  readonly to?: string;
}

/** 规划要的本机事实：账户列表、当前账户、推送订阅里的 user_id → 主钱包映射、是否正在切换。 */
export interface BotDeepLinkContext {
  /** 当前活跃账户的小写地址。 */
  readonly activeAddress: string | undefined;
  /** 本机全部已保存账户的小写地址。 */
  readonly localAddresses: ReadonlySet<string>;
  /** 本机推送订阅（任意种类）：`user_id` → 小写主钱包地址；undefined = 还没从 Keychain 读出来。 */
  readonly subscriptions:
    readonly { readonly userId: string; readonly walletAddress: string }[] | undefined;
  readonly switching: boolean;
}

export interface BotMessageFocus {
  readonly botId: string;
  readonly messageId: string;
  /**
   * 目标可能在很早的历史里（画像「See original message」跳回原话，可能已搬进冷归档，SIGLA-2024）：壳往前翻到找到或翻完为止，
   * 不受推送定位的翻页上限 / 查找时限。推送定位不带（几乎总指向最新产出）。
   */
  readonly searchHistory?: boolean;
}

export type BotDeepLinkPlan =
  /** 没有深链参数。 */
  | { readonly kind: "none" }
  /** 所有者还没定下来（身份 / 会话 / `/me` 进行中、正在切账户，或等用户签名）：参数留着，定下来再处理。 */
  | { readonly kind: "wait" }
  /** 目标账户在本机、不是当前账户：切过去（参数留着，切完按新所有者再规划）。 */
  | { readonly kind: "switch"; readonly address: string }
  /** 目标账户已不在本机：撤掉本机该 user_id 的全部订阅并清参数（落 Bot 首页）。 */
  | { readonly kind: "revoke"; readonly userId: string }
  /** 处理并清参数；`selectBot` = 要选中的 bot（null = 不选），`focus` = 要定位的消息，`openPage` = 要打开的所有者级页面（`to` 原样，壳认页面）。 */
  | {
      readonly kind: "consume";
      readonly selectBot: string | null;
      readonly focus: BotMessageFocus | null;
      readonly openPage: string | null;
    };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MESSAGE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const CLEAR = { kind: "consume", selectBot: null, focus: null, openPage: null } as const;

export function planBotDeepLink(
  params: BotDeepLinkParams,
  state: BotTabState,
  context: BotDeepLinkContext,
): BotDeepLinkPlan {
  if (
    params.u === undefined &&
    params.bot === undefined &&
    params.m === undefined &&
    params.to === undefined
  )
    return { kind: "none" };
  if (context.switching || (params.u !== undefined && context.subscriptions === undefined))
    return { kind: "wait" };
  const target =
    params.u === undefined
      ? undefined
      : context.subscriptions?.find((item) => item.userId === params.u)?.walletAddress;
  if (target !== undefined && params.u !== undefined) {
    if (!context.localAddresses.has(target)) return { kind: "revoke", userId: params.u };
    if (target !== context.activeAddress) return { kind: "switch", address: target };
  }
  const owner = botOwnerOf(state);
  if (owner === undefined) return { kind: "wait" };
  if (owner === null) return CLEAR;
  if (params.u !== undefined && params.u !== owner)
    // 已切到目标账户、会话还停在上一个所有者那一帧：等它跟上；对不上本机任何订阅的深链只清参数。
    return target === context.activeAddress && target !== undefined ? { kind: "wait" } : CLEAR;
  const bot = params.bot !== undefined && UUID.test(params.bot) ? params.bot.toLowerCase() : null;
  const focus =
    bot !== null && params.m !== undefined && MESSAGE_ID.test(params.m)
      ? { botId: bot, messageId: params.m }
      : null;
  return {
    kind: "consume",
    selectBot: bot,
    focus,
    openPage: params.to ?? null,
  };
}
