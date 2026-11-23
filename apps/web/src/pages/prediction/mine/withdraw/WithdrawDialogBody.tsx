/**
 * WithdrawDialogBody — 提现弹窗的**内容**：全部数据 hook 与表单状态都住这里。
 *
 * 🔴 **提现地址不在这个组件的任何状态里**（ADR-0082 决策 6）：申请与转账关在 `executeWithdrawal`
 * 的同一个函数作用域内，点 CTA 那一刻才发生。官方明令「不许预生成」，而更强的理由是结构性的——
 * 地址与目的地一一绑定，它在组件状态里活一秒就有「用户改了链、钱按旧地址走」的漂移窗口。
 * ⇒ **用构造消灭这一整类 bug，而不是加守卫去防它。**（与充值**相反**：那边开窗即申请，地址幂等。）
 *
 * 🔴 **一次签名**：钱在用户的账户**合约**里，转出去必须 EOA 签一次 EIP-712 经 relayer 执行。
 * 「充值全程零签名」那条不变量在提现侧不成立。
 *
 * 🔴 **不过 Enable Trading 门**：trading approvals 是给交易所合约的授权，与「从自己钱包转自己的
 * ERC-20」无关——尤其用户可能正是因为不想再交易才来提现的。账户未部署时由会话建立内联处理掉
 * （零签名、Polymarket 出 gas）。
 *
 * 🔴 **出金账户 = active**：多账户提现要跑通 type-1/2/3 三套签名，而 Polymarket 无 testnet、每套只能
 * 拿真钱验（ADR-0066 决策 1 因成本否决的 B 档）。别处的钱由 `OtherAccountsNotice` 明说「也提不出来」。
 *
 * 🔴 **目的地只列 EVM 链**：收款地址是用户手填的、填错不可逆，而只有 EVM 有 EIP-55 可校验、
 * 「Use connected」那道防手滑主闸也只在 EVM 成立。非 EVM **不列、不画灰项**。
 */
import { useState, type ReactElement, type ReactNode } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { AlertTriangle, Wallet } from "lucide-react";

import { useMasterAddress } from "@sigla/account";
import {
  usePredictionAccount,
  usePredictionWithdrawal,
  usePusdBalance,
  useSupportedAssets,
  useWithdrawalQuote,
  type BridgeSelectionChange,
  type BridgeSelectionDraft,
  type WithdrawalBlock,
  type WithdrawalDestination,
} from "@sigla/prediction";
import {
  createPolymarketWalletSession,
  evmBridgeChains,
  reconcileBridgeSelectionDraft,
  sanitizePusdInput,
  withdrawalDraft,
} from "@sigla/prediction/shell";
import { usePlatformRuntime } from "@sigla/runtime-registry";
import { safeBN, withThousands } from "@sigla/shared-kernel";
import { Button } from "@sigla/uikit/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@sigla/uikit/ui/empty";
import { Input } from "@sigla/uikit/ui/input";
import { Skeleton } from "@sigla/uikit/ui/skeleton";

import { usePolygonWalletClient } from "@/account";

import { AssetCombobox } from "../../AssetCombobox";
import {
  CHAIN_GROUP_SUPPORTED,
  CHAIN_GROUP_SWITCHES,
  chainOptions,
  tokenOptions,
} from "../../bridgePickerOptions";
import { useDismissCompletedOnClose } from "./useDismissCompletedOnClose";
import { WithdrawProgressCard } from "./WithdrawProgressCard";
import { WithdrawSummary } from "./WithdrawSummary";

/** 初始态：**两个轴都未选**——钱的去向由用户主动决定，不被默认值替他决定。 */
const NOTHING_SELECTED: BridgeSelectionDraft = { symbol: null, chainId: null };

export function WithdrawDialogBody(): ReactElement {
  const { t } = useLingui();
  const masterAddress = useMasterAddress();
  const { getWalletClient, getAccessToken } = usePolygonWalletClient();

  const { data: accountSet, isLoading: isResolvingAccount } = usePredictionAccount({
    owner: masterAddress,
  });
  const active = accountSet?.active ?? null;

  // 余额：**提现期间要如实下降** ⇒ 开着周期刷新（同充值面的做法，单地址、便宜）。
  const { data: balance, isLoading: isLoadingBalance } = usePusdBalance({
    address: active?.address,
    refetch: true,
  });

  // 目的地资产表——实时拉、零硬编码，再过 EVM 筛子（领域纯函数，壳不手写 `family === "evm"`）。
  const { data: allChains } = useSupportedAssets();
  const chains = evmBridgeChains(allChains ?? []);

  const [recipientText, setRecipientText] = useState("");
  const [amountText, setAmountText] = useState("");
  const [selection, setSelection] = useState<BridgeSelectionDraft>(NOTHING_SELECTED);
  const amount = safeBN(amountText === "" || amountText === "." ? 0 : amountText);

  // (币, 链) 的合法性由**领域纯函数**保证——壳只调不写（同充值侧）。
  const select = (change: BridgeSelectionChange): void => {
    setSelection(reconcileBridgeSelectionDraft({ chains, current: selection, change }));
  };

  const selectedChain = chains.find((c) => c.chainId === selection.chainId) ?? null;
  const selectedAsset =
    selection.symbol === null
      ? undefined
      : selectedChain?.assets.find((a) => a.symbol === selection.symbol);

  // 「能不能提交 / 按钮说什么」的**唯一判据**在领域纯函数里——两处各判一次就会漂成
  // 「一个可点的按钮配一句『请填地址』」。
  const draft = withdrawalDraft({
    recipient: recipientText,
    amount,
    balance,
    account: active?.address,
    selection,
  });

  const destination: WithdrawalDestination | null =
    draft.recipient !== null && selectedAsset !== undefined
      ? {
          chainId: selectedAsset.chainId,
          tokenAddress: selectedAsset.tokenAddress,
          recipient: draft.recipient,
        }
      : null;

  // 🔴 报价**纯展示**：四项齐了才打、debounce、**失败绝不阻断 CTA**（决策 8）。
  const quote = useWithdrawalQuote({
    amountPusd: amountText,
    destination,
    toTokenDecimals: selectedAsset?.decimals,
  });

  const { api } = usePlatformRuntime();
  const withdrawal = usePredictionWithdrawal({
    account: active,
    // 与 Enable Trading **同一个** seam（全仓唯一一个「可写钱包会话」注入点）。
    createSession: () => {
      if (active === null) throw new Error("Withdrawals require a resolved Polymarket account.");
      return createPolymarketWalletSession(api, getWalletClient, active.address, getAccessToken);
    },
  });

  // 关窗即清 `completed`（一次性确认，不跨会话留存；在途/失败不清）——见该 hook 的头注。
  useDismissCompletedOnClose({ phase: withdrawal.phase, dismiss: withdrawal.dismiss });

  if (masterAddress === undefined) {
    return (
      <BodyFrame>
        <Empty className="min-h-[280px]">
          <EmptyHeader>
            <EmptyTitle>
              <Trans>Connect your wallet</Trans>
            </EmptyTitle>
            <EmptyDescription>
              <Trans>Connect the wallet that owns your Polymarket account to withdraw.</Trans>
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      </BodyFrame>
    );
  }

  if (isResolvingAccount || (active !== null && isLoadingBalance)) {
    return (
      <BodyFrame>
        {/* 骨架而不是空白或跳动的布局——内容区锁高度不抖。 */}
        <div className="flex flex-col gap-3" aria-busy="true">
          <Skeleton className="rounded-container h-[46px] w-full" />
          <Skeleton className="rounded-container h-[46px] w-full" />
          <Skeleton className="rounded-container h-[50px] w-full" />
        </div>
      </BodyFrame>
    );
  }

  // 🔴 **只有「钱还在动 / 刚出错」才压过表单**：signing/submitting/bridging（在途）与 failed
  // （尤其桥失败、钱已出账）时，屏幕只该说这一件事——此刻放出「再提一笔」是危险的。
  // 但 `completed` **不是**「在动」：钱已走完，用户重开正是想再提一笔。把 completed 也算进
  // 「压过表单」正是「Withdrawal sent 关不掉、表单再也回不来」那个 bug 的本体（记录持久化在
  // localStorage，连刷新都活着，唯一出路是那颗易漏的 Dismiss）。⇒ completed 降级为**表单上方
  // 一条可 dismiss 的成功横幅**，表单照常可用；再发起一笔会 `store.start` 覆盖旧记录、横幅随即
  // 让位给新进度，无需先手动 Dismiss。
  if (withdrawal.phase !== "idle" && withdrawal.phase !== "completed") {
    // 状态区**不吃表单的 320 min-h**（否则小卡悬浮在一大片空档里）——给个舒适的中等高度居中即可。
    return (
      <div className="flex min-h-[200px] flex-col justify-center py-2">
        <WithdrawProgressCard
          phase={withdrawal.phase}
          record={withdrawal.record}
          error={withdrawal.error}
          onDismiss={withdrawal.dismiss}
        />
      </div>
    );
  }

  // completed 时的成功横幅（其余相位为 null）——住表单/空态的**上方**，不再替换它们。
  const completedBanner =
    withdrawal.phase === "completed" ? (
      <WithdrawProgressCard
        phase="completed"
        record={withdrawal.record}
        error={null}
        onDismiss={withdrawal.dismiss}
      />
    ) : null;

  if (active === null || balance === undefined || balance.isZero()) {
    return (
      <BodyFrame>
        {completedBanner}
        <Empty className="min-h-[280px]">
          <EmptyHeader>
            <AlertTriangle className="text-muted-foreground size-5" />
            <EmptyTitle>
              <Trans>Nothing to withdraw</Trans>
            </EmptyTitle>
            <EmptyDescription>
              {/* 诚实：说清「这里」是哪个账户——别处的钱由 OtherAccountsNotice 交代。 */}
              <Trans>Your Polymarket balance is 0 pUSD.</Trans>
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      </BodyFrame>
    );
  }

  const submit = (): void => {
    if (!draft.canSubmit || destination === null || selectedAsset === undefined) return;
    void withdrawal.submit({ amountPusd: amount, destination, symbol: selectedAsset.symbol });
  };

  return (
    <BodyFrame>
      {completedBanner}
      {/* —— 收款地址 —— */}
      <FieldRow label={<Trans>Recipient address</Trans>}>
        <div className="bg-fill-2 rounded-container flex h-[46px] items-center gap-2 py-0 pr-2 pl-3">
          <Input
            value={recipientText}
            onChange={(event) => setRecipientText(event.target.value)}
            placeholder="0x..."
            spellCheck={false}
            autoComplete="off"
            data-testid="prediction-withdraw-recipient"
            // 等宽字体让用户能逐字核对——这是提现路径上最容易出错的一步。
            className="text-body h-auto border-0 bg-transparent px-0 font-mono font-semibold shadow-none focus-visible:ring-0 dark:bg-transparent"
          />
          <Button
            type="button"
            variant="secondary"
            size="small"
            leftIcon={<Wallet className="size-[14px]" />}
            className="rounded-container text-label h-8 shrink-0 font-semibold"
            onClick={() => setRecipientText(masterAddress)}
          >
            <Trans>Use connected</Trans>
          </Button>
        </div>
        {draft.block === "recipient-invalid" && (
          // 立刻反馈，**不等到签完名才发现**。
          <p className="text-destructive text-label m-0 font-medium">
            <Trans>That doesn&apos;t look like a valid EVM address.</Trans>
          </p>
        )}
        {draft.isSelfTransfer && (
          // 软警告：不拦（它不是错误），但白花一次签名把钱转给自己几乎肯定不是本意。
          <p className="text-muted-foreground text-label m-0">
            <Trans>
              That&apos;s your own Polymarket account — the funds would come right back.
            </Trans>
          </p>
        )}
      </FieldRow>

      {/* —— 金额 —— */}
      <FieldRow label={<Trans>Amount</Trans>}>
        <div className="bg-fill-2 rounded-container flex h-[46px] items-center gap-2 px-3">
          <Input
            value={amountText}
            onChange={(event) => setAmountText(sanitizePusdInput(event.target.value))}
            placeholder="0.00"
            inputMode="decimal"
            data-testid="prediction-withdraw-amount"
            className="text-title h-auto border-0 bg-transparent px-0 font-mono font-bold shadow-none focus-visible:ring-0 dark:bg-transparent"
          />
          {/* 币种代码不进翻译目录 */}
          <span className="text-muted-foreground text-body font-bold">{"pUSD"}</span>
          <Button
            type="button"
            variant="secondary"
            size="small"
            className="rounded-control text-label h-7 shrink-0 px-2.5 font-bold"
            // 🔴 **全额**（gasless 无需留 gas）；`toFixed()` 不带位数 = 一位不省，往返不掉精度。
            onClick={() => setAmountText(balance.toFixed())}
          >
            <Trans>Max</Trans>
          </Button>
        </div>
        <p className="text-muted-foreground text-label m-0 text-right">
          {/* 余额措辞按 CONTEXT.md §pUSD：资产面标 pUSD，**禁称 "Sigla Balance"**（Sigla 不托管资产）。 */}
          <Trans>Balance:</Trans>{" "}
          <span className="text-foreground font-mono font-semibold tabular-nums">
            {withThousands(balance.toFixed())} {"pUSD"}
          </span>
        </p>
      </FieldRow>

      {/* —— 收款币 + 收款链 —— */}
      <div className="grid grid-cols-2 gap-3">
        <AssetCombobox
          label={<Trans>Receive token</Trans>}
          options={tokenOptions(chains)}
          value={selection.symbol ?? ""}
          onChange={(symbol) => select({ kind: "token", symbol })}
          searchPlaceholder={t`Search token`}
          placeholder={t`Select`}
          testId="prediction-withdraw-token-picker"
        />
        <AssetCombobox
          label={<Trans>Receive chain</Trans>}
          // 🔴 **不传最小额**：`minCheckoutUsd` 的语义是**充值**下限，印在提现的链档上是给用户
          // 一个我们没有任何凭据的数字（ADR-0082 决策 13）。
          options={chainOptions(chains, selection.symbol, { showMinCheckout: false })}
          groupHeadings={{
            [CHAIN_GROUP_SUPPORTED]: <Trans>Supports this token</Trans>,
            [CHAIN_GROUP_SWITCHES]: <Trans>Switches the token</Trans>,
          }}
          value={selection.chainId ?? ""}
          onChange={(chainId) => select({ kind: "chain", chainId })}
          searchPlaceholder={t`Search network`}
          placeholder={t`Select`}
          testId="prediction-withdraw-chain-picker"
        />
      </div>

      {/* —— 后果：能收到多少 / 费用 / 多久 —— */}
      <WithdrawSummary
        quote={quote.data ?? null}
        isLoading={quote.isFetching}
        isError={quote.isError}
        symbol={selection.symbol}
        amountPusd={amount}
      />

      <Button
        type="button"
        variant="primary"
        size="large"
        className="rounded-container text-title h-[50px] w-full font-bold"
        // 🔴 报价的状态**不进这个条件**——它纯展示，拿它当闸 = 拿供应商故障惩罚用户。
        disabled={!draft.canSubmit || withdrawal.isSubmitting}
        loading={withdrawal.isSubmitting}
        data-testid="prediction-withdraw-submit"
        onClick={submit}
      >
        <CtaLabel block={draft.block} amount={amountText} />
      </Button>
    </BodyFrame>
  );
}

/** CTA 文案阶梯——档位判定在领域纯函数里，这里**只把档位翻译成话**。 */
function CtaLabel({
  block,
  amount,
}: {
  readonly block: WithdrawalBlock | null;
  readonly amount: string;
}): ReactElement {
  switch (block) {
    case "recipient":
      return <Trans>Enter recipient address</Trans>;
    case "recipient-invalid":
      return <Trans>Enter a valid address</Trans>;
    case "amount":
      return <Trans>Enter an amount</Trans>;
    case "balance":
      return <Trans>Insufficient balance</Trans>;
    case "token":
      return <Trans>Select receive token</Trans>;
    case "chain":
      return <Trans>Select receive chain</Trans>;
    case null:
      return <Trans>Withdraw {amount} pUSD</Trans>;
  }
}

function FieldRow({
  label,
  children,
}: {
  readonly label: ReactElement;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <div className="flex flex-col gap-[7px]">
      <span className="text-foreground text-body font-semibold">{label}</span>
      {children}
    </div>
  );
}

/** 内容区外壳——`min-h` 锁住高度，各态之间切换时布局不抖（同充值弹窗）。 */
function BodyFrame({ children }: { readonly children: ReactNode }): ReactElement {
  return <div className="flex min-h-[320px] flex-col gap-4">{children}</div>;
}
