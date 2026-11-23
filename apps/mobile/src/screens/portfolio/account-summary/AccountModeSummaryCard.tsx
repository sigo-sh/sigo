// Account · Perps 子视图的账户卡（SIGLA-502 → SIGLA-1064）—— 消费 `@sigla/portfolio` 的 `AccountModeSummary`
// 判别联合。版式照设计稿 `MPerpsTab`：大数 + 次行（Unrealized PNL 带涨跌色）+ hair 分隔的纯行列表（无卡底）。
//
// 🔒 本文件零金融公式、零风险阈值：账户价值 / 风险率 / 维持保证金 / 杠杆 / risk level 全部由投影发布，
// 壳只做「按 kind 选行集 + 两位格式化 + 着色 + 原生释义」。阈值要改去 `contexts/portfolio` 的 domain。
// 设计稿 mock 的 `maint = marginUsed * 0.18`、`lev = notional / equity` 与壳内 20%/50% 三档着色
// 属**设计稿功能有误**（不是 HL 口径），不照搬：维持保证金 / 比率 / 杠杆 / 风险档一律取投影。
//
// 行集随账户模式：
//   · Manual / Standard —— 与设计稿一致：Perps Equity 大数 + Available Margin / Margin Used /
//     Maintenance Margin / Margin Ratio / Account Leverage（比率与杠杆 = cross 口径）。
//   · Unified / Portfolio Margin —— glossary「账户模式摘要」口径：大数 = [[Trade Portfolio Value]]
//     （HL Trade 右栏的 Portfolio Value），行 = cross 风险；**不出现**不可拆分的「Perps Equity」。
//
// 模式切换 = 整块换判别快照：`key={summary.kind}`，不做行级 diff，免得上一模式的标题/行残留。
// loading / unavailable / error 三态归屏级共享 read contract（本卡只在有 ready 快照时才被渲染）。
import { Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";
import type BigNumber from "bignumber.js";

import type {
  AccountSummaryBalances,
  AccountSummarySliceRead,
  ReadyAccountModeSummary,
} from "@sigla/portfolio";
import { useHideBalances } from "@sigla/trade-settings";

import { maskBalance } from "../../../platform/format/maskPnl";
import { formatOfficialUsd, pnlTone } from "../../../platform/format/usd";
import { SignedText } from "../../../ui";
import { formatPnlUsd } from "../format";
import { AccountSummaryRow, type AccountSummaryRowSpec } from "./AccountSummaryRow";
import { useAccountSummaryInfoText } from "./useAccountSummaryInfoText";

type BalancesSlice = AccountSummarySliceRead<AccountSummaryBalances>;

interface CardSpec {
  /** 大数标题（随模式：Manual = Perps Equity，Unified / PM = Portfolio Value）。 */
  readonly heroLabel: string;
  readonly heroValue: BigNumber | undefined;
  readonly unrealizedPnlUsdc: BigNumber | undefined;
  readonly rows: ReadonlyArray<AccountSummaryRowSpec>;
}

/**
 * 保证金两行（设计稿首两行）—— 值来自 `balances` 切片（下单额度口径：perps `availableToTrade` /
 * `totalMarginUsed`），与 `modeSummary` 并列、各有各的读状态；非 `ready` 一律印 `Unavailable`。
 */
function useMarginRows(balances: BalancesSlice): ReadonlyArray<AccountSummaryRowSpec> {
  const { t } = useLingui();
  const unavailableText = balances.status === "ready" ? undefined : t`Unavailable`;
  const ready = balances.status === "ready" ? balances.value : undefined;
  return [
    {
      label: t`Available Margin`,
      value: ready?.availableMarginUsdc,
      format: "usd",
      testID: "portfolio-available-margin",
      ...(unavailableText === undefined ? {} : { unavailableText }),
    },
    {
      label: t`Margin Used`,
      value: ready?.marginInUseUsdc,
      format: "usd",
      testID: "portfolio-margin-in-use",
      ...(unavailableText === undefined ? {} : { unavailableText }),
    },
  ];
}

/** 风险等级 → 读屏随行文案（等级本身来自投影，此处只翻译；视觉上只着色，照稿不出徽标）。 */
function useRiskLabel(): (level: "normal" | "high" | undefined) => string | undefined {
  const { t } = useLingui();
  return (level) => {
    if (level === "high") return t`High risk`;
    if (level === "normal") return t`Normal risk`;
    return undefined;
  };
}

function riskFields(
  level: "normal" | "high" | undefined,
  label: string | undefined,
): Pick<AccountSummaryRowSpec, "riskLevel" | "riskLabel"> {
  return {
    ...(level === undefined ? {} : { riskLevel: level }),
    ...(label === undefined ? {} : { riskLabel: label }),
  };
}

function useCardSpec(summary: ReadyAccountModeSummary, balances: BalancesSlice): CardSpec {
  const { t } = useLingui();
  const riskLabel = useRiskLabel();
  const marginRows = useMarginRows(balances);

  if (summary.kind === "unified") {
    return {
      heroLabel: t`Portfolio Value`,
      heroValue: summary.portfolioValueUsdc,
      unrealizedPnlUsdc: summary.unrealizedPnlUsdc,
      rows: [
        ...marginRows,
        {
          label: t`Perps Maintenance Margin`,
          value: summary.perpsMaintenanceMarginUsdc,
          format: "usd",
          testID: "portfolio-maintenance-margin",
          info: "maintenance-margin",
        },
        {
          label: t`Unified Account Ratio`,
          value: summary.unifiedAccountRatio,
          format: "ratio",
          testID: "portfolio-account-ratio",
          info: "account-ratio",
          ...riskFields(
            summary.unifiedAccountRiskLevel,
            riskLabel(summary.unifiedAccountRiskLevel),
          ),
        },
        {
          label: t`Unified Account Leverage`,
          value: summary.unifiedAccountLeverage,
          format: "leverage",
          testID: "portfolio-account-leverage",
          info: "unified-leverage",
        },
      ],
    };
  }

  if (summary.kind === "portfolioMargin") {
    return {
      heroLabel: t`Portfolio Value`,
      heroValue: summary.portfolioValueUsdc,
      unrealizedPnlUsdc: summary.unrealizedPnlUsdc,
      rows: [
        ...marginRows,
        {
          label: t`Perps Maintenance Margin`,
          value: summary.perpsMaintenanceMarginUsdc,
          format: "usd",
          testID: "portfolio-maintenance-margin",
          info: "maintenance-margin",
        },
        {
          label: t`Portfolio Margin Ratio`,
          value: summary.portfolioMarginRatio,
          format: "ratio",
          testID: "portfolio-account-ratio",
          info: "account-ratio",
          ...riskFields(
            summary.portfolioMarginRiskLevel,
            riskLabel(summary.portfolioMarginRiskLevel),
          ),
        },
        {
          label: t`Borrow Cap Used`,
          value: summary.borrowCapUsed,
          format: "ratio",
          testID: "portfolio-borrow-cap-used",
          info: "borrow-cap-used",
        },
        {
          label: t`Portfolio Account Leverage`,
          value: summary.portfolioAccountLeverage,
          format: "leverage",
          testID: "portfolio-account-leverage",
          info: "portfolio-leverage",
        },
      ],
    };
  }

  return {
    heroLabel: t`Perps Equity`,
    heroValue: summary.perpsEquityUsdc,
    unrealizedPnlUsdc: summary.unrealizedPnlUsdc,
    rows: [
      ...marginRows,
      {
        label: t`Maintenance Margin`,
        value: summary.maintenanceMarginUsdc,
        format: "usd",
        testID: "portfolio-maintenance-margin",
        info: "maintenance-margin",
      },
      {
        label: t`Margin Ratio`,
        value: summary.crossMarginRatio,
        format: "ratio",
        testID: "portfolio-account-ratio",
        info: "cross-margin-ratio",
        ...riskFields(summary.crossMarginRiskLevel, riskLabel(summary.crossMarginRiskLevel)),
      },
      {
        label: t`Account Leverage`,
        value: summary.crossAccountLeverage,
        format: "leverage",
        testID: "portfolio-account-leverage",
        info: "cross-leverage",
      },
    ],
  };
}

function CardBody({ spec, hideBalances }: { spec: CardSpec; hideBalances: boolean }) {
  const { t } = useLingui();
  const describe = useAccountSummaryInfoText();
  const pnl = spec.unrealizedPnlUsdc;
  return (
    <View className="px-gutter">
      <View className="px-0.5 pt-1.5">
        <Text
          accessibilityRole="header"
          className="text-body font-medium text-text-3"
          testID="portfolio-account-summary-title"
        >
          {spec.heroLabel}
        </Text>
        <Text
          className="mt-[3px] font-mono-bold text-display-lg tracking-tight text-foreground"
          testID="portfolio-perps-headline"
        >
          {/* 只遮**真有值**的金额：`--` 是「没数据」，遮成掩码会让藏起来与没加载出来分不清。 */}
          {spec.heroValue === undefined
            ? formatOfficialUsd(spec.heroValue)
            : maskBalance(formatOfficialUsd(spec.heroValue), hideBalances)}
        </Text>
        <View className="mt-1 flex-row items-center gap-2">
          <Text className="font-normal text-label text-text-3">{t`Unrealized PNL`}</Text>
          <SignedText
            mono
            tone={pnlTone(pnl)}
            text={formatPnlUsd(pnl)}
            masked={hideBalances && pnl !== undefined}
            testID="portfolio-unrealized-pnl"
          />
        </View>
      </View>
      <View className="mt-3.5 px-0.5" testID="portfolio-perps-rows">
        {spec.rows.map((row, index) => (
          <AccountSummaryRow
            key={row.testID}
            row={row}
            hideBalances={hideBalances}
            describe={describe}
            divider={index > 0}
          />
        ))}
      </View>
    </View>
  );
}

function ModeCard({
  summary,
  balances,
  hideBalances,
}: {
  summary: ReadyAccountModeSummary;
  balances: BalancesSlice;
  hideBalances: boolean;
}) {
  const spec = useCardSpec(summary, balances);
  return <CardBody spec={spec} hideBalances={hideBalances} />;
}

export function AccountModeSummaryCard({
  summary,
  balances,
}: {
  summary: ReadyAccountModeSummary;
  balances: BalancesSlice;
}) {
  const hideBalances = useHideBalances();
  return (
    <ModeCard
      key={summary.kind}
      summary={summary}
      balances={balances}
      hideBalances={hideBalances}
    />
  );
}
