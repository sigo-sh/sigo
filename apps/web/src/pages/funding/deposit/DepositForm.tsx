/**
 * DepositForm — 充值表单，按 master 钱包类型分两支（设计稿 PCDepositModal walletType，ADR-0043）。
 *
 * - **非静默签名器**：钱包持有 route token → 资产计价金额井（25% / 50% / Max）+ summary
 *   + 手动签 route action。
 * - **静默签名器**（`signsSilently`）：钱包初始空 → 显收款地址 + QR + 警示，到账后由 `useEmbeddedAutoDeposit`
 *   自动签桥（无金额框）。本组件只渲染自动桥状态，轮询/签名逻辑在 app 注入的 headless hook。
 *
 * 形态按 09-14 稿 `pc/deposit-modal.jsx`（SIGLA-711「只换壳」）：资产卡 → 锁定网络行 → 金额井 →
 * summary → 注记 → CTA。Asset 与 route 两个选择都由宿主按 `@sigla/funds` capability 投影传入
 * （SIGLA-294），本组件不持有资产清单。
 */
import { useState } from "react";
import CopyToClipboard from "react-copy-to-clipboard";
import type { I18n } from "@lingui/core";
import { msg, ph } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import type BigNumber from "bignumber.js";

import type {
  AutoDepositPhase,
  DepositAmountIssue,
  FundingRoute,
  FundingRouteId,
  FundingRouteQuote,
} from "@sigla/funds";
import { depositAmountVerdict } from "@sigla/funds/shell";
import { formatCapacityQuote, withThousands, type Network } from "@sigla/shared-kernel";
import { Button } from "@sigla/uikit/ui/button";
import { Icon } from "@sigla/uikit/ui/icon";
import { useToast } from "@sigla/uikit/ui/sonner";

import copyIcon from "../copy.svg";
import { fundingAmountPresets } from "../fundingAmountInput";
import type { FundingAssetOption } from "../FundingAssets";
import {
  FundingAmountWell,
  FundingAssetPicker,
  FundingCta,
  FundingNetworkRow,
  FundingNote,
  FundingSummary,
} from "../FundingFormBlocks";
import { getFundingNetworkChainLabel, getFundingNetworkTitleChainLabel } from "../FundingNetwork";
import { fundingRouteNetworkLabel, fundingRouteWarning } from "../FundingRouteText";
import { FundingWalletError } from "../FundingWalletError";
import { DepositAddressQr } from "./DepositAddressQr";

// 带插值的 Lingui 文案抽成 module-scope 纯函数（收 i18n 参）：i18n._(msg`…${x}…`) 若内联进组件
// 会被 React Compiler 判为 tagged-template-with-interpolation 而整组件 bail（react-doctor 拦）。
function depositStatusText(i18n: I18n, phase: AutoDepositPhase, asset: string): string | null {
  // 保持既有 ICU placeholder 名，避免动态资产接线让各 locale 的已译文失效。
  const CURRENT_ASSET = asset;
  switch (phase) {
    // loading（余额读中）不出状态行：后台检查对用户无信息量，且出现 / 消失会让弹窗高度跳一下。
    case "need-gas":
      return i18n._(
        msg`${CURRENT_ASSET} received. Send a small amount of ETH to this address for gas, and the deposit will complete automatically.`,
      );
    case "bridging":
      return i18n._(msg`Depositing ${CURRENT_ASSET} into your trading account…`);
    default:
      return null;
  }
}

function depositWarningText(
  i18n: I18n,
  asset: string,
  chainLabel: string,
  minUsdc: string,
  route: FundingRoute,
): string {
  // 保持既有 ICU placeholder 名，避免动态资产接线让各 locale 的已译文失效。
  const CURRENT_ASSET = asset;
  if (route.destinationAsset === "USDC2") {
    return i18n._(
      msg`This address only accepts USDC2 on ${chainLabel}, and requires a small amount of ETH for gas. Minimum deposit is ${minUsdc} ${CURRENT_ASSET}.`,
    );
  }
  return i18n._(
    msg`This address only accepts native ${CURRENT_ASSET} on ${chainLabel} (not ${CURRENT_ASSET}.e or other chains), and requires a small amount of ETH for gas. Minimum deposit is ${minUsdc} ${CURRENT_ASSET}.`,
  );
}

/** 资产卡副行（稿 `fd.caption`）：来源链 → 落点账户。 */
function depositCaption(i18n: I18n, chain: string): string {
  return i18n._(msg({ message: `${ph({ chain })} → Perp account` }));
}

/** 稿注记：`Only USDC on Arbitrum is accepted. Minimum 5 USDC.` + 该 route 自己的警示句。 */
function depositNoteText(
  i18n: I18n,
  asset: string,
  chain: string,
  minUsdc: string | null,
  route: FundingRoute,
): string {
  const accepted = i18n._(
    msg({ message: `Only ${ph({ asset })} on ${ph({ chain })} is accepted.` }),
  );
  const minimum =
    minUsdc === null
      ? null
      : i18n._(msg({ message: `Minimum ${ph({ minUsdc })} ${ph({ asset })}.` }));
  return [accepted, minimum, fundingRouteWarning(i18n, route)].filter(Boolean).join(" ");
}

/** 金额井内红字（稿：Minimum deposit is … / Exceeds wallet balance）；空 / 未知不报。 */
function depositInlineError(
  i18n: I18n,
  issue: DepositAmountIssue | null,
  minUsdc: string | null,
  asset: string,
): string | null {
  if (issue === "below-min" && minUsdc !== null) {
    return i18n._(msg({ message: `Minimum deposit is ${ph({ minUsdc })} ${ph({ asset })}` }));
  }
  if (issue === "exceeds-balance") return i18n._(msg`Exceeds wallet balance`);
  return null;
}

interface BaseProps {
  masterAddress: string | null;
  /** 本 route 的充值报价（最低额 / 费用 / 净额）；null = CCTP 费未就绪。 */
  quote: FundingRouteQuote | null;
  network: Network;
  /** 当前选中资产（宿主按已发布 capability 收敛后传入）。 */
  asset: string;
  assetOptions: readonly FundingAssetOption[];
  onAssetChange: (symbol: string) => void;
  /** 当前资金路由宿主显式传入，后续 route 选择直接替换此 selection。 */
  route: FundingRoute;
  routes?: readonly FundingRoute[];
  onRouteChange?: (routeId: FundingRouteId) => void;
}

interface ExternalProps extends BaseProps {
  walletType: "external";
  /** master 钱包 Arbitrum USDC 链上余额；null = 加载中/未知（不渲染预设）。 */
  walletBalance: BigNumber | null;
  pending: boolean;
  /** 上一次提交的金额（钱包拒签回到表单时预填，直接可重试）。 */
  defaultAmount?: string | undefined;
  error: Error | null;
  onSubmit: (amount: string) => void;
}

interface EmbeddedProps extends BaseProps {
  walletType: "embedded";
  /** 自动桥状态（来自 useEmbeddedAutoDeposit）。 */
  autoPhase: AutoDepositPhase;
  /** 自动桥失败信息。 */
  error: Error | null;
  /** 稿 embedded 分支的 `Done` 钮：关弹窗。 */
  onDone: () => void;
}

type Props = ExternalProps | EmbeddedProps;

export function DepositForm(props: Props) {
  if (props.walletType === "embedded") {
    return <EmbeddedDepositForm {...props} />;
  }
  return <ExternalDepositForm key={props.route.id} {...props} />;
}

/** 资产卡 + 网络行（两支共用；HyperEvmDepositForm 同款复用，见 SIGLA-875）。 */
export function DepositSelectors({
  asset,
  assetOptions,
  onAssetChange,
  route,
  routes,
  onRouteChange,
  caption,
}: Required<
  Pick<BaseProps, "asset" | "assetOptions" | "onAssetChange" | "route" | "routes" | "onRouteChange">
> & { readonly caption?: string }) {
  const { t } = useLingui();
  return (
    <>
      <FundingAssetPicker
        asset={asset}
        assetOptions={assetOptions}
        onAssetChange={onAssetChange}
        {...(caption === undefined ? {} : { caption })}
      />
      <FundingNetworkRow
        label={t`Deposit from network`}
        route={route}
        routes={routes}
        onRouteChange={onRouteChange}
        testId="deposit-network"
      />
    </>
  );
}

function ExternalDepositForm({
  masterAddress,
  quote,
  walletBalance,
  network,
  pending,
  defaultAmount = "",
  error,
  onSubmit,
  asset,
  assetOptions,
  onAssetChange,
  route,
  routes = [route],
  onRouteChange = () => undefined,
}: ExternalProps) {
  const { t, i18n } = useLingui();
  const [amount, setAmount] = useState(defaultAmount);
  const chain = getFundingNetworkTitleChainLabel(network);

  const trimmed = amount.trim();
  const minUsdc = quote ? withThousands(quote.minimum.toFixed()) : null;
  // 钱包余额未到时不可提交（verdict 内判）：否则加载窗口内超余额拦截失效。
  const {
    issue,
    net,
    canSubmit: amountReady,
  } = depositAmountVerdict(trimmed, quote, walletBalance);
  const canSubmit = amountReady && !pending && masterAddress !== null;

  // 仅展示格式化（业务校验在 domain validateDepositAmount）
  // 钱包余额是容量上限：显示多于实际可用会让用户照着敲一笔超额存款吃 reject，故走 FLOOR 的容量门
  const balanceDisplay = walletBalance ? formatCapacityQuote(walletBalance) : null;
  const presets = walletBalance
    ? fundingAmountPresets(walletBalance, route.balance.decimals, t`Max`)
    : null;
  // route fee：CCTP 从 Circle 报价读（null = 未就绪），legacy 免费。
  const feeDisplay =
    quote === null
      ? "…"
      : quote.fee.isZero()
        ? t`Free`
        : `${withThousands(quote.fee.toFixed())} ${asset}`;
  const netDisplay = net === null ? "…" : `${withThousands(net.toFixed())} ${asset}`;

  const ctaLabel = pending
    ? i18n._(msg`Confirming deposit…`)
    : issue === "empty" || issue === "nan"
      ? i18n._(msg`Enter an amount`)
      : issue === "below-min" && minUsdc !== null
        ? i18n._(msg({ message: `Minimum deposit is ${ph({ minUsdc })} ${ph({ asset })}` }))
        : issue === "exceeds-balance"
          ? i18n._(msg`Insufficient wallet balance`)
          : i18n._(msg({ message: `Deposit ${ph({ amount: trimmed })} ${ph({ asset })}` }));

  const handleSubmit = () => {
    if (!canSubmit) return;
    onSubmit(trimmed);
  };

  return (
    <div className="flex flex-col gap-2.5">
      <DepositSelectors
        asset={asset}
        assetOptions={assetOptions}
        onAssetChange={onAssetChange}
        route={route}
        routes={routes}
        onRouteChange={onRouteChange}
        caption={depositCaption(i18n, chain)}
      />

      <FundingAmountWell
        value={amount}
        onChange={setAmount}
        symbol={asset}
        presets={presets}
        available={balanceDisplay}
        error={depositInlineError(i18n, issue, minUsdc, asset)}
        decimals={route.balance.decimals}
        testId="deposit-amount-input"
      />

      <FundingSummary
        rows={[
          { label: t`Network fee`, value: feeDisplay },
          { label: t`Network`, value: fundingRouteNetworkLabel(i18n, route) },
          { label: t`You'll receive`, value: netDisplay, strong: true },
          { label: t`Est. arrival`, value: t`~1 min` },
        ]}
      />

      <FundingNote>{depositNoteText(i18n, asset, chain, minUsdc, route)}</FundingNote>

      {error && <FundingWalletError error={error} isExternalDeposit />}

      <FundingCta
        loading={pending}
        disabled={!canSubmit}
        onClick={handleSubmit}
        data-testid="deposit-submit"
      >
        {ctaLabel}
      </FundingCta>
    </div>
  );
}

function EmbeddedDepositForm({
  masterAddress,
  quote,
  network,
  autoPhase,
  error,
  onDone,
  asset,
  assetOptions,
  onAssetChange,
  route,
  routes = [route],
  onRouteChange = () => undefined,
}: EmbeddedProps) {
  const { t, i18n } = useLingui();
  const { toast } = useToast();
  const chainLabel = getFundingNetworkChainLabel(network);
  const chain = getFundingNetworkTitleChainLabel(network);
  // Trans 的 ICU placeholder 沿用既有 `{symbol}` 名（不动 msgid）
  const symbol = asset;
  const minUsdc = quote ? withThousands(quote.minimum.toFixed()) : null;

  // 自动桥进行态文案（need-funds 不额外提示，地址块即引导）
  const statusText = depositStatusText(i18n, autoPhase, symbol);

  return (
    <div className="flex flex-col gap-2.5" data-testid="deposit-embedded">
      <DepositSelectors
        asset={asset}
        assetOptions={assetOptions}
        onAssetChange={onAssetChange}
        route={route}
        routes={routes}
        onRouteChange={onRouteChange}
        caption={depositCaption(i18n, chain)}
      />

      {/* 收款地址块：master(embedded) Arbitrum 地址 + QR（ADR-0145 Addendum）+ 复制（稿 embedded 分支的地址井） */}
      {masterAddress && (
        <>
          <DepositAddressQr address={masterAddress} />
          <div className="bg-fill-2 rounded-container mt-1 flex flex-col gap-1.5 px-3.5 py-[13px]">
            <span className="text-muted-foreground text-label font-semibold">
              <Trans>
                Your {chain} {symbol} deposit address
              </Trans>
            </span>
            {/* 完整地址折行、可框选核对（防投毒）；复制只落在图标上，点文本不触发 */}
            <div className="flex items-start gap-2.5">
              <span className="text-foreground text-body-lg min-w-0 flex-1 font-mono leading-5 font-semibold break-all">
                {masterAddress}
              </span>
              <CopyToClipboard text={masterAddress} onCopy={() => toast.show(i18n._(msg`Copied`))}>
                <Button
                  type="button"
                  variant="ghost"
                  size="small"
                  iconOnly
                  aria-label={t`Copy address`}
                  title={t`Copy address`}
                  className="text-muted-foreground hover:text-foreground -my-0.5 -mr-1.5"
                  data-testid="deposit-address-copy"
                >
                  <Icon icon={copyIcon} className="size-4" aria-hidden="true" />
                </Button>
              </CopyToClipboard>
            </div>
          </div>
        </>
      )}

      {/* 自动桥进行态文案 */}
      {statusText && (
        <span className="text-muted-foreground text-label" data-testid="deposit-embedded-status">
          {statusText}
        </span>
      )}
      {error && <FundingWalletError error={error} />}

      {/* 警示：只收 Arbitrum 原生 USDC + 需 ETH gas。稿是 muted 注记；内容按 ADR-0043 我方自动桥的真实前提，
          不跟官方「任意币自动到账」那句。 */}
      <p className="text-muted-foreground text-label px-0.5 leading-[18px]">
        <span className="text-foreground font-bold">
          <Trans>Important:</Trans>{" "}
        </span>
        {depositWarningText(i18n, asset, chainLabel, minUsdc ?? "…", route)}
      </p>

      <FundingCta onClick={onDone} data-testid="deposit-embedded-done">
        <Trans>Done</Trans>
      </FundingCta>
    </div>
  );
}
