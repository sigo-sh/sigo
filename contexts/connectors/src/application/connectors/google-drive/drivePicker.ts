import { ConnectorToolError } from "@sigla/agent-tooling";

import { API_BASE, DRIVE_PICKER_PAGE_PATH } from "../../../contract/base";
import type { Connection } from "../../../domain/connections/connection";
import type { ConnectClient } from "../../../domain/connections/connectionDraft";
import {
  DRIVE_FILE_ID_PATTERN,
  DRIVE_FILES_MAX,
  GOOGLE_DRIVE_CONNECTOR_ID,
  pickerTokenScopesAllowed,
} from "../../../domain/connectors/google-drive/googleDriveTools";
import {
  getFileMeta,
  type DriveApi,
} from "../../../infrastructure/connectors/google-drive/googleDriveApi";
import type { GooglePickerConfig } from "../../../infrastructure/connectors/google/googleOAuth";
import type { ConnectorsDb } from "../../../infrastructure/sqlite/connectorsDatabase";

// 「添加文件」的 Picker 会话（SIGLA-2401，ADR-0291 §3.3）：所有者在连接详情 / 「去选文件」卡上点开 → 发起端拿到 bot 域名下
// `/connect/drive-picker#t=<票据>` → 在系统浏览器里打开（同授权交接的三端路径）→ 页面凭票据领一次这个连接的 access token 开 Google
// Picker → 选完把文件 id 交回 → 这里逐个向 Drive 核过（`drive.file` 下这个 app 看得到才算）再写进连接的文件清单。
// - 票据：32 字节随机，只存 SHA-256；10 分钟；`issued → opened`（领 token，只能一次）→ `done`（交回选择，只能一次）。
// - Picker 必须拿 OAuth access token（`PickerBuilder.setOAuthToken`），所以 token 会到所有者自己的浏览器里；只给领一次，页面不存。
// - 文件名、类型、共享状态以 Drive 回的为准，不信页面交上来的。
// 判官：https://developers.google.com/workspace/drive/picker/guides/sample

export const DRIVE_PICKER_TTL_MS = 10 * 60 * 1000;
/** 页面一次交回的文件数上限。 */
export const DRIVE_PICK_MAX = 20;
/** 票据：32 字节 base64url。 */
export const DRIVE_PICKER_TICKET_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export interface DrivePickerDeps {
  readonly db: () => ConnectorsDb;
  /** 本环境的 Picker 浏览器配置与加载脚本；没配 → null（Drive 在本环境不可用）。 */
  readonly picker: () => { readonly config: GooglePickerConfig; readonly scriptUrl: string } | null;
  /** 连接当下有效的 access token（必要时先刷新）；连接失效抛 {@link ConnectorToolError}。 */
  readonly accessToken: (connection: Connection) => Promise<string>;
  /** 连接的 Drive 句柄（核文件用）；没配 → null。 */
  readonly api: (connection: Connection) => Promise<DriveApi | null>;
  readonly now: () => Date;
}

export type StartPickerResult =
  | { readonly ok: true; readonly ticket: string; readonly expiresAt: string }
  | { readonly ok: false; readonly reason: "connection_not_found" | "connector_unavailable" };

export interface OpenedPicker {
  readonly accessToken: string;
  readonly apiKey: string;
  readonly appId: string;
  readonly scriptUrl: string;
  readonly client: ConnectClient;
}

export type CompletePickerResult =
  | { readonly ok: true; readonly added: number; readonly client: ConnectClient }
  | { readonly ok: false };

function base64url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

export async function hashPickerTicket(ticket: string): Promise<string> {
  const digest = new Uint8Array(
    await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(`sigla-bot:drive-picker:${ticket}`),
    ),
  );
  return [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export class DrivePickerService {
  private readonly deps: DrivePickerDeps;

  constructor(deps: DrivePickerDeps) {
    this.deps = deps;
  }

  private driveConnection(connectionId: string): Connection | null {
    const connection = this.deps.db().connections.get(connectionId);
    return connection !== null &&
      connection.connectorId === GOOGLE_DRIVE_CONNECTOR_ID &&
      connection.status === "active"
      ? connection
      : null;
  }

  /** 发一张票据（所有者会话里调用）。 */
  async start(connectionId: string, client: ConnectClient): Promise<StartPickerResult> {
    if (this.driveConnection(connectionId) === null) {
      return { ok: false, reason: "connection_not_found" };
    }
    if (this.deps.picker() === null) return { ok: false, reason: "connector_unavailable" };
    const ticket = base64url(crypto.getRandomValues(new Uint8Array(32)));
    const expiresAt = new Date(this.deps.now().getTime() + DRIVE_PICKER_TTL_MS);
    this.deps.db().driveFiles.issueSession({
      ticketHash: await hashPickerTicket(ticket),
      connectionId,
      client,
      expiresAt,
    });
    return { ok: true, ticket, expiresAt: expiresAt.toISOString() };
  }

  /** 页面凭票据领 Picker 配置与 access token（只能一次）。票据不对 / 过期 / 用过 / 连接不在 → null。 */
  async open(ticket: string): Promise<OpenedPicker | null> {
    if (!DRIVE_PICKER_TICKET_PATTERN.test(ticket)) return null;
    const picker = this.deps.picker();
    if (picker === null) return null;
    const session = this.deps
      .db()
      .driveFiles.advanceSession(await hashPickerTicket(ticket), "issued", "opened");
    if (session === null) return null;
    const connection = this.driveConnection(session.connectionId);
    if (connection === null) return null;
    // 交给浏览器的 token 只许带 drive.file + 身份类（SIGLA-2380 review 第 6 条）
    if (!pickerTokenScopesAllowed(connection.scopes)) return null;
    let accessToken: string;
    try {
      accessToken = await this.deps.accessToken(connection);
    } catch {
      return null;
    }
    return {
      accessToken,
      apiKey: picker.config.apiKey,
      appId: picker.config.appId,
      scriptUrl: picker.scriptUrl,
      client: session.client,
    };
  }

  /** 页面交回选择（只能一次）：逐个向 Drive 核过再写进清单。 */
  async complete(ticket: string, fileIds: readonly string[]): Promise<CompletePickerResult> {
    if (!DRIVE_PICKER_TICKET_PATTERN.test(ticket)) return { ok: false };
    const session = this.deps
      .db()
      .driveFiles.advanceSession(await hashPickerTicket(ticket), "opened", "done");
    if (session === null) return { ok: false };
    const connection = this.driveConnection(session.connectionId);
    const api = connection === null ? null : await this.deps.api(connection);
    if (connection === null || api === null) return { ok: false };
    const files = this.deps.db().driveFiles;
    let added = 0;
    for (const fileId of new Set(fileIds)) {
      if (!DRIVE_FILE_ID_PATTERN.test(fileId)) continue;
      const existing = files.get(connection.connectionId, fileId);
      if (existing === null && files.count(connection.connectionId) >= DRIVE_FILES_MAX) break;
      try {
        const meta = await getFileMeta(api, fileId);
        if (meta.trashed) continue;
        files.upsert({
          connectionId: connection.connectionId,
          fileId: meta.fileId,
          name: meta.name,
          mimeType: meta.mimeType,
          source: existing?.source ?? "picked",
          shared: meta.shared,
        });
        added += 1;
      } catch (error) {
        // 这个 app 看不到（没真的在 Picker 里授权）/ 不存在：跳过；连接级失败停下。
        if (error instanceof ConnectorToolError && error.code === "invalid_input") continue;
        break;
      }
    }
    return { ok: true, added, client: session.client };
  }
}

/**
 * Picker 页 URL fragment 里的票据：`<所有者 id 去横杠的 32 位 hex>.<票据 43 位 base64url>`。所有者 id 只用来把请求路由到所有者 DO，
 * 凭的是票据（一次性、10 分钟、DO 里只存哈希）。坏形状 → null。
 */
export function parseDrivePickerTicket(
  value: unknown,
): { readonly ownerId: string; readonly ticket: string } | null {
  if (typeof value !== "string") return null;
  const match = /^([0-9a-f]{32})\.([A-Za-z0-9_-]{43})$/.exec(value);
  if (match === null) return null;
  const [, hex = "", ticket = ""] = match;
  const ownerId = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  return { ownerId, ticket };
}

/** 发起端打开的 Picker 页地址（票据放 fragment：不进任何服务器日志、不随 Referer 外带）。 */
export function drivePickerUrl(origin: string, ownerId: string, ticket: string): string {
  return `${origin}${DRIVE_PICKER_PAGE_PATH}#t=${ownerId.replaceAll("-", "")}.${ticket}`;
}

/** Picker 页相对 `/v1` 的路径（apps/bot 路由在 `/v1` 子 app 里按它挂；完整地址见契约 `DRIVE_PICKER_PAGE_PATH`）。 */
export const DRIVE_PICKER_PATH = DRIVE_PICKER_PAGE_PATH.slice(API_BASE.length);
