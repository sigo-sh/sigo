// Account Type sheet（SIGLA-503）—— 功能自持原生 sheet（ADR-0233，SIGLA-1909）：入口行持有 `useSheet()` 控制器，
// 交给本组件就地声明 `<Sheet>`；切换成功 = confirmed，关掉 = cancelled。Preferences 与账户详情两处入口共用。
//
// 边界（票面 triage 裁决）：`userSetAbstraction` 是 Master Wallet 的 user-signed **账户管理**动作，
// 不依赖 Agent Wallet / Builder Fee，故**刻意不套 TradingWriteAction / Enable Trading 门**（ADR-0108
// 只覆盖依赖 TradingSigner 的交易写意图）。套上去会错误拦住「Master Wallet 已可签名但尚未 Enable
// Trading」的用户。签名、nonce、协议映射与 no-op 判定全在 `@sigla/account` 的 published seam 里，
// 壳只做原生呈现、权威就绪闸、反馈与成功后的跨投影刷新协调，绝不直调 exchange。
//
// 权威就绪闸：`userAbstraction` 没回来之前一个模式都不猜（web 同款：入口 disabled）。这里再挡一次，
// 因为 sheet 挂载期间查询仍可能被回收 —— 没有权威模式就既算不出 no-op、也决定不了写目标。
import { useState, type ReactNode } from "react";
import { Text, View } from "react-native";
import { Trans, useLingui } from "@lingui/react/macro";

import {
  useAccountMode,
  useChangeAccountType,
  useMasterAddress,
  type AccountAbstractionMode,
  type AccountType,
} from "@sigla/account";
import {
  accountTypeOf,
  AccountTypeSwitchRejectedError,
  accountTypeSwitchRequirements,
} from "@sigla/account/shell";
import { useRefreshPerpsAccounts } from "@sigla/perps";
import { useRefreshSpotAccounts } from "@sigla/spot";
import { formatReject } from "@sigla/trading-kernel/headless";

import { useScreenDemand } from "../../../../platform/navigation/screenDemandContext";
import { FieldError, Sheet, SheetHeader, Spinner, type SheetController } from "../../../../ui";
import { OptionSheetSkeleton } from "../../../trade/order-form/settings/OptionSheetSkeleton";
import { AccountTypeSheetView } from "./AccountTypeSheetView";

export function AccountTypeSheet({ controller }: { readonly controller: SheetController<void> }) {
  return (
    <Sheet controller={controller} testID="account-type">
      <AccountTypeBody onChanged={() => controller.confirm()} />
    </Sheet>
  );
}

function AccountTypeBody({ onChanged }: { readonly onChanged: () => void }) {
  const address = useMasterAddress();
  const mode = useAccountMode(address, useScreenDemand()).data;

  if (address === undefined) {
    return (
      <AccountTypeShell>
        <OptionSheetSkeleton
          descriptionLines={ACCOUNT_TYPE_DESCRIPTION_LINES}
          leadLines={ACCOUNT_TYPE_LEAD_LINES}
          showPlaceholders={false}
          overlay={
            <Text className="text-center text-body font-semibold text-muted-foreground">
              <Trans>Connect a wallet to view and change your account type.</Trans>
            </Text>
          }
        />
      </AccountTypeShell>
    );
  }
  if (mode === undefined) {
    return (
      <AccountTypeShell>
        <OptionSheetSkeleton
          descriptionLines={ACCOUNT_TYPE_DESCRIPTION_LINES}
          leadLines={ACCOUNT_TYPE_LEAD_LINES}
          overlay={<Spinner />}
        />
      </AccountTypeShell>
    );
  }
  // key 把暂选值钉在这一帧权威模式上：切账户 / 权威模式在别处被改写会重挂编辑器，
  // 杜绝「新权威配旧暂选」——那会让 CTA 自己从 no-op 跳成可提交，预置一个用户没选过的模式。
  return <AccountTypeContent key={`${address}:${mode}`} currentMode={mode} onClose={onChanged} />;
}

/**
 * 就绪态三段说明的实测行数（en-US，402pt 机型截图逐行数出来的）：Unified 4 行、Portfolio Margin
 * 7 行、Manual 2 行；列表之上那句引导说明 2 行。Portfolio Margin 选中时才出的资格提示不预留
 * ——它跟着用户的选择走，未就绪期还没有选择。
 */
const ACCOUNT_TYPE_DESCRIPTION_LINES = [4, 7, 2] as const;
const ACCOUNT_TYPE_LEAD_LINES = 2;

/**
 * 三态（加载 / 未连钱包 / 就绪）共用的外壳：标题 + 左右留白恒在，body 只换中间那块。
 *
 * 标题恒在 + 未就绪态由骨架占满就绪态的高度：sheet 按内容自适应高（原生 `auto`），高度在开场动画途中变化
 * 会触发二次 snap（肉眼的「弹出后又顿一下」）。
 */
function AccountTypeShell({ children }: { children: ReactNode }) {
  return (
    <>
      <SheetHeader title={<Trans>Account mode</Trans>} />
      <View testID="account-type-sheet" className="px-5">
        {children}
      </View>
    </>
  );
}

function AccountTypeContent({
  currentMode,
  onClose,
}: {
  currentMode: AccountAbstractionMode;
  onClose: () => void;
}) {
  const { i18n, t } = useLingui();
  const refreshPerpsAccountReads = useRefreshPerpsAccounts();
  const refreshSpotAccounts = useRefreshSpotAccounts();
  const update = useChangeAccountType(currentMode);
  const currentType = accountTypeOf(currentMode);
  const [selected, setSelected] = useState<AccountType>(currentType);
  // 拒绝原因：账户类型切换拒单走本地化文案（SIGLA-1016）；其余 HL 原因原样透出（清洗协议尾巴后），
  // 壳不改写、也不承诺「再试一次」。
  const [rejection, setRejection] = useState<string | null>(null);

  // 改选即清掉上一次的拒绝原因：那句话只对上一次提交的目标模式成立，留着会让用户以为
  // 新选的模式也已经被 HL 拒过。
  const onSelect = (next: AccountType) => {
    setSelected(next);
    setRejection(null);
  };

  const onConfirm = () => {
    // 选中当前模式 = no-op，一个请求都不发（CTA 已 disabled，这里是最终闸）。
    if (selected === currentType || update.isPending) return;
    setRejection(null);
    const target = selected;
    void update
      .mutateAsync(target)
      .then(async (didChange) => {
        // seam 判定这次是 no-op（权威模式在提交前变成了目标模式）：什么都没发出去，
        // 也就没什么可刷新、可反馈的——保持 sheet 原样，别让它凭空消失。
        if (!didChange) return;
        // 账户级模式决定 perps 保证金与 spot 余额的共享口径，成功后以服务端回读为准刷新两侧投影。
        // account mode 自身的失效在 published seam 内做，壳不重复。
        await Promise.all([refreshPerpsAccountReads(["account"]), refreshSpotAccounts()]);
        onClose();
      })
      .catch((error: unknown) => {
        // L1 切换拒单（SIGLA-1016）：HL 原文不说卡在哪项，按本次起点 → 目标列出需满足的全部条件。
        if (error instanceof AccountTypeSwitchRejectedError) {
          setRejection(
            error.kind === "portfolioMarginIneligible"
              ? t`Portfolio Margin requires account value of $10K or trading volume of $5M.`
              : accountTypeSwitchRequirements(currentMode, target).includes("noLending")
                ? t`Before switching to Portfolio Margin, close all positions, open orders and active TWAP orders, repay borrows and withdraw assets supplied to Earn.`
                : t`Close all positions, open orders and active TWAP orders before switching account type.`,
          );
          return;
        }
        // 只有真·Error / 字符串才有可透出的原因；其它形状（裸对象等）走本地兜底串，
        // 别把 `String(x)` 的 "[object Object]" 当成 HL 说过的话（口径同 web formatWriteError）。
        const raw = error instanceof Error ? error.message : typeof error === "string" ? error : "";
        const detail = raw === "" ? "" : formatReject(raw, i18n).trim();
        setRejection(detail === "" ? t`Account type update failed` : detail);
      });
  };

  return (
    <AccountTypeShell>
      <Text className="font-normal mb-1 text-label leading-relaxed text-text-3">
        <Trans>Determines how collateral and margin are shared across your positions</Trans>
      </Text>
      {rejection !== null && (
        <FieldError testID="account-type-rejection" className="mb-1">
          {rejection}
        </FieldError>
      )}
      <AccountTypeSheetView
        selected={selected}
        disabled={selected === currentType || update.isPending}
        isPending={update.isPending}
        onSelect={onSelect}
        onConfirm={onConfirm}
      />
    </AccountTypeShell>
  );
}
