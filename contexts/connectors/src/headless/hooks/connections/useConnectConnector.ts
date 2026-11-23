// 新建连接 / 重新授权的授权交接（SIGLA-2391 / SIGLA-2392 / SIGLA-2393，ADR-0295 §5 §6，ADR-0302）：两壳共用状态机，壳只给「打开
// 授权页」端口，按端三种：
// - `popup`（web）：点击的同步段里开空白弹窗（避开弹窗拦截），拿到授权 URL 后导航；被拦（回 null）停在 `blocked`，所有者再点一次
//   「Open sign-in」用同一个 URL 打开；窗被关掉立即查一次，还在等就回空闲（不删草稿）。完成码由同源「已完成」页广播回来；
// - `session`（mobile）：系统认证会话（ASWebAuthenticationSession / Custom Tabs），会话结束即查一次，回跳链接里带完成码；所有者关掉
//   会话而草稿还在等 → 删草稿、回空闲；
// - `external`（桌面）：系统默认浏览器，不知道标签页死活；所有者回到 Sigla（深链把窗口带回前台、带回完成码 / 窗口聚焦）即查一次，
//   取消靠页内 Cancel。
//
// 结论从草稿状态得知：等待期间每 2 秒查一次；App 回到前台、所有者状态推送（`sigla_connection_draft`）到达时立即查。新外部账号回调后
// 停在 `confirming`：本端拿到完成码才能看账号（`review`）并确认别名（`confirm`），确认即落成；重新授权已有账号回调即落成，不弹确认。
// `autoConfirm`（连接页的一键连接，ADR-0335）：新建连接拿到完成码即用服务端默认别名（已避开重名）确认，不出确认步；安全性只靠完成码
// 经本端通道到达（ADR-0302），与人点不点确认无关。改名在连接详情里做。
// 完成码只经本端自己的通道到达——授权链接被转给别人时完成码落在别人那一端，这里拿不到，草稿停在等待直到过期。
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";

import { useCurrentNetwork } from "@sigla/runtime-registry";
import type { MarketDataDemand, Network } from "@sigla/shared-kernel";

import type {
  AuthorizeConnectionView,
  ConnectionDraftFailure,
  ConnectionDraftView,
} from "../../../domain/connections/connectionDraft";
import { ConnectorsApiError } from "../../../infrastructure/client/connectorsApi";
import type {
  ConnectorsRuntime,
  OwnerSessionRef,
} from "../../../infrastructure/client/connectorsRuntime";
import { useConnectorsRuntime } from "../../providers/connectorsRuntimeSlot";
import { withConnectorsApi } from "../connectorsSupport";
import { connectionsKey, connectorCatalogKey, draftsKey } from "./connectionKeys";
import { withCustomMcpApi } from "./useCustomMcp";

type Session = OwnerSessionRef | null | undefined;

/** 等待期间查草稿的间隔（ADR-0295 §6）。 */
export const CONNECT_DRAFT_POLL_MS = 2_000;
/** 查授权窗关没关的间隔。 */
const WINDOW_POLL_MS = 500;

/** 壳打开的授权窗（web 弹窗）。 */
export interface ConnectAuthWindow {
  /** 授权 URL 到了：在已开的窗里导航。 */
  navigate(url: string): void;
  /** 所有者把窗关了。 */
  closed(): boolean;
  close(): void;
}

/**
 * web：必须在点击的同步段里调用 `openWindow`（避开弹窗拦截），拿不到窗回 null。`onCompletion` 订阅同源「已完成」页的广播（带完成码
 * 或不带），返回退订。
 */
export interface ConnectAuthPopupPort {
  readonly kind: "popup";
  readonly client: "web";
  openWindow(): ConnectAuthWindow | null;
  onCompletion(listener: (code: string | null) => void): () => void;
}

/** 认证会话的结局：`returned` = 回跳地址到了（会话自己关了，带回跳里的完成码）；`dismissed` = 所有者关掉了会话。 */
export type ConnectAuthSessionResult =
  { readonly kind: "returned"; readonly code: string | null } | { readonly kind: "dismissed" };

/** mobile：系统认证会话，resolve 即会话结束。不开 ephemeral（保留浏览器里已登录的账号，ADR-0295 §5）。 */
export interface ConnectAuthSessionPort {
  readonly kind: "session";
  readonly client: "mobile";
  openSession(url: string): Promise<ConnectAuthSessionResult>;
}

/**
 * 桌面：系统默认浏览器。`onReturn` = 所有者回到 Sigla（「已完成」页的深链把窗口带回前台并带回完成码 / 窗口重新聚焦，后者没有码），
 * 返回退订。
 */
export interface ConnectAuthExternalPort {
  readonly kind: "external";
  readonly client: "desktop";
  openExternal(url: string): void;
  onReturn(listener: (code: string | null) => void): () => void;
}

/** 壳的「打开授权页」端口（ADR-0295 后果：交接按端实现在各壳 `platform/` 下，hook 只收这个端口）。 */
export type ConnectAuthPort =
  ConnectAuthPopupPort | ConnectAuthSessionPort | ConnectAuthExternalPort;

/** connector 目录（Add 段 / Add another account）。屏失焦 / 进后台不拉（ADR-0130）。 */
export function useConnectorCatalog(session: Session, demand: MarketDataDemand) {
  const runtime = useConnectorsRuntime();
  const network = useCurrentNetwork();
  return useQuery({
    queryKey: connectorCatalogKey(runtime, network, session),
    queryFn: ({ client }) =>
      withConnectorsApi(runtime, client, session, (api) => api.connectorCatalog()),
    enabled: session != null && demand.data,
  });
}

/** 确认新连接时别名被拒的原因（改了再确认）。 */
export type ConnectAliasError = "alias_taken" | "alias_invalid";

export type ConnectPhase =
  | { readonly kind: "idle" }
  | { readonly kind: "starting"; readonly connectorId: string }
  /** 弹窗被拦（仅 `popup`）：等所有者再点一次。 */
  | { readonly kind: "blocked"; readonly connectorId: string }
  | { readonly kind: "waiting"; readonly connectorId: string }
  /** 新外部账号：确认账号与别名（ADR-0295 §5 第 4 步，ADR-0302）。 */
  | {
      readonly kind: "confirm";
      readonly connectorId: string;
      readonly externalAccount: string;
      /** 预填的默认别名。 */
      readonly defaultAlias: string;
      readonly submitting: boolean;
      readonly aliasError: ConnectAliasError | null;
    }
  | {
      readonly kind: "connected";
      readonly connectorId: string;
      readonly connectionId: string;
      readonly reconnected: boolean;
      readonly alias: string | null;
    }
  | {
      readonly kind: "failed";
      readonly connectorId: string;
      readonly reason: ConnectionDraftFailure | "expired" | "connection_limit";
    };

interface Attempt {
  readonly connectorId: string;
  /** 重新授权 / 增量授权的目标连接；新建为 null。 */
  readonly connectionId: string | null;
  /** 开写的增量授权（ADR-0290 §4）：回调成功后这个 bot 的授予落为 Write；其余为 null。 */
  readonly grantBotId: string | null;
  /** 开写时服务端判 scope 已够、当场落了 Write（没走授权页）。 */
  readonly applied: boolean;
  readonly draftId: string | null;
  readonly authorizeUrl: string | null;
  /** 仅 `popup`：开着的授权窗；null = 被拦。 */
  readonly window: ConnectAuthWindow | null;
  /** 授权 / 发起失败（网络、404、到上限）：不进草稿轮询。 */
  readonly startFailed: "error" | "connection_limit" | null;
  /** 经本端通道到达的完成码（ADR-0302）。 */
  readonly code: string | null;
  /** 新加 OAuth 自加 MCP（SIGLA-2406）：server URL；其余为 null。 */
  readonly customMcpUrl: string | null;
  /** 发起失败的原错误（自加 MCP 的失败码在里面，壳按码出文案）。 */
  readonly startError: unknown;
  /** 新建连接且开了 `autoConfirm`：完成码一到即用默认别名确认（ADR-0335）。 */
  readonly autoConfirm: boolean;
}

export function draftKey(
  runtime: ConnectorsRuntime,
  network: Network,
  session: Session,
  draftId: string | null,
) {
  return [...draftsKey(runtime, network, session), draftId] as const;
}

export function useConnectConnector(
  session: Session,
  port: ConnectAuthPort,
  options: {
    /** 草稿落成 active 那一次（列表已刷新）：壳关对话框、跳到连接 / 提示「Reconnected <alias>」。 */
    readonly onConnected?: (result: {
      readonly connectionId: string;
      readonly reconnected: boolean;
      readonly alias: string | null;
    }) => void;
    /**
     * 一键连接（ADR-0335）：新建连接（不含重新授权、开写、自加 MCP）拿到完成码即用服务端默认别名确认，不出 `confirm` 阶段；确认失败落
     * `failed`。别名被拒（理论上不会，默认别名已避开重名）才回到 `confirm` 让所有者改。
     */
    readonly autoConfirm?: boolean;
  } = {},
) {
  const runtime = useConnectorsRuntime();
  const network = useCurrentNetwork();
  const queryClient = useQueryClient();
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  // 已经做过「落成」副作用的草稿：轮询、回前台、推送可能并发重查，各自都看到「之前还没落成」，副作用只做一次。
  const announced = useRef<string | null>(null);

  const start = useMutation({
    /** 回 null = 开写时服务端判 scope 已够、当场落了（不用授权页）。 */
    mutationFn: (input: {
      readonly connectorId: string;
      readonly bots: readonly string[];
      readonly connectionId: string | null;
      readonly grantBotId: string | null;
      readonly customMcpUrl: string | null;
    }): Promise<AuthorizeConnectionView | null> => {
      const customMcpUrl = input.customMcpUrl;
      if (customMcpUrl !== null) {
        return withCustomMcpApi(runtime, queryClient, session, (api) =>
          api.authorizeCustomMcp({ url: customMcpUrl, client: port.client }),
        );
      }
      return withConnectorsApi(runtime, queryClient, session, async (api) => {
        if (input.grantBotId !== null && input.connectionId !== null) {
          const result = await api.setConnectionGrant(input.connectionId, input.grantBotId, {
            level: "write",
            client: port.client,
          });
          return result.kind === "needs_authorization" ? result.view : null;
        }
        return api.authorizeConnection(
          input.connectorId,
          input.bots,
          port.client,
          input.connectionId ?? undefined,
        );
      });
    },
  });

  const draftId = attempt?.draftId ?? null;
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- 授权窗句柄与 onConnected 是这次尝试的副作用出口，不是草稿结果的身份；身份是 draftId
  const draft = useQuery({
    queryKey: draftKey(runtime, network, session, draftId),
    queryFn: async ({ client }): Promise<ConnectionDraftView> => {
      const view = await withConnectorsApi(runtime, client, session, (api) =>
        api.connectionDraft(draftId as string),
      );
      // 只在「刚落成」那一次做副作用：之后的重查（窗被我们自己关掉触发的立即查、聚焦重拉）不再关窗、不再回调。
      const before = client.getQueryData<ConnectionDraftView>(
        draftKey(runtime, network, session, draftId),
      );
      if (
        view.status === "active" &&
        before?.status !== "active" &&
        announced.current !== view.draftId
      ) {
        announced.current = view.draftId;
        attempt?.window?.close();
        await Promise.all([
          client.invalidateQueries({ queryKey: connectionsKey(runtime, network, session) }),
          client.invalidateQueries({ queryKey: connectorCatalogKey(runtime, network, session) }),
        ]);
        if (view.connectionId !== null) {
          options.onConnected?.({
            connectionId: view.connectionId,
            reconnected: view.reconnected,
            alias: view.alias,
          });
        }
      }
      return view;
    },
    enabled: session != null && draftId !== null,
    refetchInterval: (query) =>
      query.state.data === undefined || query.state.data.status === "pending"
        ? CONNECT_DRAFT_POLL_MS
        : false,
    refetchIntervalInBackground: true,
    gcTime: 0,
  });

  const code = attempt?.code ?? null;
  const confirming = draft.data?.status === "confirming";

  const confirm = useMutation({
    mutationFn: (input: {
      readonly draftId: string;
      readonly code: string;
      readonly alias: string | undefined;
    }) =>
      withConnectorsApi(runtime, queryClient, session, (api) =>
        api.confirmConnectionDraft(input.draftId, input.code, input.alias),
      ),
    // 落成：重查草稿（queryFn 见到 confirming → active 的那一次做副作用）。
    onSuccess: (_result, input) =>
      queryClient.invalidateQueries({
        queryKey: draftKey(runtime, network, session, input.draftId),
      }),
  });
  const confirmMutate = confirm.mutate;
  const aliasError: ConnectAliasError | null =
    confirm.error instanceof ConnectorsApiError
      ? confirm.error.failure === "alias_taken"
        ? "alias_taken"
        : confirm.error.failure === "validation_error"
          ? "alias_invalid"
          : null
      : null;
  // 自动确认中（或已成功）不读账号，免得闪一下确认步；只有别名被拒才读账号、回到确认步。
  const autoConfirm = attempt?.autoConfirm === true;
  const needsReview = !autoConfirm || aliasError !== null;

  // 待确认 + 本端拿到了完成码：读账号与默认别名（完成码不对 → 404，停在等待）。
  const review = useQuery({
    queryKey: [...draftKey(runtime, network, session, draftId), "review", code] as const,
    queryFn: ({ client }) =>
      withConnectorsApi(runtime, client, session, (api) =>
        api.reviewConnectionDraft(draftId as string, code as string),
      ),
    enabled: session != null && draftId !== null && code !== null && confirming && needsReview,
    gcTime: 0,
  });

  const settled =
    draft.data?.status !== undefined &&
    draft.data.status !== "pending" &&
    draft.data.status !== "confirming";
  const refetchDraft = draft.refetch;
  const window = attempt?.window ?? null;
  // 授权窗是外部系统：轮询它关没关。关了立即查一次草稿；还在等 → 回空闲。不删草稿：授权页的 COOP 可能让 `closed` 提前变 true
  //（opener 与弹窗被切到不同的浏览上下文组），这时所有者其实还在授权，草稿留着照常能落成，10 分钟后自然作废；连接列表在回到本页
  // 时重新拉取。所有者主动点 Cancel 才删草稿。
  useEffect(() => {
    if (window === null || draftId === null || settled) return;
    const timer = setInterval(() => {
      if (!window.closed()) return;
      clearInterval(timer);
      const latest = queryClient.getQueryData<ConnectionDraftView>(
        draftKey(runtime, network, session, draftId),
      );
      if (latest !== undefined && latest.status !== "pending") return;
      void refetchDraft()
        .then(({ data }) => {
          if (data?.status === "pending") setAttempt(null);
        })
        .catch(() => undefined);
    }, WINDOW_POLL_MS);
    return () => clearInterval(timer);
  }, [window, draftId, settled, refetchDraft, queryClient, runtime, network, session]);

  // 所有者回到 Sigla / 完成码到达：App 回前台、桌面窗口被深链带回前台、web 同源完成页广播 → 记下完成码（有的话）并立即查一次，不等下
  // 一个 2 秒。都是外部系统的信号，故用 effect 订阅。
  useEffect(() => {
    if (draftId === null || settled) return;
    const check = () => void refetchDraft().catch(() => undefined);
    const arrived = (arrivedCode: string | null) => {
      if (arrivedCode !== null) {
        setAttempt((current) =>
          current?.draftId === draftId ? { ...current, code: arrivedCode } : current,
        );
        if (autoConfirm) confirmMutate({ draftId, code: arrivedCode, alias: undefined });
      }
      check();
    };
    const offVisibility = runtime.visibility.subscribe((visible) => {
      if (visible) check();
    });
    const offReturn =
      port.kind === "external"
        ? port.onReturn(arrived)
        : port.kind === "popup"
          ? port.onCompletion(arrived)
          : () => undefined;
    return () => {
      offVisibility();
      offReturn();
    };
  }, [draftId, settled, refetchDraft, runtime, port, autoConfirm, confirmMutate]);

  /** 认证会话结束（mobile）：记下完成码、立即查一次；所有者是关掉会话离开的、草稿还在等 → 删草稿、回空闲。 */
  const sessionEnded = async (
    draftId: string,
    result: ConnectAuthSessionResult,
    autoConfirmNew: boolean,
  ) => {
    const returnedCode = result.kind === "returned" ? result.code : null;
    if (returnedCode !== null) {
      setAttempt((current) =>
        current?.draftId === draftId ? { ...current, code: returnedCode } : current,
      );
      if (autoConfirmNew) confirmMutate({ draftId, code: returnedCode, alias: undefined });
    }
    const key = draftKey(runtime, network, session, draftId);
    await queryClient.refetchQueries({ queryKey: key, exact: true }).catch(() => undefined);
    if (result.kind === "returned") return;
    const latest = queryClient.getQueryData<ConnectionDraftView>(key);
    if (latest !== undefined && latest.status !== "pending") return;
    void withConnectorsApi(runtime, queryClient, session, (api) =>
      api.cancelConnectionDraft(draftId),
    ).catch(() => undefined);
    setAttempt((current) => (current?.draftId === draftId ? null : current));
  };

  /** 授权 URL 到手：按端交出去。 */
  const handOff = (
    view: AuthorizeConnectionView,
    opened: ConnectAuthWindow | null,
    autoConfirmNew: boolean,
  ) => {
    switch (port.kind) {
      case "popup":
        opened?.navigate(view.authorizeUrl);
        return;
      case "external":
        port.openExternal(view.authorizeUrl);
        return;
      case "session":
        void port
          .openSession(view.authorizeUrl)
          .catch((): ConnectAuthSessionResult => ({ kind: "dismissed" }))
          .then((result) => sessionEnded(view.draftId, result, autoConfirmNew));
        return;
    }
  };

  const begin = (
    connectorId: string,
    bots: readonly string[],
    connectionId: string | null,
    grantBotId: string | null = null,
    customMcpUrl: string | null = null,
  ) => {
    const opened = port.kind === "popup" ? port.openWindow() : null;
    const base: Attempt = {
      connectorId,
      connectionId,
      grantBotId,
      applied: false,
      draftId: null,
      authorizeUrl: null,
      window: opened,
      startFailed: null,
      code: null,
      customMcpUrl,
      startError: null,
      autoConfirm:
        options.autoConfirm === true &&
        connectionId === null &&
        grantBotId === null &&
        customMcpUrl === null,
    };
    setAttempt(base);
    confirm.reset();
    start.mutate(
      { connectorId, bots, connectionId, grantBotId, customMcpUrl },
      {
        onSuccess: (view) => {
          if (view === null) {
            // 开写不用补授权（scope 已够）：当场落了，关掉预开的窗、刷新连接。
            opened?.close();
            setAttempt({ ...base, window: null, applied: true });
            void queryClient.invalidateQueries({
              queryKey: connectionsKey(runtime, network, session),
            });
            return;
          }
          setAttempt({ ...base, draftId: view.draftId, authorizeUrl: view.authorizeUrl });
          handOff(view, opened, base.autoConfirm);
        },
        onError: (error) => {
          opened?.close();
          setAttempt({
            ...base,
            window: null,
            startError: error,
            startFailed:
              error instanceof ConnectorsApiError && error.failure === "connection_limit"
                ? "connection_limit"
                : "error",
          });
        },
      },
    );
  };

  /** 点 Continue：web 先同步开窗，再要授权 URL；拿到后按端交出去。 */
  const connect = (connectorId: string, bots: readonly string[]) => begin(connectorId, bots, null);

  /** 重新授权（Reconnect 卡 / 连接详情的横幅）：同一套交接，只认这个连接原来的账号，授予与别名不变。 */
  const reconnect = (connectorId: string, connectionId: string) =>
    begin(connectorId, [], connectionId);

  /**
   * 开写（ADR-0290 §4）：把这个 bot 对这个连接设成 Write；连接缺写 scope 时服务端回增量授权的草稿，走同一套交接（web 必须在点击的同步段
   * 里调，先开窗）。回调成功授予才落为 Write；取消 / 失败保持原级别。
   */
  const upgrade = (connectorId: string, connectionId: string, botId: string) =>
    begin(connectorId, [], connectionId, botId);

  /**
   * 新加 OAuth 自加 MCP（SIGLA-2406，ADR-0293 §2）：授权先于探测。同一套交接；回调后草稿停在待确认，本端拿到完成码即 `completion`，壳带它去
   * 探测、复核、保存（不走别名确认）。web 必须在点击的同步段里调（先开窗）。
   */
  const connectCustomMcp = (url: string) => begin("custom_mcp", [], null, null, url);

  /** 确认新连接：别名不改（或改回默认）就不传，用服务端的默认别名。 */
  const confirmConnection = (alias: string | undefined) => {
    if (draftId === null || code === null) return;
    confirm.mutate({ draftId, code, alias });
  };

  /** 再打开一次授权页：web 弹窗被拦后再点（同步开窗）；桌面浏览器标签页被关了再开。mobile 关掉会话即取消，不走这里。 */
  const reopen = () => {
    if (attempt?.authorizeUrl == null) return;
    if (port.kind === "external") {
      port.openExternal(attempt.authorizeUrl);
      return;
    }
    if (port.kind !== "popup") return;
    const opened = port.openWindow();
    if (opened === null) return;
    opened.navigate(attempt.authorizeUrl);
    setAttempt({ ...attempt, window: opened });
  };

  /** 取消：删草稿（待确认的连同暂存凭据）、关窗、回空闲。 */
  const cancel = () => {
    attempt?.window?.close();
    if (draftId !== null) {
      void withConnectorsApi(runtime, queryClient, session, (api) =>
        api.cancelConnectionDraft(draftId),
      ).catch(() => undefined);
    }
    setAttempt(null);
  };

  /** 结果看过了（关掉对话框）：回空闲。 */
  const reset = () => setAttempt(null);

  return {
    phase: phaseOf(
      port,
      attempt,
      draft.data,
      review.data,
      confirm.isPending,
      aliasError,
      autoConfirm && confirm.isError && aliasError === null,
    ),
    /** 进行中的是不是重新授权（壳的等待文案不同）。 */
    reconnecting: attempt?.connectionId != null && attempt.grantBotId === null,
    /** 进行中的开写：哪个连接、哪个 bot（壳在那一行显示进行中）。 */
    upgrading:
      attempt?.grantBotId != null && attempt.connectionId !== null
        ? { connectionId: attempt.connectionId, botId: attempt.grantBotId }
        : null,
    /** 新加 OAuth 自加 MCP 的授权已回来、本端拿到了完成码（SIGLA-2406）：探测 / 保存带上它。 */
    completion:
      attempt?.customMcpUrl != null &&
      draftId !== null &&
      code !== null &&
      draft.data?.status === "confirming"
        ? { draftId, completionCode: code, url: attempt.customMcpUrl }
        : null,
    /** 发起失败的原错误（自加 MCP：`customMcpFailureOf` 读码）。 */
    startError: attempt?.startError ?? null,
    connect,
    connectCustomMcp,
    reconnect,
    upgrade,
    confirm: confirmConnection,
    reopen,
    cancel,
    reset,
  };
}

function phaseOf(
  port: ConnectAuthPort,
  attempt: Attempt | null,
  draft: ConnectionDraftView | undefined,
  review: ConnectionDraftView | undefined,
  submitting: boolean,
  aliasError: ConnectAliasError | null,
  /** 自动确认失败（别名以外的原因）。 */
  autoConfirmFailed: boolean,
): ConnectPhase {
  if (attempt === null) return { kind: "idle" };
  const { connectorId } = attempt;
  if (attempt.startFailed !== null) {
    return { kind: "failed", connectorId, reason: attempt.startFailed };
  }
  if (attempt.applied && attempt.connectionId !== null) {
    return {
      kind: "connected",
      connectorId,
      connectionId: attempt.connectionId,
      reconnected: true,
      alias: null,
    };
  }
  if (attempt.draftId === null) return { kind: "starting", connectorId };
  if (draft?.status === "active" && draft.connectionId !== null) {
    return {
      kind: "connected",
      connectorId,
      connectionId: draft.connectionId,
      reconnected: draft.reconnected,
      alias: draft.alias,
    };
  }
  if (draft?.status === "failed") {
    return { kind: "failed", connectorId, reason: draft.failure ?? "error" };
  }
  if (draft?.status === "expired") return { kind: "failed", connectorId, reason: "expired" };
  if (autoConfirmFailed && draft?.status === "confirming") {
    return { kind: "failed", connectorId, reason: "error" };
  }
  if (
    draft?.status === "confirming" &&
    review?.status === "confirming" &&
    review.externalAccount !== null &&
    review.alias !== null
  ) {
    return {
      kind: "confirm",
      connectorId,
      externalAccount: review.externalAccount,
      defaultAlias: review.alias,
      submitting,
      aliasError,
    };
  }
  return port.kind === "popup" && attempt.window === null
    ? { kind: "blocked", connectorId }
    : { kind: "waiting", connectorId };
}
