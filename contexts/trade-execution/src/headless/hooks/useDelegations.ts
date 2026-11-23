// 委托授权的读、激活 / 续期与停用（SIGLA-1828 / 1829 / 1830）。所有者 = 当前活跃可签账户的 Sigla 用户会话；token 不进 queryKey，每次请求现从
// 壳的会话存储取（同 `useBotCredentials`）。手机：本机签 + 交回（签名器由壳注入 = 本机金库）；Web / 桌面：只发起，attested 请求经壳注入的
// relay 转成手机待签请求，手机签完自己交回 DO（服务端 `requestAgentGrant` / `manageAgentGrant`）。
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useCurrentNetwork } from "@sigla/runtime-registry";
import type { MarketDataDemand, Network } from "@sigla/shared-kernel";

import {
  activateDelegation,
  revokeDelegation,
  type DelegationApprovalSigner,
} from "../../application/client/activateDelegation";
import {
  approveDelegationOnPhone,
  rejectDelegationOnPhone,
  requestDelegationOnPhone,
  revokeDelegationOnPhone,
  type DelegationPhoneRelay,
} from "../../application/client/delegationOnPhone";
import { currentDelegation } from "../../domain/entities/delegation";
import type { AttestedAgentAuthorization } from "../../domain/value-objects/agentAuthorization";
import {
  abandonDelegation,
  DelegationError,
  fetchDelegations,
  issueDelegation,
  revokeDelegationRequest,
  submitDelegation,
  type SignedAgentApproval,
} from "../../infrastructure/client/delegationApi";
import { withOwnerSession } from "../../infrastructure/client/ownerSession";
import type {
  OwnerSessionRef,
  TradeExecutionRuntime,
} from "../../infrastructure/client/tradeExecutionRuntime";
import { useTradeExecutionRuntime } from "../providers/tradeExecutionRuntimeSlot";

type Session = OwnerSessionRef | null | undefined;

function delegationsKey(runtime: TradeExecutionRuntime, network: Network, session: Session) {
  return [
    "execution-delegations",
    network,
    runtime.executionOrigin(),
    session?.walletAddress,
    session?.userId,
  ] as const;
}

function run<T>(
  runtime: TradeExecutionRuntime,
  session: Session,
  call: (origin: string, accessToken: string) => Promise<T>,
) {
  return withOwnerSession(runtime, session, {
    run: call,
    error: (kind) =>
      new DelegationError(kind === "session_invalid" ? "session_invalid" : "unknown"),
    isSessionInvalid: (error) =>
      error instanceof DelegationError && error.failure === "session_invalid",
  });
}

/**
 * 跟随间隔（SIGLA-1830 Web 卡片实时跟随）：有一份请求等手机签（电脑关掉弹窗后手机仍可能签），或链上待确认（DO 巡检收口后
 * 翻到 active / 结束）时重拉。
 */
const CONFIRMING_POLL_MS = 3_000;

/** 所有者的委托授权视图（不含 key 材料）。屏失焦 / 进后台不拉（ADR-0130）；等手机签 / 链上确认中每 3 s 重拉一次。 */
export function useDelegations(session: Session, demand: MarketDataDemand) {
  const runtime = useTradeExecutionRuntime();
  const network = useCurrentNetwork();
  return useQuery({
    queryKey: delegationsKey(runtime, network, session),
    queryFn: () => run(runtime, session, fetchDelegations),
    enabled: session != null && demand.data,
    refetchInterval: (query) => {
      const view = query.state.data;
      if (view === undefined) return false;
      const waiting =
        view.pendingRequest !== null ||
        currentDelegation(view.delegations, "hl", query.state.dataUpdatedAt).phase === "confirming";
      return waiting ? CONFIRMING_POLL_MS : false;
    },
  });
}

/**
 * 激活 / 续期 HL 委托授权（已有在用委托时服务端签发的是 rotate）：签发（或续签那份 requested）→ 壳的签名器 → 提交。成功 / 失败都重拉视图（venue 不可达时结果未知，
 * 以服务端巡检后的状态为准）。
 */
export function useActivateDelegation(session: Session, sign: DelegationApprovalSigner) {
  const runtime = useTradeExecutionRuntime();
  const network = useCurrentNetwork();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () =>
      run(runtime, session, (origin, accessToken) =>
        activateDelegation(
          {
            issue: () => issueDelegation(origin, accessToken),
            submit: (requestId, signed) => submitDelegation(origin, accessToken, requestId, signed),
          },
          sign,
        ),
      ),
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: delegationsKey(runtime, network, session) }),
  });
}

/**
 * 停用 bot 交易：服务端当场销毁委托 key（生效点）→ 壳的签名器签链上顶替 → 交回；签不成即放弃。成功 / 失败都重拉视图。
 */
export function useRevokeDelegation(session: Session, sign: DelegationApprovalSigner) {
  const runtime = useTradeExecutionRuntime();
  const network = useCurrentNetwork();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () =>
      run(runtime, session, (origin, accessToken) =>
        revokeDelegation(
          {
            revoke: () => revokeDelegationRequest(origin, accessToken),
            submit: (requestId, signed) => submitDelegation(origin, accessToken, requestId, signed),
            abandon: (requestId) => abandonDelegation(origin, accessToken, requestId),
          },
          sign,
        ),
      ),
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: delegationsKey(runtime, network, session) }),
  });
}

/** Web / 桌面：激活 / 续期在手机上签（签发 → relay 送手机 → 等结局）。成功 / 失败都重拉视图。 */
export function useActivateDelegationOnPhone(session: Session, relay: DelegationPhoneRelay) {
  const runtime = useTradeExecutionRuntime();
  const network = useCurrentNetwork();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () =>
      run(runtime, session, (origin, accessToken) =>
        requestDelegationOnPhone(() => issueDelegation(origin, accessToken), relay),
      ),
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: delegationsKey(runtime, network, session) }),
  });
}

/** Web / 桌面：停用（DO 当场销毁 key）→ 链上顶替送手机收口。成功 / 失败都重拉视图。 */
export function useRevokeDelegationOnPhone(session: Session, relay: DelegationPhoneRelay) {
  const runtime = useTradeExecutionRuntime();
  const network = useCurrentNetwork();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () =>
      run(runtime, session, (origin, accessToken) =>
        revokeDelegationOnPhone(() => revokeDelegationRequest(origin, accessToken), relay),
      ),
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: delegationsKey(runtime, network, session) }),
  });
}

/** 手机：待签请求那一侧（壳注入，= 结掉 inbox 里那条请求）。 */
export interface DelegationSignRequestReceipts {
  /** 交回 DO 之前的闸：拿签好的那条签名结掉待签请求；请求已过期 / 已关闭必须抛（DO 就不交）。 */
  readonly approved: (receipt: SignedAgentApproval) => Promise<void>;
  readonly rejected: () => Promise<void>;
}

/**
 * 手机：批准 / 拒绝电脑转来的委托授权请求。批准 = 本机签名器签 → 签名结掉待签请求（闸）→ 交回 DO；拒绝 = 结掉待签请求 + 放弃 DO 的这份
 * 请求（原文不是本账户的 ⇒ attested 为 null，只结掉待签请求）。都重拉视图。
 */
export function useDelegationPhoneDecision(
  session: Session,
  sign: DelegationApprovalSigner,
  receipts: DelegationSignRequestReceipts,
) {
  const runtime = useTradeExecutionRuntime();
  const network = useCurrentNetwork();
  const queryClient = useQueryClient();
  const settle = () =>
    queryClient.invalidateQueries({ queryKey: delegationsKey(runtime, network, session) });
  const endpoints = (origin: string, accessToken: string) => ({
    submit: (requestId: string, signed: SignedAgentApproval) =>
      submitDelegation(origin, accessToken, requestId, signed),
    abandon: (requestId: string) => abandonDelegation(origin, accessToken, requestId),
  });
  const approve = useMutation({
    mutationFn: (attested: AttestedAgentAuthorization) =>
      run(runtime, session, (origin, accessToken) =>
        approveDelegationOnPhone(endpoints(origin, accessToken), sign, attested, receipts.approved),
      ),
    onSettled: settle,
  });
  const reject = useMutation({
    mutationFn: async (attested: AttestedAgentAuthorization | null) => {
      await receipts.rejected();
      if (attested !== null)
        await run(runtime, session, (origin, accessToken) =>
          rejectDelegationOnPhone(endpoints(origin, accessToken), attested),
        );
    },
    onSettled: settle,
  });
  return { approve, reject };
}
