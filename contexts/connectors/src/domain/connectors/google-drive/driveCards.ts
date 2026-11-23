// Google Drive 的「去选文件」聊天卡（SIGLA-2401，ADR-0291 §3.3）。零运行时依赖：服务端写进 `google_drive__request_files` 结果的
// `cards`，两壳经 `threadCardsOf` 解码渲染。

/**
 * `google_drive.request_files`：壳上「Choose files」就地打开 Picker（同授权交接的三端路径），选完写进这个连接的文件清单。只带不透明
 * id、connector 品牌名与所有者起的别名——都不是外部内容；模型不能往卡上写字。
 */
export interface DriveRequestFilesCardWire {
  readonly kind: "google_drive.request_files";
  readonly connectionId: string;
  readonly connectorId: string;
  /** connector 品牌名（`Google Drive`），不进 i18n。 */
  readonly title: string;
  readonly alias: string;
}

export type DriveRequestFilesCard = DriveRequestFilesCardWire;

const ID_PATTERN = /^[0-9a-f-]{36}$/;
const ALIAS_PATTERN = /^[a-z0-9-]{1,32}$/;

/** 坏形状 → null（壳退回兜底卡）。 */
export function decodeDriveRequestFilesCard(
  value: Readonly<Record<string, unknown>>,
): DriveRequestFilesCard | null {
  const { connectionId, connectorId, title, alias } = value;
  if (
    typeof connectionId !== "string" ||
    !ID_PATTERN.test(connectionId) ||
    connectorId !== "google_drive" ||
    typeof title !== "string" ||
    title === "" ||
    title.length > 64 ||
    typeof alias !== "string" ||
    !ALIAS_PATTERN.test(alias)
  ) {
    return null;
  }
  return { kind: "google_drive.request_files", connectionId, connectorId, title, alias };
}
