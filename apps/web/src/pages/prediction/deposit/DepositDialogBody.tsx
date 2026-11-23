/**
 * DepositDialogBody — 充值弹窗的**内容**：全部数据 hook 都住在这里。
 *
 * 🔴 **这个文件存在的第一理由是「不开窗不发请求」**（ADR-0081 决策 9）：Radix 关窗即卸载
 * `DialogContent` 的子树 ⇒ 只要 hook 在这里面，**没打开弹窗就不会发 `POST /deposit`**
 * （申请充值地址是**有副作用的写请求**）。
 * **反回归线**：若把这些 hook 提到 `ProfileHeader` / `PredictionTicket` 那一层，就变成
 * 「每次进 mine 页 / 每次开详情页都申请一次地址」——一个纯新增的回归。e2e 有一条断言专门钉它。
 *
 * 🔴 **全程零签名**（真钱实测坐实）：连上钱包 → 看到地址 → 打钱 → 到账，用户不签任何名。
 * 落 ADR-0013 **读身份侧**——**不等 `TradingSigner` / Enable Trading**。
 *
 * 🔴 **收款目标恒为 active account 的钱包、绝不是 EOA**——类型 + 运行时双闸在 `fetchDepositAddresses`，
 * 本组件只负责别把错东西传进去。
 *
 * 🔴 **到账判据 = 链上 pUSD 余额变化，不是 `/status`**：`/status` 的 COMPLETED 只说明**桥的腿**走完了，
 * 它的终点是 **USDC.e 不是 pUSD**，包装那步不在它里头 ⇒ 只靠它判定**会在包装步失败时误报成功**。
 */
import { useState, type ReactElement, type ReactNode } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { AlertTriangle } from "lucide-react";

import { useMasterAddress } from "@sigla/account";
import {
  useDepositAddresses,
  useDepositStatus,
  usePredictionAccount,
  usePusdBalance,
  useSupportedAssets,
  type BridgeSelection,
  type BridgeSelectionChange,
} from "@sigla/prediction";
import { reconcileBridgeSelection } from "@sigla/prediction/shell";
import { formatCapacityQuote, formatOfficialQuote } from "@sigla/shared-kernel";
import { Button } from "@sigla/uikit/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@sigla/uikit/ui/empty";
import { Skeleton } from "@sigla/uikit/ui/skeleton";

import { AssetCombobox } from "../AssetCombobox";
import {
  CHAIN_GROUP_SUPPORTED,
  CHAIN_GROUP_SWITCHES,
  chainOptions,
  tokenOptions,
} from "../bridgePickerOptions";
import { DepositAddressPanel } from "./DepositAddressPanel";
import { DepositDetails } from "./DepositDetails";
import { DepositProgressCard } from "./DepositProgressCard";

export function DepositDialogBody(): ReactElement {
  const { t } = useLingui();
  const masterAddress = useMasterAddress();

  // 账户解析：零签名，连上钱包即有。**不周期刷新**——它是慢变量的一次普查；到账检测走下面的
  // `usePusdBalance({ refetch: true })`（单地址、高频、便宜）。
  const { data: accountSet, isLoading: isResolvingAccount } = usePredictionAccount({
    owner: masterAddress,
  });
  const active = accountSet?.active ?? null;

  // 收款地址：**传 wallet VO 不是地址字符串**（类型闸）。地址幂等 ⇒ 关窗重开还是同一个。
  const {
    data: deposit,
    isLoading: isLoadingAddresses,
    isError,
    refetch,
  } = useDepositAddresses({ wallet: active?.wallet });

  const { data: balance } = usePusdBalance({ address: active?.address, refetch: true });

  // 链 / 资产 / 最小额：**实时拉，零硬编码**（文档在这些可枚举事实上系统性落后于实现）。
  const { data: chains } = useSupportedAssets();

  // (币, 链) 的合法性由**领域纯函数**保证——壳只调不写（ADR-0081 决策 5）。
  const [intent, setIntent] = useState<BridgeSelection | null>(null);
  const selection = reconcileBridgeSelection({ chains: chains ?? [], current: intent });
  const select = (change: BridgeSelectionChange): void => {
    setIntent(reconcileBridgeSelection({ chains: chains ?? [], current: selection, change }));
  };

  const selectedChain = chains?.find((c) => c.chainId === selection?.chainId) ?? null;
  // 地址族只在这里定一次：链清单还没到时退 evm（四族里唯一一个「所有 EVM 链共用」的安全默认）。
  // 定两次 = 迟早有一天两处默认漂开，而漂开的表现是**地址与所选链不匹配** —— 钱进虚空。
  const family = selectedChain?.family ?? "evm";

  // 到账检测：**pUSD 余额是唯一判据**，`/status` 只作过程展示。余额由上面注入，本组件**不自建余额轮询**。
  // 基线持久化 ⇒ **关掉弹窗再打开，在途进度还在**（这正是「弹窗可行」那半边论证的实现依据）。
  const { phase, acknowledge } = useDepositStatus({
    bridgeAddress: deposit?.addresses[family],
    account: active?.address,
    pusdBalance: balance,
  });

  if (masterAddress === undefined) {
    return (
      <BodyFrame>
        <Empty className="min-h-[280px]">
          <EmptyHeader>
            <EmptyTitle>
              <Trans>Connect your wallet</Trans>
            </EmptyTitle>
            <EmptyDescription>
              {/* 诚实：连钱包**只是为了算出你的账户地址**，不需要签名——别让用户以为要授权什么。 */}
              <Trans>
                Sigla derives your Polymarket account address from your wallet. No signature
                required.
              </Trans>
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      </BodyFrame>
    );
  }

  if (isResolvingAccount || isLoadingAddresses) {
    return (
      <BodyFrame>
        {/* 骨架占位而不是空白或跳动的布局——内容区锁高度不抖。 */}
        <div className="flex flex-col gap-3" aria-busy="true">
          <Skeleton className="rounded-container h-[46px] w-full" />
          <Skeleton className="rounded-container mx-auto size-[190px]" />
          <Skeleton className="rounded-container h-11 w-full" />
        </div>
      </BodyFrame>
    );
  }

  if (isError || deposit === undefined || active === null) {
    return (
      <BodyFrame>
        <Empty className="min-h-[280px]">
          <EmptyHeader>
            <AlertTriangle className="text-muted-foreground size-5" />
            <EmptyTitle>
              <Trans>Couldn&apos;t get a deposit address</Trans>
            </EmptyTitle>
            <EmptyDescription>
              {/* 🔴 绝不在这里兜底渲一个「大概是这个」的地址——错地址 = 静默丢钱。宁可空着让人重试。 */}
              <Trans>
                Nothing was sent. Retry, and don&apos;t transfer funds until an address appears
                here.
              </Trans>
            </EmptyDescription>
          </EmptyHeader>
          <Button type="button" variant="secondary" size="small" onClick={() => void refetch()}>
            <Trans>Retry</Trans>
          </Button>
        </Empty>
      </BodyFrame>
    );
  }

  return (
    <BodyFrame>
      {/* 余额措辞是 **Polymarket balance** 不是 "Sigla Balance"——Sigla 不托管任何资产。 */}
      <p className="text-muted-foreground text-label m-0 text-center font-medium">
        <Trans>Polymarket balance</Trans>{" "}
        <span className="text-foreground font-mono font-semibold tabular-nums">
          {balance === undefined ? "—" : formatCapacityQuote(balance)} {"pUSD"}
          {/* 币种代码不进翻译目录 */}
        </span>
      </p>

      {/* 进度 / 到账 / 失败——无在途充值时不渲。 */}
      <DepositProgressCard phase={phase} onAcknowledge={acknowledge} />

      <div className="grid grid-cols-2 gap-3">
        <AssetCombobox
          label={<Trans>Tokens</Trans>}
          options={tokenOptions(chains ?? [])}
          value={selection?.symbol ?? ""}
          onChange={(symbol) => select({ kind: "token", symbol })}
          searchPlaceholder={t`Search token`}
          testId="prediction-deposit-token-picker"
        />
        <AssetCombobox
          label={<Trans>Chains</Trans>}
          headerRight={
            selectedChain === null ? undefined : (
              // 最小额显示在标题行右侧（贴稿），值**实时来自 API**——文档在这栏是错的。
              <span className="font-medium">
                <Trans>Min ${formatOfficialQuote(selectedChain.minCheckoutUsd)}</Trans>
              </span>
            )
          }
          options={chainOptions(chains ?? [], selection?.symbol ?? "")}
          groupHeadings={{
            [CHAIN_GROUP_SUPPORTED]: <Trans>Accepts this token</Trans>,
            [CHAIN_GROUP_SWITCHES]: <Trans>Switches the token</Trans>,
          }}
          value={selection?.chainId ?? ""}
          onChange={(chainId) => select({ kind: "chain", chainId })}
          searchPlaceholder={t`Search network`}
          testId="prediction-deposit-chain-picker"
        />
      </div>

      <DepositAddressPanel
        // 🔴 地址随所选链的**地址族**走——所有 EVM 链共用同一个 EVM 地址，
        // 而 Solana / Tron / Bitcoin 各有各的（打错族 = 钱进虚空）。
        address={deposit.addresses[family]}
        chain={selectedChain}
      />

      <DepositDetails account={active} minCheckoutUsd={selectedChain?.minCheckoutUsd ?? null} />
    </BodyFrame>
  );
}

/** 内容区外壳——`min-h` 锁住高度，三个异常态之间切换时布局不抖。 */
function BodyFrame({ children }: { readonly children: ReactNode }): ReactElement {
  return <div className="flex min-h-[420px] flex-col gap-3">{children}</div>;
}
