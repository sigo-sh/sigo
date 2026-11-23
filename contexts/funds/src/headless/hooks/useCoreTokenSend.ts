/**
 * useCoreTokenSend —— Core Token Send 的档位收敛 + 门编排。
 *
 * 档位（Perps / Spot）随账户模式收敛：判据取自 `@sigla/account` 已发布的账户模式读取能力，
 * 不在 Funds Movement 内重造。选中档决定这一笔的 wire 形状、精度与可用额度。
 *
 * 一次提交分两拍，因为 Destination Pre-Transfer Check 是转账语义的一部分：
 *   submit() → 读 preTransferCheck → 制裁则拒发；需要确认则停在 awaitingConfirmation；
 *   否则直接签名发送。停下的那档由壳收集用户确认后调 confirm() 续跑，**不重复查一次**。
 *
 * 仅 master wallet 可发（user-signed EIP-712，agent key 无效）。**两网同开**：三笔 testnet 实跑
 * 已留证（SIGLA-418），网络闸随之解除——本能力不再与 Core ↔ HyperEVM Token Transfer 共用那道
 * 只允许 testnet 的闸（后者自己的签名活路径 QA 没做，闸照旧关着）。
 */
import { useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import BigNumber from "bignumber.js";

import { useAccountContext, type AccountAbstractionMode } from "@sigla/account";
import { useCurrentNetwork, usePlatformRuntime } from "@sigla/runtime-registry";
import type { Address } from "@sigla/shared-kernel";

import {
  coreTokenSendLegsFor,
  coreTokenSendMaximum,
  createCoreTokenSendPerpsAsset,
  normalizeCoreTokenSendAmount,
  validateCoreTokenSendAmount,
  type CoreTokenSendAmountIssue,
  type CoreTokenSendAsset,
  type CoreTokenSendLeg,
  type CoreTokenSendSpotAsset,
} from "../../domain/core-token-send/CoreTokenSendAsset";
import {
  validateCoreTokenSendDestination,
  type CoreTokenSendDestinationIssue,
} from "../../domain/core-token-send/coreTokenSendDestination";
import { decideCoreTokenSendGate } from "../../domain/core-token-send/coreTokenSendGate";
import type { RecentCoreTokenSendDestination } from "../../domain/core-token-send/CoreTokenSendHistory";
import { executeCoreTokenSend } from "../../infrastructure/core-token-send/CoreTokenSendExecutor";
import {
  readCoreTokenSendHistory,
  readCoreTokenSendSubAccountAddresses,
} from "../../infrastructure/core-token-send/CoreTokenSendHistoryReader";
import { getHyperUnitConfiguration } from "../../infrastructure/core-token-send/HyperUnitProtocolReader";
import { readDestinationPreTransferCheck } from "../../infrastructure/core-token-send/PreTransferCheckReader";
import { useFundsIo } from "../providers/fundsIo";

/** Perps 腿只有一种资产，且不依赖任何读态——提到模块级，避免每次渲染换身份。 */
const PERPS_ASSET = createCoreTokenSendPerpsAsset();
const ZERO = new BigNumber(0);

export interface UseCoreTokenSendOptions {
  /** Spot 档要发的 token（壳从 Spot 读模型装配）；Perps 档的资产由本 hook 自造。 */
  readonly spotAsset: CoreTokenSendSpotAsset;
  /** 该 token 的 HyperCore spot 总额。 */
  readonly spotTotal: BigNumber;
  /** 官方口径 `spotHold ?? hold`；口径选择在 Spot 读模型侧完成。 */
  readonly spotHold: BigNumber;
  /** Perps 档的可用额度口径：`clearinghouseState.withdrawable`。 */
  readonly perpsWithdrawable: BigNumber;
  /** 账户模式读态；`undefined`（尚未读到）按统一账户处理，只出单档。 */
  readonly accountMode: AccountAbstractionMode | undefined;
  readonly refreshBalances: () => Promise<void>;
}

/**
 * 停在确认档时交给壳渲染的内容。带上**真正会上 wire 的**目的地与金额：确认框的整个存在理由
 * 就是让用户复核地址，把地址挡在下面那层弹窗里等于没确认；金额是量化后的值，避免
 * 「我输了 1.234567、实际发出 1.23456」这种屏幕上从没出现过的数字。费用读接口返回值，不写死。
 */
export interface CoreTokenSendConfirmation {
  readonly destination: string;
  readonly amount: string;
  /** 只在费用已知且非零时有值。 */
  readonly feeUsdc: BigNumber | null;
  readonly isNewDestination: boolean;
}

/** 一次提交的落地结果——壳据此给反馈，不靠读 status 的旧值。 */
export type CoreTokenSendOutcome =
  | { readonly kind: "sent"; readonly amount: string; readonly destination: Address }
  | { readonly kind: "blocked" }
  | { readonly kind: "needsConfirmation"; readonly confirmation: CoreTokenSendConfirmation };

export type CoreTokenSendStatus =
  "idle" | "checking" | "awaitingConfirmation" | "submitting" | "succeeded";

export interface CoreTokenSendVars {
  readonly destination: string;
  readonly amount: string;
}

export interface CoreTokenSendControl {
  readonly status: CoreTokenSendStatus;
  /** 当前账户模式下可选的档位；统一账户只有 `["spot"]`。 */
  readonly legs: readonly CoreTokenSendLeg[];
  /** 选中档——始终落在 `legs` 内（账户模式收窄时自动回落 Spot）。 */
  readonly leg: CoreTokenSendLeg;
  /** 选中档要发的资产：wire 形状、精度与守卫都取它。 */
  readonly asset: CoreTokenSendAsset;
  /** 已量化的可用额度：MAX 显示、MAX 填入与提交校验共用这一个值。 */
  readonly maximum: BigNumber;
  readonly senderAddress: Address | null;
  /** master 钱包就绪即可发——网络闸已随 SIGLA-418 的 testnet QA 解除，两网同开。 */
  readonly isEnabled: boolean;
  /** 只有 agent 授权（无 master）时为真——壳给「只能用主账户发送」而不是让用户白点。 */
  readonly isMasterRequired: boolean;
  readonly isPending: boolean;
  readonly recentDestinations: readonly RecentCoreTokenSendDestination[];
  /**
   * 命中制裁名单的那个目的地（小写归一）。**是地址的属性，不是会话的属性**——存地址而不是布尔，
   * 用户把地址改成别的之后自然就不再被拦，不用关掉弹窗重开。
   */
  readonly sanctionedDestination: string | null;
  readonly confirmation: CoreTokenSendConfirmation | null;
  readonly error: Error | null;
  validateAmount(amount: string): CoreTokenSendAmountIssue | null;
  validateDestination(destination: string): CoreTokenSendDestinationIssue | null;
  selectLeg(leg: CoreTokenSendLeg): void;
  submit(vars: CoreTokenSendVars): Promise<CoreTokenSendOutcome>;
  confirm(): Promise<CoreTokenSendOutcome>;
  cancelConfirmation(): void;
  reset(): void;
}

export function useCoreTokenSend({
  spotAsset,
  spotTotal,
  spotHold,
  perpsWithdrawable,
  accountMode,
  refreshBalances,
}: UseCoreTokenSendOptions): CoreTokenSendControl {
  const platform = usePlatformRuntime();
  const io = useFundsIo();
  const { masterWallet, nextMasterNonce } = useAccountContext();
  const [status, setStatus] = useState<CoreTokenSendStatus>("idle");
  const [sanctionedDestination, setSanctionedDestination] = useState<string | null>(null);
  // 待确认的这一笔连同**它当时要发的那个资产**一起存。存 token 而不是档：换档与换币种
  // （壳换了 `spotAsset`）都会改 wire 形状、精度与可用额度，两者同样必须让这一笔作废。
  const [pending, setPending] = useState<{
    readonly token: string;
    readonly confirmation: CoreTokenSendConfirmation;
  } | null>(null);
  const [selectedLeg, setSelectedLeg] = useState<CoreTokenSendLeg>("spot");
  // 停在确认档时暂存的这一笔；确认后原样续跑，不重新查一次前置检查。
  const parked = useRef<{
    readonly token: string;
    readonly vars: CoreTokenSendVars;
  } | null>(null);

  const legs = coreTokenSendLegsFor(accountMode);
  // 收敛在渲染期完成：模式读到之后档位变少时，选中档直接回落，不靠 effect 追平。
  const leg = legs.includes(selectedLeg) ? selectedLeg : "spot";
  const activeAsset = leg === "perps" ? PERPS_ASSET : spotAsset;
  // 档位回落（账户模式读成统一）、用户主动换档、壳换币种三条同一口径：上一个资产待发的那笔
  // 就此作废。金额是按上一个资产的精度量化的、可用额度也是它的，拿它去发另一个资产就是发错。
  const confirmation =
    pending !== null && pending.token === activeAsset.hyperliquidToken
      ? pending.confirmation
      : null;
  const maximum =
    leg === "perps"
      ? coreTokenSendMaximum(PERPS_ASSET, perpsWithdrawable, ZERO)
      : coreTokenSendMaximum(spotAsset, spotTotal, spotHold);
  const senderAddress = masterWallet?.address ?? null;
  const isEnabled = masterWallet !== null;
  const network = useCurrentNetwork();
  // HL 账本是权威源：失败就 fail closed 为空列表（下面 `?? []` 兜底），不影响发送主路径。
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- infoClient 由 key 内的网络唯一派生（平台 runtime 的 NetworkConfig 是页面生命周期常量）
  const ledgerQuery = useQuery({
    queryKey: ["funds", "core-token-send", "recent-destinations", "ledger", network, senderAddress],
    enabled: senderAddress !== null,
    queryFn: async () => {
      const sender = senderAddress!;
      const infoClient = io.createInfoClient(platform.network);
      const [history, subAccountAddresses] = await Promise.all([
        readCoreTokenSendHistory(infoClient, sender),
        readCoreTokenSendSubAccountAddresses(infoClient, sender),
      ]);
      return { history, subAccountAddresses };
    },
    staleTime: 30_000,
  });
  // Unit `/operations` 是精修排除的 best-effort 读源：testnet 实测 12–15 s 且会超时/失败，
  // 慢/挂不能拖累 HL 账本已经产出的候选——pending 或失败时按「不排除」降级，不是整列表落空。
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- io 是 FundsRuntime 注入的页面常量（同 network），不参与缓存身份
  const unitReferencesQuery = useQuery({
    queryKey: [
      "funds",
      "core-token-send",
      "recent-destinations",
      "unit-references",
      network,
      senderAddress,
    ],
    enabled: senderAddress !== null,
    queryFn: () => {
      const unit = getHyperUnitConfiguration(network);
      return io.readHyperUnitProtocolReferences(unit.apiUrl, senderAddress!);
    },
    retry: false,
    // 这份引用变化很慢（用户新发一次跨链提现才会变），没必要跟账本一样 30s 就重查。
    staleTime: 5 * 60_000,
  });
  const unitConfiguration = getHyperUnitConfiguration(network);
  const unitReferences = unitReferencesQuery.data ?? { addresses: [], nonces: [] };
  const recentDestinations =
    ledgerQuery.data?.history.recentDestinations({
      sender: senderAddress!,
      excludedAddresses: [
        ...unitConfiguration.protocolAddresses,
        ...unitReferences.addresses,
        ...ledgerQuery.data.subAccountAddresses,
      ],
      excludedNonces: unitReferences.nonces,
    }) ?? [];

  const send = async ({
    destination,
    amount,
  }: CoreTokenSendVars): Promise<CoreTokenSendOutcome> => {
    if (!masterWallet) throw new Error("useCoreTokenSend: master wallet not ready");
    setStatus("submitting");
    const result = await executeCoreTokenSend({
      exchange: io.createExchange(platform.network, masterWallet, nextMasterNonce),
      asset: activeAsset,
      sender: masterWallet.address,
      destination,
      amount,
      maximum,
    });
    await refreshBalances();
    return { kind: "sent", ...result };
  };

  const mutation = useMutation<CoreTokenSendOutcome, Error, CoreTokenSendVars>({
    mutationKey: ["funds", "core-token-send", activeAsset.hyperliquidToken],
    mutationFn: async (vars) => {
      if (!masterWallet) throw new Error("useCoreTokenSend: master wallet not ready");
      const normalizedDestination = vars.destination.trim();
      setStatus("checking");
      const check = await readDestinationPreTransferCheck(io.createInfoClient(platform.network), {
        destination: normalizedDestination as Address,
        sender: masterWallet.address,
      });
      const gate = decideCoreTokenSendGate(check);
      if (gate.kind === "blocked") {
        setSanctionedDestination(normalizedDestination.toLowerCase());
        setStatus("idle");
        return { kind: "blocked" };
      }
      if (gate.kind === "confirm") {
        const next = {
          destination: normalizedDestination,
          amount: normalizeCoreTokenSendAmount(activeAsset, vars.amount, maximum),
          feeUsdc: gate.feeUsdc,
          isNewDestination: gate.isNewDestination,
        };
        parked.current = { token: activeAsset.hyperliquidToken, vars };
        setPending({ token: activeAsset.hyperliquidToken, confirmation: next });
        setStatus("awaitingConfirmation");
        return { kind: "needsConfirmation", confirmation: next };
      }
      const outcome = await send(vars);
      setStatus("succeeded");
      return outcome;
    },
    onError: () => setStatus("idle"),
  });

  const confirmMutation = useMutation<CoreTokenSendOutcome, Error, void>({
    mutationKey: ["funds", "core-token-send", "confirm", activeAsset.hyperliquidToken],
    mutationFn: async () => {
      const entry = parked.current;
      // 资产不匹配 = 这笔属于上一个资产，绝不拿它去发当前选中的这个。
      if (entry === null || entry.token !== activeAsset.hyperliquidToken) {
        throw new Error("useCoreTokenSend: nothing awaiting confirmation");
      }
      const outcome = await send(entry.vars);
      parked.current = null;
      setPending(null);
      setStatus("succeeded");
      return outcome;
    },
    onError: () => setStatus("awaitingConfirmation"),
  });

  /** 丢掉「待发的这一笔」；制裁记录不在此列——它是地址的属性，不随一笔提交作废。 */
  const clearPending = (): void => {
    parked.current = null;
    setPending(null);
    setStatus("idle");
  };

  const reset = (): void => {
    clearPending();
    setSanctionedDestination(null);
    mutation.reset();
    confirmMutation.reset();
  };

  return {
    // 停在确认档的那笔被换档作废后，status 跟着回 idle——壳不该看到一个没有内容的等待态。
    status: status === "awaitingConfirmation" && confirmation === null ? "idle" : status,
    legs,
    leg,
    asset: activeAsset,
    maximum,
    senderAddress,
    isEnabled,
    isMasterRequired: masterWallet === null,
    isPending: mutation.isPending || confirmMutation.isPending,
    // HL 账本未就绪/失败 fail closed 为空；Unit 精修未就绪/失败降级为不排除，两者不互相拖累。
    recentDestinations,
    sanctionedDestination,
    confirmation,
    error: mutation.error ?? confirmMutation.error,
    validateAmount: (amount) => validateCoreTokenSendAmount(activeAsset, amount, maximum),
    validateDestination: (destination) =>
      validateCoreTokenSendDestination({ destination, sender: senderAddress, asset: activeAsset }),
    selectLeg: (next) => {
      if (next === leg) return;
      // 换档 = 换资产：可用额度、精度、wire 形状全变，上一档待发的那一笔必须作废。
      // 档位回落（模式读成统一）与换币种走不到这里，故作废由上面按 token 派生的
      // `confirmation` 兜底。
      clearPending();
      mutation.reset();
      confirmMutation.reset();
      setSelectedLeg(next);
    },
    submit: (vars) => mutation.mutateAsync(vars),
    confirm: () => confirmMutation.mutateAsync(),
    cancelConfirmation: clearPending,
    reset,
  };
}
