import { createFileRoute } from "@tanstack/react-router";

// `draft`：Bot 首页输入框带来的首条消息，线程页读一次预填进输入框并从地址栏清掉。
// `traderUserId` + `traderAddress`：任意交易员页「问 Bot」（SIGLA-2089 / SIGLA-2108）——首条消息带对方地址卡，
// 草稿预填不自动发；`traderUserId` 只有 Sigla 用户才有，匿名地址只带 `traderAddress`。
// `m`：要定位的线程消息（Telegram 回复里「Open in Sigla」的 universal link `/bot/<bot_id>?m=`，SIGLA-2469），线程页读一次交给消息定位。
// `send`：随 `draft` 一起出现时自动发出那条草稿一次（未登录发送 → 登录后补发，SIGLA-1952）；发不出（额度耗尽等）就留在输入框。
/** 地址卡参数是外部输入：地址必须有；userId 只用于展示，坏了就丢掉（不带半截附件，服务端也会拒多余 / 非法键）。 */
function traderOf(
  userId: unknown,
  address: unknown,
): { traderUserId?: string; traderAddress: string } | Record<string, never> {
  if (typeof address !== "string" || !/^0x[a-fA-F0-9]{40}$/.test(address)) return {};
  return {
    // 与 domain 附件契约一致（1–64）：超长 userId 不截断，整条丢掉
    ...(typeof userId === "string" && /^[a-zA-Z0-9_-]{1,64}$/.test(userId)
      ? { traderUserId: userId }
      : {}),
    traderAddress: address.toLowerCase(),
  };
}

/**
 * `p` = 一次性预填序号（SIGLA-2492，ADR-0307 §9.5；ADR-0370 §6 后只带 `draft` 文案）：skill 详情「Create a Routine with it」/
 * 自写回执「Run it on a schedule」带来 task 文案，同页再次带来时按 `p` 重挂线程重新预填。
 */
function prefillNonceOf(nonce: unknown): { p?: string } {
  return typeof nonce === "string" && /^[0-9a-z-]{1,40}$/.test(nonce) ? { p: nonce } : {};
}

/** 消息 id 与推送深链同口径（`planBotDeepLink`）：坏了整条丢掉。 */
function messageOf(value: unknown): { m?: string } {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(value) ? { m: value } : {};
}

export const Route = createFileRoute("/$locale/bot_/$botId")({
  validateSearch: (
    search: Record<string, unknown>,
  ): {
    draft?: string;
    send?: true;
    traderUserId?: string;
    traderAddress?: string;
    p?: string;
    m?: string;
  } => {
    const rawDraft = search["draft"];
    const draft = typeof rawDraft === "string" && rawDraft !== "" ? rawDraft : undefined;
    // 地址卡不依赖草稿：只有地址也能带进对话（SIGLA-2108）
    const trader = traderOf(search["traderUserId"], search["traderAddress"]);
    const send = draft !== undefined && (search["send"] === true || search["send"] === "true");
    return {
      ...(draft === undefined ? {} : { draft }),
      ...(send ? { send: true as const } : {}),
      ...trader,
      ...prefillNonceOf(search["p"]),
      ...messageOf(search["m"]),
    };
  },
  head: () => ({ meta: [{ title: "Bot | Sigla" }] }),
});
