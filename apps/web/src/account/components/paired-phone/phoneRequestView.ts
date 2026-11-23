/**
 * 手机待签请求的展示投影（稿 web-phone-request）：同一弹窗讲六种动作——开启交易 / 提现 / 转账 / 续期 / 登出一台 / 登出其余，
 * 外加 bot 委托授权的允许 / 续期 / 停用（SIGLA-1830）。
 * 明细来自请求快照里解码好的 summary（与手机确认面逐项一致，用户可两边对照），这里只做文案与格式化。
 */
import type { I18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";

import { formatWireQuote, safeBN, shortenAddress } from "@sigla/shared-kernel";
import type { BotDelegationGrant, PhoneSignActionSummary, PhoneSignPending } from "@sigla/users";

import { computerName } from "./computerName";

export type PhoneRequestAction =
  | "enable-trading"
  | "withdraw"
  | "transfer"
  | "extend"
  | "logout-device"
  | "logout-all"
  | "remove-api-wallet"
  | "bot-allow"
  | "bot-renew"
  | "bot-off";

export interface PhoneRequestRow {
  readonly label: string;
  readonly value: string;
}

export interface PhoneRequestView {
  readonly action: PhoneRequestAction;
  readonly rows: readonly PhoneRequestRow[];
  /** 等待态的导语。 */
  readonly lead: string;
  /** 已批准态的结语。 */
  readonly done: string;
}

export function phoneRequestAction(pending: PhoneSignPending): PhoneRequestAction {
  switch (pending.kind) {
    case "enableTrading":
      return "enable-trading";
    case "withdraw":
      return "withdraw";
    case "transfer":
      return "transfer";
    case "renew":
      return "extend";
    case "revokeDevice":
      return pending.computers.length > 1 ? "logout-all" : "logout-device";
    case "revokeAgent":
      return "remove-api-wallet";
    case "botDelegation":
      return BOT_ACTIONS[botSummary(pending)?.grant ?? "activate"];
  }
}

const BOT_ACTIONS: Readonly<Record<BotDelegationGrant, PhoneRequestAction>> = {
  activate: "bot-allow",
  rotate: "bot-renew",
  revoke: "bot-off",
};

function botSummary(pending: PhoneSignPending) {
  return pending.summary.find(
    (item): item is Extract<PhoneSignActionSummary, { type: "botDelegation" }> =>
      item.type === "botDelegation",
  );
}

/** 手机上签的就是这个数：≤ 2 位小数走 wire 门（补零 + 千分位），更细的原样展示，绝不舍位。 */
function amountText(raw: string): string {
  const value = safeBN(raw);
  if (value.isNaN()) return raw;
  return (value.decimalPlaces() ?? 0) <= 2 ? formatWireQuote(value) : value.toFixed();
}

function dateText(i18n: I18n, ms: number): string {
  return i18n.date(new Date(ms), { year: "numeric", month: "short", day: "numeric" });
}

function agentSummary(pending: PhoneSignPending) {
  return pending.summary.find(
    (item): item is Extract<PhoneSignActionSummary, { type: "approveAgent" }> =>
      item.type === "approveAgent",
  );
}

export function describePhoneRequest(i18n: I18n, pending: PhoneSignPending): PhoneRequestView {
  const action = phoneRequestAction(pending);
  const rows: PhoneRequestRow[] = [];
  const row = (label: string, value: string | null | undefined) => {
    if (value) rows.push({ label, value });
  };
  const agent = agentSummary(pending);
  const validUntil = agent?.validUntil == null ? null : dateText(i18n, agent.validUntil);
  const send = pending.summary.find((item) => item.type === "send");
  const withdraw = pending.summary.find((item) => item.type === "withdraw");
  const builderFee = pending.summary.find((item) => item.type === "approveBuilderFee");
  const first = pending.computers[0];
  const firstName = first ? computerName(i18n, first) : null;

  switch (action) {
    case "enable-trading":
      row(i18n._(msg`Request`), i18n._(msg`Enable trading`));
      if (agent)
        row(i18n._(msg`Trading key`), `${agent.agentName} · ${shortenAddress(agent.agentAddress)}`);
      row(i18n._(msg`Valid until`), validUntil);
      if (builderFee)
        row(
          i18n._(msg`Builder fee`),
          i18n._(msg`Up to ${builderFee.maxFeeRate} of filled notional`),
        );
      return {
        action,
        rows,
        lead: i18n._(
          msg`Turn on trading for this computer. Approve it on your phone with Face ID.`,
        ),
        done: i18n._(msg`Trading is on for this computer.`),
      };
    case "withdraw":
      row(i18n._(msg`Request`), i18n._(msg`Withdraw`));
      if (withdraw?.type === "withdraw") {
        row(i18n._(msg`Amount`), `${amountText(withdraw.amount)} USDC`);
        row(i18n._(msg({ message: "To", context: "recipient" })), withdraw.destination);
        row(i18n._(msg`Network`), "Arbitrum");
      }
      return {
        action,
        rows,
        lead: i18n._(msg`Withdrawals are approved on your phone. Check that the details match.`),
        done: i18n._(msg`Withdrawal submitted. Funds usually arrive within 5 minutes.`),
      };
    case "transfer":
      row(i18n._(msg`Request`), i18n._(msg({ message: "Send", context: "token-send-action" })));
      if (send?.type === "send") {
        const token = send.token?.split(":")[0] ?? "USDC";
        row(i18n._(msg`Amount`), `${amountText(send.amount)} ${token}`);
        row(i18n._(msg({ message: "To", context: "recipient" })), send.destination);
        if (send.toPerp !== null)
          row(
            i18n._(msg`From`),
            send.toPerp ? i18n._(msg`Spot balance`) : i18n._(msg`Perps balance`),
          );
      }
      return {
        action,
        rows,
        lead: i18n._(msg`Transfers are approved on your phone. Check that the details match.`),
        done: i18n._(msg`Transfer sent.`),
      };
    case "extend":
      row(i18n._(msg`Request`), i18n._(msg`Extend login`));
      row(i18n._(msg`Computer`), i18n._(msg`This computer`));
      row(i18n._(msg`New expiry`), validUntil);
      return {
        action,
        rows,
        lead: i18n._(
          msg`Keep this computer logged in without scanning again. Your phone issues a new login and trading key.`,
        ),
        done: validUntil
          ? i18n._(msg`This computer stays logged in until ${validUntil}.`)
          : i18n._(msg`This computer stays logged in.`),
      };
    case "logout-device":
      row(i18n._(msg`Request`), i18n._(msg`Log out`));
      row(i18n._(msg`Computer`), firstName);
      row(i18n._(msg`Trading key`), first?.agentName);
      return {
        action,
        rows,
        lead: i18n._(
          msg`Logging out another computer revokes its trading key on Hyperliquid. Approve it on your phone.`,
        ),
        done: firstName
          ? i18n._(
              msg`${firstName} is logged out. Hyperliquid removes its trading key within a minute.`,
            )
          : i18n._(msg`Logged out. Hyperliquid removes its trading key within a minute.`),
      };
    case "remove-api-wallet":
      row(i18n._(msg`Request`), i18n._(msg`Remove API wallet`));
      if (agent) {
        row(i18n._(msg`API wallet`), agent.agentName);
      }
      return {
        action,
        rows,
        lead: i18n._(
          msg`Removing an API wallet stops it from trading for this account. Approve it on your phone.`,
        ),
        done: i18n._(msg`API wallet removed.`),
      };
    case "bot-allow":
    case "bot-renew": {
      const bot = botSummary(pending);
      const until = bot ? dateText(i18n, bot.validUntil) : null;
      row(
        i18n._(msg`Request`),
        action === "bot-renew" ? i18n._(msg`Renew bot trading`) : i18n._(msg`Allow bots to trade`),
      );
      if (bot)
        row(i18n._(msg`Trading key`), `${bot.agentName} · ${shortenAddress(bot.agentAddress)}`);
      row(action === "bot-renew" ? i18n._(msg`New expiry`) : i18n._(msg`Valid until`), until);
      return {
        action,
        rows,
        lead: i18n._(
          msg`Bots trade with their own key. It can’t withdraw or transfer funds. Approve it on your phone.`,
        ),
        // 电脑拿到「已批准」时手机才刚把签名交给 DO：是否开成以卡片（DO 视图）为准，这里不提前说「已开启」
        done: i18n._(msg`Approved on your phone. Bot trading turns on once Hyperliquid confirms.`),
      };
    }
    case "bot-off":
      row(i18n._(msg`Request`), i18n._(msg`Turn off bot trading`));
      row(i18n._(msg`Trading key`), botSummary(pending)?.agentName);
      return {
        action,
        rows,
        lead: i18n._(
          msg`Your bots already stopped trading. Approve on your phone to remove their key on Hyperliquid.`,
        ),
        done: i18n._(msg`Bot trading is off. Hyperliquid removes the bot key within a minute.`),
      };
    case "logout-all":
      row(i18n._(msg`Request`), i18n._(msg`Log out all other computers`));
      row(i18n._(msg`Computers`), pending.computers.map((c) => computerName(i18n, c)).join(", "));
      row(i18n._(msg`Keeps`), i18n._(msg`This computer`));
      return {
        action,
        rows,
        lead: i18n._(
          msg`Log out every other computer and revoke their trading keys. One Face ID on your phone covers all of them.`,
        ),
        done: i18n._(
          msg`Every other computer is logged out. Hyperliquid removes their trading keys within a few minutes.`,
        ),
      };
  }
}
