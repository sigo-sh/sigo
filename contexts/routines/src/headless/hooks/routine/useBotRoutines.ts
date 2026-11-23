// 某 bot 的 Routine 读写 + 模板实例化（SIGLA-1660）。token 不进 queryKey，每次请求现从 Keychain 取（同 `useBots`）。
// 401 ⇒ 只结束发起这次请求的那条会话（Bot tab 回到「使用当前钱包继续」）；503 ⇒ 重拉 `/me`（Bot tab 换成维护中）。写入回执后整组重拉，不在本地拼列表：
// Routine 由服务端排程（next_fire_at），表单 / 模板 / 别的设备都可能改它。
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";

import { useCurrentNetwork } from "@sigla/runtime-registry";
import type { MarketDataDemand, Network } from "@sigla/shared-kernel";

import {
  createBotRoutineApi,
  type BotRoutineApi,
  type FromTemplateInput,
  type RoutineInput,
} from "../../../infrastructure/client/botRoutineApi";
import { withOwnerSession } from "../../../infrastructure/client/ownerSession";
import type {
  OwnerSessionRef,
  RoutinesRuntime,
} from "../../../infrastructure/client/routinesRuntime";
import {
  BotRoutineError,
  type BotRoutineFailure,
} from "../../../infrastructure/client/routineWire";
import { useRoutinesRuntime } from "../../providers/routinesRuntimeSlot";

type Session = OwnerSessionRef | null | undefined;

function routinesRootKey(runtime: RoutinesRuntime, network: Network, session: Session) {
  return [
    "bot-routines",
    network,
    runtime.botOrigin(),
    session?.walletAddress,
    session?.userId,
  ] as const;
}

function routineListKey(
  runtime: RoutinesRuntime,
  network: Network,
  session: Session,
  botId: string,
) {
  return [...routinesRootKey(runtime, network, session), botId, "list"] as const;
}

async function withApi<T>(
  runtime: RoutinesRuntime,
  client: QueryClient,
  session: Session,
  run: (api: BotRoutineApi) => Promise<T>,
): Promise<T> {
  try {
    return await withOwnerSession(runtime, session, {
      run: (origin, accessToken) => run(createBotRoutineApi(origin, accessToken)),
      error: (kind) =>
        new BotRoutineError(kind === "session_invalid" ? "session_invalid" : "unknown"),
      isSessionInvalid: (error) =>
        error instanceof BotRoutineError && error.failure === "session_invalid",
    });
  } catch (error) {
    if (error instanceof BotRoutineError && error.failure === "paused")
      await client.invalidateQueries({ queryKey: ["bot-access"] });
    throw error;
  }
}

function enabledFor(session: Session, demand: MarketDataDemand): boolean {
  return session != null && demand.data;
}

/** 该 bot 的 Routine（按创建先后）。屏失焦 / 进后台不拉（ADR-0130）。 */
export function useBotRoutines(session: Session, botId: string, demand: MarketDataDemand) {
  const runtime = useRoutinesRuntime();
  const network = useCurrentNetwork();
  return useQuery({
    queryKey: routineListKey(runtime, network, session, botId),
    queryFn: ({ client }) => withApi(runtime, client, session, (api) => api.list(botId)),
    enabled: enabledFor(session, demand),
  });
}

function useRoutineWrite<TInput, TOutput>(
  session: Session,
  write: (api: BotRoutineApi, input: TInput) => Promise<TOutput>,
) {
  const runtime = useRoutinesRuntime();
  const network = useCurrentNetwork();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: TInput) =>
      withApi(runtime, queryClient, session, (api) => write(api, input)),
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: routinesRootKey(runtime, network, session) }),
  });
}

/**
 * 「允许自动下单」的授权写口（SIG-91：授权住执行环境，开与调高只在手机会话）：由壳用交易执行环境的 hook 实现（routines 不依赖 trade-execution，ADR-0327 规则一）。
 * 失败时抛带 `failure` 字段的错（交易执行环境的 `RoutineGrantError` 即此形）；这里把它映射成表单读得懂的原因码（Routine 已存好，只有自动下单没改成）。
 */
export interface RoutineGrantWriter {
  set(routineId: string, budgetUsd: string | null): Promise<void>;
}

function grantFailure(error: unknown): BotRoutineError {
  const failure =
    typeof error === "object" && error !== null && "failure" in error
      ? (error as { readonly failure: unknown }).failure
      : undefined;
  switch (failure) {
    case "phone_required":
      return new BotRoutineError("phone_required");
    case "invalid_budget":
      return new BotRoutineError("validation_error");
    case "session_invalid":
      return new BotRoutineError("session_invalid");
    default:
      return new BotRoutineError("unknown");
  }
}

/**
 * 建 Routine。「允许自动下单」住执行环境（SIG-91）：bot 存好之后再经 `grants` 写执行环境（开只在手机）；webhook 触发器建时不带授权
 *（ADR-0305 §6，建好后在手机上开）。
 */
export function useCreateRoutine(session: Session, botId: string, grants?: RoutineGrantWriter) {
  return useRoutineWrite(session, async (api, input: RoutineInput): Promise<CreatedRoutine> => {
    const routine = await api.create(botId, input);
    if (input.autoTrade == null || input.trigger.type === "webhook" || grants === undefined)
      return { routine, grantFailure: null };
    // Routine 已建好：授权写失败不算建失败（否则表单停留、再点一次就重复建），只把原因交给壳提示「自动下单没开」
    try {
      await grants.set(routine.routineId, input.autoTrade.budgetUsd);
      return { routine, grantFailure: null };
    } catch (error) {
      return { routine, grantFailure: grantFailure(error).failure };
    }
  });
}

/** 建 Routine 的结果：`grantFailure` 非空 = Routine 已建好，但「允许自动下单」没写进执行环境（例如非手机会话、执行环境不可达）。 */
export interface CreatedRoutine {
  readonly routine: Awaited<ReturnType<BotRoutineApi["create"]>>;
  readonly grantFailure: BotRoutineFailure | null;
}

/** 改 Routine：带了 `autoTrade` 就在 bot 存好之后写执行环境（开与调高只在手机；改成 webhook 时 bot 已撤授权，不再写）。 */
export function useUpdateRoutine(
  session: Session,
  botId: string,
  routineId: string,
  grants?: RoutineGrantWriter,
) {
  return useRoutineWrite(session, async (api, patch: Partial<RoutineInput>) => {
    const routine = await api.update(botId, routineId, patch);
    if (
      patch.autoTrade !== undefined &&
      patch.trigger?.type !== "webhook" &&
      grants !== undefined
    ) {
      await grants.set(routineId, patch.autoTrade?.budgetUsd ?? null).catch((error: unknown) => {
        throw grantFailure(error);
      });
    }
    return routine;
  });
}

/** 删哪条由 `mutate(routineId)` 指定：列表左滑与编辑 sheet 共用一份确认门。 */
export function useDeleteRoutine(session: Session, botId: string) {
  return useRoutineWrite(session, (api, routineId: string) => api.remove(botId, routineId));
}

/**
 * 「生成地址」（SIGLA-2439，ADR-0305 §3）：`mutateAsync()` 的结果带完整 URL——只交给调用方这一次（弹窗展示），不进 query 缓存；
 * 列表随后整组重拉，只剩掩码状态。
 */
export function useGenerateWebhookAddress(session: Session, botId: string, routineId: string) {
  return useRoutineWrite(session, (api, _: void) => api.generateWebhookAddress(botId, routineId));
}

/** 「撤销地址」（SIGLA-2442，ADR-0305 §3）：只作废不签发；列表随后整组重拉，回到「尚未生成地址」。 */
export function useRevokeWebhookAddress(session: Session, botId: string, routineId: string) {
  return useRoutineWrite(session, (api, _: void) => api.revokeWebhookAddress(botId, routineId));
}

/**
 * 投递记录（SIGLA-2441，ADR-0305 §11）：只在设置面开着时拉；挂在 Routine 组的 key 下，测试来件 / 改 Routine 后随整组重拉。
 * 来件是外部系统随时推的，开着时每 15 s 轮一次。
 */
export function useWebhookDeliveries(
  session: Session,
  botId: string,
  routineId: string,
  enabled: boolean,
) {
  const runtime = useRoutinesRuntime();
  const network = useCurrentNetwork();
  return useQuery({
    queryKey: [
      ...routinesRootKey(runtime, network, session),
      botId,
      "webhook-deliveries",
      routineId,
    ],
    queryFn: ({ client }) =>
      withApi(runtime, client, session, (api) => api.webhookDeliveries(botId, routineId)),
    enabled: session != null && enabled,
    refetchInterval: 15_000,
  });
}

/** 「发一条测试来件」（SIGLA-2441）：不经公网入口；结局（含不生效 reason）交给调用方展示，投递记录随整组重拉。 */
export function useSendTestWebhookDelivery(session: Session, botId: string, routineId: string) {
  return useRoutineWrite(session, (api, _: void) => api.sendTestWebhookDelivery(botId, routineId));
}
