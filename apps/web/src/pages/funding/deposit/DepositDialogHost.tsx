/**
 * DepositDialogHost — 全局充值弹窗宿主（挂 layout，单例）。
 *
 * open 态读 fundingDialogStore（触发方调 openDeposit action）；从 hyperliquid-auth 取 master 钱包，按其类型分两支
 * （ADR-0043）：非静默签名器走 useDeposit 手动桥，提交后进 Deposit Flow（ADR-0155：
 * 活过弹窗、按 HL 账本判到账），有 Flow 时渲染其阶段页；静默签名器（DEV 本地私钥）走
 * useEmbeddedAutoDeposit 地址 + 到账自动桥，桥 tx 上链同样进 Deposit Flow（SIGLA-931）；
 * USDT 兑换路线签名期间显示兑换自己的三步进度，deposit 那一步上链后由 useUsdtSwapDeposit 写入
 * Deposit Flow（SIGLA-932）；HyperEVM route 由 useHyperEvmDeposit 从签名起就写入 Deposit Flow（ADR-0158）。
 *
 * 会话编排（渲染分支 / 重置规则 / 自动桥阻断门）收在 @sigla/funds 的 useDepositSession；签名中由表单 CTA
 * 承载，tx 上链之后才渲染 Flow 阶段页。本宿主只接读源端口、自动桥武装、渲染与开关弹窗。
 *
 * 本宿主挂 layout、常驻不卸载（只有 Dialog 内容随 open 挂卸），自动桥的余额轮询因此住在宿主而非
 * 弹窗内容里：弹窗第一次打开即武装，关弹窗后继续，直到桥发出或登出（ADR-0155 决策 5）。
 * UI 文案中文字面量（与 AccountPopover CTA 组件一致）。
 */
import { Trans, useLingui } from "@lingui/react/macro";

import { useMasterAddress } from "@sigla/account";
import { walletCapabilitiesOf } from "@sigla/account/shell";
import {
  useAutoDepositArming,
  useDepositSession,
  useEmbeddedAutoDeposit,
  type DepositWallet,
  type FundingRouteId,
} from "@sigla/funds";
import { fundsSourcesDemand } from "@sigla/funds/shell";
import { Button } from "@sigla/uikit/ui/button";
import { Dialog, DialogHeader, DialogTitle } from "@sigla/uikit/ui/dialog";
import { FlatDialogContent } from "@sigla/uikit/ui/flat";

import { PhoneAppHandoff } from "@/account/components/paired-phone/PhoneAppHandoff";
import { platformRuntime } from "@/boot/platformRuntime";
import { useHyperliquidAuth, useOpenLoginDialog } from "@/platform/auth";
import { useCloseFundingDialog, useFundingDialogOpen } from "@/platform/shell/fundingDialogStore";

import { fundingAssetOptions } from "../FundingAssets";
import { FundingDialogBody } from "../FundingDialogBody";
import { FundingAssetPicker } from "../FundingFormBlocks";
import { FundingFormSkeleton } from "../FundingFormSkeleton";
import { FundingUnavailableNotice } from "../FundingUnavailableNotice";
import { useFundsAccountSources } from "../useFundsAccountSources";
import { DepositFlowStatus } from "./DepositFlowStatus";
import { DepositForm } from "./DepositForm";
import { HyperEvmDepositForm } from "./HyperEvmDepositForm";
import { UnitDepositAddressCard } from "./UnitDepositAddressCard";
import { UsdtSwapDepositForm } from "./UsdtSwapDepositForm";

export function DepositDialogHost() {
  const { t } = useLingui();
  const open = useFundingDialogOpen("deposit");
  const close = useCloseFundingDialog();
  const auth = useHyperliquidAuth();
  const openLoginDialog = useOpenLoginDialog();
  const { state, masterWallet } = auth;
  const { canSignOnChainTransactions, signsSilently } = walletCapabilitiesOf(masterWallet);
  const masterAddress = useMasterAddress() ?? undefined;
  const network = platformRuntime.network.getCurrentNetwork();
  // SiglaWallet（auth 发布语言）结构上即 DepositWallet，零适配直传
  const depositWallet: DepositWallet | null = masterWallet;
  // 自动桥轮询的武装态：弹窗首次打开即为当前账户武装，关弹窗保持，登出 / 切账户解除。
  const arming = useAutoDepositArming({ open, account: masterWallet?.address ?? null });
  // 自动桥的真判据 = 「能不能不打扰用户地发起转账」，不是钱包身份 ⇒ 读 signsSilently。
  const autoBridgeArmed = signsSilently && arming.armed;
  const demand = { display: open, data: open };
  // HyperEVM route 只服务逐笔签名的钱包（判据与读门都在 funds 的 fundsSourcesDemand）。
  const sourcesDemand = fundsSourcesDemand(
    "deposit",
    depositWallet,
    demand,
    platformRuntime.network,
  );
  const sources = useFundsAccountSources(masterAddress, sourcesDemand);
  const session = useDepositSession({
    address: masterAddress,
    wallet: depositWallet,
    demand,
    // 自动桥依赖的 route / 手续费读在弹窗关着、轮询仍在跑时也得保持新鲜。
    active: open || autoBridgeArmed,
    sources,
  });
  const { view, selection, route, asset, deposit, hyperEvmDeposit, actions } = session;
  // Asset / Deposit Chain 两个下拉都是 capability 投影（SIGLA-294），本壳不持有资产清单。
  const assetOptions = fundingAssetOptions(selection.assetOptions);

  // embedded：地址 + 到账自动桥，桥 tx 上链即写入 Deposit Flow。阻断门（USDT 兑换 / route 未定 /
  // 上一笔未到账 / 提现在途）归会话，这里只与武装态相与。
  const autoDeposit = useEmbeddedAutoDeposit({
    wallet: depositWallet,
    route,
    cctpFeeUsdc: session.cctpFeeUsdc,
    enabled: autoBridgeArmed && session.autoBridgeAllowed,
  });

  // 自动桥收尾：解除武装并清掉桥 mutation，下次打开弹窗再重新武装。
  const disarmAutoDeposit = () => {
    arming.disarm();
    autoDeposit.reset();
  };

  // 关闭走 store（本 host 无内部 trigger，onOpenChange 只会收到 false）；打开一律由触发方调 openDeposit action。
  const handleOpenChange = (next: boolean) => {
    if (!next) {
      close();
      // 签名中关弹窗不丢 mutation（会话的 dismiss 不 reset 在途 mutation）。
      actions.dismiss();
      // 自动桥不随关弹窗重置——关掉后余额到位照样要发桥。只有签桥失败时收掉，下次打开再重试。
      if (autoDeposit.phase === "error") disarmAutoDeposit();
    }
  };

  // 已到账后两条出口都结束 Flow：Start trading 顺带关弹窗（自动桥收尾，不在后台继续等下一笔），
  // Deposit more 回到空表单（自动桥清掉已发出态，接着等下一笔）。
  const handleStartTrading = () => {
    actions.finish();
    disarmAutoDeposit();
    handleOpenChange(false);
  };

  // Deposit more（已到账）与 Try again（来源 tx 回滚、资金未动）同一出口：结束 Flow 回到空表单。
  const handleDepositMore = () => {
    actions.finish();
    autoDeposit.reset();
  };

  // route / asset 切换：会话清掉写路径进行态，自动桥（壳持有）一并清，避免到账检测串到新路线上。
  const handleRouteChange = (nextRouteId: FundingRouteId) => {
    autoDeposit.reset();
    actions.changeRoute(nextRouteId);
  };

  const handleAssetChange = (symbol: string) => {
    autoDeposit.reset();
    actions.changeAsset(symbol);
  };

  // SignedOut 分支的可达性：正常路径进不来（未登录点入口已被 useOpenDeposit 的登录门拦下，
  // 直接开 Connect Wallet）。它只兜「弹窗开着时被登出」（多标签页 / 手动登出）——留着才不会让那一态
  // 掉进下面的 isPreparing，印出「钱包准备中…」这句谎话。
  const isUnauthenticated = state.kind === "SignedOut";
  // refreshError 覆盖「就绪解析出错」（ADR-0055：错误与 state 正交，不再有全局 Error status）。
  // 必须先于 isPreparing 判，否则错误会被「钱包准备中…」吞掉（masterWallet 也为 null）。
  const isAuthError = !isUnauthenticated && auth.refreshError !== null;
  // WrongRole（连了 agent/vault/subAccount 角色钱包）必须拦在充值前：往这类账户充值+桥入的
  // USDC 会困在不可交易的账户里（见事故 ADR-0044 背景）。先于 isPreparing 判（WrongRole 下
  // masterWallet 已就位，不会落到「钱包准备中」）。
  const isWrongRole = state.kind === "WrongRole";
  const isPreparing = !isUnauthenticated && !isAuthError && !isWrongRole && masterWallet === null;
  // USDC 链上路线（Arbitrum 手动桥 / HyperEVM）本设备签不了 ⇒ 交接态；Unit 地址卡不经 master 签，照常。
  const phoneUsdcHandoff =
    masterWallet !== null &&
    !canSignOnChainTransactions &&
    (view.kind === "hyperevm" || view.kind === "manual");

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      {/* 稿 452 宽、标题 20 / 27 / 400（Flat 封装件）；圆角 / 内距 / 关闭钮让位 uikit Dialog 默认（ADR-0061 轴二） */}
      <FlatDialogContent anchor="top">
        <DialogHeader>
          <DialogTitle>
            <Trans>Deposit</Trans>
          </DialogTitle>
        </DialogHeader>

        <FundingDialogBody swapKey={view.kind === "resolving" ? "resolving" : asset}>
          {isUnauthenticated ? (
            <div className="flex flex-col gap-3" data-testid="deposit-unauthenticated">
              <p className="text-muted-foreground text-label leading-4">
                <Trans>
                  Log in first — a wallet for deposits will be created for you afterward.
                </Trans>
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
          ) : isAuthError ? (
            <div className="flex flex-col gap-2" data-testid="deposit-auth-error">
              <p className="text-short text-label leading-4">
                {auth.refreshError?.message ?? (
                  <Trans>Deposits are temporarily unavailable, please try again later.</Trans>
                )}
              </p>
            </div>
          ) : isPreparing ? (
            <div className="flex flex-col gap-2" data-testid="deposit-preparing">
              <p className="text-foreground text-label leading-4">
                <Trans>Preparing wallet…</Trans>
              </p>
            </div>
          ) : isWrongRole ? (
            <div className="flex flex-col gap-2" data-testid="deposit-wrong-role">
              <p className="text-short text-label leading-4">
                <Trans>
                  This wallet is detected as an agent wallet and cannot receive deposits — funds
                  sent here would be stuck in a non-tradable account. Switch to your master wallet
                  before depositing.
                </Trans>
              </p>
            </div>
          ) : view.kind === "flow" ? (
            <DepositFlowStatus
              flow={view.flow}
              onClose={() => handleOpenChange(false)}
              onStartTrading={handleStartTrading}
              onDepositMore={handleDepositMore}
              onTryAgain={handleDepositMore}
            />
          ) : view.kind === "resolving" ? (
            <FundingFormSkeleton />
          ) : view.kind === "unavailable" ? (
            // fail closed：该资产没有可执行 capability 时不铺表单——宁可不显示，也不给假可用。
            <FundingUnavailableNotice
              asset={asset}
              assetOptions={assetOptions}
              onAssetChange={handleAssetChange}
              message={t`Deposits are temporarily unavailable, please try again later.`}
              testId="deposit-unavailable"
            />
          ) : view.kind === "unit" ? (
            <UnitDepositAddressCard
              capability={view.capability}
              masterAddress={masterAddress ?? null}
              asset={asset}
              assetOptions={assetOptions}
              onAssetChange={handleAssetChange}
            />
          ) : view.kind === "usdt-swap" ? (
            <UsdtSwapDepositForm
              capability={view.capability}
              wallet={depositWallet}
              asset={asset}
              assetOptions={assetOptions}
              onAssetChange={handleAssetChange}
            />
          ) : phoneUsdcHandoff ? (
            // Asset 行保留：用户可切到 Unit 等不需 master 链上签的路线（SIGLA-1800 AC）。
            <div className="flex flex-col gap-2.5" data-testid="deposit-phone-usdc-handoff">
              {assetOptions.length > 0 && (
                <FundingAssetPicker
                  asset={asset}
                  assetOptions={assetOptions}
                  onAssetChange={handleAssetChange}
                />
              )}
              <PhoneAppHandoff address={masterAddress}>
                <Trans>
                  USDC deposits from Arbitrum or HyperEVM need a wallet signature this browser
                  session cannot send. Switch the asset above for a Unit deposit address, or finish
                  USDC deposit in the Sigla App.
                </Trans>
              </PhoneAppHandoff>
            </div>
          ) : view.kind === "hyperevm" ? (
            <HyperEvmDepositForm
              asset={view.route.coreEvmAsset}
              coreBalance={session.hyperEvmBalances.coreBalance}
              coreHypeBalance={session.hyperEvmBalances.coreHypeBalance}
              refreshCoreBalances={session.hyperEvmBalances.refreshCoreBalances}
              fundingAsset={asset}
              assetOptions={assetOptions}
              onAssetChange={handleAssetChange}
              route={view.route}
              routes={selection.routes}
              onRouteChange={handleRouteChange}
              pending={hyperEvmDeposit.isPending}
              signingStep={session.signingStep}
              error={hyperEvmDeposit.error}
              onSubmit={(amount) => hyperEvmDeposit.mutate(amount)}
            />
          ) : view.kind === "auto-bridge" ? (
            <DepositForm
              walletType="embedded"
              masterAddress={depositWallet?.address ?? null}
              quote={session.quote}
              asset={asset}
              assetOptions={assetOptions}
              onAssetChange={handleAssetChange}
              route={route}
              routes={selection.routes}
              onRouteChange={handleRouteChange}
              network={network}
              autoPhase={autoDeposit.phase}
              error={autoDeposit.error ?? session.feeError}
              onDone={() => handleOpenChange(false)}
            />
          ) : (
            <DepositForm
              walletType="external"
              masterAddress={depositWallet?.address ?? null}
              quote={session.quote}
              asset={asset}
              assetOptions={assetOptions}
              onAssetChange={handleAssetChange}
              route={route}
              routes={selection.routes}
              onRouteChange={handleRouteChange}
              walletBalance={session.walletBalance}
              network={network}
              pending={deposit.isPending}
              defaultAmount={deposit.variables}
              error={deposit.error ?? session.feeError}
              onSubmit={(amount) => deposit.mutate(amount)}
            />
          )}
        </FundingDialogBody>
      </FlatDialogContent>
    </Dialog>
  );
}
