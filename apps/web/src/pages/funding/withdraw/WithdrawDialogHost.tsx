/**
 * WithdrawDialogHost — 全局提现弹窗宿主（挂 layout，单例，与 DepositDialogHost 同构）。
 *
 * open 态读 fundingDialogStore（触发方调 openWithdraw action）；从 hyperliquid-auth 取 master 钱包，
 * 资金口径（perp withdrawable + spot USDC）取自 @sigla/perps AccountSummary 读模型，
 * 经 @sigla/funds 的 useUsdcWithdraw 发 withdraw3 / CCTP（必要时先 spot→perp 划转，双签名；成败都经
 * portfolio 的 useRefreshAccountBalances 回读，否则重试会按陈旧 withdrawable 重复划转）；HyperEVM route
 * 经 useHyperEvmWithdraw 发 `sendAsset`（签名前过提交前闸，ADR-0159）。
 *
 * 会话编排（渲染分支 / 重置规则）收在 @sigla/funds 的 useWithdrawSession，本宿主只接读源端口、渲染与开关弹窗。
 *
 * 提交后进 Withdrawal Flow（ADR-0156 / ADR-0159：活过弹窗、按目标链实际入账判到账；所有 route 共用同一个
 * 「同一账户至多一条」名额）。签名中由表单 CTA 承载；签名之后渲染其阶段页
 * （处理中 / 较慢 / 确认中 / 已到账）——进行中重开弹窗看到的是进度，不是第二张表单。
 * 本宿主挂 layout、常驻不卸载，到账检测随它常驻，关弹窗照常继续；签名中关弹窗也不中断签名。
 * 钱包拒签 / 提交前失败时 Flow 结束、回到表单，表单保留上次金额并给出落地说明，可直接重试。
 * 提交结果未知时 Flow 进「确认中」由 HL 账本核实；确认没发出同样回到表单，说「Nothing was sent」（`notSent`）。
 * 壳不持有提现进行态。
 */
import { Trans, useLingui } from "@lingui/react/macro";

import { useMasterAddress } from "@sigla/account";
import { walletCapabilitiesOf } from "@sigla/account/shell";
import { useWithdrawSession, type FundsActionWallet } from "@sigla/funds";
import { fundsSourcesDemand } from "@sigla/funds/shell";
import { Button } from "@sigla/uikit/ui/button";
import { Dialog, DialogHeader, DialogTitle } from "@sigla/uikit/ui/dialog";
import { FlatDialogContent } from "@sigla/uikit/ui/flat";

import { platformRuntime } from "@/boot/platformRuntime";
import { useHyperliquidAuth, useOpenLoginDialog } from "@/platform/auth";
import { useCloseFundingDialog, useFundingDialogOpen } from "@/platform/shell/fundingDialogStore";

import { fundingAssetOptions } from "../FundingAssets";
import { FundingDialogBody } from "../FundingDialogBody";
import { FundingFormSkeleton } from "../FundingFormSkeleton";
import { FundingUnavailableNotice } from "../FundingUnavailableNotice";
import { useFundsAccountSources } from "../useFundsAccountSources";
import { HyperEvmWithdrawForm } from "./HyperEvmWithdrawForm";
import { UnitWithdrawForm } from "./UnitWithdrawForm";
import { WithdrawFlowStatus } from "./WithdrawFlowStatus";
import { WithdrawForm } from "./WithdrawForm";

export function WithdrawDialogHost() {
  const { t } = useLingui();
  const open = useFundingDialogOpen("withdraw");
  const close = useCloseFundingDialog();
  const auth = useHyperliquidAuth();
  const openLoginDialog = useOpenLoginDialog();
  const { state, masterWallet } = auth;
  const { canSpendOutsideApp } = walletCapabilitiesOf(masterWallet);
  const masterAddress = useMasterAddress() ?? undefined;
  const network = platformRuntime.network.getCurrentNetwork();
  // SiglaWallet（auth 发布语言）结构上即 FundsActionWallet（签名离链无需切链），零适配直传
  const withdrawWallet: FundsActionWallet | null = masterWallet;
  const demand = { display: open, data: open };
  // HyperEVM route 只给能在 App 外动用资金的钱包（判据与读门都在 funds 的 fundsSourcesDemand）；
  // Arbitrum route 的目的地另按托管形态分叉：外部钱包固定已连钱包，内嵌钱包必须用户填写（ADR-0160）。
  const sourcesDemand = fundsSourcesDemand(
    "withdraw",
    withdrawWallet,
    demand,
    platformRuntime.network,
  );
  const sources = useFundsAccountSources(masterAddress, sourcesDemand);
  // 本宿主挂 layout、常驻不卸载：会话里的 Withdrawal Flow 到账检测随它常驻，关弹窗照常继续。
  const session = useWithdrawSession({
    address: masterAddress,
    wallet: withdrawWallet,
    demand,
    sources,
  });
  const { view, selection, route, asset, withdraw, hyperEvmWithdraw, actions } = session;
  // Asset / Withdrawal Chain 两个下拉都是 capability 投影（SIGLA-294），本壳不持有资产清单。
  const assetOptions = fundingAssetOptions(selection.assetOptions);

  // 关闭走 store（本 host 无内部 trigger，onOpenChange 只会收到 false）；打开一律由触发方调 openWithdraw action。
  // 签名中关弹窗不丢 mutation（会话的 dismiss 不 reset 在途 mutation）。
  const handleOpenChange = (next: boolean) => {
    if (!next) {
      close();
      actions.dismiss();
    }
  };

  // 已到账后两条出口都结束 Flow：Done 顺带关弹窗，Withdraw more 回到空表单。
  const handleDone = () => {
    actions.done();
    close();
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      {/* 稿 452 宽、标题 20 / 27 / 400（Flat 封装件）；圆角 / 内距 / 关闭钮让位 uikit Dialog 默认（ADR-0061 轴二） */}
      <FlatDialogContent anchor="top">
        <DialogHeader>
          <DialogTitle>
            <Trans>Withdraw</Trans>
          </DialogTitle>
        </DialogHeader>

        <FundingDialogBody swapKey={view.kind === "resolving" ? "resolving" : asset}>
          {/* SignedOut 与 DepositDialogHost 同构：正常路径进不来（登录门在 useOpenWithdraw），
            只兜「弹窗开着时被登出」——不留这支就会铺出一张 max=0、提不动的死表单。 */}
          {state.kind === "SignedOut" ? (
            <div className="flex flex-col gap-3" data-testid="withdraw-unauthenticated">
              <p className="text-muted-foreground text-label leading-4">
                <Trans>Log in first to withdraw funds.</Trans>
              </p>
              <Button
                variant="primary"
                size="large"
                className="w-full"
                onClick={() => openLoginDialog()}
              >
                <Trans>Log In</Trans>
              </Button>
            </div>
          ) : view.kind === "flow" ? (
            <WithdrawFlowStatus
              flow={view.flow}
              onClose={() => handleOpenChange(false)}
              onDone={handleDone}
              onWithdrawMore={actions.withdrawMore}
              onEndTracking={actions.endTracking}
            />
          ) : view.kind === "resolving" ? (
            <FundingFormSkeleton />
          ) : view.kind === "unavailable" ? (
            // fail closed：该资产没有可执行 route 时不铺表单——宁可不显示，也不给假可用。
            <FundingUnavailableNotice
              asset={asset}
              assetOptions={assetOptions}
              onAssetChange={actions.changeAsset}
              message={t`Withdrawals are temporarily unavailable, please try again later.`}
              testId="withdraw-unavailable"
            />
          ) : view.kind === "unit" ? (
            <UnitWithdrawForm
              capability={view.capability}
              wallet={withdrawWallet}
              masterAddress={masterAddress ?? null}
              network={network}
              asset={asset}
              assetOptions={assetOptions}
              onAssetChange={actions.changeAsset}
              onDone={() => handleOpenChange(false)}
            />
          ) : view.kind === "hyperevm" ? (
            <HyperEvmWithdrawForm
              asset={view.route.coreEvmAsset}
              coreBalance={session.hyperEvmBalances.coreBalance}
              coreHypeBalance={session.hyperEvmBalances.coreHypeBalance}
              refreshCoreBalances={session.hyperEvmBalances.refreshCoreBalances}
              masterAddress={masterAddress ?? null}
              fundingAsset={asset}
              assetOptions={assetOptions}
              onAssetChange={actions.changeAsset}
              route={view.route}
              routes={selection.routes}
              onRouteChange={actions.changeRoute}
              pending={hyperEvmWithdraw.isPending}
              defaultAmount={hyperEvmWithdraw.variables}
              // 核实确认没发出时，提交那次「结果未知」的错误已被结论取代，改由 notSent 说明（会话已让位）。
              error={session.hyperEvmWithdrawError}
              notSent={session.notSent}
              onSubmit={(amount) => hyperEvmWithdraw.mutate(amount)}
            />
          ) : view.kind !== "usdc" ? (
            // 账户模式或余额未解析 / 读失败：不铺一张 max=0、提不动的死表单。
            <FundingFormSkeleton />
          ) : (
            <WithdrawForm
              maxUsdc={view.maxUsdc}
              masterAddress={masterAddress ?? null}
              destinationMode={
                // 钱包未就绪按内嵌处理（fail closed）：宁可先给输入框，也不把 master 当已连钱包展示
                canSpendOutsideApp ? "connected-wallet" : "custom"
              }
              // 拒签回到表单带回本次所填；否则表单跟随该账户上次用过的地址（内核只记用户自填的）。
              defaultDestination={withdraw.variables?.destination}
              network={network}
              asset={asset}
              assetOptions={assetOptions}
              onAssetChange={actions.changeAsset}
              route={route}
              quote={withdraw.quote}
              routes={selection.routes}
              onRouteChange={actions.changeRoute}
              pending={withdraw.pending}
              progress={withdraw.progress}
              defaultAmount={withdraw.variables?.amountUsdc}
              // 核实确认没发出时，提交那次「结果未知」的错误已被结论取代，改由 notSent 说明（会话已让位）。
              error={session.withdrawError ?? withdraw.quoteError}
              notSent={session.notSent}
              onSubmit={withdraw.submit}
            />
          )}
        </FundingDialogBody>
      </FlatDialogContent>
    </Dialog>
  );
}
