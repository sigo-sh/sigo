// Deposit 屏——`/deposit` push 路由（ADR-0147 决策 1，SIGLA-887；此前是 `/transfer?mode=` modal
// 里的一档 tab）。可选 `?asset=` 由交易页入口传当前币，capability 不支持则回落 USDC。
// auth 分支见 issue 04。到账状态读 `@sigla/funds` 的 Deposit Flow（ADR-0155，按 HL 账本判到账，
// 与 web 同一判据；SIGLA-933）——本屏只迁判定，阶段页 UI 仍是既有三段文字版。
//
// 版式照设计稿 screen-transfer.jsx 还原（资产卡 → 网络/route 单选组 → 金额卡 →
// 四行 summary → 脚注 → 吸底 CTA）；稿里的 Deposit/Withdraw/Transfer 三 tab 已按 ADR-0147 拆成独立路由。
// 资产 / 网络两个选项都来自 `@sigla/funds` Funding Capability 投影（SIGLA-871），本壳不再持有
// 静态资产清单——当前生产环境（vendor 未授权）恒只发布一枚 USDC 能力，`FundingAssetChoice`
// 因而仍按单资产版式渲染，行为与本票前一致。
import { useState } from "react";
import { Linking, Pressable, Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useLocalSearchParams, useRouter } from "expo-router";

import { useAccountContext } from "@sigla/account";
import {
  useDepositSession,
  type DepositFlowSourceNetwork,
  type FundingRouteId,
} from "@sigla/funds";
import { depositAmountVerdict, fundsSourcesDemand } from "@sigla/funds/shell";
import { formatWireQuote, withThousands } from "@sigla/shared-kernel";

import { platformRuntime } from "../../../boot/platformRuntime";
import { useAuthGateBranch } from "../../../platform/auth/AuthGate";
import { PresentationErrorText } from "../../../platform/errors/PresentationErrorText";
import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import {
  Button,
  FieldError,
  Header,
  KeyedFadeIn,
  LoadingPanel,
  Row,
  Screen,
  Spinner,
} from "../../../ui";
import { LoginGate } from "../../settings/account/setup/LoginGate";
import { FundingAmountField } from "../FundingAmountField";
import { FundingAssetChoice } from "../FundingAssetChoice";
import { FundingCapabilityUnavailableNotice } from "../FundingCapabilityUnavailableNotice";
import { FundingNetworkChoice } from "../FundingNetworkChoice";
import {
  depositAmountIssueText,
  fundingFeeErrorText,
  fundingRouteLabel,
  useFundingWriteErrorSummary,
} from "../fundingRoutePresentation";
import { ReceiveGate } from "../ReceiveGate";
import { TransferPanelShell } from "../TransferPanelShell";
import { useFundingLeaveGuard } from "../useFundingLeaveGuard";
import { useFundsAccountSources } from "../useFundsAccountSources";
import { EmbeddedDepositPanel } from "./EmbeddedDepositPanel";
import { HyperEvmDepositPanel } from "./HyperEvmDepositPanel";
import { UnitDepositPanel } from "./UnitDepositPanel";
import { UsdtSwapDepositPanel } from "./usdt-swap/UsdtSwapDepositPanel";
import { useArrivalBridge } from "./useArrivalBridge";

function Centered({ children }: { children: React.ReactNode }) {
  return <View className="items-center justify-center gap-2 px-6 py-16">{children}</View>;
}

/** 来源网络的用户侧链名（与 EmbeddedDepositPanel 的标题链名同口径）。 */
function depositSourceChainLabel(sourceNetwork: DepositFlowSourceNetwork): string {
  if (sourceNetwork === "hyperevm") return "HyperEVM";
  return platformRuntime.network.getCurrentNetwork() === "mainnet"
    ? "Arbitrum"
    : "Arbitrum Sepolia";
}

export function DepositScreen() {
  const { t } = useLingui();
  const { asset } = useLocalSearchParams<{ asset?: string }>();
  return (
    <Screen surface="plain">
      <Header title={t`Deposit`} />
      {/* 资金入口硬门（SIGLA-1483）：交易页等入口直达本屏，同样过门。 */}
      <ReceiveGate>
        <DepositPanel requestedCoin={asset ?? null} />
      </ReceiveGate>
    </Screen>
  );
}

export function DepositPanel({ requestedCoin = null }: { readonly requestedCoin?: string | null }) {
  const { t, i18n } = useLingui();
  const branch = useAuthGateBranch();
  const router = useRouter();
  const address = branch.kind === "authed" ? branch.address : null;
  const screenDemand = useScreenDemand();
  // 签名方恒为 master 钱包（SIGLA-921，与 WithdrawPanel / web DepositDialogHost 同源）：HL bridge 按发送方入账。
  const { masterWallet } = useAccountContext();
  // HyperEVM route 只服务逐笔签名的钱包（判据与读门都在 funds 的 fundsSourcesDemand）。ADR-0130：
  // demand 必须带上屏常驻/失焦信号（screenDemand），失焦时这几条数据源也要停订阅。
  const sourcesDemand = fundsSourcesDemand(
    "deposit",
    address === null ? null : masterWallet,
    screenDemand,
    platformRuntime.network,
  );
  const sources = useFundsAccountSources(address ?? undefined, sourcesDemand);
  // 会话编排（渲染分支 / 重置规则 / 自动桥阻断门）与 web 同一份。收款地址形态的判据 = 「签名器在本
  // App 里」（signsSilently，ADR-0043 B1）：静默签名钱包走地址 + 到账提示 + 一次确认桥入（SIGLA-1484），
  // 其余走输金额手动签。
  const session = useDepositSession({
    address,
    wallet: masterWallet,
    demand: screenDemand,
    sources,
    requestedCoin,
  });
  const { view, selection, route, asset, deposit, hyperEvmDeposit, actions } = session;
  const depositErrorSummary = useFundingWriteErrorSummary(deposit.error);
  const routes = selection.routes;
  // 静默签名钱包：地址 + 到账提示 + 一次确认桥入（桥 tx 上链即写入 Flow）。阻断门（USDT 兑换 / route
  // 未定 / 上一笔未到账 / 提现在途，ADR-0160 决策 5）归会话，这里只与屏 demand 相与。
  const arrivalBridge = useArrivalBridge({
    wallet: masterWallet,
    route,
    cctpFeeUsdc: session.cctpFeeUsdc,
    enabled: screenDemand.data && session.autoBridgeAllowed,
  });
  // 签名 / 广播期挡离开；tx 上链后 Flow 进入账中，放行（ADR-0147 决策 3）。
  useFundingLeaveGuard(session.pending || arrivalBridge.phase === "bridging");
  const quote = session.quote;
  const minUsdc = quote ? withThousands(quote.minimum.toFixed()) : null;
  const [amount, setAmount] = useState("");
  const trimmed = amount.trim();
  // balance 未就绪时不可提交（verdict 内判，story 9 超余额拦截）；summary 净到账恒显示，非法金额按 0 算。
  const verdict = depositAmountVerdict(trimmed, quote, session.walletBalance);

  // 关闭/完成：结束已到账的 Flow 并清写状态再退出页面（入账中 / 较慢的 Flow 不受影响，重进本屏仍见
  // 进度）。进行中的 mutation 不 reset（会话口径）；自动桥由本屏持有，一并清。
  const close = () => {
    arrivalBridge.reset();
    actions.finish();
    router.back();
  };

  // 来源 tx 回滚（资金未动）：结束 Flow，留在本屏回到表单重试。
  const retryAfterRevert = () => {
    arrivalBridge.reset();
    actions.finish();
  };

  // 换资产 / 换 route 都要清掉上一条执行族的进行态，避免金额与到账检测串到新执行族上。
  const handleAssetChange = (symbol: string) => {
    arrivalBridge.reset();
    setAmount("");
    actions.changeAsset(symbol);
  };

  // 换 route = 换 fee / 最低额 / executor：上一轮的金额与写状态就此作废。
  const handleRouteChange = (nextRouteId: FundingRouteId) => {
    arrivalBridge.reset();
    setAmount("");
    actions.changeRoute(nextRouteId);
  };

  // auth 分支经 `AuthGate` 三分支统一判定（SIGLA-824），`pending` 收编原 loading + 钱包准备中两态。
  // `guest` 按 `reason` 再分叉：`unconfigured`（不在账户 provider 树内，只会发生在开发/测试）要出诊断文案
  // ——点了也签不了的「登录」CTA 会让排障者误判是账号问题；`unauthenticated`（确已登出）才出 LoginGate。
  if (branch.kind === "guest") {
    if (branch.reason === "unconfigured") {
      return (
        <Centered>
          <Text className="font-normal text-center text-body text-muted-foreground">
            {t`Sign-in is not configured, so deposits are unavailable.`}
          </Text>
        </Centered>
      );
    }
    return <LoginGate message={t`Log in to make a deposit.`} />;
  }
  if (branch.kind === "pending") {
    return <LoadingPanel label={t`Preparing wallet…`} />;
  }

  // 提交后：tx 上链即 crediting，超出该 route 常规时长派生 slow（仍在等、之后照常可转到账），账本命中
  // 本次充值的入账条目即 credited；来源 tx 回滚即 reverted（ADR-0158）。signing 仍由表单 CTA 承载
  // （HyperEVM 两签时 CTA 按子步骤显示 1/2、2/2）。
  const flow = view.kind === "flow" ? view.flow : null;
  if (flow?.phase === "crediting") {
    return (
      <Centered>
        <Spinner />
        <Text className="text-body font-semibold text-foreground">{t`Waiting for credit…`}</Text>
        <Text className="font-normal text-center text-label text-muted-foreground">
          {flow.creditEta === "seconds"
            ? t`The transaction is onchain. Your balance will update automatically, usually within a few seconds.`
            : t`The transaction is onchain. Your balance will update automatically after the bridge confirms it, usually in about 1 minute.`}
        </Text>
      </Centered>
    );
  }
  if (flow?.phase === "reverted") {
    const revertedTxLink =
      flow.txHash !== null && flow.sourceTxUrl !== null
        ? { url: flow.sourceTxUrl, label: `${flow.txHash.slice(0, 6)}…${flow.txHash.slice(-4)}` }
        : null;
    return (
      <Centered>
        <Text testID="deposit-flow-reverted" className="text-body font-semibold text-foreground">
          {t`Deposit failed`}
        </Text>
        <Text className="font-normal text-center text-label text-muted-foreground">
          {i18n._(
            msg({
              message: `The transaction reverted on ${ph({ chain: depositSourceChainLabel(flow.sourceNetwork) })}. No funds were moved.`,
            }),
          )}
        </Text>
        {revertedTxLink !== null && (
          <Pressable
            testID="deposit-flow-reverted-tx-link"
            accessibilityRole="link"
            onPress={() => void Linking.openURL(revertedTxLink.url)}
            hitSlop={6}
          >
            <Text className="font-mono text-label text-muted-foreground">{`${revertedTxLink.label} ↗`}</Text>
          </Pressable>
        )}
        <View className="mt-2 w-full gap-2">
          <Button
            testID="deposit-flow-try-again"
            variant="primary"
            size="large"
            full
            onPress={retryAfterRevert}
          >
            {t`Try again`}
          </Button>
          <Button variant="secondary" size="large" full onPress={close}>
            {t`Done`}
          </Button>
        </View>
      </Centered>
    );
  }
  if (flow?.phase === "credited") {
    return (
      <Centered>
        <Text className="text-body font-semibold text-foreground">{t`Deposit credited`}</Text>
        <Text className="font-normal text-center text-label text-muted-foreground">{t`You can trade now.`}</Text>
        <View className="mt-2 w-full">
          <Button variant="primary" size="large" full onPress={close}>
            {t`Done`}
          </Button>
        </View>
      </Centered>
    );
  }
  if (flow?.phase === "slow") {
    return (
      <Centered>
        <Text className="text-body font-semibold text-foreground">{t`Deposit submitted`}</Text>
        <Text className="font-normal text-center text-label text-muted-foreground">
          {flow.creditEta === "seconds"
            ? t`Credit is taking longer than usual. Your balance will update automatically when it arrives.`
            : t`Bridge credit may be delayed. Your balance will update automatically when it arrives.`}
        </Text>
        <View className="mt-2 w-full">
          <Button variant="secondary" size="large" full onPress={close}>
            {t`Got it`}
          </Button>
        </View>
      </Centered>
    );
  }

  if (view.kind === "resolving") {
    return <LoadingPanel />;
  }

  // fail closed：当前资产没有可执行 route（vendor 未授权 / 报价漂移 / 上游读不到）时不铺表单——
  // 宁可不显示，也不给假可用。与 web `FundingUnavailableNotice` 同口径。
  if (view.kind === "unavailable") {
    return (
      <KeyedFadeIn contentKey={asset}>
        <FundingCapabilityUnavailableNotice
          testID="deposit-unavailable"
          direction="deposit"
          assetOptions={selection.assetOptions}
          selected={asset}
          onSelectAsset={handleAssetChange}
          message={t`Deposits are temporarily unavailable, please try again later.`}
        />
      </KeyedFadeIn>
    );
  }

  // Unit 资产（form=address）——不套 USDC 的静默签名钱包自动桥（B1）流程：不读钱包余额、不签
  // route action，只生成一枚 Unit 收款地址（SIGLA-874，ADR-0146）。route 此时是
  // `useFundingCapabilitySelection` 给的占位 USDC route，上面几个 USDC 专属 hook（fee/balance/
  // deposit）虽仍被调用（hook 不能条件调用），但这一支绝不触发它们的 mutate/执行。
  if (view.kind === "unit") {
    return (
      <KeyedFadeIn contentKey={asset}>
        <UnitDepositPanel
          capability={view.capability}
          masterAddress={address}
          asset={asset}
          assetOptions={selection.assetOptions}
          onAssetChange={handleAssetChange}
        />
      </KeyedFadeIn>
    );
  }

  // USDT 兑换充值（form=swap，SIGLA-880）——与 web 同一个 headless 编排 `useUsdtSwapDeposit`：
  // LI.FI 把 USDT 换成钱包 USDC，再以余额实测增量走当前默认 USDC deposit route。route 此时同上是
  // 占位值，本支不碰 USDC 专属 hook 的执行；deposit 腿上链即由 headless 写入 Deposit Flow。
  if (view.kind === "usdt-swap") {
    return (
      <KeyedFadeIn contentKey={asset}>
        <UsdtSwapDepositPanel
          capability={view.capability}
          wallet={masterWallet}
          asset={asset}
          assetOptions={selection.assetOptions}
          onAssetChange={handleAssetChange}
          enabled={screenDemand.data}
        />
      </KeyedFadeIn>
    );
  }

  // HyperEVM route——专属面：读侧复用 Core↔EVM transfer，提交走 `useHyperEvmDeposit` 进 Deposit Flow
  // （ADR-0158，见 HyperEvmDepositPanel 头注）。
  if (view.kind === "hyperevm") {
    return (
      <KeyedFadeIn contentKey={asset}>
        <HyperEvmDepositPanel
          asset={view.route.coreEvmAsset}
          coreBalance={session.hyperEvmBalances.coreBalance}
          coreHypeBalance={session.hyperEvmBalances.coreHypeBalance}
          refreshCoreBalances={session.hyperEvmBalances.refreshCoreBalances}
          fundingAsset={asset}
          assetOptions={selection.assetOptions}
          onAssetChange={handleAssetChange}
          route={view.route}
          routes={routes}
          onRouteChange={handleRouteChange}
          pending={hyperEvmDeposit.isPending}
          error={hyperEvmDeposit.error}
          signingStep={session.signingStep}
          onSubmit={(value) => hyperEvmDeposit.mutate(value)}
        />
      </KeyedFadeIn>
    );
  }

  if (view.kind === "auto-bridge") {
    return (
      <KeyedFadeIn contentKey={asset}>
        <EmbeddedDepositPanel
          address={branch.address}
          asset={asset}
          assetOptions={selection.assetOptions}
          onAssetChange={handleAssetChange}
          route={route}
          routes={routes}
          onRouteChange={handleRouteChange}
          minUsdc={minUsdc}
          phase={arrivalBridge.phase}
          receivedUsdc={arrivalBridge.usdcBalance ?? null}
          error={arrivalBridge.error}
          onBridge={arrivalBridge.bridge}
          feeError={session.feeError}
          onDone={close}
        />
      </KeyedFadeIn>
    );
  }

  const balance = session.walletBalance;
  const issue = verdict.issue;
  const canSubmit = verdict.canSubmit && !deposit.isPending && masterWallet !== null;
  const routeLabel = fundingRouteLabel(i18n, route);

  const ctaLabel = deposit.isPending
    ? t`Submitting…`
    : issue === null
      ? i18n._(msg({ message: `Deposit ${ph({ amount: trimmed })} ${ph({ asset })}` }))
      : i18n._(msg({ message: `Deposit ${ph({ asset })}` }));

  return (
    <KeyedFadeIn contentKey={asset}>
      <TransferPanelShell
        footer={
          <Button
            loading={deposit.isPending}
            testID="deposit-submit"
            variant="primary"
            size="large"
            full
            disabled={!canSubmit}
            onPress={() => deposit.mutate(trimmed)}
          >
            {ctaLabel}
          </Button>
        }
      >
        {/* 资产卡：capability 只发布一枚 USDC 时按既有单资产版式渲染、不可点、无 chevron
            （见文件头偏离说明 ①）。无副标行——ADR-0145 决策 7 去掉「→ Perp account」目的地文案
            （USDC 可入 perp 或 spot，视账户模式而定，写死目的地不成立），网络行已单独展示 Arbitrum。 */}
        <FundingAssetChoice
          testID="deposit-asset"
          direction="deposit"
          assetOptions={selection.assetOptions}
          selected={asset}
          onSelect={handleAssetChange}
        />

        <FundingNetworkChoice
          direction="deposit"
          testID="deposit-network"
          label={t`Deposit from network`}
          routes={routes}
          selectedId={route.id}
          onSelect={handleRouteChange}
        />

        {session.feeError && <FieldError>{fundingFeeErrorText(i18n)}</FieldError>}

        <FundingAmountField
          testID="deposit-amount"
          asset={asset}
          value={amount}
          onChange={setAmount}
          capacity={balance}
          decimals={route.balance.decimals}
          errorText={depositAmountIssueText(i18n, issue, minUsdc ?? "…", asset)}
        />

        {/* 写失败：稳定摘要恒显示（分类见 fundingWriteErrorSummary）；技术原因只在
            Display Verbose Errors 为 ON 且命中闭合 allowlist 时追加（SIGLA-501）。 */}
        {deposit.error && (
          <PresentationErrorText
            testID="deposit-error"
            summary={depositErrorSummary}
            cause={deposit.error}
          />
        )}

        {/* 四行 summary：费用是真实 route fee，不照稿写死 Free——CCTP 路有费用，未就绪印「—」。 */}
        <View className="px-1">
          <Row
            size="sm"
            label={t`Network fee`}
            testID="deposit-fee"
            value={
              quote === null
                ? "—"
                : quote.fee.isZero()
                  ? t`Free`
                  : `${formatWireQuote(quote.fee)} ${asset}`
            }
          />
          <Row size="sm" mono={false} label={t`Network`} value={routeLabel} />
          <Row
            size="sm"
            label={t`You'll receive`}
            testID="deposit-net"
            value={verdict.net === null ? "—" : `${formatWireQuote(verdict.net)} ${asset}`}
          />
          {/* 到账时间口径与「Waiting for credit…」那句同源（bridge 确认后约 1 分钟），
              不是这里新造的协议主张。 */}
          <Row size="sm" mono={false} label={t`Est. arrival`} value={t`~1 min`} />
        </View>

        <Text className="font-normal px-2 text-center text-caption leading-4 text-text-3">
          {i18n._(
            msg({
              message: `${ph({ routeLabel })} uses ${ph({ asset: route.destinationAsset })}. The minimum deposit is ${ph({ minUsdc: minUsdc ?? "…" })} ${ph({ unit: asset })}. Funds are credited after HyperCore balance confirmation.`,
            }),
          )}
        </Text>
      </TransferPanelShell>
    </KeyedFadeIn>
  );
}
