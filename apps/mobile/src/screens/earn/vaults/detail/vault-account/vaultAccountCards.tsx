// vault 详情 Account State 的 vault 专属卡（SIGLA-989）：持仓 / 余额 / 出入金 / 存款人。
// 挂单 / TWAP / 订单历史 / 成交 / 资金费复用交易页与 History 屏既有的卡（只读形态：不挂任何写入口）。
// 全部只读——看的是 vault 的账户，不是当前登录账户；数值由 `@sigla/vaults` / perps 读模型给出，这里只格式化。
import type { ReactNode } from "react";
import { Linking, Pressable, Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { useMarkPrice, type AccountSummary, type VisiblePosition } from "@sigla/perps";
import { pnlCellDisplay, positionFundingCells, positionMarginView } from "@sigla/perps/shell";
import {
  formatDateTime,
  formatOfficialQuote,
  isExplorerTransactionHash,
  withThousands,
} from "@sigla/shared-kernel";
import type { SpotBalance } from "@sigla/spot";
import type {
  VaultDepositorRow,
  VaultLedgerUpdateKind,
  VaultLedgerUpdateRow,
  VaultPerpBalance,
} from "@sigla/vaults";

import { platformRuntime } from "../../../../../boot/platformRuntime";
import { signTone, trendTone } from "../../../../../platform/format/signedTone";
import { useScreenDemand } from "../../../../../platform/navigation/screenDemandContext";
import { Coin, GridCell, Row, SignedText, Tag } from "../../../../../ui";

const DASH = "—";

/** 列表行外壳：首行无分隔线（与 History 卡同口径）。 */
function CardRow({ first, children }: { first: boolean; children: ReactNode }) {
  return <View className={`py-3.5 ${first ? "" : "border-t border-hair"}`}>{children}</View>;
}

/**
 * 只读持仓卡：格子与交易页持仓卡同构（Size / Position Value / Margin ｜ Entry / Mark / Liq. Price ｜ Funding），
 * 无 Close / Reverse / TP/SL / 调保证金 / 调杠杆 / 分享入口，市场名不可点（不改自己交易页的 active market）。
 * Position Value / PNL / ROE 吃实时 mark；Parent Vault 合并行的强平价恒缺（印 N/A，编排决策 2）。
 */
export function VaultPositionCard({
  row,
  account,
  first,
}: {
  row: VisiblePosition;
  /** vault 账户摘要：保证金视图算 ROE / 名义价值要的上下文。 */
  account: AccountSummary;
  first: boolean;
}) {
  const { t } = useLingui();
  const { position, market } = row;
  const markPx = useMarkPrice(position.coin, useScreenDemand());
  const view = positionMarginView({ position, market, account, markPrice: markPx });
  const pnl = view ? pnlCellDisplay(view) : undefined;
  const funding = positionFundingCells(position.cumFunding).sinceOpen;
  return (
    <CardRow first={first}>
      <View className="mb-3 flex-row items-center justify-between">
        <View>
          <Text
            className="text-title font-bold text-foreground"
            testID={`vault-position-${position.coin}`}
          >
            {market.displayName}
          </Text>
          <View className="mt-0.5 flex-row gap-1.5">
            <Tag tone={position.isLong ? "up" : "down"}>{position.isLong ? t`Long` : t`Short`}</Tag>
            <Tag>{`${position.isIsolated ? t`Isolated` : t`Cross`} ${position.leverage}×`}</Tag>
          </View>
        </View>
        <View className="items-end" testID={`vault-position-pnl-${position.coin}`}>
          <SignedText
            size="lg"
            mono
            tone={pnl ? trendTone(pnl.tone) : "neutral"}
            text={pnl?.text ?? DASH}
          />
          {pnl && (
            <View className="flex-row items-baseline gap-1">
              {/* `roeText` 自带外层括号（表格单元格用法），卡片两段式剥掉括号。 */}
              <SignedText
                size="sm"
                mono
                weight="semibold"
                tone={trendTone(pnl.tone)}
                text={pnl.roeText.slice(1, -1)}
              />
              <Text className="text-caption font-semibold text-text-3">{t`ROE`}</Text>
            </View>
          )}
        </View>
      </View>
      <View className="flex-row flex-wrap">
        <GridCell
          label={t`Size`}
          value={`${market.formatSizeFormatted(position.absSize)} ${position.coin}`}
          tone={position.isLong ? "long" : "short"}
          testID={`vault-position-size-${position.coin}`}
        />
        <GridCell
          label={t`Position Value`}
          value={view ? `$${formatOfficialQuote(view.notional)}` : DASH}
        />
        <GridCell
          label={t`Margin`}
          value={
            position.marginUsed.isZero() ? DASH : `$${formatOfficialQuote(position.marginUsed)}`
          }
          align="right"
        />
        <GridCell
          label={t`Entry Price`}
          value={`$${market.formatOfficialPriceFormatted(position.entryPrice)}`}
        />
        <GridCell
          label={t`Mark Price`}
          value={markPx ? `$${market.formatOfficialPriceFormatted(markPx)}` : DASH}
        />
        <GridCell
          label={t`Liq. Price`}
          value={
            position.liquidationPrice
              ? `$${market.formatOfficialPriceFormatted(position.liquidationPrice)}`
              : t`N/A`
          }
          tone={position.liquidationPrice ? "short" : "neutral"}
          align="right"
          testID={`vault-position-liq-${position.coin}`}
        />
        <GridCell
          label={t({ message: "Funding", context: "position-funding" })}
          value={funding.text}
          tone={trendTone(funding.tone)}
        />
      </View>
    </CardRow>
  );
}

/** perp 侧 USDC 资产名（官方 Balances 同文）。 */
const PERP_USDC_LABEL = "USDC (Perps)";

/**
 * Balances：`USDC (Perps)`（Total = Σ accountValue、Available = Total − Σ Margin，vaults 算好）在前，
 * 其后各 spot 资产（按 token 跨地址合并）。spot 数量照 HL 返回的精度原样展示。
 */
export function VaultBalanceCards({
  perpBalance,
  spotBalances,
}: {
  perpBalance: VaultPerpBalance | null;
  /** 已装成 spot 读模型（portfolio `vaultSpotBalances`，带 Spot Token Display Name）。 */
  spotBalances: readonly SpotBalance[];
}) {
  const { t } = useLingui();
  const rows = [
    ...(perpBalance
      ? [
          {
            id: "perp-usdc",
            coin: "USDC",
            label: PERP_USDC_LABEL,
            total: `${formatOfficialQuote(perpBalance.total)} USDC`,
            available: `${formatOfficialQuote(perpBalance.available)} USDC`,
          },
        ]
      : []),
    // 可用额口径归 spot 读模型（`SpotBalance.available` = total − hold），壳不裸算。
    ...spotBalances.map((balance) => ({
      id: `spot-${String(balance.token)}`,
      coin: balance.displayName,
      label: balance.displayName,
      total: `${withThousands(balance.total.toFixed())} ${balance.displayName}`,
      available: `${withThousands(balance.available.toFixed())} ${balance.displayName}`,
    })),
  ];
  return rows.map((row, index) => (
    <CardRow key={row.id} first={index === 0}>
      <View className="mb-2.5 flex-row items-center gap-2.5" testID={`vault-balance-${row.id}`}>
        <Coin sym={row.coin} size={24} />
        <Text className="text-body font-bold text-foreground">{row.label}</Text>
      </View>
      <View className="gap-1.5">
        <Row size="xs" mono={false} label={t`Total Balance`} value={row.total} />
        <Row size="xs" mono={false} label={t`Available Balance`} value={row.available} />
      </View>
    </CardRow>
  ));
}

function useLedgerActionLabel(kind: VaultLedgerUpdateKind): string {
  const { t } = useLingui();
  switch (kind) {
    case "vaultCreate":
      return t`Create Vault`;
    case "vaultDeposit":
      return t`Vault Deposit`;
    case "vaultWithdraw":
      return t`Vault Withdrawal`;
    case "vaultDistribution":
      return t`Vault Distribution`;
  }
}

/**
 * Deposits and Withdrawals 卡（parent 自身账本，编排决策 5）：表头 Action / 时间（有 tx hash 时可点开 explorer），
 * 右上 Account Value Change；KV：Status（恒 Completed）/ Source / Destination / Fee。
 */
export function VaultLedgerUpdateCard({
  row,
  first,
}: {
  row: VaultLedgerUpdateRow;
  first: boolean;
}) {
  const { t, i18n } = useLingui();
  const action = useLedgerActionLabel(row.kind);
  const time = formatDateTime(row.time, i18n.locale);
  const hasTx = isExplorerTransactionHash(row.hash);
  return (
    <CardRow first={first}>
      <View className="mb-2.5 flex-row items-start justify-between gap-2.5">
        <View className="min-w-0">
          <Text className="text-body font-bold text-foreground">{action}</Text>
          {hasTx ? (
            <Pressable
              accessibilityRole="link"
              accessibilityLabel={i18n._(msg({ message: `View transaction ${ph({ time })}` }))}
              onPress={() =>
                void Linking.openURL(platformRuntime.network.getExplorerTxUrl(row.hash))
              }
              hitSlop={6}
            >
              <Text className="mt-0.5 text-caption tabular-nums text-text-3 underline">{time}</Text>
            </Pressable>
          ) : (
            <Text className="mt-0.5 text-caption tabular-nums text-text-3">{time}</Text>
          )}
        </View>
        <View className="items-end">
          {/* 官方只给 Account Value Change 着色（正绿负红）；signTone 先判零（`negated()` 出的 -0 也 isNegative()）。 */}
          <SignedText
            weight="semibold"
            tone={signTone(row.valueChange)}
            text={row.valueChangeText}
            testID={`vault-ledger-change-${row.id}`}
          />
          <Text className="mt-0.5 text-caption text-text-3">{t`Account Value Change`}</Text>
        </View>
      </View>
      <View className="gap-1.5">
        <Row size="xs" mono={false} label={t`Status`} value={t`Completed`} />
        <Row size="xs" mono={false} label={t`Source`} value={t`Trading Account`} />
        <Row size="xs" mono={false} label={t`Destination`} value={t`Trading Account`} />
        {/* 官方对账本变动恒印占位符（SIGLA-1309）：D&W 的费用不进本仓展示口径。 */}
        <Row size="xs" mono={false} label={t`Fee`} value="--" />
      </View>
    </CardRow>
  );
}

/** Depositors 卡：列同官方（Depositor / Vault Amount / Unrealized PNL / All-time PNL / Days Following），PnL 不着色。 */
export function VaultDepositorCard({ row, first }: { row: VaultDepositorRow; first: boolean }) {
  const { t } = useLingui();
  return (
    <CardRow first={first}>
      <View className="mb-2.5 flex-row items-center justify-between gap-2.5">
        <Text className="text-body font-bold tabular-nums text-foreground">
          {row.text.depositor}
        </Text>
        <Text className="text-body font-semibold tabular-nums text-foreground">
          {row.text.vaultAmount}
        </Text>
      </View>
      <View className="gap-1.5">
        <Row size="xs" mono={false} label={t`Unrealized PNL`} value={row.text.unrealizedPnl} />
        <Row size="xs" mono={false} label={t`All-time PNL`} value={row.text.allTimePnl} />
        <Row size="xs" mono={false} label={t`Days Following`} value={String(row.daysFollowing)} />
      </View>
    </CardRow>
  );
}
