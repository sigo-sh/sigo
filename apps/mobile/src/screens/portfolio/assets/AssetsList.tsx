// Account · Assets 资产列表（设计稿 portfolio-tabs.jsx `MAssetsTab`，SIGLA-1066）——
// 表头「Asset / Balance ↔ USDC Value / PNL」；行 = 币图标 + symbol + 数量 ↔ USDC 估值 + PNL (ROE %)。
// 点行拉起资产详情 sheet；详情里的 Send / EVM ⇄ Core 在详情关闭完成后接续呈现流程 sheet。两只 sheet 都由本列表
// 自持（ADR-0233），所看地址一变即收起（旧账户上开的资金流程不跟到新账户）。
//
// 行序 / 数值 / 空值全在 portfolio `projectPortfolioBalances`（按估值降序、估不出值沉底，数值与 web
// Balances 同口径），壳只渲染：`null` 印「—」，不嗅探字面量、不臆造 `$0.00`。零估值的小额照列，
// 不另行过滤（与投影给的事实一一对应）。
//
// 无行时按投影自带的 `balancesStatus` 分出加载中 / 读失败 / 确实为空三态——不把「没读到」说成「没有余额」。
//
// 隐私（ADR-0137）：数量 / 估值 / PNL 皆为金额类 ⇒ 遮罩，遮时 PNL 去涨跌色；「—」是「没数据」不遮。
import { Pressable, Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import { usePortfolioBalances, type PortfolioBalanceActivityRow } from "@sigla/portfolio";
import type { Address } from "@sigla/shared-kernel";
import { useHideBalances } from "@sigla/trade-settings";

import { maskBalance } from "../../../platform/format/maskPnl";
import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import { FreshnessFrame } from "../../../platform/realtime/FreshnessMark";
import { Coin, Sheet, SignedText, SkeletonList, toneClass, useSheetWith } from "../../../ui";
import { useCancelSheetOnIdentityChange } from "../../trade/useCancelSheetOnIdentityChange";
import { AssetDetailSheet, type AssetFlowSubject } from "./AssetDetailSheet";
import { assetPnlTone, NO_VALUE } from "./assetDisplay";
import { CoreEvmTransferSheet } from "./core-evm-transfer/CoreEvmTransferSheet";
import { CoreTokenSendSheet } from "./core-token-send/CoreTokenSendSheet";

function EmptyNote({ testID, text }: { testID: string; text: string }) {
  return (
    <Text testID={testID} className="font-normal py-6 text-center text-body text-text-3">
      {text}
    </Text>
  );
}

function AssetRow({
  row,
  isLast,
  hideBalances,
  onPress,
}: {
  row: PortfolioBalanceActivityRow;
  isLast: boolean;
  hideBalances: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      testID={`portfolio-asset-${row.id}`}
      accessibilityRole="button"
      accessibilityLabel={row.coin}
      onPress={onPress}
      className={`flex-row items-center gap-[11px] px-0.5 py-3 ${isLast ? "" : "border-b border-hair"}`}
    >
      <Coin sym={row.coin} size={32} />
      <View className="min-w-0 flex-1">
        <Text className="text-body font-bold text-foreground">{row.coin}</Text>
        <Text
          testID={`portfolio-asset-${row.id}-total`}
          className="mt-0.5 text-label font-mono text-muted-foreground"
        >
          {row.total === null ? NO_VALUE : maskBalance(row.total, hideBalances)}
        </Text>
      </View>
      <View className="items-end">
        <Text
          testID={`portfolio-asset-${row.id}-value`}
          className={`text-body font-mono-semibold ${toneClass(row.value === null ? "neutral" : undefined)}`}
        >
          {row.value === null ? NO_VALUE : maskBalance(row.value, hideBalances)}
        </Text>
        <SignedText
          testID={`portfolio-asset-${row.id}-pnl`}
          size="sm"
          mono
          weight="regular"
          tone={assetPnlTone(row)}
          text={row.pnl ?? NO_VALUE}
          masked={hideBalances && row.pnl !== null}
          className="mt-0.5"
        />
      </View>
    </Pressable>
  );
}

export function AssetsList({ address }: { address: Address }) {
  const { t } = useLingui();
  const hideBalances = useHideBalances();
  // 窄读口：只订余额行的来源，持仓 / 挂单 / 历史表推帧不带动整表重渲（SIGLA-1075）。
  const {
    balances: rows,
    status: balancesStatus,
    freshness,
  } = usePortfolioBalances(address, useScreenDemand());
  const detailSheet = useSheetWith<string, AssetFlowSubject>();
  const flowSheet = useSheetWith<AssetFlowSubject>();
  useCancelSheetOnIdentityChange(detailSheet.controller, address);
  useCancelSheetOnIdentityChange(flowSheet.controller, address);

  const openDetail = async (assetId: string): Promise<void> => {
    const outcome = await detailSheet.present(assetId);
    // 详情已离场才接流程：取消 / 让位 / 换账户都不会走到这里。
    if (outcome.status === "confirmed") void flowSheet.present(outcome.value);
  };
  const flow = flowSheet.subject;

  return (
    <View>
      {/* 数量（spotState）与估值（spotAssetCtxs）取最差态（ADR-0324）；提示行自带 gutter，故 frame 在 gutter 容器外。 */}
      <FreshnessFrame
        freshness={freshness}
        notice={{
          stale: t`Balances are delayed.`,
          lost: t`Live balance updates lost. Showing the last known values.`,
        }}
      >
        <View className="px-gutter">
          <View className="flex-row px-0.5 pb-1 pt-2">
            <Text className="flex-1 text-label font-medium text-text-3">{t`Asset / Balance`}</Text>
            <Text className="text-label font-medium text-text-3">{t`USDC Value / PNL`}</Text>
          </View>
          {rows.length === 0 && balancesStatus === "loading" && (
            <SkeletonList
              testID="portfolio-spot-balances-loading"
              accessibilityLabel={t`Loading balances`}
              count={3}
              itemClassName="my-3 h-8 rounded-md"
            />
          )}
          {rows.length === 0 && balancesStatus === "error" && (
            <EmptyNote
              testID="portfolio-spot-balances-unavailable"
              text={t`Balances unavailable`}
            />
          )}
          {rows.length === 0 && balancesStatus === "ready" && (
            <EmptyNote testID="portfolio-spot-balances-empty" text={t`No balances yet`} />
          )}
          {rows.map((row, i) => (
            <AssetRow
              key={row.id}
              row={row}
              isLast={i === rows.length - 1}
              hideBalances={hideBalances}
              onPress={() => void openDetail(row.id)}
            />
          ))}
        </View>
      </FreshnessFrame>
      <Sheet controller={detailSheet.controller} testID="portfolio-asset-detail-native-sheet">
        {detailSheet.subject !== null && (
          <AssetDetailSheet
            address={address}
            assetId={detailSheet.subject}
            onSelectFlow={detailSheet.controller.confirm}
          />
        )}
      </Sheet>
      <Sheet controller={flowSheet.controller} testID="portfolio-asset-flow-native-sheet">
        {flow?.flow === "send" && (
          <CoreTokenSendSheet
            tokenIndex={flow.tokenIndex}
            coin={flow.coin}
            onDone={flowSheet.controller.confirm}
          />
        )}
        {flow?.flow === "evmTransfer" && (
          <CoreEvmTransferSheet
            tokenIndex={flow.tokenIndex}
            coin={flow.coin}
            onDone={flowSheet.controller.confirm}
          />
        )}
      </Sheet>
    </View>
  );
}
