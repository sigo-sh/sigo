// 「连接」页的读写（SIGLA-2390，ADR-0295 §4）：连接列表 + 按 bot 授予。所有者同 `useBots`。
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useCurrentNetwork } from "@sigla/runtime-registry";
import type { MarketDataDemand, Network } from "@sigla/shared-kernel";

import {
  isGrantUpgrade,
  type GrantLevel,
  type WriteMode,
} from "../../../domain/connections/connection";
import type { ConnectionView } from "../../../domain/connections/connectionProtocol";
import { ConnectorsApiError } from "../../../infrastructure/client/connectorsApi";
import type {
  ConnectorsRuntime,
  OwnerSessionRef,
} from "../../../infrastructure/client/connectorsRuntime";
import { useConnectorsRuntime } from "../../providers/connectorsRuntimeSlot";
import { withConnectorsApi } from "../connectorsSupport";
import { connectionsKey } from "./connectionKeys";

type Session = OwnerSessionRef | null | undefined;

/** 所有者的连接（HL 恒第一）与每个 bot 的授予。屏失焦 / 进后台不拉（ADR-0130）。 */
export function useConnections(session: Session, demand: MarketDataDemand) {
  const runtime = useConnectorsRuntime();
  const network = useCurrentNetwork();
  return useQuery({
    queryKey: connectionsKey(runtime, network, session),
    queryFn: ({ client }) =>
      withConnectorsApi(runtime, client, session, (api) => api.connections()),
    enabled: session != null && demand.data,
  });
}

export interface SetConnectionGrantInput {
  readonly connectionId: string;
  readonly botId: string;
  readonly level: GrantLevel;
  /** 对外写确认方式（ADR-0290 §3）；不给 = 不变。 */
  readonly writeMode?: WriteMode;
}

/**
 * 设某个 bot 对某个连接的授予（ADR-0295 §4）：降级与持平乐观改缓存、失败回滚；升级不乐观——服务端判过才落（以后 scope 不够时
 * 要先补授权），等待期间调用方按 `pendingUpgrade` 显示进行中。回执后用服务端回的连接视图覆盖缓存。
 */
export function useSetConnectionGrant(session: Session) {
  const runtime = useConnectorsRuntime();
  const network = useCurrentNetwork();
  const queryClient = useQueryClient();
  const key = connectionsKey(runtime, network, session);
  const mutation = useMutation({
    // 升 Write 要补授权的（ADR-0290 §4）由壳先看 `writeAuthorized` 走 `useConnectConnector().upgrade`；这里仍撞上（scope 刚被收回）按失败。
    mutationFn: async (input: SetConnectionGrantInput) => {
      const result = await withConnectorsApi(runtime, queryClient, session, (api) =>
        api.setConnectionGrant(input.connectionId, input.botId, {
          level: input.level,
          ...(input.writeMode === undefined ? {} : { writeMode: input.writeMode }),
        }),
      );
      if (result.kind === "needs_authorization") throw new ConnectorsApiError("unknown");
      return result.connection;
    },
    onMutate: async (input) => {
      const previous = queryClient.getQueryData<readonly ConnectionView[]>(key);
      const from = levelIn(previous, input);
      if (from !== undefined && isGrantUpgrade(from, input.level))
        return { previous, optimistic: false };
      await queryClient.cancelQueries({ queryKey: key });
      queryClient.setQueryData<readonly ConnectionView[]>(key, (connections) =>
        connections?.map((connection) =>
          connection.connectionId === input.connectionId
            ? {
                ...connection,
                grants: connection.grants.map((grant) =>
                  grant.botId === input.botId
                    ? {
                        ...grant,
                        level: input.level,
                        ...(input.writeMode === undefined ? {} : { writeMode: input.writeMode }),
                      }
                    : grant,
                ),
              }
            : connection,
        ),
      );
      return { previous, optimistic: true };
    },
    onSuccess: (updated) => {
      queryClient.setQueryData<readonly ConnectionView[]>(key, (connections) =>
        connections?.map((connection) =>
          connection.connectionId === updated.connectionId ? updated : connection,
        ),
      );
    },
    onError: (_error, _input, context) => {
      if (context?.optimistic === true) queryClient.setQueryData(key, context.previous);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: key }),
  });
  const pending = mutation.isPending ? mutation.variables : undefined;
  return {
    setGrant: mutation.mutate,
    /** 正在等服务端落的升级（不乐观）：该行显示进行中、控件停用。 */
    pendingUpgrade:
      pending !== undefined &&
      isUpgradeIn(queryClient.getQueryData<readonly ConnectionView[]>(key), pending)
        ? pending
        : undefined,
    error: mutation.error,
  };
}

function levelIn(
  connections: readonly ConnectionView[] | undefined,
  input: Pick<SetConnectionGrantInput, "connectionId" | "botId">,
): GrantLevel | undefined {
  return connections
    ?.find((connection) => connection.connectionId === input.connectionId)
    ?.grants.find((grant) => grant.botId === input.botId)?.level;
}

function isUpgradeIn(
  connections: readonly ConnectionView[] | undefined,
  input: SetConnectionGrantInput,
): boolean {
  const from = levelIn(connections, input);
  return from !== undefined && isGrantUpgrade(from, input.level);
}

/** 改别名（ADR-0295 §4）：不乐观（要服务端判重名），回执覆盖缓存。重名 → `error.failure === "alias_taken"`。 */
export function useRenameConnection(session: Session) {
  const runtime = useConnectorsRuntime();
  const network = useCurrentNetwork();
  const queryClient = useQueryClient();
  const key = connectionsKey(runtime, network, session);
  return useMutation({
    mutationFn: (input: { readonly connectionId: string; readonly alias: string }) =>
      withConnectorsApi(runtime, queryClient, session, (api) =>
        api.renameConnection(input.connectionId, input.alias),
      ),
    onSuccess: (updated) => {
      queryClient.setQueryData<readonly ConnectionView[]>(key, (connections) =>
        connections?.map((connection) =>
          connection.connectionId === updated.connectionId ? updated : connection,
        ),
      );
    },
  });
}

/**
 * 断开（ADR-0295 §8）：确认框之后调。成功即从缓存里拿掉该连接，并刷新列表与 connector 目录（Add 段 / 上限计数）。
 */
export function useDisconnectConnection(session: Session) {
  const runtime = useConnectorsRuntime();
  const network = useCurrentNetwork();
  const queryClient = useQueryClient();
  const key = connectionsKey(runtime, network, session);
  return useMutation({
    mutationFn: (connectionId: string) =>
      withConnectorsApi(runtime, queryClient, session, (api) =>
        api.disconnectConnection(connectionId),
      ),
    onSuccess: (_result, connectionId) => {
      queryClient.setQueryData<readonly ConnectionView[]>(key, (connections) =>
        connections?.filter((connection) => connection.connectionId !== connectionId),
      );
    },
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: key }),
        queryClient.invalidateQueries({ queryKey: ["bot-connector-catalog"] }),
      ]),
  });
}
