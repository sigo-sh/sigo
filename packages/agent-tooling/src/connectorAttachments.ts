import { z } from "zod";

// connector 写 tool 的附件契约（ADR-0300 §5，SIGLA-2407）：要带文件时（Telegram 发图、Drive 上传、Notion 附件），入参只收云电脑产物的
// id（`computer__export_artifact` 的结果），字段名统一 `artifactIds`。不收工作区路径或桌面路径：产物已在电脑外（R2）、内容固定、所有者在
// 线程里看得到，确认卡能预览它；工作区路径在批准与执行之间会变。带产物附件的写一律人审（不进 ADR-0292 的自动档：附件内容来自云电脑输出，
// 属 (c) 级，判不了是否惰性），由对外写闸按 `tainted_payload` 转人审。

/** 写 tool 入参里带附件的唯一字段名。 */
export const CONNECTOR_ATTACHMENTS_FIELD = "artifactIds";

/** 一次写至多带这么多个产物（每 Run 产物上限同为 10，ADR-0257 §8）。 */
export const CONNECTOR_ATTACHMENTS_MAX = 10;

/** `artifactIds` 的入参 schema：写 tool 声明附件时照抄它。 */
export const ConnectorAttachmentsSchema = z
  .array(z.uuid())
  .min(1)
  .max(CONNECTOR_ATTACHMENTS_MAX)
  .describe(
    "Files to attach: artifactId values returned by computer__export_artifact. Workspace or desktop paths are not accepted; export the file first.",
  );

/**
 * 入参里像「从电脑带文件过去」的字段名：附件 / 路径 / 上传 / 原始字节，以及裸的 `file(s)` / `image(s)` / `media`（`artifactIds` 以外一律不许，
 * 装配期断言）。对方系统里已有对象的 id（如 Drive 的 `fileId`）不是附件，不拦。
 */
const FILE_LIKE_FIELD = /attach|path|upload|base64|bytes|^(files?|images?|media|fileContents?)$/i;

/**
 * 写 tool 入参（对象 schema 的顶层键）是否违反附件契约：返回违规的字段名（空 = 合规）。只看顶层：附件字段按约定就放在顶层。
 */
export function attachmentContractViolations(inputKeys: readonly string[]): string[] {
  return inputKeys.filter(
    (key) => key !== CONNECTOR_ATTACHMENTS_FIELD && FILE_LIKE_FIELD.test(key),
  );
}

/** 这次写带了产物附件吗（入参里 `artifactIds` 非空）。 */
export function hasArtifactAttachments(input: unknown): boolean {
  if (typeof input !== "object" || input === null) return false;
  const value = (input as Record<string, unknown>)[CONNECTOR_ATTACHMENTS_FIELD];
  return Array.isArray(value) && value.length > 0;
}
