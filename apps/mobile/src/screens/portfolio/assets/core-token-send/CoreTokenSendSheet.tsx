// Send sheet（Core Token Send，SIGLA-1067）——从资产详情 sheet 的 Send 拉起，把该 token 在 HyperCore 上
// 发到另一个 HL 地址。能力面对齐 web `CoreTokenSendDialog`：地址 / 数量校验、Max、Destination
// Pre-Transfer Check（制裁拒发 / 收费或新地址先显式确认 / 两者皆无一步完成）、提交中 / 成功 / 失败反馈。
//
// 边界：本容器只做「装配 + 呈现分叉」。档位收敛、校验、门编排、签名全在 `@sigla/funds` 的
// `useCoreTokenSend`（与 web 同一个 hook），壳零金融派生；表单与确认两屏纯呈现（`CoreTokenSendForm`）。
//
// 与 web 的有意差异：
//   · 币种固定为点进来的那个资产，不放币种下拉——入口是单资产详情 sheet，换币回列表点另一行即可。
//   · Perps / Spot 档只在 USDC 上出现（非统一账户）：Perps 档只能发 USDC，从 HYPE 详情进来切到 Perps 会
//     悄悄把资产换成 USDC，与「发这个 token」的入口语义相悖。
//   · 确认不另起 sheet：同一 sheet 内换成确认视图（确认是同一笔的下一步，不是子选择）。
//   · 失败只给本地化稳定摘要（`fundingWriteErrorSummary`），连 HL 拒绝原文也不透传（票面 AC）。
//
// signer = Account 发布的 **Master Wallet**（user-signed EIP-712，agent key 无效），读源同取 master 地址。
import { useState, type RefObject } from "react";
import { View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import BigNumber from "bignumber.js";

import { useAccountContext, useAccountMode, type AccountAbstractionMode } from "@sigla/account";
import { unconfirmedWriteText } from "@sigla/account/shell";
import {
  useCoreTokenSend,
  type CoreTokenSendOutcome,
  type CoreTokenSendSpotAsset,
} from "@sigla/funds";
import { toCoreTokenSendAsset } from "@sigla/funds/shell";
import { useAccountSummary } from "@sigla/perps";
import { useRefreshAccountBalances } from "@sigla/portfolio";
import { isAmbiguousUserSignedWrite } from "@sigla/shared-kernel";
import {
  useRefreshSpotAccount,
  useSpotBalanceList,
  useSpotMarkets,
  useSpotTokenDirectory,
} from "@sigla/spot";

import { notify } from "../../../../platform/feedback/feedback";
import { useScreenDemand } from "../../../../platform/navigation/screenDemandContext";
import { LoadingPanel, SheetHeader, StatePanel, useSheetBodyAlive } from "../../../../ui";
import {
  fundingWriteErrorText,
  useFundingWriteErrorSummary,
} from "../../../funding/fundingRoutePresentation";
import { CoreTokenSendConfirm, CoreTokenSendForm } from "./CoreTokenSendForm";

const ZERO = new BigNumber(0);

interface CoreTokenSendSheetProps {
  /** HL spot token index：资产身份。余额 / 元数据都按它现读，不吃点开那一刻的快照。 */
  readonly tokenIndex: number;
  readonly coin: string;
  /** 已发出：请持有者关闭 sheet。 */
  readonly onDone: () => void;
}

export function CoreTokenSendSheet({ tokenIndex, coin, onDone }: CoreTokenSendSheetProps) {
  // 在 sheet body 根上判「本次呈现还在不在」：内层分支重挂不能被误当成 sheet 已关。
  const alive = useSheetBodyAlive();
  const { i18n } = useLingui();
  return (
    <View testID="core-token-send-sheet">
      <SheetHeader
        title={i18n._(msg({ message: `Send ${ph({ coin })}` }))}
        titleTestID="core-token-send-title"
      />
      <View className="px-5 pt-2">
        <CoreTokenSendBody tokenIndex={tokenIndex} coin={coin} onDone={onDone} alive={alive} />
      </View>
    </View>
  );
}

function CoreTokenSendBody({
  tokenIndex,
  coin,
  onDone,
  alive,
}: CoreTokenSendSheetProps & { readonly alive: RefObject<boolean> }) {
  const { t } = useLingui();
  const { masterWallet } = useAccountContext();
  const masterAddress = masterWallet?.address;
  const demand = useScreenDemand();
  const spotMarkets = useSpotMarkets(demand);
  const spotTokens = useSpotTokenDirectory(demand);
  const spotBalances = useSpotBalanceList(masterAddress, demand);
  const accountMode = useAccountMode(masterAddress, demand);
  const accountSummary = useAccountSummary(masterAddress, demand);
  const refreshSpotAccount = useRefreshSpotAccount(masterAddress);
  const refreshAccountBalances = useRefreshAccountBalances(masterAddress);
  const asset = toCoreTokenSendAsset(
    spotMarkets.tokens.find((token) => token.index === tokenIndex),
  );

  if (masterWallet === null) {
    return <LoadingPanel testID="core-token-send-loading" label={t`Preparing wallet…`} />;
  }

  if (spotMarkets.isError || spotBalances.isError) {
    return (
      <StatePanel
        testID="core-token-send-balance-unavailable"
        message={t`Your balances could not be loaded. Try again.`}
        onRetry={() => {
          spotMarkets.refetch();
          void refreshSpotAccount();
        }}
      />
    );
  }
  if (!spotMarkets.isReady || spotBalances.isLoading) {
    return <LoadingPanel testID="core-token-send-loading" />;
  }

  if (asset === null) {
    return (
      <StatePanel
        testID="core-token-send-metadata-unavailable"
        message={t`Send metadata is unavailable`}
      />
    );
  }

  // 余额归零后 HL 不再下发该行：保留资产身份、额度按 0（MAX 0、校验 exceeds-balance、提交禁用），
  // 不回落成别的币（同 web）。
  const balance = spotBalances.balances.find((row) => row.token === tokenIndex);

  return (
    <CoreTokenSendFlow
      asset={asset}
      isUsdc={spotTokens.isUsdc(asset.tokenIndex)}
      coin={coin}
      spotTotal={balance?.total ?? ZERO}
      // 官方 Send 口径 `spotHold ?? hold`（同 web `toCoreTokenSendCoinOptions`）。
      spotHold={balance === undefined ? ZERO : (balance.spotHold ?? balance.hold)}
      perpsWithdrawable={accountSummary.data?.withdrawable ?? ZERO}
      accountMode={accountMode.data}
      // 发送已在 HL 落地后才刷新：刷新失败不能把一笔成功的转账报成失败（回读内部 allSettled 吞掉）。
      refreshBalances={refreshAccountBalances}
      onDone={onDone}
      alive={alive}
    />
  );
}

interface CoreTokenSendFlowProps {
  readonly asset: CoreTokenSendSpotAsset;
  /** 该资产是否 USDC（Perps 档只能发 USDC）。 */
  readonly isUsdc: boolean;
  readonly coin: string;
  readonly spotTotal: BigNumber;
  readonly spotHold: BigNumber;
  readonly perpsWithdrawable: BigNumber;
  readonly accountMode: AccountAbstractionMode | undefined;
  readonly refreshBalances: () => Promise<void>;
  readonly onDone: () => void;
  /** sheet body 根上的在场判据（`useSheetBodyAlive`）。 */
  readonly alive: RefObject<boolean>;
}

function CoreTokenSendFlow({
  asset,
  isUsdc,
  coin,
  spotTotal,
  spotHold,
  perpsWithdrawable,
  accountMode,
  refreshBalances,
  onDone,
  alive,
}: CoreTokenSendFlowProps) {
  const { t, i18n } = useLingui();
  const [destination, setDestination] = useState("");
  const [amount, setAmount] = useState("");
  const [acknowledged, setAcknowledged] = useState(false);
  // 结果未确认（超时 / 断线）后锁定本次打开的 sheet，关掉重开才能再提交；跨 `control.reset()` 保留
  // （SIGLA-1398 包 A：重新签名会带新 nonce，等于第二笔真实转账）。
  const [unconfirmed, setUnconfirmed] = useState(false);
  const control = useCoreTokenSend({
    spotAsset: asset,
    spotTotal,
    spotHold,
    perpsWithdrawable,
    accountMode,
    refreshBalances,
  });
  // Perps 档只发 USDC；Spot 档用该资产的币种名。
  const sendCoin = control.leg === "perps" ? control.asset.displayName : coin;
  const controlErrorSummary = useFundingWriteErrorSummary(control.error);
  const errorText = unconfirmed
    ? unconfirmedWriteText(i18n)
    : control.error === null
      ? null
      : controlErrorSummary;

  const runSend = (run: () => Promise<CoreTokenSendOutcome>): void => {
    // pending 防重复：in-flight 期间不再入队第二笔。
    if (control.isPending || unconfirmed) return;
    // 签名期间用户仍可下拉关 sheet：结果挂在 promise 上（组件卸载后 per-call 回调不再触发）；
    // 关过就不再 `onDone`，免得关掉随后重开的那一次，反馈只剩 toast 一条路。
    void run().then(
      (outcome) => {
        if (outcome.kind === "sent") {
          notify(t`Transfer submitted`, "success");
          if (alive.current) onDone();
          return;
        }
        // blocked / needsConfirmation 在 sheet 内有内联呈现；已关时只剩 toast 能说明没发出去（同 web）。
        if (alive.current) return;
        if (outcome.kind === "blocked") {
          notify(t`This address cannot receive transfers.`, "error");
        } else {
          notify(t`Confirm the transfer details to continue`, "warning");
        }
      },
      (error: unknown) => {
        if (isAmbiguousUserSignedWrite(error)) setUnconfirmed(true);
        // sheet 还在：错误由 hook 的 error 内联展示；已关：只剩 toast。
        if (!alive.current) notify(fundingWriteErrorText(i18n, error), "error");
      },
    );
  };

  if (control.confirmation !== null) {
    return (
      <CoreTokenSendConfirm
        confirmation={control.confirmation}
        coin={sendCoin}
        pending={control.isPending}
        locked={unconfirmed}
        errorText={errorText}
        acknowledged={acknowledged}
        onAcknowledgedChange={setAcknowledged}
        onBack={() => {
          // 回表单 = 作废待发的这一笔，连同确认失败留下的错误一起清（否则旧错误挂在表单上）；
          // 能走到确认档说明该地址没被制裁，`reset` 清制裁记录无副作用。
          control.reset();
          setAcknowledged(false);
        }}
        onConfirm={() => runSend(() => control.confirm())}
      />
    );
  }

  return (
    <CoreTokenSendForm
      control={control}
      coin={sendCoin}
      // Perps 档只能发 USDC：只有 USDC 才给档位切换（非统一账户才有两档）。
      showLegs={isUsdc && control.legs.length > 1}
      accountMode={accountMode}
      destination={destination}
      onDestinationChange={setDestination}
      amount={amount}
      onAmountChange={setAmount}
      errorText={errorText}
      locked={unconfirmed}
      onLegChange={(leg) => {
        // 换档 = 换资产：金额与确认勾选都属于上一笔，一起作废（同 web）。
        control.selectLeg(leg);
        setAmount("");
        setAcknowledged(false);
      }}
      onSubmit={() => runSend(() => control.submit({ destination, amount }))}
    />
  );
}
