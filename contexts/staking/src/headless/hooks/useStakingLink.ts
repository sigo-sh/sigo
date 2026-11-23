/**
 * Staking Link 弹窗的 headless controller(ADR-0164)。
 *
 * 一处装配:当前钱包视角的链接状态(`userFees.stakingLink`)、角色对调(trading ⇄ staking,同官方
 * 弹窗)、对端地址输入与守卫、**Sigla 自有的签名前二次确认**、以及两步签名的 mutation。
 * 壳只渲染、只把 `submit()` 的结果落成 toast / 文案。
 *
 * - 二次确认绑定在「角色 + 对端地址」上:改任一项即失效,必须重新确认——确认的是**这一次**链向谁。
 * - master 钱包直签(user-signed),不经 agent、不注入 builder fee,不挂 Enable Trading 门(ADR-0107 D2)。
 *   master 钱包与 nonce 单调源自取 Account Supplier(ADR-0108 A5:写 hook 自取签名能力,壳不转手)。
 * ⚠️ 签名活路径——testnet QA 跑通方可上生产。
 */
import { useState } from "react";
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";

import { useAccountContext } from "@sigla/account";
import { usePlatformRuntime } from "@sigla/runtime-registry";
import {
  demandQueryGates,
  normalizeAddress,
  type Address,
  type MarketDataDemand,
} from "@sigla/shared-kernel";

import {
  oppositeStakingLinkRole,
  stakingLinkStateAfter,
  stakingLinkStep,
  validateStakingLinkPeer,
  type StakingLinkIntent,
  type StakingLinkPeerIssue,
  type StakingLinkRole,
  type StakingLinkState,
  type StakingLinkStep,
} from "../../domain/stakingLink";
import {
  createStakingExchange,
  executeStakingLink,
} from "../../infrastructure/StakingExchangeClient";
import { useStakingRuntime } from "../providers/stakingRuntimeSlot";

/** Staking Link 状态查询的 key 前缀;签名成功后按此失效。 */
export const STAKING_LINK_QUERY_KEY = ["staking", "link"] as const;

/** 当前地址视角的 Staking Link 状态。登出不 enable;写后要立刻看到新状态,故 `staleTime: 0`。 */
export function useStakingLinkState(
  user: Address | undefined,
  demand: MarketDataDemand,
): UseQueryResult<StakingLinkState, Error> {
  const runtime = useStakingRuntime();
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- runtime 与 Provider 同寿；user 才是查询身份
  return useQuery<StakingLinkState>({
    queryKey: [...STAKING_LINK_QUERY_KEY, user],
    queryFn: () => runtime.info.getStakingLink(user as Address),
    ...demandQueryGates(demand, !!user),
    staleTime: 0,
  });
}

export interface UseStakingLinkInput {
  readonly demand: MarketDataDemand;
}

export interface StakingLinkController {
  /** 当前钱包地址(小写);未连接 undefined。 */
  readonly self: Address | undefined;
  readonly state: UseQueryResult<StakingLinkState, Error>;
  /** 签名方角色:左框 = 自己(只读),右框 = 对端(输入)。 */
  readonly role: StakingLinkRole;
  readonly peerRole: StakingLinkRole;
  readonly switchRole: () => void;
  readonly peer: string;
  readonly setPeer: (value: string) => void;
  /** 对端地址挡回原因;空框也算(`required`),壳自行决定空框是否出字。 */
  readonly peerIssue: StakingLinkPeerIssue | undefined;
  /** 二次确认是否已对**当前**角色 + 对端地址给出。 */
  readonly acknowledged: boolean;
  readonly setAcknowledged: (value: boolean) => void;
  readonly canSubmit: boolean;
  readonly isPending: boolean;
  /** 签一步;成功返回完成的是哪一步,HL 拒单 / 拒签原样抛出(壳映射可读原因)。 */
  readonly submit: () => Promise<StakingLinkStep>;
}

export function useStakingLink({ demand }: UseStakingLinkInput): StakingLinkController {
  const { network } = usePlatformRuntime();
  // master 钱包未就绪 = null(表单可见、提交置灰)。
  const { masterWallet: wallet, nextMasterNonce } = useAccountContext();
  const queryClient = useQueryClient();
  const self = wallet === null ? undefined : normalizeAddress(wallet.address);
  const state = useStakingLinkState(self, demand);

  const [role, setRole] = useState<StakingLinkRole>("trading");
  const [peer, setPeer] = useState("");
  // 确认凭据 = 给出确认时的「角色 + 对端」;与当前不一致即视为未确认(派生,不靠 effect 清 state)。
  const [acknowledgedFor, setAcknowledgedFor] = useState<string | undefined>(undefined);

  const peerIssue = validateStakingLinkPeer(peer, self);
  const confirmationKey = `${role}:${peer.trim().toLowerCase()}`;
  const acknowledged = acknowledgedFor === confirmationKey;

  const mutation = useMutation<StakingLinkStep, Error, StakingLinkIntent>({
    mutationKey: ["staking", "link"],
    mutationFn: async (intent) => {
      if (!wallet) throw new Error("useStakingLink: master wallet not ready");
      await executeStakingLink(createStakingExchange(network, wallet, nextMasterNonce), intent);
      return stakingLinkStep(intent.role);
    },
    onSuccess: async (_step, intent) => {
      setPeer("");
      setAcknowledgedFor(undefined);
      if (self === undefined) return;
      // HL 已受理 = 权威确认：直接落签名后的状态。立即回读会被传输层 1s 去重吞成旧值
      // （同页还有别的组件在读同一 `userFees`，SIGLA-1017 实测）。只标过期不重拉，下次打开再回读 HL。
      queryClient.setQueryData(
        [...STAKING_LINK_QUERY_KEY, self],
        stakingLinkStateAfter(intent, self),
      );
      await queryClient
        .invalidateQueries({ queryKey: [...STAKING_LINK_QUERY_KEY], refetchType: "none" })
        .catch(() => undefined);
    },
  });

  const linked = state.data?.kind === "linked";
  const canSubmit =
    wallet !== null &&
    state.isSuccess &&
    !linked &&
    peerIssue === undefined &&
    acknowledged &&
    !mutation.isPending;

  return {
    self,
    state,
    role,
    peerRole: oppositeStakingLinkRole(role),
    switchRole: () => setRole(oppositeStakingLinkRole(role)),
    peer,
    setPeer,
    peerIssue,
    acknowledged,
    setAcknowledged: (value) => setAcknowledgedFor(value ? confirmationKey : undefined),
    canSubmit,
    isPending: mutation.isPending,
    submit: () => {
      if (!canSubmit) return Promise.reject(new Error("useStakingLink: submit is not allowed"));
      return mutation.mutateAsync({ role, peer: peer.trim() as Address });
    },
  };
}
