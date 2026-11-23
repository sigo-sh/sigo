// `hl.traders` 卡（SIGLA-2109，`hl__get_leaderboard`）：按窗口 + 指标排出的交易员榜单，逐行点进交易员页、底部进 Leaderboard。
// 数字照抄 tool 结果的十进制串；榜单名 / 用户名是第三方文本，wire 上带 untrusted 包装，显示前剥掉标记（`stripTrustMarkers`）。
// 匿名地址行进 web 交易员页（SIGLA-2110：`/traders/<address>`，与 mobile 同走统一的打开交易员动作）。
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";
import { UserRound } from "lucide-react";

import { stripTrustMarkers } from "@sigla/agent-tooling";
import { getLeaderboardWindowLabel } from "@sigla/leaderboard/shell";
import {
  formatSignedOfficialUsd,
  formatSignedRatioPercent,
  safeBN,
  valueSignTone,
} from "@sigla/shared-kernel";
import type { HlTradersCard, HlTradersCardRow } from "@sigla/trade-execution";
import { cn } from "@sigla/uikit";

import { PublicUserAvatar } from "@/account";
import { LEADERBOARD_TONE_CLASSES } from "@/pages/leaderboard/leaderboardToneClasses";

import { threadCardKey } from "../threadCards";

function TraderLead({
  row,
  name,
  metric,
}: {
  row: HlTradersCardRow;
  name: string;
  metric: HlTradersCard["metric"];
}) {
  const { t } = useLingui();
  const pnl = safeBN(row.pnlUsd);
  const roi = safeBN(row.roiPct);
  const volume = safeBN(row.volumeUsd);
  // 主数值 = 当前排序指标（与标题一致）；副行给另一项涨跌指标。
  const primary =
    metric === "roi"
      ? { text: formatSignedRatioPercent(roi), tone: valueSignTone(roi) }
      : metric === "volume"
        ? { text: formatSignedOfficialUsd(volume), tone: "neutral" as const }
        : { text: formatSignedOfficialUsd(pnl), tone: valueSignTone(pnl) };
  const secondary =
    metric === "roi"
      ? `PnL ${formatSignedOfficialUsd(pnl)}`
      : `ROI ${formatSignedRatioPercent(roi)}`;
  return (
    <>
      <span className="text-muted-foreground text-label w-5 shrink-0 font-mono font-semibold">
        {row.rank}
      </span>
      {row.user === null ? (
        <span className="bg-fill-2 flex size-8 shrink-0 items-center justify-center rounded-full">
          <UserRound aria-hidden="true" className="text-muted-foreground size-4" />
        </span>
      ) : (
        <PublicUserAvatar avatar={row.user.avatar} className="size-8" />
      )}
      <span className="min-w-0 flex-1">
        <span className="text-body block truncate leading-5 font-bold">{name}</span>
        <span className="text-muted-foreground text-label block truncate leading-4">
          {row.user === null
            ? displayText(row.leaderboardName) === null
              ? t`Not on Sigla`
              : `${shortAddress(row.address)} · ${t`Not on Sigla`}`
            : `@${displayText(row.user.username)} · ${shortAddress(row.address)}`}
        </span>
      </span>
      <span className="flex shrink-0 flex-col items-end">
        <span
          className={cn(
            "text-body font-mono font-semibold",
            LEADERBOARD_TONE_CLASSES[primary.tone],
          )}
        >
          {primary.text}
        </span>
        <span className="text-muted-foreground text-label font-mono">{secondary}</span>
      </span>
    </>
  );
}

export function BotHlTradersCard({ card }: { card: HlTradersCard }) {
  const { t, i18n } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const windowLabel = getLeaderboardWindowLabel(card.window);
  const metric = card.metric === "pnl" ? "PnL" : card.metric === "roi" ? "ROI" : t`Volume`;
  const rowClass =
    "flex items-center gap-[10px] border-t border-hair px-[14px] py-[10px] transition-colors hover:bg-fill-2";
  return (
    <div className="flex flex-col" data-testid={`bot-card-${threadCardKey(card)}`}>
      <div className="bg-card rounded-container pb-[10px]">
        <div className="flex items-center justify-between px-[14px] pt-[14px] pb-[10px]">
          <span className="text-muted-foreground text-label">
            {t`Top traders`}
            {` · ${windowLabel} ${metric}`}
          </span>
          <Link
            to="/$locale/leaderboard"
            params={{ locale }}
            className="text-muted-foreground text-label hover:text-foreground"
          >
            {t`Leaderboard`}
          </Link>
        </div>
        {card.rows.map((row) => {
          const name =
            row.user === null
              ? (displayText(row.leaderboardName) ?? shortAddress(row.address))
              : (displayText(row.user.displayName) ??
                displayText(row.user.username) ??
                shortAddress(row.address));
          const body = <TraderLead row={row} name={name} metric={card.metric} />;
          return row.user === null ? (
            <Link
              key={row.address}
              to="/$locale/traders/$address"
              params={{ locale, address: row.address }}
              data-testid={`bot-card-hl.traders-row:${row.address}`}
              aria-label={i18n._(msg({ message: `Open trader ${ph({ trader: name })}` }))}
              className={rowClass}
            >
              {body}
            </Link>
          ) : (
            <Link
              key={row.address}
              to="/$locale/users/$userId"
              params={{ locale, userId: row.user.userId }}
              data-testid={`bot-card-hl.traders-row:${row.address}`}
              aria-label={i18n._(msg({ message: `Open trader ${ph({ trader: name })}` }))}
              className={rowClass}
            >
              {body}
            </Link>
          );
        })}
        <Link
          to="/$locale/leaderboard"
          params={{ locale }}
          data-testid="bot-card-hl.traders-all"
          className="border-hair text-primary text-body flex items-center justify-center border-t px-[14px] pt-[10px] font-semibold hover:underline"
        >
          {t`See full leaderboard`}
        </Link>
      </div>
    </div>
  );
}

/** 卡片展示值：剥掉 untrusted 标记；空串按缺省。 */
function displayText(value: string | null): string | null {
  if (value === null) return null;
  const text = stripTrustMarkers(value).trim();
  return text === "" ? null : text;
}

/** 与 mobile 的 `shortTraderAddress` 同形：`0x1234…abcd`。 */
function shortAddress(address: string): string {
  return address.length <= 12 ? address : `${address.slice(0, 6)}…${address.slice(-4)}`;
}
