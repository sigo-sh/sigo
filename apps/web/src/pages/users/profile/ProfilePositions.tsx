// 未平仓 / 已平仓表（稿：Asset / Side / Size / Value / PnL）。行读模型来自 `useProfileTradingActivity`，这里只排版与着色。
import { useState } from "react";
import { Trans, useLingui } from "@lingui/react/macro";

import type { ProfileTradingActivity } from "@sigla/portfolio";
import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";

import { rowTone, signedUsd, toneClassName, toneOf, usd, type Tone } from "./profileFormat";

type PositionTab = "open" | "closed";

interface Row {
  readonly key: string;
  readonly testId: string;
  readonly coin: string;
  readonly side: string;
  readonly sideTone: Tone;
  readonly size: string;
  readonly value: string;
  readonly pnl: string | undefined;
  readonly pnlTone: Tone;
}

export function ProfilePositions({ activity }: { readonly activity: ProfileTradingActivity }) {
  const { t, i18n } = useLingui();
  const [tab, setTab] = useState<PositionTab>("open");
  const openCount = activity.perps.rows.length + activity.spot.rows.length;

  const openRows: Row[] = [
    ...activity.perps.rows.map((row) => ({
      key: `perp-${row.id}`,
      testId: `profile-open-${row.coin}`,
      coin: row.coin,
      side: `${row.side === "long" ? t`Long` : t`Short`} ${row.leverage}`,
      sideTone: row.side === "long" ? ("up" as const) : ("down" as const),
      size: `${row.size} ${row.coin}`,
      value: row.value,
      pnl: row.pnl,
      pnlTone: rowTone(row.pnlTone),
    })),
    ...activity.spot.rows.map((row) => ({
      key: `spot-${row.id}`,
      testId: `profile-open-${row.coin}-spot`,
      coin: row.coin,
      side: t`Spot`,
      sideTone: undefined,
      size: `${row.total ?? "--"} ${row.coin}`,
      value: row.value ?? "--",
      pnl: row.pnl ?? undefined,
      pnlTone: rowTone(row.pnlTone),
    })),
  ];
  const closedRows: Row[] = activity.closed.rows.map((row) => ({
    key: row.key,
    testId: `profile-closed-${row.key}`,
    coin: row.coin,
    side: `${row.side === "long" ? t`Long` : t`Short`} · ${i18n.date(new Date(row.timestamp), { dateStyle: "medium" })}`,
    sideTone: row.side === "long" ? ("up" as const) : ("down" as const),
    size: row.size.toFixed(),
    value: usd(row.valueUsdc),
    pnl: signedUsd(row.pnlUsdc),
    pnlTone: toneOf(row.pnlUsdc),
  }));

  const rows = tab === "open" ? openRows : closedRows;
  const status =
    tab === "open"
      ? activity.perps.status === "ready"
        ? activity.spot.status
        : activity.perps.status
      : activity.closed.status;
  const tabs: ReadonlyArray<{ key: PositionTab; label: string }> = [
    {
      key: "open",
      label: `${t({ message: "Open", context: "position-filter" })} · ${String(openCount)}`,
    },
    { key: "closed", label: t`Closed` },
  ];

  return (
    <div className="flex flex-col" data-testid="profile-positions">
      <div role="tablist" className="border-border flex gap-1 border-b">
        {tabs.map((item) => {
          const on = item.key === tab;
          return (
            <Button
              key={item.key}
              type="button"
              variant="ghost"
              role="tab"
              aria-selected={on}
              data-testid={`profile-tab-${item.key}`}
              onClick={() => setTab(item.key)}
              className={cn(
                "text-body flex h-[38px] cursor-pointer items-center px-3 font-medium",
                on
                  ? "text-foreground shadow-[inset_0_-2px_0_var(--foreground)]"
                  : "text-muted-foreground",
              )}
            >
              {item.label}
            </Button>
          );
        })}
      </div>
      {rows.length === 0 ? (
        <p className="text-body text-muted-foreground py-8 text-center">
          {status === "loading" ? (
            <Trans>Loading…</Trans>
          ) : status === "error" ? (
            <Trans>Unavailable</Trans>
          ) : tab === "open" ? (
            <Trans>No open positions</Trans>
          ) : (
            <Trans>No closed trades</Trans>
          )}
        </p>
      ) : (
        // eslint-disable-next-line no-restricted-syntax -- 五列表头高 38px。DataTable 已有 layout="table"，但行高与密度令牌对不上这张表，换过去会改行高
        <table className="text-body w-full border-collapse">
          <thead>
            <tr className="text-muted-foreground h-[38px]">
              <th scope="col" className="pr-2 text-left font-normal">
                <Trans>Asset</Trans>
              </th>
              <th scope="col" className="px-2 text-left font-normal">
                <Trans>Side</Trans>
              </th>
              <th scope="col" className="px-2 text-right font-normal">
                <Trans>Size</Trans>
              </th>
              <th scope="col" className="px-2 text-right font-normal">
                <Trans>Value</Trans>
              </th>
              <th scope="col" className="pl-2 text-right font-normal">
                {tab === "open" ? <Trans>Unrealized PnL</Trans> : <Trans>Realized PnL</Trans>}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.key} data-testid={row.testId} className="border-border h-11 border-t">
                <td className="pr-2 font-semibold">{row.coin}</td>
                <td className={cn("px-2", toneClassName(row.sideTone))}>{row.side}</td>
                <td className="px-2 text-right tabular-nums">{row.size}</td>
                <td className="px-2 text-right tabular-nums">{row.value}</td>
                <td className={cn("pl-2 text-right tabular-nums", toneClassName(row.pnlTone))}>
                  {row.pnl ?? "--"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
