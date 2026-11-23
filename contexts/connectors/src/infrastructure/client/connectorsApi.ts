// `apps/bot` 的连接 / Connector 端点（连接列表、授予、授权与链接、草稿复核与确认、Drive Picker、改名与断开）。
// 线上形状由本 context 的 `/contract` 派生（ADR-0319，SIG-228），返回值就是领域视图（契约 ⇄ 领域同形由 `contractConformance.test.ts`
// 守），这里只做失败归一：错误体恒 `{ error: "UPPER_CODE" }`，401 单列（会话失效，调用方清 token），503 是全局暂停。
// 原住 bot 的 `botApi`，随 connectors 搬来（SIG-143）；bot 自己的端点仍在 `@sigla/bot`。
import { HTTPError } from "ky";

import type { ContractClient } from "@sigla/contract-kit/client";
import { isRecord } from "@sigla/shared-kernel/server";

import { DRIVE_PICKER_PAGE_PATH } from "../../contract/base";
import {
  authorizeConnectionEndpoint,
  cancelConnectionDraftEndpoint,
  confirmConnectionDraftEndpoint,
  connectionDraftEndpoint,
  connectionsEndpoint,
  connectorsEndpoint,
  disconnectConnectionEndpoint,
  linkConnectionEndpoint,
  removeDriveFileEndpoint,
  renameConnectionEndpoint,
  reviewConnectionDraftEndpoint,
  setConnectionGrantEndpoint,
  startDrivePickerEndpoint,
} from "../../contract/connectionEndpoints";
import type { GrantLevel, WriteMode } from "../../domain/connections/connection";
import type { ConnectClient } from "../../domain/connections/connectionDraft";
import type {
  ConnectionView,
  GrantNeedsAuthorizationView,
} from "../../domain/connections/connectionProtocol";
import { botContractClient } from "./botContract";

export type ConnectorsApiFailure =
  | "session_invalid"
  | "paused"
  | "bot_not_found"
  /** 连接已不在（断开 / 另一台设备删了）。 */
  | "connection_not_found"
  /** 内置连接（HL）不可断开 / 改名。 */
  | "builtin_connection"
  /** 别名在同一 connector 内已被占用。 */
  | "alias_taken"
  /** 该 connector 已到连接数上限。 */
  | "connection_limit"
  /** 草稿已不在 / 不是待确认 / 完成码不对。 */
  | "draft_not_found"
  /** 所有者存储越过硬上限（ADR-0328 §4）：删掉不用的 bot / 文件腾出空间后恢复。 */
  | "owner_storage_full"
  | "validation_error"
  /** 批准「提议升连接授予」而连接缺写 scope（SIGLA-2396）：卡不动，先补授权再批。 */
  | "needs_authorization"
  | "unknown";

export class ConnectorsApiError extends Error {
  readonly failure: ConnectorsApiFailure;

  constructor(failure: ConnectorsApiFailure) {
    super(`Connectors API request failed: ${failure}`);
    this.name = "ConnectorsApiError";
    this.failure = failure;
  }
}

const CODE_FAILURES: Readonly<Record<string, ConnectorsApiFailure>> = {
  PAUSED: "paused",
  BOT_NOT_FOUND: "bot_not_found",
  CONNECTION_NOT_FOUND: "connection_not_found",
  BUILTIN_CONNECTION: "builtin_connection",
  ALIAS_TAKEN: "alias_taken",
  CONNECTION_LIMIT: "connection_limit",
  DRAFT_NOT_FOUND: "draft_not_found",
  OWNER_STORAGE_FULL: "owner_storage_full",
  VALIDATION_ERROR: "validation_error",
  NEEDS_AUTHORIZATION: "needs_authorization",
};

async function failureOf(error: unknown): Promise<ConnectorsApiFailure> {
  if (!(error instanceof HTTPError)) return "unknown";
  if (error.response.status === 401) return "session_invalid";
  try {
    const body: unknown = await error.response.json();
    const code = isRecord(body) && typeof body["error"] === "string" ? body["error"] : "";
    return CODE_FAILURES[code] ?? "unknown";
  } catch (parseError) {
    console.warn("[Connectors API] Error body wasn’t JSON", error.response.status, parseError);
    return "unknown";
  }
}

const ENDPOINTS = {
  connectionsEndpoint,
  setConnectionGrantEndpoint,
  connectorsEndpoint,
  authorizeConnectionEndpoint,
  linkConnectionEndpoint,
  startDrivePickerEndpoint,
  removeDriveFileEndpoint,
  connectionDraftEndpoint,
  reviewConnectionDraftEndpoint,
  confirmConnectionDraftEndpoint,
  renameConnectionEndpoint,
  disconnectConnectionEndpoint,
  cancelConnectionDraftEndpoint,
} as const;

type Client = ContractClient<typeof ENDPOINTS>;

async function request<T>(
  origin: string,
  accessToken: string,
  run: (client: Client) => Promise<T>,
): Promise<T> {
  try {
    return await run(botContractClient(origin, accessToken, ENDPOINTS));
  } catch (error) {
    throw new ConnectorsApiError(await failureOf(error));
  }
}

/** Picker 页只认 bot 自己域名下的固定路径（契约 `DRIVE_PICKER_PAGE_PATH`）：坏地址不交给浏览器打开。 */
function isPickerUrl(value: string, botOrigin: string): boolean {
  try {
    const url = new URL(value);
    return url.origin === new URL(botOrigin).origin && url.pathname === DRIVE_PICKER_PAGE_PATH;
  } catch {
    return false;
  }
}

/** `PUT …/grants/:botId` 的结果：已落（回连接视图）或升 Write 要先补授权（ADR-0290 §4，409 体带草稿与授权 URL）。 */
export type SetConnectionGrantResult =
  | { readonly kind: "updated"; readonly connection: ConnectionView }
  | { readonly kind: "needs_authorization"; readonly view: GrantNeedsAuthorizationView };

/** 409 `NEEDS_AUTHORIZATION` 的错误体带 `needsAuthorization: { draftId, authorizeUrl }`；坏形状 → null。 */
async function needsAuthorizationOf(error: unknown): Promise<GrantNeedsAuthorizationView | null> {
  if (!(error instanceof HTTPError) || error.response.status !== 409) return null;
  const body: unknown = await error.response
    .clone()
    .json()
    .catch(() => null);
  const view = isRecord(body) ? body["needsAuthorization"] : null;
  return isRecord(view) &&
    typeof view["draftId"] === "string" &&
    typeof view["authorizeUrl"] === "string"
    ? { draftId: view["draftId"], authorizeUrl: view["authorizeUrl"] }
    : null;
}

export function createConnectorsApi(origin: string, accessToken: string) {
  const call = <T>(run: (client: Client) => Promise<T>) => request(origin, accessToken, run);
  return {
    /** 「连接」页（SIGLA-2390）：所有者的连接与每个 bot 的授予。 */
    connections: async (): Promise<readonly ConnectionView[]> =>
      (await call((client) => client.connectionsEndpoint())).connections,
    /** 设某个 bot 对某个连接的授予，回该连接的最新视图。 */
    setConnectionGrant: async (
      connectionId: string,
      botId: string,
      grant: {
        readonly level: GrantLevel;
        readonly writeMode?: WriteMode;
        /** 升 Write 要补授权时从哪一端交接（ADR-0290 §4）。 */
        readonly client?: ConnectClient;
      },
    ): Promise<SetConnectionGrantResult> => {
      try {
        const { connection } = await botContractClient(
          origin,
          accessToken,
          ENDPOINTS,
        ).setConnectionGrantEndpoint({ connectionId, botId, ...grant });
        return { kind: "updated", connection };
      } catch (error) {
        const view = await needsAuthorizationOf(error);
        if (view !== null) return { kind: "needs_authorization", view };
        throw new ConnectorsApiError(await failureOf(error));
      }
    },
    /** 「连接」页 Add 段（SIGLA-2391）：本环境能连、所有者还没连满的官方目录 connector。 */
    connectorCatalog: async () => (await call((client) => client.connectorsEndpoint())).connectors,
    /** 发起授权：建草稿、拿授权 URL（ADR-0295 §5 第 2 步）；给 `connectionId` 即重新授权该连接（Reconnect）。 */
    authorizeConnection: (
      connectorId: string,
      bots: readonly string[],
      client: ConnectClient,
      connectionId?: string,
    ) =>
      call((api) =>
        api.authorizeConnectionEndpoint(
          connectionId === undefined
            ? { connectorId, bots, client }
            : { connectorId, bots: [], client, connection: connectionId },
        ),
      ),
    /** 账号绑定（Telegram，ADR-0295 §7，SIGLA-2400）：建草稿、拿 `t.me` 绑定链接。 */
    linkConnection: (connectorId: string, bots: readonly string[], client: ConnectClient) =>
      call((api) => api.linkConnectionEndpoint({ connectorId, bots, client })),
    /**
     * Google Drive「添加文件」（SIGLA-2401）：一次性 Picker 页地址（bot 域名下，票据在 fragment）。壳按端在系统浏览器里打开。
     */
    startDrivePicker: async (connectionId: string, client: ConnectClient) => {
      const { pickerUrl } = await call((api) =>
        api.startDrivePickerEndpoint({ connectionId, client }),
      );
      if (!isPickerUrl(pickerUrl, origin)) throw new ConnectorsApiError("unknown");
      return pickerUrl;
    },
    /** 把一个文件移出 bot 的视野（Drive 上的文件不动，SIGLA-2401）。 */
    removeDriveFile: async (connectionId: string, fileId: string) => {
      await call((api) => api.removeDriveFileEndpoint({ connectionId, fileId }));
    },
    /** 草稿结果（ADR-0295 §6）。 */
    connectionDraft: async (draftId: string) =>
      (await call((api) => api.connectionDraftEndpoint({ draftId }))).draft,
    /** 带完成码看待确认的外部账号与默认别名（ADR-0302）。 */
    reviewConnectionDraft: async (draftId: string, code: string) =>
      (await call((api) => api.reviewConnectionDraftEndpoint({ draftId, code }))).draft,
    /** 带完成码确认新连接；别名不给即默认别名。 */
    confirmConnectionDraft: async (draftId: string, code: string, alias: string | undefined) =>
      (
        await call((api) =>
          api.confirmConnectionDraftEndpoint(
            alias === undefined ? { draftId, code } : { draftId, code, alias },
          ),
        )
      ).draft,
    /** 改别名（ADR-0295 §4）。 */
    renameConnection: async (connectionId: string, alias: string): Promise<ConnectionView> =>
      (await call((api) => api.renameConnectionEndpoint({ connectionId, alias }))).connection,
    /** 断开（ADR-0295 §8）。 */
    disconnectConnection: async (connectionId: string) => {
      await call((api) => api.disconnectConnectionEndpoint({ connectionId }));
    },
    /** 取消还在等 / 待确认的草稿。 */
    cancelConnectionDraft: async (draftId: string) => {
      await call((api) => api.cancelConnectionDraftEndpoint({ draftId }));
    },
  };
}

export type ConnectorsApi = ReturnType<typeof createConnectorsApi>;
