// 开实盘检查步的清单（SIGLA-2053，钉稿 `mobile-live-start` step=checks）：按稿分组，每行标题 / 数字 / 修复链接 / ⓘ。判定与数字
// 都在 strategy 后端（`LiveStartReport`），这里只挑文案与格式化。带复数的说明是 `<Plural>`，所以本文件是 tsx。
import type { ReactNode } from "react";
import type { I18n } from "@lingui/core";
import { msg, ph } from "@lingui/core/macro";
import { Plural, Trans } from "@lingui/react/macro";

import { formatDate, withThousands } from "@sigla/shared-kernel";
import type {
  LiveStartCheck,
  LiveStartCheckCode,
  LiveStartReport,
  SignedPosition,
} from "@sigla/strategy";

import { accountLabel } from "./liveStartCopy";

/** 修复链接去哪：Bot 的交易限额（含 kill switch）/ 委托页、交易页、那个实盘部署、策略列表、策略页（跑回测）、设置步（降资金）。 */
export type LiveStartFix =
  | {
      readonly kind: "policy" | "delegation" | "trade" | "strategies" | "strategy";
    }
  | { readonly kind: "deployment"; readonly deploymentId: string }
  | { readonly kind: "capital" };

export interface LiveStartRow {
  readonly code: LiveStartCheckCode;
  readonly status: LiveStartCheck["status"];
  readonly title: string;
  /** 数字或说明；没有为 null。 */
  readonly detail: ReactNode;
  /** 没过（或警告）时的修复链接。 */
  readonly fix: { readonly label: string; readonly to: LiveStartFix } | null;
}

export interface LiveStartGroup {
  readonly key: "strategy" | "bot" | "account" | "limits" | "deployments";
  readonly title: string;
  readonly note: string | null;
  readonly rows: readonly LiveStartRow[];
}

const GROUPS: readonly {
  readonly key: LiveStartGroup["key"];
  readonly codes: readonly LiveStartCheckCode[];
}[] = [
  { key: "strategy", codes: ["backtested"] },
  { key: "bot", codes: ["approval_auto", "delegation_active", "bots_running"] },
  { key: "account", codes: ["coin_flat", "coin_free", "balance"] },
  { key: "limits", codes: ["order_limit", "leverage_limit", "daily_limit"] },
  { key: "deployments", codes: ["deployment_slots"] },
];

const DAY_MS = 86_400_000;

/**
 * 检查清单按稿分组；后端没给的行（Bot / 主账户读不到）不出，空组不出。`position` = 主账户在该币上的仓位
 *（`signedPositionOf(report.facts.account?.position ?? null)`）。
 */
export function liveStartGroups(
  i18n: I18n,
  report: LiveStartReport,
  position: SignedPosition | null,
): LiveStartGroup[] {
  const byCode = new Map(report.checks.map((check) => [check.code, check]));
  const account = report.facts.account;
  const titles: Record<LiveStartGroup["key"], string> = {
    strategy: i18n._(msg`Strategy`),
    bot: i18n._(msg`Bot trading`),
    account: i18n._(msg`Hyperliquid account`),
    limits: i18n._(msg`Your trading limits`),
    deployments: i18n._(msg`Deployments`),
  };
  return GROUPS.flatMap((group) => {
    const rows = group.codes.flatMap((code) => {
      const check = byCode.get(code);
      return check === undefined ? [] : [checkRow(i18n, check, report, position)];
    });
    if (rows.length === 0) return [];
    return [
      {
        key: group.key,
        title: titles[group.key],
        note:
          group.key === "account" && account !== null
            ? i18n._(msg({ message: `Main account ${ph({ label: accountLabel(i18n, account) })}` }))
            : null,
        rows,
      },
    ];
  });
}

function checkRow(
  i18n: I18n,
  check: LiveStartCheck,
  report: LiveStartReport,
  position: SignedPosition | null,
): LiveStartRow {
  const { config, versionNumber } = report.subject;
  const { coin, interval, leverage } = config;
  const { bot, account } = report.facts;
  const failing = check.status !== "pass";
  const capitalFix = { label: i18n._(msg`Change capital`), to: { kind: "capital" } } as const;
  const row = (
    title: string,
    pass: ReactNode,
    fail: ReactNode,
    fix: LiveStartRow["fix"],
  ): LiveStartRow => ({
    code: check.code,
    status: check.status,
    title,
    detail: failing ? fail : pass,
    fix: failing ? fix : null,
  });
  switch (check.code) {
    case "backtested":
      return row(
        i18n._(msg({ message: `Backtested on ${ph({ coin })} · ${ph({ interval })}` })),
        backtestedDetail(i18n, report),
        i18n._(
          msg({
            message: `Complete a backtest of v${ph({ versionNumber })} on ${ph({ coin })} · ${ph({ interval })} first.`,
          }),
        ),
        { label: i18n._(msg`Run a backtest`), to: { kind: "strategy" } },
      );
    case "approval_auto":
      return row(
        i18n._(msg`Approval mode is Auto`),
        i18n._(msg`Orders within your limits go through right away.`),
        i18n._(msg`Now: Confirm each`),
        { label: i18n._(msg`Set approval to Auto`), to: { kind: "policy" } },
      );
    case "delegation_active": {
      const validUntil = bot?.delegation.validUntil ?? null;
      return row(
        i18n._(msg`Bot trading is on`),
        validUntil === null
          ? i18n._(msg`No end date`)
          : i18n._(msg({ message: `Until ${ph({ date: formatDate(validUntil, i18n.locale) })}` })),
        // 失效与离到期不到 24 小时（SIGLA-2050）合在这一行，后端不分；去 Bot trading 页开通或续期
        i18n._(msg`Bot trading is off, has expired, or ends within 24 hours.`),
        { label: i18n._(msg`Turn on bot trading`), to: { kind: "delegation" } },
      );
    }
    case "bots_running":
      return row(
        // 这条查的是 kill switch（不是 Bot 设置里的暂停 bot），解除在 Trading limits 页顶部（SIGLA-2343）
        i18n._(msg`Bot trading isn’t stopped`),
        i18n._(msg`Stopping bot trading also pauses live strategies.`),
        i18n._(msg`Bot trading is stopped, so nothing can trade.`),
        { label: i18n._(msg`Resume bot trading`), to: { kind: "policy" } },
      );
    case "coin_flat":
      return row(
        i18n._(msg({ message: `Nothing open on ${ph({ coin })}` })),
        i18n._(msg({ message: `No ${ph({ coin })} position or open orders.` })),
        openOnCoin(i18n, coin, account, position),
        { label: i18n._(msg({ message: `Go to ${ph({ coin })}` })), to: { kind: "trade" } },
      );
    case "coin_free": {
      const other = report.facts.liveOnCoin;
      return row(
        i18n._(msg({ message: `No other live deployment on ${ph({ coin })}` })),
        i18n._(msg`Only one live deployment can run on each coin.`),
        other === null
          ? i18n._(
              msg({ message: `Another live deployment runs on ${ph({ coin })}. Stop it first.` }),
            )
          : i18n._(
              msg({
                message: `${ph({ name: other.scriptName })} · v${ph({ number: other.versionNumber })} is live on ${ph({ coin })}. Stop it first.`,
              }),
            ),
        other === null
          ? null
          : {
              label: i18n._(msg`View deployment`),
              to: { kind: "deployment", deploymentId: other.deploymentId },
            },
      );
    }
    case "balance": {
      const detail =
        account === null
          ? null
          : i18n._(
              msg({
                message: `${ph({ available: withThousands(account.availableUsdc) })} USDC available · ${ph({ needed: withThousands(config.initialCapital) })} USDC needed`,
              }),
            );
      return row(i18n._(msg`Enough available balance`), detail, detail, capitalFix);
    }
    case "order_limit": {
      const detail =
        bot === null
          ? null
          : i18n._(
              msg({
                message: `${ph({ notional: withThousands(report.facts.orderNotional) })} USD per order · limit ${ph({ limit: withThousands(bot.maxOrderNotionalUsd) })} USD`,
              }),
            );
      return row(i18n._(msg`Within your per-order limit`), detail, detail, capitalFix);
    }
    case "leverage_limit": {
      const limit = bot?.maxLeverage ?? null;
      return row(
        i18n._(msg`Within your leverage limit`),
        limit === null
          ? i18n._(msg({ message: `${ph({ leverage })}× · no limit` }))
          : i18n._(msg({ message: `${ph({ leverage })}× · limit ${ph({ limit })}×` })),
        i18n._(
          msg({
            message: `${ph({ leverage })}× is over your ${ph({ limit: limit ?? 0 })}× limit.`,
          }),
        ),
        { label: i18n._(msg`Raise limits`), to: { kind: "policy" } },
      );
    }
    case "daily_limit": {
      const roundTrip = withThousands(report.facts.roundTripNotional);
      const limit = bot === null ? null : withThousands(bot.maxDailyNotionalUsd);
      // 只是警告、不拦：数字一行，没盖住时补一句后果（原来收在 ⓘ 里，第 4 批评审写成正文）
      return row(
        i18n._(msg`Daily limit covers a round trip`),
        limit === null
          ? null
          : i18n._(
              msg({
                message: `Round trip ${ph({ roundTrip })} USD · daily limit ${ph({ limit })} USD`,
              }),
            ),
        limit === null
          ? null
          : i18n._(
              msg({
                message: `Round trip ${ph({ roundTrip })} USD · daily limit ${ph({ limit })} USD. Orders over it are skipped; you can still start.`,
              }),
            ),
        capitalFix,
      );
    }
    case "deployment_slots": {
      const { active, limit } = report.facts.deployments;
      return row(
        i18n._(msg`Active deployments`),
        i18n._(
          msg({
            message: `${ph({ active })} of ${ph({ limit })} · paper and live, running or paused`,
          }),
        ),
        i18n._(
          msg({ message: `${ph({ active })} of ${ph({ limit })} · stop one to start another.` }),
        ),
        { label: i18n._(msg`Manage strategies`), to: { kind: "strategies" } },
      );
    }
  }
}

/** 最近一次同币同周期回测：哪天跑的、回测了多少天（稿「v3 completed a backtest on Nov 6 (1 year)」）。 */
function backtestedDetail(i18n: I18n, report: LiveStartReport): ReactNode {
  const backtest = report.facts.backtest;
  if (backtest === null) return null;
  const versionNumber = report.subject.versionNumber;
  const date = formatDate(backtest.createdAt, i18n.locale);
  // 时长展示（非金融算术）：整天数，同策略页「Latest backtest」卡
  const days = Math.max(1, Math.round((backtest.range.to - backtest.range.from) / DAY_MS));
  return (
    <Trans>
      v{versionNumber} completed a backtest on {date} (
      <Plural value={days} one="# day" other="# days" />
      ).
    </Trans>
  );
}

/** 主账户在该币上开着的东西：仓位与挂单（稿「0.412 BTC long and 1 open order」）。 */
function openOnCoin(
  i18n: I18n,
  coin: string,
  account: LiveStartReport["facts"]["account"],
  position: SignedPosition | null,
): ReactNode {
  if (account === null || position === null) return null;
  const size = withThousands(position.size);
  const orders = account.openOrders;
  const held =
    position.direction === null
      ? null
      : position.direction === "long"
        ? i18n._(msg({ message: `${ph({ size })} ${ph({ coin })} long` }))
        : i18n._(msg({ message: `${ph({ size })} ${ph({ coin })} short` }));
  if (orders === 0) return held;
  if (held === null) return <Plural value={orders} one="# open order" other="# open orders" />;
  return (
    <Trans>
      {held} and <Plural value={orders} one="# open order" other="# open orders" />
    </Trans>
  );
}
