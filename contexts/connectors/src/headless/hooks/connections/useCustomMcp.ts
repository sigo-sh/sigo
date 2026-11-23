// 所有者自加的远端 MCP（SIGLA-2405，ADR-0293 / ADR-0295 §6）：添加（探测 → 复核 → 保存即冻结）、复核页、改叠加层、刷新出 diff 与重新冻结、
// 降档选保留。两壳共用；渲染（表单 / 逐 tool 复核卡）在各壳。
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";

import { useCurrentNetwork } from "@sigla/runtime-registry";
import type { MarketDataDemand, Network } from "@sigla/shared-kernel";

import type {
  CustomMcpOverlayRequest,
  CustomMcpProbeRequest,
  CustomMcpRefreezeRequest,
  CustomMcpSaveRequest,
} from "../../../domain/connectors/custom-mcp/customMcpProtocol";
import { ConnectorsApiError } from "../../../infrastructure/client/connectorsApi";
import type {
  ConnectorsRuntime,
  OwnerSessionRef,
} from "../../../infrastructure/client/connectorsRuntime";
import { customMcpApi, CustomMcpApiError } from "../../../infrastructure/client/customMcpApi";
import { withOwnerSession } from "../../../infrastructure/client/ownerSession";
import { useConnectorsRuntime } from "../../providers/connectorsRuntimeSlot";
import { connectionsKey } from "./connectionKeys";

type Session = OwnerSessionRef | null | undefined;
type Api = ReturnType<typeof customMcpApi>;

/** 经所有者会话调自加 MCP 端点（失败带服务端的自加 MCP 码）。 */
export async function withCustomMcpApi<T>(
  runtime: ConnectorsRuntime,
  client: QueryClient,
  session: Session,
  run: (api: Api) => Promise<T>,
): Promise<T> {
  try {
    return await withOwnerSession(runtime, session, {
      run: (origin, accessToken) => run(customMcpApi(origin, accessToken)),
      error: (kind) =>
        new CustomMcpApiError(
          kind === "session_invalid" ? "session_invalid" : "unknown",
          null,
          null,
        ),
      isSessionInvalid: (error) =>
        error instanceof ConnectorsApiError && error.failure === "session_invalid",
    });
  } catch (error) {
    if (error instanceof ConnectorsApiError && error.failure === "paused") {
      await client.invalidateQueries({ queryKey: ["bot-access"] });
    }
    throw error;
  }
}

function serversKey(runtime: ConnectorsRuntime, network: Network, session: Session) {
  return [...connectionsKey(runtime, network, session), "custom-mcp"] as const;
}

function serverKey(
  runtime: ConnectorsRuntime,
  network: Network,
  session: Session,
  connectionId: string,
) {
  return [...serversKey(runtime, network, session), connectionId] as const;
}

/** 已用 / 上限与每个自加 server 的状态（Add 段「2 of 10」、降档选保留）。屏失焦 / 进后台不拉。 */
export function useCustomMcpServers(session: Session, demand: MarketDataDemand) {
  const runtime = useConnectorsRuntime();
  const network = useCurrentNetwork();
  return useQuery({
    queryKey: serversKey(runtime, network, session),
    queryFn: ({ client }) =>
      withCustomMcpApi(runtime, client, session, (api) => api.customMcpServers()),
    enabled: session != null && demand.data,
  });
}

/** 复核页：已保存的 server 与逐 tool 的叠加层。 */
export function useCustomMcpServer(
  session: Session,
  connectionId: string,
  demand: MarketDataDemand,
) {
  const runtime = useConnectorsRuntime();
  const network = useCurrentNetwork();
  return useQuery({
    queryKey: serverKey(runtime, network, session, connectionId),
    queryFn: ({ client }) =>
      withCustomMcpApi(runtime, client, session, (api) => api.customMcpServer(connectionId)),
    enabled: session != null && demand.data,
  });
}

/** 添加第一步：探测（`initialize` + `tools/list`），不落库。 */
export function useProbeCustomMcp(session: Session) {
  const runtime = useConnectorsRuntime();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (request: CustomMcpProbeRequest) =>
      withCustomMcpApi(runtime, queryClient, session, (api) => api.probeCustomMcp(request)),
  });
}

/** 保存即冻结：回新连接 id；连接列表与名额一起刷新。 */
export function useSaveCustomMcp(session: Session) {
  const runtime = useConnectorsRuntime();
  const network = useCurrentNetwork();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (request: CustomMcpSaveRequest) =>
      withCustomMcpApi(runtime, queryClient, session, (api) => api.saveCustomMcp(request)),
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: connectionsKey(runtime, network, session) }),
  });
}

/** 改叠加层 / 备注（不重新冻结）：回执覆盖复核页缓存。 */
export function useUpdateCustomMcp(session: Session, connectionId: string) {
  const runtime = useConnectorsRuntime();
  const network = useCurrentNetwork();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (request: CustomMcpOverlayRequest) =>
      withCustomMcpApi(runtime, queryClient, session, (api) =>
        api.updateCustomMcp(connectionId, request),
      ),
    onSuccess: (view) =>
      queryClient.setQueryData(serverKey(runtime, network, session, connectionId), view),
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: connectionsKey(runtime, network, session) }),
  });
}

/** 刷新：重新探测出 diff（不落库）。 */
export function useRefreshCustomMcp(session: Session, connectionId: string) {
  const runtime = useConnectorsRuntime();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () =>
      withCustomMcpApi(runtime, queryClient, session, (api) => api.refreshCustomMcp(connectionId)),
  });
}

/** diff 复核屏：进屏即重新探测一次（不落库，不缓存——每次进来都要看 server 此刻给的）。 */
export function useCustomMcpDiff(session: Session, connectionId: string, demand: MarketDataDemand) {
  const runtime = useConnectorsRuntime();
  const network = useCurrentNetwork();
  return useQuery({
    queryKey: [...serverKey(runtime, network, session, connectionId), "diff"] as const,
    queryFn: ({ client }) =>
      withCustomMcpApi(runtime, client, session, (api) => api.refreshCustomMcp(connectionId)),
    enabled: session != null && demand.data,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  });
}

/** 确认 diff 后重新冻结。 */
export function useRefreezeCustomMcp(session: Session, connectionId: string) {
  const runtime = useConnectorsRuntime();
  const network = useCurrentNetwork();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (request: CustomMcpRefreezeRequest) =>
      withCustomMcpApi(runtime, queryClient, session, (api) =>
        api.refreezeCustomMcp(connectionId, request),
      ),
    onSuccess: (view) =>
      queryClient.setQueryData(serverKey(runtime, network, session, connectionId), view),
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: connectionsKey(runtime, network, session) }),
  });
}

/** 降档后选保留哪几个（ADR-0298 §5）。 */
export function useKeepCustomMcp(session: Session) {
  const runtime = useConnectorsRuntime();
  const network = useCurrentNetwork();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (connectionIds: readonly string[]) =>
      withCustomMcpApi(runtime, queryClient, session, (api) => api.keepCustomMcp(connectionIds)),
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: connectionsKey(runtime, network, session) }),
  });
}
