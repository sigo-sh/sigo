// 账号绑定的交接（`account_link`，ADR-0295 §7，SIGLA-2400）：两壳共用状态机。点 Connect → `POST /connections/:id/link` 拿一次性
// `t.me/<平台 bot>?start=…` 链接 → 壳按端交出去（mobile 直接打开 Telegram；web / 桌面显示二维码与链接，所有者在手机上扫或点）→
// 有人在 Telegram 里点 Start → 已绑过的 chat 即写回；新 chat 草稿停在 `confirming`，本端带回执里的完成码读出 Telegram 账号名，所有者
// 确认才落连接（SIGLA-2380 review 第 1 条：链接外泄时别人的 chat 挂不上来）→ 本端从草稿状态得知结果（同 OAuth：等待期间每 2 秒查一次，
// 回前台、所有者状态推送 `sigla_connection_draft` 到达时立即查）。取消即删草稿；10 分钟没点即过期。
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useCurrentNetwork } from "@sigla/runtime-registry";

import type {
  ConnectClient,
  ConnectionDraftFailure,
  ConnectionDraftView,
  LinkConnectionView,
} from "../../../domain/connections/connectionDraft";
import { ConnectorsApiError } from "../../../infrastructure/client/connectorsApi";
import type { OwnerSessionRef } from "../../../infrastructure/client/connectorsRuntime";
import { useConnectorsRuntime } from "../../providers/connectorsRuntimeSlot";
import { withConnectorsApi } from "../connectorsSupport";
import { connectionsKey, connectorCatalogKey } from "./connectionKeys";
import { CONNECT_DRAFT_POLL_MS, draftKey } from "./useConnectConnector";

type Session = OwnerSessionRef | null | undefined;

export type LinkPhase =
  | { readonly kind: "idle" }
  | { readonly kind: "starting"; readonly connectorId: string }
  /** 等所有者在对方 App 里点 Start：`linkUrl` 给壳显示二维码 / 再次打开。 */
  | {
      readonly kind: "waiting";
      readonly connectorId: string;
      readonly linkUrl: string;
      readonly expiresAt: string;
    }
  /** 新 chat 点了 Start：确认这是不是所有者自己的 Telegram 账号（别名用默认值，之后可改）。 */
  | {
      readonly kind: "confirm";
      readonly connectorId: string;
      readonly externalAccount: string;
      readonly submitting: boolean;
    }
  | {
      readonly kind: "connected";
      readonly connectorId: string;
      readonly connectionId: string;
      readonly reconnected: boolean;
      readonly externalAccount: string | null;
    }
  | {
      readonly kind: "failed";
      readonly connectorId: string;
      readonly reason: ConnectionDraftFailure | "expired" | "connection_limit";
    };

interface Attempt {
  readonly connectorId: string;
  readonly view: LinkConnectionView | null;
  readonly startFailed: "error" | "connection_limit" | null;
}

export function useLinkConnection(
  session: Session,
  client: ConnectClient,
  options: {
    /** 链接到手：mobile 直接打开 Telegram（web / 桌面不传，显示二维码）。 */
    readonly onLink?: (linkUrl: string) => void;
    /** 落成那一次（列表已刷新）。 */
    readonly onConnected?: (result: {
      readonly connectionId: string;
      readonly reconnected: boolean;
    }) => void;
  } = {},
) {
  const runtime = useConnectorsRuntime();
  const network = useCurrentNetwork();
  const queryClient = useQueryClient();
  const [attempt, setAttempt] = useState<Attempt | null>(null);

  const start = useMutation({
    mutationFn: (input: { readonly connectorId: string; readonly bots: readonly string[] }) =>
      withConnectorsApi(runtime, queryClient, session, (api) =>
        api.linkConnection(input.connectorId, input.bots, client),
      ),
  });

  const draftId = attempt?.view?.draftId ?? null;
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- onConnected 是这次尝试的副作用出口，不是草稿结果的身份；身份是 draftId
  const draft = useQuery({
    queryKey: draftKey(runtime, network, session, draftId),
    queryFn: async ({ client: queries }): Promise<ConnectionDraftView> => {
      const view = await withConnectorsApi(runtime, queries, session, (api) =>
        api.connectionDraft(draftId as string),
      );
      const before = queries.getQueryData<ConnectionDraftView>(
        draftKey(runtime, network, session, draftId),
      );
      if (view.status === "active" && before?.status !== "active") {
        await Promise.all([
          queries.invalidateQueries({ queryKey: connectionsKey(runtime, network, session) }),
          queries.invalidateQueries({ queryKey: connectorCatalogKey(runtime, network, session) }),
        ]);
        if (view.connectionId !== null) {
          options.onConnected?.({ connectionId: view.connectionId, reconnected: view.reconnected });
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
    refetchOnWindowFocus: true,
    gcTime: 0,
  });

  const code = attempt?.view?.completionCode ?? null;
  const confirming = draft.data?.status === "confirming";
  // 待确认：带完成码读账号（完成码只在本端的回执里）。
  const review = useQuery({
    queryKey: [...draftKey(runtime, network, session, draftId), "review", code] as const,
    queryFn: ({ client: queries }) =>
      withConnectorsApi(runtime, queries, session, (api) =>
        api.reviewConnectionDraft(draftId as string, code as string),
      ),
    enabled: session != null && draftId !== null && code !== null && confirming,
    gcTime: 0,
  });

  const confirmMutation = useMutation({
    mutationFn: () =>
      withConnectorsApi(runtime, queryClient, session, (api) =>
        api.confirmConnectionDraft(draftId as string, code as string, undefined),
      ),
    // 落成：重查草稿（queryFn 见到 confirming → active 的那一次做副作用）。
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: draftKey(runtime, network, session, draftId) }),
  });

  /** 确认这是自己的账号：落连接（默认别名）。 */
  const confirm = () => {
    if (draftId === null || code === null || confirmMutation.isPending) return;
    confirmMutation.mutate();
  };

  /** 点 Connect：要链接；拿到后交给壳（mobile 打开 Telegram）。 */
  const link = (connectorId: string, bots: readonly string[]) => {
    setAttempt({ connectorId, view: null, startFailed: null });
    confirmMutation.reset();
    start.mutate(
      { connectorId, bots },
      {
        onSuccess: (view) => {
          setAttempt({ connectorId, view, startFailed: null });
          options.onLink?.(view.linkUrl);
        },
        onError: (error) =>
          setAttempt({
            connectorId,
            view: null,
            startFailed:
              error instanceof ConnectorsApiError && error.failure === "connection_limit"
                ? "connection_limit"
                : "error",
          }),
      },
    );
  };

  /** 取消：删草稿、回空闲。 */
  const cancel = () => {
    if (draftId !== null) {
      void withConnectorsApi(runtime, queryClient, session, (api) =>
        api.cancelConnectionDraft(draftId),
      ).catch(() => undefined);
    }
    setAttempt(null);
  };

  const reset = () => setAttempt(null);

  return {
    phase: phaseOf(attempt, draft.data, review.data, confirmMutation.isPending),
    link,
    confirm,
    cancel,
    reset,
  };
}

function phaseOf(
  attempt: Attempt | null,
  draft: ConnectionDraftView | undefined,
  review: ConnectionDraftView | undefined,
  submitting: boolean,
): LinkPhase {
  if (attempt === null) return { kind: "idle" };
  const { connectorId } = attempt;
  if (attempt.startFailed !== null) {
    return { kind: "failed", connectorId, reason: attempt.startFailed };
  }
  if (attempt.view === null) return { kind: "starting", connectorId };
  if (draft?.status === "active" && draft.connectionId !== null) {
    return {
      kind: "connected",
      connectorId,
      connectionId: draft.connectionId,
      reconnected: draft.reconnected,
      externalAccount: draft.externalAccount,
    };
  }
  if (draft?.status === "failed") {
    return { kind: "failed", connectorId, reason: draft.failure ?? "error" };
  }
  if (draft?.status === "expired") return { kind: "failed", connectorId, reason: "expired" };
  if (
    draft?.status === "confirming" &&
    review?.status === "confirming" &&
    review.externalAccount !== null
  ) {
    return { kind: "confirm", connectorId, externalAccount: review.externalAccount, submitting };
  }
  return {
    kind: "waiting",
    connectorId,
    linkUrl: attempt.view.linkUrl,
    expiresAt: attempt.view.expiresAt,
  };
}
