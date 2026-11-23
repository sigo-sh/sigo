// Bot 设置「执行端」区的电脑列表（SIGLA-2245，规格 §10.1）：`GET /desktop-nodes`；远程关开关 / 移除（只能收紧）。
// token 不进 queryKey，每次请求现从壳的安全存储取（同 `useBotComputer`）；收紧成功或失败后都重拉列表。
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useCurrentNetwork } from "@sigla/runtime-registry";
import type { MarketDataDemand, Network } from "@sigla/shared-kernel";

import {
  BotDesktopNodesError,
  disableDesktopNode,
  enrollDesktopNode,
  fetchDesktopApproval,
  fetchDesktopApproverPairing,
  fetchDesktopNodes,
  pairDesktopApprover,
  removeDesktopNode,
  removeDesktopNodeApprover,
  renameDesktopNode,
  revokeDesktopNodeTrust,
  stopDesktopCommand,
  submitDesktopApproval,
  type DesktopNodeEnrollment,
} from "../../../infrastructure/client/botDesktopNodesApi";
import type {
  ExecutionTargetRuntime,
  OwnerSessionRef,
} from "../../../infrastructure/client/executionTargetRuntime";
import { withOwnerSession } from "../../../infrastructure/client/ownerSession";
import { useExecutionTargetRuntime } from "../../providers/executionTargetRuntimeSlot";
import { ownerKey } from "../ownerKey";

type Session = OwnerSessionRef | null | undefined;

const DESKTOP_NODES_KEY = "bot-desktop-nodes";
const APPROVER_PAIRING_KEY = "bot-desktop-approver-pairing";
/** 结果页轮询间隔：电脑上的人点「添加」通常几秒内。 */
const APPROVER_PAIRING_POLL_MS = 1_500;
const APPROVAL_KEY = "bot-desktop-approval";
/** 手机批准卡轮询间隔：电脑上先点了，手机这边要尽快关掉（§4.2「其余端的提示随即关闭」）。 */
const APPROVAL_POLL_MS = 2_000;

function desktopNodesKey(runtime: ExecutionTargetRuntime, network: Network, session: Session) {
  return [DESKTOP_NODES_KEY, ...ownerKey(runtime, network, session)] as const;
}

function sessionOptions<T>(run: (origin: string, accessToken: string) => Promise<T>) {
  return {
    run,
    error: (kind: "unavailable" | "session_invalid" | "superseded") =>
      new BotDesktopNodesError(kind === "session_invalid" ? "session_invalid" : "unknown"),
    isSessionInvalid: (error: unknown) =>
      error instanceof BotDesktopNodesError && error.failure === "session_invalid",
  };
}

/** 有后台命令在跑时多久重拉一次（卡片与电脑详情的「运行中 → 已结束」靠它跟上，SIGLA-2256）。 */
const RUNNING_COMMANDS_POLL_MS = 10_000;

/**
 * 执行端列表：每台电脑的名字、在线 / 最后在线、开关、信任镜像、后台命令。屏失焦 / 进后台不拉（ADR-0130）；有后台命令在跑时
 * 每 10 s 重拉，到全部结束即停。
 */
export function useBotDesktopNodes(session: Session, demand: MarketDataDemand) {
  const runtime = useExecutionTargetRuntime();
  const network = useCurrentNetwork();
  return useQuery({
    queryKey: desktopNodesKey(runtime, network, session),
    queryFn: () => withOwnerSession(runtime, session, sessionOptions(fetchDesktopNodes)),
    enabled: session != null && demand.data,
    refetchInterval: (query) =>
      query.state.data?.nodes.some((node) =>
        node.commands.some((command) => command.state === "running"),
      ) === true
        ? RUNNING_COMMANDS_POLL_MS
        : false,
  });
}

/** 停一条后台命令（收紧，不二次确认——停是收紧方向；成功或失败后都重拉列表）。 */
export function useStopDesktopCommand(session: Session) {
  const runtime = useExecutionTargetRuntime();
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ nodeId, commandId }: { nodeId: string; commandId: string }) =>
      withOwnerSession(
        runtime,
        session,
        sessionOptions((origin, accessToken) =>
          stopDesktopCommand(origin, accessToken, nodeId, commandId),
        ),
      ),
    onSettled: () =>
      client.invalidateQueries({
        predicate: (query) => String(query.queryKey[0]) === DESKTOP_NODES_KEY,
      }),
  });
}

function useDesktopNodeCommand(
  session: Session,
  command: (origin: string, accessToken: string, nodeId: string) => Promise<void>,
) {
  const runtime = useExecutionTargetRuntime();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (nodeId: string) =>
      withOwnerSession(
        runtime,
        session,
        sessionOptions((origin, accessToken) => command(origin, accessToken, nodeId)),
      ),
    onSettled: () =>
      client.invalidateQueries({
        predicate: (query) => String(query.queryKey[0]) === DESKTOP_NODES_KEY,
      }),
  });
}

/**
 * 接入这台电脑（只在桌面壳里用，规格 §2）：拿接入码，交给调用方转本机执行器认领（`claim` 由壳提供）。认领完重拉列表。
 */
export function useEnrollDesktopNode(
  session: Session,
  claim: (enrollment: DesktopNodeEnrollment) => Promise<void>,
) {
  const runtime = useExecutionTargetRuntime();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (name: string) => {
      const enrollment = await withOwnerSession(
        runtime,
        session,
        sessionOptions((origin, accessToken) => enrollDesktopNode(origin, accessToken, name)),
      );
      await claim(enrollment);
    },
    onSettled: () =>
      client.invalidateQueries({
        predicate: (query) => String(query.queryKey[0]) === DESKTOP_NODES_KEY,
      }),
  });
}

/**
 * 改名（三端都能用，规格 §2）：所有者内唯一，服务端回实际生效的名字（重名自动加序号）。成功或失败后都重拉列表。
 */
export function useRenameDesktopNode(session: Session) {
  const runtime = useExecutionTargetRuntime();
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ nodeId, name }: { nodeId: string; name: string }) =>
      withOwnerSession(
        runtime,
        session,
        sessionOptions((origin, accessToken) =>
          renameDesktopNode(origin, accessToken, nodeId, name),
        ),
      ),
    onSettled: () =>
      client.invalidateQueries({
        predicate: (query) => String(query.queryKey[0]) === DESKTOP_NODES_KEY,
      }),
  });
}

/** 远程关「允许 Bot 使用这台电脑」（二次确认在调用方）。远程打不开，没有对应的 enable。 */
export function useDisableDesktopNode(session: Session) {
  return useDesktopNodeCommand(session, disableDesktopNode);
}

/** 移除这台电脑（二次确认在调用方）。 */
export function useRemoveDesktopNode(session: Session) {
  return useDesktopNodeCommand(session, removeDesktopNode);
}

/** 远程关「信任这台电脑」（二次确认在调用方）。远程只能关，没有对应的开启。 */
export function useRevokeDesktopNodeTrust(session: Session) {
  return useDesktopNodeCommand(session, revokeDesktopNodeTrust);
}

/** 删某台电脑上的某部审批手机（二次确认在调用方）。 */
export function useRemoveDesktopNodeApprover(session: Session) {
  const runtime = useExecutionTargetRuntime();
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ nodeId, approverId }: { nodeId: string; approverId: string }) =>
      withOwnerSession(
        runtime,
        session,
        sessionOptions((origin, accessToken) =>
          removeDesktopNodeApprover(origin, accessToken, nodeId, approverId),
        ),
      ),
    onSettled: () =>
      client.invalidateQueries({
        predicate: (query) => String(query.queryKey[0]) === DESKTOP_NODES_KEY,
      }),
  });
}

/**
 * 扫码钉住第 2 步（只在手机 App 里用，规格 §4.4）：审批公钥与 `mac` 由调用方（原生层）算好，这里只经 DO 转给电脑。
 */
export function usePairDesktopApprover(session: Session) {
  const runtime = useExecutionTargetRuntime();
  return useMutation({
    mutationFn: (input: {
      nodeId: string;
      approverPubKey: string;
      deviceName: string;
      mac: string;
    }) =>
      withOwnerSession(
        runtime,
        session,
        sessionOptions((origin, accessToken) => pairDesktopApprover(origin, accessToken, input)),
      ),
  });
}

/** 结果页：轮询扫码钉住的结论，到终态即停。 */
export function useDesktopApproverPairing(
  session: Session,
  pairing: { readonly nodeId: string; readonly pairingId: string } | null,
) {
  const runtime = useExecutionTargetRuntime();
  const network = useCurrentNetwork();
  return useQuery({
    queryKey: [APPROVER_PAIRING_KEY, ...ownerKey(runtime, network, session), pairing],
    queryFn: () => {
      if (pairing === null) throw new BotDesktopNodesError("unknown");
      return withOwnerSession(
        runtime,
        session,
        sessionOptions((origin, accessToken) =>
          fetchDesktopApproverPairing(origin, accessToken, pairing.nodeId, pairing.pairingId),
        ),
      );
    },
    enabled: session != null && pairing !== null,
    refetchInterval: (query) =>
      query.state.data === undefined || query.state.data === "pending"
        ? APPROVER_PAIRING_POLL_MS
        : false,
  });
}

/**
 * 手机批准卡（只在手机 App 里用，规格 §4.3 / §4.4，SIGLA-2253）：拉这次确认的结构化动作，等待中每 2 s 轮询一次，
 * 别的端先决定了就落定（卡上按钮随即消失）。
 */
export function useDesktopApproval(session: Session, requestId: string | null) {
  const runtime = useExecutionTargetRuntime();
  const network = useCurrentNetwork();
  return useQuery({
    queryKey: [APPROVAL_KEY, ...ownerKey(runtime, network, session), requestId],
    queryFn: () => {
      if (requestId === null) throw new BotDesktopNodesError("unknown");
      return withOwnerSession(
        runtime,
        session,
        sessionOptions((origin, accessToken) =>
          fetchDesktopApproval(origin, accessToken, requestId),
        ),
      );
    },
    enabled: session != null && requestId !== null,
    refetchInterval: (query) =>
      query.state.data === undefined || query.state.data.status === "pending"
        ? APPROVAL_POLL_MS
        : false,
  });
}

/** 手机提交批准 / 拒绝：签名由调用方（原生审批密钥）算好；成功或失败后都重拉批准卡。 */
export function useSubmitDesktopApproval(session: Session) {
  const runtime = useExecutionTargetRuntime();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      requestId: string;
      approverId: string;
      decision: "allow_once" | "deny";
      ts: number;
      signature: string;
    }) =>
      withOwnerSession(
        runtime,
        session,
        sessionOptions((origin, accessToken) => submitDesktopApproval(origin, accessToken, input)),
      ),
    onSettled: () =>
      client.invalidateQueries({
        predicate: (query) => String(query.queryKey[0]) === APPROVAL_KEY,
      }),
  });
}
