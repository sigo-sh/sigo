// 资产详情 sheet（设计稿 portfolio-tabs.jsx `MAssetsTab` 的 Sheet，SIGLA-1066）——
// 头部币图标 + symbol + 全称 + USDC 估值；填充卡 Total Balance / Available Balance / PNL (ROE %) / Contract。
//
// sheet 按资产 id 自读同一份组合活动读（同 query 命中缓存），不吃点开那一刻的行快照：开着时余额 / 估值
// 跟着推送更新；该资产已不在余额里（卖光 / 转走）时说清楚，不留旧数——读中 / 读失败不冒充「资产没了」。
//
// Contract = HL spot 发布的 tokenId（**不是** evmContract 地址），缩写 `0x{前4}…{后4}`，点按复制完整值并
// 限时「Copied」反馈；USDC 显示 `Native`；spot meta 未收录的 token 印「—」不可点。
//
// 底部动作行照稿：Send（surface，SIGLA-1067）与 EVM ⇄ Core（accent，SIGLA-1068）以所选流程确认本 sheet；
// 持有者（`AssetsList`）在详情原生关闭完成后再呈现对应流程 sheet（无关操作依次呈现，ADR-0233）。EVM ⇄ Core 走入口闸（`useCoreEvmTransferEntry`，口径同 web 余额行）：
// 读中只置灰等待；未链接 HyperEVM / 元数据缺失或非法 / gas 余额读不到时置灰并在按钮行下说明原因。
//
// 隐私（ADR-0137）：估值 / 持有量 / PNL 遮罩（持有量即「余额」，属 maskPnl 辖域；那里排除的「数量」指
// 下单 / 持仓规格类数量）；Contract 是公开 token 身份，不遮。
import { Pressable, Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import { usePortfolioBalances, type PortfolioBalanceActivityRow } from "@sigla/portfolio";
import type { Address } from "@sigla/shared-kernel";
import { useHideBalances } from "@sigla/trade-settings";

import { maskBalance } from "../../../platform/format/maskPnl";
import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { Button, Coin, Icon, Row, SheetHeader, StatePanel, useCopy } from "../../../ui";
import { assetPnlTone, NO_VALUE, shortenTokenId } from "./assetDisplay";
import { coreEvmTransferBlockText } from "./core-evm-transfer/coreEvmTransferBlockText";
import { useCoreEvmTransferEntry } from "./core-evm-transfer/useCoreEvmTransferEntry";

/** 从资产详情拉起的资金流程（点击瞬间冻结资产身份）。 */
export interface AssetFlowSubject {
  readonly flow: "send" | "evmTransfer";
  readonly tokenIndex: number;
  readonly coin: string;
}

function withUnit(amount: string | null, coin: string, hideBalances: boolean): string {
  return amount === null ? NO_VALUE : maskBalance(`${amount} ${coin}`, hideBalances);
}

function ContractValue({ row }: { row: PortfolioBalanceActivityRow }) {
  const { t } = useLingui();
  const colors = useThemeColors();
  const { copy, isCopied } = useCopy();

  if (row.contract.kind !== "token") {
    return (
      <Text testID="portfolio-asset-contract" className="text-body font-mono text-text-3">
        {row.contract.kind === "native" ? t`Native` : NO_VALUE}
      </Text>
    );
  }
  const { tokenId } = row.contract;
  const copied = isCopied(tokenId);
  return (
    <Pressable
      testID="portfolio-asset-contract-copy"
      accessibilityRole="button"
      accessibilityLabel={copied ? t`Contract copied` : t`Copy contract`}
      hitSlop={8}
      onPress={() => copy(tokenId)}
      className="flex-row items-center gap-[7px]"
    >
      <Text
        testID="portfolio-asset-contract"
        className={`text-body font-mono-semibold ${copied ? "text-primary" : "text-foreground"}`}
      >
        {shortenTokenId(tokenId)}
      </Text>
      <Icon
        name={copied ? "checkmark" : "copy-outline"}
        size={14}
        color={copied ? colors.primary : colors.text3}
      />
    </Pressable>
  );
}

function AssetDetail({
  row,
  onSelectFlow,
}: {
  row: PortfolioBalanceActivityRow;
  onSelectFlow: (subject: AssetFlowSubject) => void;
}) {
  const { t, i18n } = useLingui();
  const hideBalances = useHideBalances();
  const evmTransfer = useCoreEvmTransferEntry(row.tokenIndex);
  return (
    <>
      <View className="mb-3 flex-row items-center gap-[11px]">
        <Coin sym={row.coin} size={40} />
        <View className="min-w-0 flex-1">
          <Text className="text-title font-bold text-foreground">{row.coin}</Text>
          {row.fullName !== null && (
            <Text
              testID="portfolio-asset-full-name"
              numberOfLines={1}
              className="mt-px text-label text-text-3"
            >
              {row.fullName}
            </Text>
          )}
        </View>
        <Text
          testID="portfolio-asset-value"
          className={`text-title-lg font-mono-bold ${row.value === null ? "text-text-3" : "text-foreground"}`}
        >
          {row.value === null ? NO_VALUE : maskBalance(row.value, hideBalances)}
        </Text>
      </View>
      <View className="rounded-card bg-fill-2 px-3.5 py-1">
        <Row
          label={t`Total Balance`}
          value={withUnit(row.total, row.coin, hideBalances)}
          testID="portfolio-asset-total"
        />
        <Row
          divider
          label={t`Available Balance`}
          value={withUnit(row.available, row.coin, hideBalances)}
          testID="portfolio-asset-available"
        />
        <Row
          divider
          label={t`PNL (ROE %)`}
          value={row.pnl === null ? NO_VALUE : maskBalance(row.pnl, hideBalances)}
          tone={hideBalances && row.pnl !== null ? undefined : assetPnlTone(row)}
          testID="portfolio-asset-pnl"
        />
        <Row divider label={t`Contract`} trailing={<ContractValue row={row} />} />
      </View>
      <View className="mt-4 flex-row gap-[9px]">
        <View className="flex-1">
          <Button
            testID="portfolio-asset-send"
            variant="secondary"
            size="large"
            full
            onPress={() =>
              onSelectFlow({ flow: "send", tokenIndex: row.tokenIndex, coin: row.coin })
            }
          >
            {t({ message: "Send", context: "funds-action" })}
          </Button>
        </View>
        <View className="flex-1">
          <Button
            testID="portfolio-asset-evm-transfer"
            variant="primary"
            size="large"
            full
            disabled={evmTransfer.status !== "ready"}
            onPress={() => {
              if (evmTransfer.status !== "ready") return;
              onSelectFlow({ flow: "evmTransfer", tokenIndex: row.tokenIndex, coin: row.coin });
            }}
          >
            {t`EVM ⇄ Core`}
          </Button>
        </View>
      </View>
      {evmTransfer.status === "blocked" && (
        <Text
          testID="portfolio-asset-evm-transfer-reason"
          className="font-normal mt-2 px-0.5 text-right text-label text-text-3"
        >
          {coreEvmTransferBlockText(i18n, evmTransfer.reason)}
        </Text>
      )}
    </>
  );
}

/** 行不在时分清三态：读中 / 读失败 不是「资产没了」（没读到 ≠ 没有余额，同 `AssetsList`）。 */
function MissingAsset({ status }: { status: "loading" | "error" | "ready" }) {
  const { t } = useLingui();
  const copy = {
    loading: { testID: "portfolio-asset-loading", text: t`Loading balances` },
    error: { testID: "portfolio-asset-unavailable", text: t`Balances unavailable` },
    ready: { testID: "portfolio-asset-gone", text: t`This asset is no longer in your balances.` },
  }[status];
  return <StatePanel testID={copy.testID} message={copy.text} />;
}

export function AssetDetailSheet({
  address,
  assetId,
  onSelectFlow,
}: {
  address: Address;
  assetId: string;
  /** 选了 Send / EVM ⇄ Core：持有者确认本 sheet，关闭完成后呈现该流程。 */
  onSelectFlow: (subject: AssetFlowSubject) => void;
}) {
  const { balances, status } = usePortfolioBalances(address, useScreenDemand());
  const row = balances.find((balance) => balance.id === assetId);

  return (
    <View testID="portfolio-asset-detail-sheet">
      <SheetHeader title={row?.coin ?? ""} />
      <View className="px-5 pb-2 pt-1.5">
        {row === undefined ? (
          <MissingAsset status={status} />
        ) : (
          <AssetDetail row={row} onSelectFlow={onSelectFlow} />
        )}
      </View>
    </View>
  );
}
