// EVM ⇄ Core 划转 sheet（SIGLA-1068）——从资产详情 sheet 的「EVM ⇄ Core」拉起，把该 token 在 HyperCore Spot
// 与 HyperEVM 之间划转。能力面对齐 web `CoreEvmTransferDialog`：方向切换、两侧余额、HYPE gas 前置条件、
// 数量校验 + MAX、Spot→EVM 提交前闸（USDC 闸 / ERC-20 到账调用模拟）、签名之后的账户内划转 Flow 阶段页（ADR-0238）。
//
// 边界：本容器只做「装配 + 呈现分叉」。余额 / MAX / 校验 / gas 报价 / 提交编排全在 `@sigla/funds` 的
// `useCoreEvmTransfer`（与 web 同一个 hook），壳零金融派生；表单与回执纯呈现（`CoreEvmTransferForm`）。
//
// 与 web 的有意差异：
//   · 币种固定为点进来的资产，不放币种下拉（同 Send sheet：入口是单资产详情，换币回列表点另一行）。
//   · 两侧余额同屏：web 只印来源侧，票面要求「两侧余额」，mobile 在一张卡里并列 HyperCore Spot / HyperEVM。
//   · 提交后锁住方向与金额：回执金额取提交那一刻的已校验值，不让签名期间的编辑篡改回执。
//   · 签名 / 到账期间关 sheet：Flow 照常在根布局的常驻检测里推进，结论由 toast 告知（web 重开弹窗看）。
//   · 表单首次就绪后钉住：之后读失败 / gas 余额掉线只置灰提交并说明，不卸载表单（web 在 gas 余额掉线时整个
//     弹窗消失，进行中的阶段与回执随之丢失）。
//   · 提交本身抛错（hook 拿不到结果）时内联给安全重试提示（web 无反馈）。
//   · master wallet 未就绪只置灰等待、不报原因：mobile 已登录即有金库 master，只是稍后就绪。
//   · kill switch 关闭的文案不沿用 web「available on testnet…」（两网已同开，那句已不实）。
//   · 沿用 mobile 资金表单惯例：MAX 叫「Max」且无 gas 报价时不出（web 置灰）；提交中按钮印「Transferring…」
//     （web 转圈）；tx 复制为限时「Copied」原位反馈（web toast）；标题用余额行的 coin（与 Send sheet 同）。
//
// signer = Account 发布的 **Master Wallet**（Spot→EVM 是 user-signed `spotSend`，EVM→Spot 是 HyperEVM 交易），
// 读源同取 master 地址。
import { useState, type RefObject } from "react";
import { View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import BigNumber from "bignumber.js";

import { useAccountContext } from "@sigla/account";
import {
  useCoreEvmTransfer,
  type CoreEvmTransferAsset,
  type CoreEvmTransferDirection,
} from "@sigla/funds";
import { useRefreshSpotAccount, useSpotBalanceList, useSpotMarkets } from "@sigla/spot";

import { notify } from "../../../../platform/feedback/feedback";
import { useScreenDemand } from "../../../../platform/navigation/screenDemandContext";
import { LoadingPanel, SheetHeader, StatePanel, useSheetBodyAlive } from "../../../../ui";
import { coreEvmTransferBlockText } from "./coreEvmTransferBlockText";
import { CoreEvmTransferFlowStatus } from "./CoreEvmTransferFlowStatus";
import { CoreEvmTransferForm } from "./CoreEvmTransferForm";
import {
  coreEvmTransferFailedText,
  coreEvmTransferResultMessage,
} from "./coreEvmTransferResultText";
import { useCoreEvmTransferEntry } from "./useCoreEvmTransferEntry";

const ZERO = new BigNumber(0);

interface CoreEvmTransferSheetProps {
  /** HL spot token index：资产身份。余额 / 元数据都按它现读，不吃点开那一刻的快照。 */
  readonly tokenIndex: number;
  readonly coin: string;
  /** 回执页点 Done：请持有者关闭 sheet。 */
  readonly onDone: () => void;
}

export function CoreEvmTransferSheet({ tokenIndex, coin, onDone }: CoreEvmTransferSheetProps) {
  // 在 sheet body 根上判「本次呈现还在不在」：内层分支重挂不能被误当成 sheet 已关。
  const alive = useSheetBodyAlive();
  const { i18n } = useLingui();
  return (
    <View testID="core-evm-transfer-sheet">
      <SheetHeader
        title={i18n._(msg({ message: `EVM Transfer · ${ph({ coin })}` }))}
        titleTestID="core-evm-transfer-title"
      />
      <View className="px-5 pt-2">
        <CoreEvmTransferBody tokenIndex={tokenIndex} coin={coin} onDone={onDone} alive={alive} />
      </View>
    </View>
  );
}

/** 表单一旦开出来就钉住的入口快照：资产身份 + 最近一次就绪的 Core HYPE（gas 前置条件）。 */
interface PinnedEntry {
  readonly asset: CoreEvmTransferAsset;
  readonly coreHypeBalance: BigNumber;
}

function CoreEvmTransferBody({
  tokenIndex,
  coin,
  onDone,
  alive,
}: CoreEvmTransferSheetProps & { readonly alive: RefObject<boolean> }) {
  const { t, i18n } = useLingui();
  const demand = useScreenDemand();
  const masterAddress = useAccountContext().masterWallet?.address;
  const entry = useCoreEvmTransferEntry(tokenIndex);
  const spotMarkets = useSpotMarkets(demand);
  const spotBalances = useSpotBalanceList(masterAddress, demand);
  const refreshSpotAccount = useRefreshSpotAccount(masterAddress);
  // 首次就绪后表单钉住，不再随读态翻转卸载：签名 / 到账确认期间一次读失败（例如到账后刷新失败把账户
  // 读置成 error）或 gas 余额掉线，若把表单换成说明页，就会吞掉进行中的阶段、结果与回执。之后入口闸再
  // 不就绪只置灰提交并说明原因。按「上一次渲染的信息」口径在渲染期更新（只在值真变时 set，不成环）。
  const [pinned, setPinned] = useState<PinnedEntry | null>(null);
  const isFirstReadSettled =
    !spotBalances.isLoading && !spotBalances.isError && !spotMarkets.isError;
  const pinsNow =
    entry.status === "ready" &&
    (pinned === null
      ? isFirstReadSettled
      : pinned.asset.tokenIndex !== entry.asset.tokenIndex ||
        !pinned.coreHypeBalance.isEqualTo(entry.coreHypeBalance));
  if (pinsNow) {
    setPinned({ asset: entry.asset, coreHypeBalance: entry.coreHypeBalance });
  }

  if (pinned === null) {
    // 读失败先给可重试，而不是落进「gas 余额不可用」之类的终态说明（同 Send sheet）。
    if (spotMarkets.isError || spotBalances.isError) {
      return (
        <StatePanel
          testID="core-evm-transfer-balance-unavailable"
          message={t`Your balances could not be loaded. Try again.`}
          onRetry={() => {
            spotMarkets.refetch();
            void refreshSpotAccount();
          }}
        />
      );
    }
    if (entry.status === "blocked") {
      return (
        <StatePanel
          testID="core-evm-transfer-blocked"
          message={coreEvmTransferBlockText(i18n, entry.reason)}
        />
      );
    }
    return (
      <LoadingPanel
        testID="core-evm-transfer-loading"
        label={masterAddress === undefined ? t`Preparing wallet…` : undefined}
      />
    );
  }

  // 余额归零后 HL 不再下发该行：保留资产身份、Core 侧额度按 0（EVM → Spot 照样可划），不回落成别的币。
  const balance = spotBalances.balances.find((row) => row.token === tokenIndex);

  return (
    <CoreEvmTransferFlow
      asset={pinned.asset}
      coin={coin}
      coreBalance={balance?.available ?? ZERO}
      coreHypeBalance={pinned.coreHypeBalance}
      // 到账已由 Flow 判定后才刷新：刷新失败不翻案，故吞掉。
      refreshCoreBalances={async () => {
        await Promise.allSettled([refreshSpotAccount()]);
      }}
      isEntryReady={entry.status === "ready"}
      unavailableReason={
        entry.status === "blocked" ? coreEvmTransferBlockText(i18n, entry.reason) : null
      }
      onDone={onDone}
      alive={alive}
    />
  );
}

interface CoreEvmTransferFlowProps {
  readonly asset: CoreEvmTransferAsset;
  readonly coin: string;
  /** Core spot 侧可用额（`SpotBalance.available`，同 web）。 */
  readonly coreBalance: BigNumber;
  readonly coreHypeBalance: BigNumber;
  readonly refreshCoreBalances: () => Promise<void>;
  readonly isEntryReady: boolean;
  readonly unavailableReason: string | null;
  readonly onDone: () => void;
  /** sheet body 根上的在场判据（`useSheetBodyAlive`）。 */
  readonly alive: RefObject<boolean>;
}

function CoreEvmTransferFlow({
  asset,
  coin,
  coreBalance,
  coreHypeBalance,
  refreshCoreBalances,
  isEntryReady,
  unavailableReason,
  onDone,
  alive,
}: CoreEvmTransferFlowProps) {
  const { i18n } = useLingui();
  const [direction, setDirection] = useState<CoreEvmTransferDirection>("coreToEvm");
  const [amount, setAmount] = useState("");
  const [submitThrew, setSubmitThrew] = useState(false);
  const control = useCoreEvmTransfer({
    asset,
    coreBalance,
    coreHypeBalance,
    refreshCoreBalances,
    initialDirection: direction,
  });

  /** 作废上一笔没发出的原因 / 抛错，按当前方向与金额重新报 gas。 */
  const startOver = (nextDirection: CoreEvmTransferDirection, nextAmount: string): void => {
    setSubmitThrew(false);
    control.reset();
    control.quoteGas(nextDirection, nextAmount);
  };

  const changeDirection = (next: CoreEvmTransferDirection): void => {
    if (control.isPending || next === direction) return;
    setDirection(next);
    setAmount("");
    startOver(next, "");
  };

  const changeAmount = (next: string): void => {
    if (control.isPending) return;
    setAmount(next);
    control.quoteGas(direction, next);
  };

  const transferMore = (): void => {
    control.finish();
    setAmount("");
    startOver(direction, "");
  };

  const submit = (validAmount: BigNumber): void => {
    if (control.isPending) return;
    setSubmitThrew(false);
    // 签名 / 到账期间用户仍可下拉关 sheet：结论挂在 promise 上（Flow 由根布局常驻检测推进）；关过就只剩 toast。
    void control.submit(direction, validAmount.toFixed()).then(
      (result) => {
        if (alive.current) return;
        const message = coreEvmTransferResultMessage(i18n, result);
        if (message !== null) notify(message.message, message.severity);
      },
      () => {
        // 拿不到任何结果（hook 只在成功回调里落 result）：sheet 开着内联说明，关了走 toast。
        if (alive.current) setSubmitThrew(true);
        else notify(coreEvmTransferFailedText(i18n), "error");
      },
    );
  };

  // 签名之后由账户内划转 Flow 接管：重开 sheet 看到的是进度或结论，不是第二张表单。
  if (control.flow !== null && control.flow.phase !== "signing") {
    return (
      <CoreEvmTransferFlowStatus
        flow={control.flow}
        onClose={onDone}
        onDone={() => {
          control.finish();
          onDone();
        }}
        onTransferMore={transferMore}
        onEndTracking={() => control.endTracking()}
      />
    );
  }

  return (
    <CoreEvmTransferForm
      control={control}
      asset={asset}
      coin={coin}
      direction={direction}
      amount={amount}
      onDirectionChange={changeDirection}
      onAmountChange={changeAmount}
      submitThrew={submitThrew}
      unavailableReason={unavailableReason}
      isEntryReady={isEntryReady}
      onSubmit={submit}
    />
  );
}
