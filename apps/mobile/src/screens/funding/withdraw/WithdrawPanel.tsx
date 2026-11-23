// 提现容器（SIGLA-504）—— Portfolio 的 Withdraw 快捷操作从此进入一条能走完的原生写路径。
//
// 边界：本壳只做「装配 + 呈现」。金额规则、route fee、mode-aware 上限、spot→perp 补足编排、
// 真实执行计划进度与写失败的落地口径全部住在 `@sigla/funds` / perps AccountSummary /
// `@sigla/account`，壳里零重算、零 raw exchange 调用。会话编排（渲染分支 / 重置规则）收在
// `@sigla/funds` 的 `useWithdrawSession`（与 web 同一份），本屏只接读源端口、鉴权门与渲染。
//
// signer = Account 发布的 **Master Wallet**（user-signed EIP-712 资金动作）。提现不是交易写意图：
// 不要 Agent Wallet、不要 Builder Fee、不走 Enable Trading 门（ADR-0108 把充值 / 提现 / 转账排除在
// 交易写意图之外）——只要 master 与 Funds 所需读态就绪，交易授权没做完也能提现。
//
// 提交后进 Withdrawal Flow（ADR-0156 / ADR-0159：Flow 属于账户、活过本屏，按目标链实际入账判到账；
// 所有 route 共用「同一账户至多一条」名额）。签名之后本屏渲染其阶段页（处理中 / 较慢 / 确认中 / 无法确认 /
// 已到账），进行中重进本屏看到的是进度，不是第二张表单。签名中仍由表单 CTA 承载（与充值屏同口径）；
// 拒签 / 提交前失败时 Flow 结束、表单原地给出落地说明，可直接重试。
import { Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import { useAccountContext } from "@sigla/account";
import { walletCapabilitiesOf } from "@sigla/account/shell";
import { useWithdrawSession } from "@sigla/funds";
import { fundsSourcesDemand } from "@sigla/funds/shell";

import { platformRuntime } from "../../../boot/platformRuntime";
import { useAuthGateBranch } from "../../../platform/auth/AuthGate";
import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import { Button, KeyedFadeIn, LoadingPanel } from "../../../ui";
import { LoginGate } from "../../settings/account/setup/LoginGate";
import { FundingCapabilityUnavailableNotice } from "../FundingCapabilityUnavailableNotice";
import { useFundingLeaveGuard } from "../useFundingLeaveGuard";
import { useFundsAccountSources } from "../useFundsAccountSources";
import { HyperEvmWithdrawPanel } from "./HyperEvmWithdrawPanel";
import { UnitWithdrawPanel } from "./UnitWithdrawPanel";
import { WithdrawFlowStatus } from "./WithdrawFlowStatus";
import { WithdrawForm } from "./WithdrawForm";

function Centered({ children }: { children: React.ReactNode }) {
  return <View className="items-center justify-center gap-2 px-6 py-16">{children}</View>;
}

export function WithdrawPanel({
  requestedCoin = null,
}: {
  readonly requestedCoin?: string | null;
}) {
  const { t } = useLingui();
  const router = useRouter();
  const branch = useAuthGateBranch();
  const { masterWallet } = useAccountContext();
  const { canSpendOutsideApp } = walletCapabilitiesOf(masterWallet);

  const masterAddress = masterWallet?.address;
  const screenDemand = useScreenDemand();
  // ADR-0130：读源 demand 叠上屏常驻/失焦信号；HyperEVM 读只给能在 App 外动用资金的钱包（判据在 funds）。
  const sourcesDemand = fundsSourcesDemand(
    "withdraw",
    masterWallet,
    screenDemand,
    platformRuntime.network,
  );
  const sources = useFundsAccountSources(masterAddress, sourcesDemand);
  // Asset / Withdrawal network 两个选项都是 capability 投影（SIGLA-871），本壳不持有资产或 route 清单。
  const session = useWithdrawSession({
    address: masterAddress,
    wallet: masterWallet,
    demand: screenDemand,
    sources,
    requestedCoin,
  });
  const { view, selection, route, asset, withdraw, hyperEvmWithdraw, actions } = session;
  const routes = selection.routes;
  // 读闸 / 签名 / 提交期挡离开；提交回执后等到账可离开（ADR-0147 决策 3）。
  useFundingLeaveGuard(session.pending);

  // 离开本屏：Flow 不受影响（处理中的照常在账户上，重进仍见进度）；进行中的 mutation 不 reset。
  const close = () => {
    actions.dismiss();
    router.back();
  };

  const handleDone = () => {
    actions.done();
    router.back();
  };

  // 经 `AuthGate` 三分支统一判定（SIGLA-824）。`guest` 按 `reason` 再分叉：`unconfigured`
  // （不在账户 provider 树内，只会发生在开发/测试）要出诊断文案——点了也签不了的「登录」CTA 会让排障者
  // 误判是账号问题；`unauthenticated`（确已登出）才出 LoginGate。
  if (branch.kind === "guest") {
    if (branch.reason === "unconfigured") {
      return (
        <Centered>
          <Text className="font-normal text-center text-body text-muted-foreground">
            {t`Sign-in is not configured, so withdrawals are unavailable.`}
          </Text>
        </Centered>
      );
    }
    return <LoginGate message={t`Log in to make a withdrawal.`} />;
  }
  if (branch.kind === "pending") {
    return <LoadingPanel />;
  }
  if (masterWallet === null) {
    return <LoadingPanel label={t`Preparing wallet…`} />;
  }

  // 签名之后：渲染 Flow 阶段页（所有 route 同一套判据，阶段 / 金额 / 链接全由 `useWithdrawalFlow` 派生）；
  // 签名中仍由表单 CTA 承载（会话的 view 已排除 signing）。
  if (view.kind === "flow") {
    return (
      <WithdrawFlowStatus
        flow={view.flow}
        onClose={close}
        onDone={handleDone}
        onWithdrawMore={actions.withdrawMore}
        onEndTracking={actions.endTracking}
      />
    );
  }

  // 请求资产 / route / CCTP 报价未定：不先铺占位表单再跳。
  if (view.kind === "resolving") {
    return <LoadingPanel />;
  }

  // Unit 资产（kind=unit-withdraw）——独立执行族：master 签 `spotSend` 把 wrapped token 转给 Unit
  // protocol address（SIGLA-877，与 web SIGLA-876 同构）。不依赖 perps 账户模式 / USDC 可提上限，
  // 故排在那几道 USDC 专属的读态门之前（顺序由会话 view 判定）——它们读失败不该连带挡住 Unit 提现。
  if (view.kind === "unit") {
    return (
      <KeyedFadeIn contentKey={asset}>
        <UnitWithdrawPanel
          key={view.capability.id}
          capability={view.capability}
          wallet={masterWallet}
          masterAddress={masterWallet.address}
          network={platformRuntime.network.getCurrentNetwork()}
          demand={screenDemand}
          asset={asset}
          assetOptions={selection.assetOptions}
          onAssetChange={actions.changeAsset}
          onDone={close}
        />
      </KeyedFadeIn>
    );
  }

  // fail closed：当前资产没有可执行 route（vendor 未授权 / 报价漂移 / 上游读不到）时不铺表单——
  // 宁可不显示，也不给假可用。与 web `FundingUnavailableNotice` 同口径。
  if (view.kind === "unavailable") {
    return (
      <KeyedFadeIn contentKey={asset}>
        <FundingCapabilityUnavailableNotice
          testID="withdraw-unavailable"
          direction="withdraw"
          assetOptions={selection.assetOptions}
          selected={asset}
          onSelectAsset={actions.changeAsset}
          message={t`Withdrawals are temporarily unavailable, please try again later.`}
        />
      </KeyedFadeIn>
    );
  }

  // HyperEVM route——专属面：读侧复用 Core↔EVM transfer，提交走 `useHyperEvmWithdraw` 进 Withdrawal Flow
  // （不叠 unified/spot→perp 编排——`sendAsset(sourceDex="spot")` 直接从 spot 扣，不适用那套判据）。
  if (view.kind === "hyperevm") {
    return (
      <KeyedFadeIn contentKey={asset}>
        <HyperEvmWithdrawPanel
          key={view.route.id}
          asset={view.route.coreEvmAsset}
          coreBalance={session.hyperEvmBalances.coreBalance}
          coreHypeBalance={session.hyperEvmBalances.coreHypeBalance}
          refreshCoreBalances={session.hyperEvmBalances.refreshCoreBalances}
          accountAddress={masterWallet.address}
          fundingAsset={asset}
          assetOptions={selection.assetOptions}
          onAssetChange={actions.changeAsset}
          route={view.route}
          routes={routes}
          onRouteChange={actions.changeRoute}
          pending={hyperEvmWithdraw.isPending}
          defaultAmount={hyperEvmWithdraw.variables}
          // 核实确认没发出时，提交那次「结果未知」的错误已被结论取代，改由 notSent 说明（会话已让位）。
          error={session.hyperEvmWithdrawError}
          notSent={session.notSent}
          onSubmit={(amount) => hyperEvmWithdraw.mutate(amount)}
        />
      </KeyedFadeIn>
    );
  }

  if (view.kind === "account-error") {
    return (
      <Centered>
        <Text
          testID={
            view.reason === "mode" ? "withdraw-mode-unavailable" : "withdraw-balance-unavailable"
          }
          className="font-normal text-center text-body text-muted-foreground"
        >
          {view.reason === "mode"
            ? t`Your account type could not be loaded, so withdrawals are paused. Try again.`
            : t`Your balances could not be loaded, so withdrawals are paused. Try again.`}
        </Text>
        <View className="mt-2 w-full">
          <Button variant="secondary" size="large" full onPress={view.retry}>
            {t`Retry`}
          </Button>
        </View>
      </Centered>
    );
  }
  // 模式或余额尚未解析：不猜默认模式、不铺一张 max=0 的死表单。合法的零余额会走到下面
  // 的表单并显示 0，与本分支互斥。
  if (view.kind !== "usdc") {
    return <LoadingPanel label={t`Loading your withdrawable balance…`} />;
  }

  return (
    <KeyedFadeIn contentKey={asset}>
      <WithdrawForm
        // 换 route 或换账户 / 托管形态都整块重挂：金额与目的地输入不串到新口径上。
        key={`${route.id}:${masterWallet.address}:${canSpendOutsideApp ? "fixed" : "entry"}`}
        maxUsdc={view.maxUsdc}
        asset={asset}
        assetOptions={selection.assetOptions}
        onAssetChange={actions.changeAsset}
        route={route}
        routes={routes}
        quote={withdraw.quote}
        feeError={withdraw.quoteError}
        defaultAmount={withdraw.variables?.amountUsdc}
        // ADR-0160：用户能在 App 外动用的钱包（外部钱包）固定提到它自己；内嵌钱包必须由用户填写目的地址。
        destination={{
          mode: canSpendOutsideApp ? "connected-wallet" : "custom",
          master: masterWallet.address,
          defaultValue: canSpendOutsideApp ? undefined : withdraw.variables?.destination,
        }}
        submission={{
          pending: withdraw.pending,
          progress: withdraw.progress,
          // 核实确认没发出时，提交那次「结果未知」的错误已被结论取代，改由 notSent 说明（会话已让位）。
          error: session.withdrawError,
          notSent: session.notSent,
        }}
        onRouteChange={actions.changeRoute}
        onSubmit={withdraw.submit}
      />
    </KeyedFadeIn>
  );
}
