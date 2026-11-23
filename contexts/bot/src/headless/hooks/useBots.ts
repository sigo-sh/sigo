// bot 列表 / 建改删 / 运行详情的读写（SIGLA-1656）；确认卡答复（SIGLA-1658）。所有者 = 当前活跃可签账户的 Sigla 用户会话（SIGLA-1631 统一后）；
// token 不进 queryKey，每次请求现从 Keychain 取（同 `useBotAccess` / `useBotCredentials`）。
// 401 ⇒ 只结束发起这次请求的那条会话（Bot tab 回到「使用当前钱包继续」）；503 ⇒ 重拉 `/me`（Bot tab 换成维护中）。
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";

import type { ApprovalAuthority, ApprovalStatus } from "@sigla/approval-protocol";
import { useCurrentNetwork } from "@sigla/runtime-registry";
import { isOneOf, isRecord, type MarketDataDemand, type Network } from "@sigla/shared-kernel";

import type { BotView } from "../../domain/value-objects/chatProtocol";
import {
  BotApiError,
  createBotApi,
  type BotApi,
  type BotInput,
  type BotPatch,
} from "../../infrastructure/client/botApi";
import type { BotOwnerSession, BotRuntime } from "../../infrastructure/client/botRuntime";
import { withOwnerSession } from "../../infrastructure/client/ownerSession";
import { useBotRuntime } from "../providers/botRuntimeSlot";
import { forgetBotThread, threadOwnerOf } from "../thread/threadStore";
import { rememberBots, useBotHomeHydrated } from "./botHomeSnapshot";
import { botsKey, ownerKey } from "./botKeys";

export { botsKey };

/** skill 库查询的 key 前缀（skills 的 `SKILLS_QUERY_ROOT` 同值）：兄弟面不互引，按前缀刷（同 `bot-connections` / `bot-routines`）。 */
const SKILLS_QUERY_ROOT_KEY = "bot-skills";

/**
 * 交易执行环境结算的卡（venue 写，ADR-0320 §5）的答卡：`@sigla/trade-execution` 的 `useExecutionApprovalAnswer`，壳交进来（SIG-234）。失败抛带
 * `failure`（会话失效 / 卡已不待定 / 只能手机批 / 其它）的错误。
 */
export type ExecutionApprovalAnswer = (
  approvalId: string,
  approved: boolean,
) => Promise<ApprovalStatus>;

/** 执行环境答卡的失败码（与 trade-execution 的 `ApprovalAnswerFailure` 同值）。 */
const EXECUTION_ANSWER_FAILURES = [
  "session_invalid",
  "approval_not_pending",
  "phone_required",
  "unknown",
] as const;

type Session = BotOwnerSession | null | undefined;

function runsKey(runtime: BotRuntime, network: Network, session: Session, botId: string) {
  return ["bot-runs", ...ownerKey(runtime, network, session), botId] as const;
}

function runKey(
  runtime: BotRuntime,
  network: Network,
  session: Session,
  botId: string,
  runId: string,
) {
  return ["bot-run", ...ownerKey(runtime, network, session), botId, runId] as const;
}

/** 全局暂停是 `/me` 的判定：服务端拒了就重拉它，Bot tab 换成维护中。 */
async function settleAccessFailure(client: QueryClient, error: unknown): Promise<void> {
  if (error instanceof BotApiError && error.failure === "paused")
    await client.invalidateQueries({ queryKey: ["bot-access"] });
}

export async function withBotApi<T>(
  runtime: BotRuntime,
  client: QueryClient,
  session: Session,
  run: (api: BotApi) => Promise<T>,
): Promise<T> {
  try {
    return await withOwnerSession(runtime, session, {
      run: (origin, accessToken) => run(createBotApi(origin, accessToken)),
      error: (kind) => new BotApiError(kind === "session_invalid" ? "session_invalid" : "unknown"),
      isSessionInvalid: (error) =>
        error instanceof BotApiError && error.failure === "session_invalid",
    });
  } catch (error) {
    await settleAccessFailure(client, error);
    throw error;
  }
}

/** 所有者的 bot 列表（按创建先后）。屏失焦 / 进后台不拉（ADR-0130）。 */
export function useBots(
  session: Session,
  demand: MarketDataDemand,
  options?: { readonly refetchInterval?: number; readonly refetchInBackground?: boolean },
) {
  const runtime = useBotRuntime();
  const network = useCurrentNetwork();
  const localReady = useBotHomeHydrated(session);
  return useQuery({
    queryKey: botsKey(runtime, network, session),
    queryFn: async ({ client }) => {
      const bots = await withBotApi(runtime, client, session, (api) => api.list());
      if (session != null) rememberBots(runtime, session, bots);
      return bots;
    },
    enabled: session != null && demand.data && localReady,
    // 站内提示（web）轮询判新产出；默认标签页不可见时不拉，桌面壳要在窗口最小化 / 隐藏时继续拉（系统通知）
    ...(options?.refetchInterval === undefined
      ? {}
      : {
          refetchInterval: options.refetchInterval,
          refetchIntervalInBackground: options.refetchInBackground ?? false,
        }),
  });
}

function useBotsWrite<TInput, TOutput>(
  session: Session,
  write: (api: BotApi, input: TInput) => Promise<TOutput>,
) {
  const runtime = useBotRuntime();
  const network = useCurrentNetwork();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: TInput) =>
      withBotApi(runtime, queryClient, session, (api) => write(api, input)),
    // 建 / 改 / 删都可能与别的设备并发，回执之后整表重拉，不在本地拼列表
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: botsKey(runtime, network, session) }),
  });
}

export function useCreateBot(session: Session) {
  return useBotsWrite(session, (api, input: BotInput) => api.create(input));
}

export function useUpdateBot(session: Session) {
  return useBotsWrite(session, (api, input: { readonly botId: string; readonly patch: BotPatch }) =>
    api.update(input.botId, input.patch),
  );
}

/**
 * 单个 bot 静音通知（SIGLA-1679 / SIGLA-1680）：乐观改列表缓存，图标即时反映；失败回滚到改之前，回执后照常整表重拉。
 */
export function useSetBotMuted(session: Session) {
  return useOptimisticBotPatch(
    session,
    (input: { readonly botId: string; readonly muted: boolean }) => ({
      notificationsMuted: input.muted,
    }),
  );
}

/** 开关类即时生效的改动：乐观改列表缓存里那一个 bot，失败回滚到改之前，回执后照常整表重拉。 */
function useOptimisticBotPatch<TInput extends { readonly botId: string }>(
  session: Session,
  toPatch: (input: TInput) => Pick<BotPatch, "notificationsMuted">,
) {
  const runtime = useBotRuntime();
  const network = useCurrentNetwork();
  const queryClient = useQueryClient();
  const key = botsKey(runtime, network, session);
  return useMutation({
    mutationFn: (input: TInput) =>
      withBotApi(runtime, queryClient, session, (api) => api.update(input.botId, toPatch(input))),
    onMutate: async (input) => {
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<readonly BotView[]>(key);
      queryClient.setQueryData<readonly BotView[]>(key, (bots) =>
        bots?.map((bot) => (bot.botId === input.botId ? { ...bot, ...toPatch(input) } : bot)),
      );
      return { previous };
    },
    onError: (_error, _input, context) => {
      queryClient.setQueryData(key, context?.previous);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: key }),
  });
}

/**
 * 删 bot：成功后连它的线程 store 与副本一起清（ADR-0230 §4）。回执带因可见范围变空被自动停用的 skill（ADR-0307 §3.3），壳据此给站内提示；
 * skill 库随之重拉。
 */
export function useDeleteBot(session: Session) {
  const runtime = useBotRuntime();
  const queryClient = useQueryClient();
  return useBotsWrite(session, async (api, botId: string) => {
    const disabledSkills = await api.remove(botId);
    if (session != null) await forgetBotThread(threadOwnerOf(runtime, session), botId);
    void queryClient.invalidateQueries({ queryKey: [SKILLS_QUERY_ROOT_KEY] });
    return { disabledSkills };
  });
}

/** 该 bot 最近的 Run 列表（新到旧，Inspector 面板用）。线程里的运行详情不走这里：摘要随消息 metadata，展开时 `useBotRun`。 */
export function useBotRuns(session: Session, botId: string, demand: MarketDataDemand) {
  const runtime = useBotRuntime();
  const network = useCurrentNetwork();
  return useQuery({
    queryKey: runsKey(runtime, network, session, botId),
    queryFn: ({ client }) => withBotApi(runtime, client, session, (api) => api.runs(botId)),
    enabled: session != null && demand.data,
  });
}

/**
 * 线程里某条消息的完整运行详情：只在展开时拉（`enabled`），摘要已随消息 metadata 同帧到达（ADR-0229 §4，SIGLA-1897）。
 * 摘要只挂在已收尾的 Run 上，详情不会再变：拉到就不再重拉。
 */
export function useBotRun(session: Session, botId: string, runId: string, enabled: boolean) {
  const runtime = useBotRuntime();
  const network = useCurrentNetwork();
  return useQuery({
    queryKey: runKey(runtime, network, session, botId, runId),
    queryFn: ({ client }) => withBotApi(runtime, client, session, (api) => api.run(botId, runId)),
    enabled: session != null && enabled,
    staleTime: Number.POSITIVE_INFINITY,
  });
}

/** 执行环境答卡的失败归一成 bot 的失败形状：两壳的答复错误文案只认 `BotApiError`。 */
async function answerExecutionApproval(
  answer: ExecutionApprovalAnswer,
  approvalId: string,
  approved: boolean,
) {
  try {
    return await answer(approvalId, approved);
  } catch (error) {
    const failure = isRecord(error) ? error["failure"] : undefined;
    if (!isOneOf(EXECUTION_ANSWER_FAILURES, failure)) throw error;
    throw new BotApiError(failure === "phone_required" ? "unknown" : failure);
  }
}

/**
 * 答确认卡：批准即服务端同步执行完（回包是结算后的状态），回执另经 WS 推进线程、卡随之换态，这里不改本地消息。
 * 执行成功写了画像 / 建了 Routine：刷画像与 Routine 列表（按前缀失效）。
 */
export function useAnswerApproval(
  session: Session,
  botId: string,
  /** 执行环境结算的卡怎么答（壳交 `useExecutionApprovalAnswer(session)`）。 */
  answerExecution: ExecutionApprovalAnswer,
) {
  const runtime = useBotRuntime();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      readonly approvalId: string;
      readonly approved: boolean;
      /**
       * 结算权威（`ApprovalRef.authority`，ADR-0320 §5）：`execution` 的卡（venue 写）直连执行环境答，其余（缺省）归 bot。
       * 取自线程里建审批的写 tool 输出（`approvalAuthorityOf`）。
       */
      readonly authority?: ApprovalAuthority;
      /** 「Edit first」带修改批准 Routine 提案（SIGLA-1841）：routines 的 `RoutineInput`，原样随请求体。 */
      readonly routine?: object;
      /** 对外写卡上改过的字段（SIGLA-2394）。 */
      readonly fields?: Readonly<Record<string, unknown>>;
      /** 「批准并让此 bot 自动执行」（SIGLA-2395）：批准后把该 bot 对这个连接的确认方式切成自动。 */
      readonly autoOwn?: boolean;
      /** bot 自写 skill 卡上补的目录描述（SIGLA-2490）：填了即不可信版本保持启用。 */
      readonly catalogDescription?: string;
    }) =>
      input.authority === "execution"
        ? answerExecutionApproval(answerExecution, input.approvalId, input.approved)
        : withBotApi(runtime, queryClient, session, (api) =>
            api.answerApproval(
              botId,
              input.approvalId,
              input.approved,
              input.routine,
              input.fields,
              input.autoOwn,
              input.catalogDescription,
            ),
          ),
    // 批准「提议升连接授予」撞上缺写 scope（SIGLA-2396）：连接视图过时了，刷新后再点会先走补授权
    onError: (error) => {
      if (error instanceof BotApiError && error.failure === "needs_authorization")
        void queryClient.invalidateQueries({ queryKey: ["bot-connections"] });
    },
    onSuccess: (status, input) => {
      // 确认方式变了：「连接」页的授予要刷（按前缀失效）
      if (input.autoOwn === true)
        void queryClient.invalidateQueries({ queryKey: ["bot-connections"] });
      if (status !== "executed") return;
      // 提议升连接授予批准生效（SIGLA-2396）：授予变了
      void queryClient.invalidateQueries({ queryKey: ["bot-connections"] });
      void queryClient.invalidateQueries({ queryKey: ["bot-profile"] });
      void queryClient.invalidateQueries({ queryKey: ["bot-routines"] });
      // bot 自写 skill 卡批准（SIGLA-2490）：库变了
      void queryClient.invalidateQueries({ queryKey: [SKILLS_QUERY_ROOT_KEY] });
    },
  });
}
