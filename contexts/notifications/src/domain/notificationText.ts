import { setupI18n, type I18n, type Messages } from "@lingui/core";

import { DEFAULT_LOCALE, isSupportedLocale, type Locale } from "@sigla/i18n-locales/server";

import type {
  BotPushTemplate,
  PushConditionEvent,
  SignPushKind,
  StrategyNoticeKind,
} from "../contract/pushIntents";
import { messages as deDE } from "./locales/de-DE/messages";
import { messages as enUS } from "./locales/en-US/messages";
import { messages as esLA } from "./locales/es-LA/messages";
import { messages as filPH } from "./locales/fil-PH/messages";
import { messages as frFR } from "./locales/fr-FR/messages";
import { messages as idID } from "./locales/id-ID/messages";
import { messages as itIT } from "./locales/it-IT/messages";
import { messages as jaJP } from "./locales/ja-JP/messages";
import { messages as koKR } from "./locales/ko-KR/messages";
import { messages as msMY } from "./locales/ms-MY/messages";
import { messages as ptPT } from "./locales/pt-PT/messages";
import { messages as ruRU } from "./locales/ru-RU/messages";
import { messages as thTH } from "./locales/th-TH/messages";
import { messages as trTR } from "./locales/tr-TR/messages";
import { messages as viVN } from "./locales/vi-VN/messages";
import { messages as zhCN } from "./locales/zh-CN/messages";
import { messages as zhTW } from "./locales/zh-TW/messages";

const catalogs: Record<Locale, Messages> = {
  "en-US": enUS,
  "zh-CN": zhCN,
  "zh-TW": zhTW,
  "ja-JP": jaJP,
  "ko-KR": koKR,
  "es-LA": esLA,
  "tr-TR": trTR,
  "de-DE": deDE,
  "fr-FR": frFR,
  "it-IT": itIT,
  "pt-PT": ptPT,
  "fil-PH": filPH,
  "th-TH": thTH,
  "vi-VN": viVN,
  "ms-MY": msMY,
  "id-ID": idID,
  "ru-RU": ruRU,
};

export type PushContent =
  | { readonly kind: "fills"; readonly coin: string }
  | {
      readonly kind: "bot";
      /** null = 所有者级系统通知（凭证失效 / 休眠 / purge 预告），标题用产品名。 */
      readonly botName: string | null;
      readonly template: BotPushTemplate;
    }
  | { readonly kind: "sign"; readonly signKind: SignPushKind }
  | {
      readonly kind: "strategy";
      /** 标题 = 脚本名（用户自起）。 */
      readonly scriptName: string;
      readonly coin: string;
      readonly notice: StrategyNoticeKind;
    }
  /** 私信新消息 / 消息请求（SIGLA-2143）：标题 = 发送者展示名；预览关了（null）正文换成固定文案。 */
  | ({ readonly kind: "dm" } & DmPushText)
  | ({ readonly kind: "dm_request" } & DmPushText)
  /** 群里被 @ / 被回复（PRD §F，SIGLA-2293）：标题 = 群名；正文 = 谁 + 预览（预览关了只说谁 @ / 回复了你）。 */
  | ({ readonly kind: "group_mention" } & GroupPushText)
  | ({ readonly kind: "group_reply" } & GroupPushText)
  /** 私密群 `all` 的 60 秒合并摘要（ADR-0281 §6，SIGLA-2307）：标题 = 群名；正文 = N 条新消息 + 预览。 */
  | ({ readonly kind: "group_digest" } & GroupDigestPushText);

interface GroupDigestPushText {
  readonly groupName: string;
  readonly count: number;
  readonly preview: string | null;
}

interface GroupPushText {
  readonly groupName: string;
  readonly senderName: string;
  readonly preview: string | null;
}

interface DmPushText {
  readonly senderName: string;
  readonly preview: string | null;
}

/** 所有者级系统通知的标题：产品名不翻译。 */
const OWNER_NOTICE_TITLE = "Sigla Bot";

function catalogFor(locale: string) {
  const selected = isSupportedLocale(locale) ? locale : DEFAULT_LOCALE;
  return setupI18n({ locale: selected, messages: { [selected]: catalogs[selected] } });
}

/**
 * 锁屏文字按设备 locale 渲染（ADR-0174 修订）：只用事件类型与币种，不带金额 / 价格 / 方向 / 地址。
 * bot 推送标题 = bot 名（用户自起），正文只来自这里的模板——模型文本永不上锁屏。
 */
export function renderPush(locale: string, content: PushContent): { title: string; body: string } {
  const i18n = catalogFor(locale);
  if (content.kind === "fills") {
    const coin = content.coin;
    return {
      title: i18n._(/* i18n */ { id: "New fill", message: "New fill" }),
      body: i18n._(
        /* i18n */ { id: "New fill in {coin}", message: "New fill in {coin}", values: { coin } },
      ),
    };
  }
  if (content.kind === "sign")
    return {
      title: i18n._(/* i18n */ { id: "Confirm on your phone", message: "Confirm on your phone" }),
      body: signBody(i18n, content.signKind),
    };
  if (content.kind === "dm" || content.kind === "dm_request")
    return {
      title: content.senderName,
      body:
        content.kind === "dm_request"
          ? i18n._(
              /* i18n */ {
                id: "Sent you a message request",
                message: "Sent you a message request",
              },
            )
          : (content.preview ?? i18n._(/* i18n */ { id: "New message", message: "New message" })),
    };
  if (content.kind === "group_mention" || content.kind === "group_reply")
    return { title: content.groupName, body: groupBody(i18n, content) };
  if (content.kind === "group_digest") {
    const count = content.count;
    const preview = content.preview;
    return {
      title: content.groupName,
      body:
        preview === null
          ? i18n._(
              /* i18n */ {
                id: "{count} new messages",
                message: "{count} new messages",
                values: { count },
              },
            )
          : i18n._(
              /* i18n */ {
                id: "{count} new messages: {preview}",
                message: "{count} new messages: {preview}",
                values: { count, preview },
              },
            ),
    };
  }
  if (content.kind === "strategy") {
    return { title: content.scriptName, body: strategyBody(i18n, content.notice, content.coin) };
  }
  return { title: content.botName ?? OWNER_NOTICE_TITLE, body: botBody(i18n, content.template) };
}

function groupBody(
  i18n: I18n,
  content: GroupPushText & { readonly kind: "group_mention" | "group_reply" },
): string {
  const sender = content.senderName;
  const preview = content.preview;
  if (content.kind === "group_reply")
    return preview === null
      ? i18n._(
          /* i18n */ {
            id: "{sender} replied to you",
            message: "{sender} replied to you",
            values: { sender },
          },
        )
      : i18n._(
          /* i18n */ {
            id: "{sender} replied: {preview}",
            message: "{sender} replied: {preview}",
            values: { sender, preview },
          },
        );
  return preview === null
    ? i18n._(
        /* i18n */ {
          id: "{sender} mentioned you",
          message: "{sender} mentioned you",
          values: { sender },
        },
      )
    : i18n._(
        /* i18n */ {
          id: "{sender} mentioned you: {preview}",
          message: "{sender} mentioned you: {preview}",
          values: { sender, preview },
        },
      );
}

/** 模拟 / 实盘部署（SIGLA-1879、SIGLA-2048 ~ 2050）：只说发生了什么与币种，金额 / 价格 / 方向只在 App 里看。 */
function strategyBody(i18n: I18n, notice: StrategyNoticeKind, coin: string): string {
  switch (notice) {
    case "live_opened":
      return i18n._(
        /* i18n */ {
          id: "Live: opened a position in {coin}.",
          message: "Live: opened a position in {coin}.",
          values: { coin },
        },
      );
    case "live_closed":
      return i18n._(
        /* i18n */ {
          id: "Live: closed a position in {coin}.",
          message: "Live: closed a position in {coin}.",
          values: { coin },
        },
      );
    // 加仓 / 部分减仓（SIG-205）
    case "live_added":
      return i18n._(
        /* i18n */ {
          id: "Live: added to a position in {coin}.",
          message: "Live: added to a position in {coin}.",
          values: { coin },
        },
      );
    case "live_reduced":
      return i18n._(
        /* i18n */ {
          id: "Live: reduced a position in {coin}.",
          message: "Live: reduced a position in {coin}.",
          values: { coin },
        },
      );
    case "partial_fill":
      return i18n._(
        /* i18n */ {
          id: "Live: an order in {coin} was partially filled.",
          message: "Live: an order in {coin} was partially filled.",
          values: { coin },
        },
      );
    case "rejected_signal":
      return i18n._(
        /* i18n */ {
          id: "Live: an order in {coin} was rejected. This signal was skipped.",
          message: "Live: an order in {coin} was rejected. This signal was skipped.",
          values: { coin },
        },
      );
    // 开仓因 Bot 每分钟额度排队（SIGLA-2342）：到点接着下单，不算被拒
    case "live_deferred":
      return i18n._(
        /* i18n */ {
          id: "Live: too many bot actions this minute. The {coin} entry is queued and will be placed shortly.",
          message:
            "Live: too many bot actions this minute. The {coin} entry is queued and will be placed shortly.",
          values: { coin },
        },
      );
    case "rule_notification":
      return i18n._(
        /* i18n */ {
          id: "A strategy rule triggered for {coin}.",
          message: "A strategy rule triggered for {coin}.",
          values: { coin },
        },
      );
    case "paused_drift":
      return i18n._(
        /* i18n */ {
          id: "Live: the {coin} position was changed outside this strategy. Paused.",
          message: "Live: the {coin} position was changed outside this strategy. Paused.",
          values: { coin },
        },
      );
    case "paused_rejections":
      return i18n._(
        /* i18n */ {
          id: "Live: 3 orders in a row in {coin} were rejected. Paused.",
          message: "Live: 3 orders in a row in {coin} were rejected. Paused.",
          values: { coin },
        },
      );
    case "paused_unknown":
      return i18n._(
        /* i18n */ {
          id: "Live: the outcome of an order in {coin} is unknown. Paused.",
          message: "Live: the outcome of an order in {coin} is unknown. Paused.",
          values: { coin },
        },
      );
    case "paused_delegation_expiring":
      return i18n._(
        /* i18n */ {
          id: "Live: paused in {coin} because bot trading ends within 24 hours. Renew it to resume.",
          message:
            "Live: paused in {coin} because bot trading ends within 24 hours. Renew it to resume.",
          values: { coin },
        },
      );
    case "paused_delegation_revoked":
      return i18n._(
        /* i18n */ {
          id: "Live: paused in {coin} because bot trading was turned off. Cancel open entry orders on the exchange yourself.",
          message:
            "Live: paused in {coin} because bot trading was turned off. Cancel open entry orders on the exchange yourself.",
          values: { coin },
        },
      );
    // kill switch（SIGLA-2051）：未成交的开仓单已由 strategy 撤掉，持仓和离场单不动
    case "paused_kill_switch":
      return i18n._(
        /* i18n */ {
          id: "Live: paused in {coin} because you stopped bot trading. The position and exit orders stay; turn bot trading back on, then resume on your phone.",
          message:
            "Live: paused in {coin} because you stopped bot trading. The position and exit orders stay; turn bot trading back on, then resume on your phone.",
          values: { coin },
        },
      );
    case "live_liquidated":
      return i18n._(
        /* i18n */ {
          id: "Stopped: the live position in {coin} was liquidated.",
          message: "Stopped: the live position in {coin} was liquidated.",
          values: { coin },
        },
      );
    case "opened":
      return i18n._(
        /* i18n */ {
          id: "Opened a paper position in {coin}.",
          message: "Opened a paper position in {coin}.",
          values: { coin },
        },
      );
    case "closed":
      return i18n._(
        /* i18n */ {
          id: "Closed a paper position in {coin}.",
          message: "Closed a paper position in {coin}.",
          values: { coin },
        },
      );
    case "added":
      return i18n._(
        /* i18n */ {
          id: "Added to a paper position in {coin}.",
          message: "Added to a paper position in {coin}.",
          values: { coin },
        },
      );
    case "reduced":
      return i18n._(
        /* i18n */ {
          id: "Reduced a paper position in {coin}.",
          message: "Reduced a paper position in {coin}.",
          values: { coin },
        },
      );
    case "error":
      return i18n._(
        /* i18n */ {
          id: "The script failed on the latest {coin} candle.",
          message: "The script failed on the latest {coin} candle.",
          values: { coin },
        },
      );
    case "paused_errors":
      return i18n._(
        /* i18n */ {
          id: "Paused after 3 failed runs in a row. Fix the script to resume.",
          message: "Paused after 3 failed runs in a row. Fix the script to resume.",
        },
      );
    case "paused_dormant":
      return i18n._(
        /* i18n */ {
          id: "Paused because the app wasn't opened for 30 days. Resume it in the app.",
          message: "Paused because the app wasn't opened for 30 days. Resume it in the app.",
        },
      );
    case "stopped_drawdown":
      return i18n._(
        /* i18n */ {
          id: "Stopped: the drawdown limit was reached.",
          message: "Stopped: the drawdown limit was reached.",
        },
      );
    case "stopped_liquidated":
      return i18n._(
        /* i18n */ {
          id: "Stopped: the paper position in {coin} was liquidated.",
          message: "Stopped: the paper position in {coin} was liquidated.",
          values: { coin },
        },
      );
  }
}

/** 手机待签请求（ADR-0207 §2）：只说电脑上发起了哪类动作，金额 / 地址只在 App 确认面上展示。 */
function signBody(i18n: I18n, kind: SignPushKind): string {
  switch (kind) {
    case "enableTrading":
      return i18n._(
        /* i18n */ {
          id: "Your computer is asking to enable trading.",
          message: "Your computer is asking to enable trading.",
        },
      );
    case "withdraw":
      return i18n._(
        /* i18n */ {
          id: "Your computer is asking to withdraw.",
          message: "Your computer is asking to withdraw.",
        },
      );
    case "transfer":
      return i18n._(
        /* i18n */ {
          id: "Your computer is asking to transfer funds.",
          message: "Your computer is asking to transfer funds.",
        },
      );
    case "renew":
      return i18n._(
        /* i18n */ {
          id: "Your computer is asking to stay logged in.",
          message: "Your computer is asking to stay logged in.",
        },
      );
    case "revokeDevice":
      return i18n._(
        /* i18n */ {
          id: "A computer logged out. Confirm to remove its access.",
          message: "A computer logged out. Confirm to remove its access.",
        },
      );
    case "revokeAgent":
      return i18n._(
        /* i18n */ {
          id: "Your computer is asking to remove an API wallet.",
          message: "Your computer is asking to remove an API wallet.",
        },
      );
    case "botDelegation":
      return i18n._(
        /* i18n */ {
          id: "Your computer is asking to change bot trading.",
          message: "Your computer is asking to change bot trading.",
        },
      );
  }
}

/** 凭证失效通知的后半句：被暂停的范围，用到这把 key 的模型槽（ADR-0241 §2）。 */
function credentialScopeText(i18n: I18n, scope: "chat" | "check" | "both"): string {
  switch (scope) {
    case "chat":
      return i18n._(
        /* i18n */ {
          id: "Chat and its routines are paused.",
          message: "Chat and its routines are paused.",
        },
      );
    case "check":
      return i18n._(
        /* i18n */ {
          id: "Routines on the watch model are paused.",
          message: "Routines on the watch model are paused.",
        },
      );
    case "both":
      return i18n._(
        /* i18n */ {
          id: "Chat and all routines are paused.",
          message: "Chat and all routines are paused.",
        },
      );
  }
}

function botBody(i18n: I18n, template: BotPushTemplate): string {
  switch (template.key) {
    case "routine_hit": {
      const event = eventLabel(i18n, template.event);
      const coin = template.coin;
      return coin === null
        ? event
        : i18n._(
            /* i18n */ {
              id: "{event} · {coin}",
              message: "{event} · {coin}",
              values: { event, coin },
            },
          );
    }
    case "credential_invalid":
      return `${i18n._(
        /* i18n */ {
          id: "Your {provider} key stopped working.",
          message: "Your {provider} key stopped working.",
          values: { provider: template.provider },
        },
      )} ${credentialScopeText(i18n, template.scope)}`;
    case "credential_out_of_credit":
      return `${i18n._(
        /* i18n */ {
          id: "Your {provider} account is out of credit.",
          message: "Your {provider} account is out of credit.",
          values: { provider: template.provider },
        },
      )} ${credentialScopeText(i18n, template.scope)}`;
    case "owner_dormant":
      return i18n._(
        /* i18n */ {
          id: "Bot is asleep. Open the app to resume.",
          message: "Bot is asleep. Open the app to resume.",
        },
      );
    case "push_quota_exhausted":
      return i18n._(
        /* i18n */ {
          id: "Daily notification limit reached. New alerts stay in the thread.",
          message: "Daily notification limit reached. New alerts stay in the thread.",
        },
      );
    case "purge_notice":
      return i18n._(
        /* i18n */ {
          id: "Bot data will be deleted in 7 days. Open the app to keep it.",
          message: "Bot data will be deleted in 7 days. Open the app to keep it.",
        },
      );
    case "owner_storage_full":
      return i18n._(
        /* i18n */ {
          id: "Bot storage is full. New messages and routines are paused until you free up space.",
          message:
            "Bot storage is full. New messages and routines are paused until you free up space.",
        },
      );
    // 有实盘部署依赖这把 key 时注明部署数（SIGLA-2152，只带数量）
    case "delegation_expiring":
      return template.liveDeployments === undefined
        ? i18n._(
            /* i18n */ {
              id: "Bot trading ends within 7 days. Renew to keep your bots trading.",
              message: "Bot trading ends within 7 days. Renew to keep your bots trading.",
            },
          )
        : i18n._(
            /* i18n */ {
              id: "Bot trading ends within 7 days. Renew it, or your {count, plural, one {# live strategy deployment} other {# live strategy deployments}} will pause.",
              message:
                "Bot trading ends within 7 days. Renew it, or your {count, plural, one {# live strategy deployment} other {# live strategy deployments}} will pause.",
              values: { count: template.liveDeployments },
            },
          );
    // 托管 Routine 当日额度用完（SIGLA-1949）：server 不知设备时区，不写具体恢复时刻（线程内提示有本地 HH:mm）
    case "routine_allowance_paused":
      return i18n._(
        /* i18n */ {
          id: "Routines used their share of today’s usage and are paused. They resume on their own when usage resets. You can still chat.",
          message:
            "Routines used their share of today’s usage and are paused. They resume on their own when usage resets. You can still chat.",
        },
      );
    // 桌面节点动作确认推到审批手机（SIGLA-2253）：不带 bot 名 / 电脑名 / 动作内容，点开进 App 内批准卡
    case "desktop_confirmation":
      return i18n._(
        /* i18n */ {
          id: "Your bot wants to do something on your computer. Open to allow or decline.",
          message: "Your bot wants to do something on your computer. Open to allow or decline.",
        },
      );
    // Routine 撞上待重新授权的连接（SIGLA-2393）：只带 connector 品牌名，点开进该连接的详情（Reconnect）
    case "connection_needs_reauth":
      return i18n._(
        /* i18n */ {
          id: "{connector} needs to be reconnected. A routine couldn’t use it.",
          message: "{connector} needs to be reconnected. A routine couldn’t use it.",
          values: { connector: template.connector },
        },
      );
    // 自加 MCP server 的 tool 清单变了（SIGLA-2406）：不带 server 名 / origin / tool 名，点开进该连接的复核
    case "mcp_server_changed":
      return i18n._(
        /* i18n */ {
          id: "A custom MCP server you added changed its tools. Review the changes before your bots can use them.",
          message:
            "A custom MCP server you added changed its tools. Review the changes before your bots can use them.",
        },
      );
    // 平台自动停用了一份 skill（SIGLA-2486，ADR-0307 §5.5 / §7.6）：不带 skill 名（所有者或导入文件起的文本），点开进 Bot tab
    case "skill_auto_disabled":
      return template.reason === "scan_rejected"
        ? i18n._(
            /* i18n */ {
              id: "A skill was turned off because a safety check flagged its content. Review it in your skill library.",
              message:
                "A skill was turned off because a safety check flagged its content. Review it in your skill library.",
            },
          )
        : i18n._(
            /* i18n */ {
              id: "An imported skill was turned off. Add a catalog description in your skill library to turn it back on.",
              message:
                "An imported skill was turned off. Add a catalog description in your skill library to turn it back on.",
            },
          );
    // Routine 因引用的 skill 不可解析而不再运行（SIGLA-2492，ADR-0307 §9.4）：不带 Routine / skill 名，点开进 Bot tab
    case "routine_skill_unavailable":
      return i18n._(
        /* i18n */ {
          id: "A routine stopped running because a skill it uses is off, deleted or unavailable. Open the routine to fix it.",
          message:
            "A routine stopped running because a skill it uses is off, deleted or unavailable. Open the routine to fix it.",
        },
      );
    // 后台命令结束、bot 已被唤起回报（SIGLA-2256）：不带命令 / 输出 / 电脑名 / 退出码，点开到回报
    case "desktop_command_finished":
      return template.state === "exited"
        ? i18n._(
            /* i18n */ {
              id: "A command on your computer finished. Your bot is reporting back.",
              message: "A command on your computer finished. Your bot is reporting back.",
            },
          )
        : i18n._(
            /* i18n */ {
              id: "A command on your computer was stopped. Your bot is reporting back.",
              message: "A command on your computer was stopped. Your bot is reporting back.",
            },
          );
    // webhook Run 结束（SIGLA-2446，ADR-0305 §8）：只按结局选一句，不带 ticker / 方向 / 数量 / 价格（外部输入），点开到来件卡
    case "routine_webhook":
      return webhookOutcomeText(i18n, template.outcome);
    // 日量顶满（SIGLA-2446）：所有者级安全提示，不带 Routine 名（线程系统提示里点名）
    case "webhook_daily_limit":
      return i18n._(
        /* i18n */ {
          id: "A webhook routine hit today’s limit and is turning signals away. If you didn’t expect this, regenerate its address.",
          message:
            "A webhook routine hit today’s limit and is turning signals away. If you didn’t expect this, regenerate its address.",
        },
      );
    // Telegram 发起的资金写推到手机（SIGLA-2471，ADR-0306 §7）：不带币种 / 金额 / 方向，点开到确认卡
    case "channel_approval":
      return i18n._(
        /* i18n */ {
          id: "Your bot needs your confirmation for a request you made on Telegram. Confirm it before it expires.",
          message:
            "Your bot needs your confirmation for a request you made on Telegram. Confirm it before it expires.",
        },
      );
    // 绑定后外部 Channel 的第一条消息（SIGLA-2472，ADR-0306 §12）：所有者级安全提示，不带外部账号 / 消息内容，点开进该连接（可解绑）
    case "channel_started":
      return i18n._(
        /* i18n */ {
          id: "Telegram started chatting with your bots. If this wasn’t you, disconnect Telegram now.",
          message:
            "Telegram started chatting with your bots. If this wasn’t you, disconnect Telegram now.",
        },
      );
    // 外部 Channel 发起的那一轮回复没送达该 Channel（SIGLA-2472，ADR-0306 §5）：标题是 bot 名，点开到这轮的回复
    case "channel_reply_undelivered":
      return i18n._(
        /* i18n */ {
          id: "Replied, but the reply couldn’t reach you on Telegram. Open to read it.",
          message: "Replied, but the reply couldn’t reach you on Telegram. Open to read it.",
        },
      );
    // Routine 下单转人审（SIGLA-1835）/ 提议改模拟部署（SIGLA-1880）：不带币种 / 金额 / 方向 / 策略名，点开到确认卡
    case "routine_approval":
      switch (template.reason) {
        case "budget_exhausted":
          return i18n._(
            /* i18n */ {
              id: "A routine used up its auto-trading budget. Confirm its next order.",
              message: "A routine used up its auto-trading budget. Confirm its next order.",
            },
          );
        case "custom_endpoint":
          return i18n._(
            /* i18n */ {
              id: "A routine on a custom endpoint wants to place an order. Every order on it needs your confirmation.",
              message:
                "A routine on a custom endpoint wants to place an order. Every order on it needs your confirmation.",
            },
          );
        case "needs_review":
          return i18n._(
            /* i18n */ {
              id: "A routine wants to place an order. Confirm it before it expires.",
              message: "A routine wants to place an order. Confirm it before it expires.",
            },
          );
        case "deployment_change":
          return i18n._(
            /* i18n */ {
              id: "A routine suggests a change to a paper deployment. Confirm it before it expires.",
              message:
                "A routine suggests a change to a paper deployment. Confirm it before it expires.",
            },
          );
        case "external_write":
          return i18n._(
            /* i18n */ {
              id: "A routine wants to write to one of your connected services. Confirm it before it expires.",
              message:
                "A routine wants to write to one of your connected services. Confirm it before it expires.",
            },
          );
      }
  }
}

/** webhook Run 结局的锁屏句（SIGLA-2446）：只按结局选，不带外部输入。 */
function webhookOutcomeText(
  i18n: I18n,
  outcome: Extract<BotPushTemplate, { key: "routine_webhook" }>["outcome"],
): string {
  switch (outcome) {
    case "executed":
      return i18n._(
        /* i18n */ {
          id: "A webhook signal came in and your routine traded on it.",
          message: "A webhook signal came in and your routine traded on it.",
        },
      );
    case "not_executed":
      return i18n._(
        /* i18n */ {
          id: "A webhook signal came in. Your routine tried to trade, but nothing went through.",
          message:
            "A webhook signal came in. Your routine tried to trade, but nothing went through.",
        },
      );
    case "done":
      return i18n._(
        /* i18n */ {
          id: "A webhook signal came in. Your routine handled it without trading.",
          message: "A webhook signal came in. Your routine handled it without trading.",
        },
      );
    case "failed":
      return i18n._(
        /* i18n */ {
          id: "A webhook signal came in, but your routine couldn’t finish. Open to see why.",
          message: "A webhook signal came in, but your routine couldn’t finish. Open to see why.",
        },
      );
  }
}

function eventLabel(i18n: I18n, event: PushConditionEvent): string {
  switch (event) {
    case "price_cross":
      return i18n._(/* i18n */ { id: "Price alert", message: "Price alert" });
    case "liquidation_distance":
      return i18n._(/* i18n */ { id: "Liquidation risk", message: "Liquidation risk" });
    case "margin_ratio":
      return i18n._(/* i18n */ { id: "Margin ratio alert", message: "Margin ratio alert" });
    case "funding_rate":
      return i18n._(/* i18n */ { id: "Funding alert", message: "Funding alert" });
    case "position_change":
      return i18n._(/* i18n */ { id: "Position changed", message: "Position changed" });
    case "calendar_upcoming":
      return i18n._(/* i18n */ { id: "Upcoming event", message: "Upcoming event" });
    case "email_received":
      return i18n._(/* i18n */ { id: "New email", message: "New email" });
  }
}
