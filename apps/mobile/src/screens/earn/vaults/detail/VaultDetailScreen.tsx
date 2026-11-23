// Vault 详情屏（SIGLA-1051，对齐 web `VaultDetailPage` / `VaultDetailContent`）——Header 在路由装配容器，本屏只渲内容。
//
// 信息项逐项对齐 web，次序照设计稿 screen-vault-detail.jsx（SIGLA-1425）：身份头 → 2×2 统计格
// （TVL / Past Month Return / Your Deposits / All-time Earned）→ 信息卡四页（About / Vault Performance /
// Your Performance / Vault Details）→ hero 图（范围与列表共用偏好）→ 底部账户活动九个视图
// （`VaultAccountSection`，SIGLA-989）。吸底 Withdraw / Deposit 双键，存取走 bottom sheet。
//
// 三态：首读 loading 骨架 / 读失败 error + Retry / 读回 null 即 not-found（同 web 的两种空态）。
// 写入口：访客点任一键只拉起登录 sheet（PRD US61，不复刻 web「未登录提交后才报错」）；已登录按 web 的
// 可存入判定（`vaultDetailViewOf().canDeposit`）与持仓判据（vault equities 有本 vault）置灰，放行后开存取 sheet。
import { useEffect, useState } from "react";
import { ScrollView } from "react-native";
import { useLingui } from "@lingui/react/macro";

import {
  useVaultDetail,
  useVaultEquities,
  useVaultPersonalPerformance,
  useVaultRangePreference,
  type VaultChartScope,
  type VaultDetail,
  type VaultPerformanceMetric,
  type VaultPersonalPerformance,
} from "@sigla/vaults";
import {
  findVaultDepositorEquity,
  vaultDetailRangeSelection,
  vaultDetailViewOf,
} from "@sigla/vaults/shell";

import { useAuthGateBranch } from "../../../../platform/auth/AuthGate";
import { useScreenDemand } from "../../../../platform/navigation/screenDemandContext";
import { useAccountGate } from "../../../../platform/trading-write-intent/accountGate";
import {
  BottomActionBar,
  Button,
  PullRefreshControl,
  Screen,
  Sheet,
  Skeleton,
  SkeletonBlocks,
  StatePanel,
  useSheetWith,
} from "../../../../ui";
import { VaultAccountSection } from "./vault-account/VaultAccountSection";
import { VaultIdentity, VaultStatGrid } from "./VaultDetailSections";
import { VaultHeroChart } from "./VaultHeroChart";
import { VaultInfoCard } from "./VaultInfoCard";
import {
  VaultTransferSheet,
  type VaultTransferMode,
  type VaultTransferSubject,
} from "./VaultTransferSheet";

export function VaultDetailScreen({ id }: { id: string }) {
  const { t } = useLingui();
  const branch = useAuthGateBranch();
  const { requestLogin } = useAccountGate();
  const address = branch.kind === "authed" ? branch.address : undefined;
  const demand = useScreenDemand();
  const detailQuery = useVaultDetail(id, address);
  const personalPerformance = useVaultPersonalPerformance(detailQuery.data, address);
  const vaultEquities = useVaultEquities(address, demand);
  const hasPosition = findVaultDepositorEquity(vaultEquities.data, id) !== undefined;
  // 存取 sheet 归本屏持有（ADR-0233，SIGLA-1915）：主体 = 点击时的动作 × 发起地址。换号 / 登出即收起（cleanup 同时
  // 覆盖卸载）；vault 读回 `null`（下线）时屏换成「not found」分支、sheet 随之卸载收起。
  const transferSheet = useSheetWith<VaultTransferSubject>();
  const { cancel: cancelTransfer } = transferSheet.controller;
  useEffect(() => cancelTransfer, [cancelTransfer, address]);

  if (detailQuery.isLoading) return <VaultDetailSkeleton />;
  const detail = detailQuery.data;
  if (!detail) {
    // 状态面板不画底色：push 屏的页面底由这里给（同骨架的 bg-background）。
    return (
      <Screen surface="plain">
        {detailQuery.isError ? (
          <StatePanel
            testID="vault-detail-error"
            fill
            title={t`Vault data unavailable`}
            message={t`Check your connection and try again.`}
            onRetry={() => void detailQuery.refetch()}
          />
        ) : (
          <StatePanel
            testID="vault-detail-not-found"
            fill
            title={t`Vault not found`}
            message={t`Open the vault list and choose another strategy.`}
          />
        )}
      </Screen>
    );
  }

  const openTransfer = (mode: VaultTransferMode) => {
    if (branch.kind === "guest") void requestLogin();
    else if (branch.kind === "authed") {
      void transferSheet.present({ mode, address: branch.address });
    }
  };

  return (
    <Screen surface="plain">
      <ScrollView
        className="flex-1"
        contentContainerClassName="px-gutter pb-4 pt-2"
        // 下拉刷新：vault detail 与列表同口径，只有 staleTime 无 refetchInterval（SIGLA-618 裁决③）。
        refreshControl={
          <PullRefreshControl
            refreshing={detailQuery.isRefetching}
            onRefresh={() => {
              void detailQuery.refetch();
              if (address !== undefined) {
                void personalPerformance.refetch();
                void vaultEquities.refetch();
              }
            }}
          />
        }
      >
        <VaultDetailBody
          detail={detail}
          personalPerformance={personalPerformance.data}
          isPersonalPerformanceLoading={personalPerformance.isLoading}
          hasPosition={hasPosition}
        />
      </ScrollView>
      <VaultActionBar
        detail={detail}
        // 访客两键都可点（只拉登录）；身份未定时不开门；已登录按 web 判据置灰。
        depositGate={
          branch.kind === "pending" ? "disabled" : branch.kind === "authed" ? "vault" : "open"
        }
        withdrawDisabled={branch.kind === "pending" || (branch.kind === "authed" && !hasPosition)}
        onDeposit={() => openTransfer("deposit")}
        onWithdraw={() => openTransfer("withdraw")}
      />
      <Sheet controller={transferSheet.controller} testID="vault-transfer-native-sheet">
        {transferSheet.subject !== null && (
          <VaultTransferSheet
            vaultId={id}
            mode={transferSheet.subject.mode}
            address={transferSheet.subject.address}
            onClose={transferSheet.controller.confirm}
          />
        )}
      </Sheet>
    </Screen>
  );
}

function VaultDetailBody({
  detail,
  personalPerformance,
  isPersonalPerformanceLoading,
  hasPosition,
}: {
  readonly detail: VaultDetail;
  readonly personalPerformance: VaultPersonalPerformance | null | undefined;
  readonly isPersonalPerformanceLoading: boolean;
  readonly hasPosition: boolean;
}) {
  const [range, setRange] = useVaultRangePreference();
  const [metric, setMetric] = useState<VaultPerformanceMetric>("pnl");
  const [scope, setScope] = useState<VaultChartScope>("vault");
  // 偏好可能指向该 vault 没有的档位 → 渲染期落到第一个可用档（不写回偏好，换个 vault 仍按偏好走）。
  const { availableRanges, effectiveRange } = vaultDetailRangeSelection(detail, range);
  return (
    <>
      <VaultIdentity detail={detail} />
      <VaultStatGrid detail={detail} hasPosition={hasPosition} />
      <VaultInfoCard detail={detail} range={effectiveRange} hasPosition={hasPosition} />
      <VaultHeroChart
        detail={detail}
        personalPerformance={personalPerformance}
        isPersonalPerformanceLoading={isPersonalPerformanceLoading}
        range={effectiveRange}
        availableRanges={availableRanges}
        metric={metric}
        scope={scope}
        onRangeChange={setRange}
        onMetricChange={setMetric}
        onScopeChange={setScope}
      />
      {/* account state：官方同构的只读 9 tab（SIGLA-989），Depositors 并进其中一个 tab */}
      <VaultAccountSection detail={detail} />
    </>
  );
}

function VaultActionBar({
  detail,
  depositGate,
  withdrawDisabled,
  onDeposit,
  onWithdraw,
}: {
  readonly detail: VaultDetail;
  /** `vault` = 按 vault 可存入判据置灰；`open` 恒可点；`disabled` 恒置灰。 */
  readonly depositGate: "vault" | "open" | "disabled";
  readonly withdrawDisabled: boolean;
  readonly onDeposit: () => void;
  readonly onWithdraw: () => void;
}) {
  const { t } = useLingui();
  const { canDeposit } = vaultDetailViewOf(detail);
  const depositDisabled = depositGate === "disabled" || (depositGate === "vault" && !canDeposit);
  return (
    <BottomActionBar testID="vault-action-bar">
      <Button
        testID="vault-withdraw"
        variant="secondary"
        size="large"
        disabled={withdrawDisabled}
        onPress={onWithdraw}
      >
        {t`Withdraw`}
      </Button>
      <Button testID="vault-deposit" size="large" disabled={depositDisabled} onPress={onDeposit}>
        {t`Deposit`}
      </Button>
    </BottomActionBar>
  );
}

function VaultDetailSkeleton() {
  return (
    <Screen surface="plain" testID="vault-detail-loading" className="px-gutter pt-2">
      <SkeletonBlocks className="gap-3.5">
        <Skeleton className="h-12 w-2/3 rounded-md" />
        <Skeleton className="h-[260px] w-full rounded-card" />
        <Skeleton className="h-[150px] w-full rounded-card" />
        <Skeleton className="h-[140px] w-full rounded-card" />
      </SkeletonBlocks>
    </Screen>
  );
}
