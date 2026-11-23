// connectors 出的线程卡片（`connection.*` / `google_drive.*`，SIG-234 从核心 `threadModel` 的分派迁来：卡由持有它的 context 发布解码与去重键，两壳把
// 各 context 的登记合成一张表交给 `@sigla/agent-tooling` 的 `threadCardsOf`）。
import type { ThreadCardKinds } from "@sigla/agent-tooling";

import {
  decodeConnectionGrantPermissionCard,
  decodeConnectionReconnectCard,
  type ConnectionGrantPermissionCard,
  type ConnectionReconnectCard,
} from "../connections/connectionCards";
import {
  decodeDriveRequestFilesCard,
  type DriveRequestFilesCard,
} from "../connectors/google-drive/driveCards";

export type ConnectorThreadCard =
  ConnectionReconnectCard | ConnectionGrantPermissionCard | DriveRequestFilesCard;

/** connectors 的卡片 kind 登记（解码 + 去重键）。 */
export const CONNECTOR_THREAD_CARD_KINDS: ThreadCardKinds<ConnectorThreadCard> = {
  "connection.reconnect": {
    decode: decodeConnectionReconnectCard,
    key: (card: ConnectionReconnectCard) => `connection.reconnect:${card.connectionId}`,
    summary: (card: ConnectionReconnectCard) => `${card.title}: reconnect needed`,
  },
  "connection.grant_permission": {
    decode: decodeConnectionGrantPermissionCard,
    key: (card: ConnectionGrantPermissionCard) =>
      `connection.grant_permission:${card.connectionId}:${card.botId}`,
    summary: (card: ConnectionGrantPermissionCard) => `${card.title}: permission needed`,
  },
  "google_drive.request_files": {
    decode: decodeDriveRequestFilesCard,
    key: (card: DriveRequestFilesCard) => `google_drive.request_files:${card.connectionId}`,
    summary: (card: DriveRequestFilesCard) => `${card.title}: choose files`,
  },
};
