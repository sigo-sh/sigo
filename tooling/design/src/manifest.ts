import { z } from "zod";

import { DESIGN_DIR } from "./boards.ts";
import { readJsonFile } from "./json-file.ts";

export const MANIFEST_PATH = `${DESIGN_DIR}/manifest.json`;

export const PLATFORMS = ["desktop", "web", "ios", "ipad", "android"] as const;
export const STATUSES = ["implemented", "partial", "not-started"] as const;

/** state 里一个属性可写多个取值，用 `|` 分隔（如 `"true|false"`），表示这条记录对这些取值都成立。 */
export const STATE_ALTERNATIVE = "|";

const ticketSchema = z
  .string({ error: "每条偏差都要带票号 ticket" })
  .regex(/^SIGO-\d+$/, { error: "票号写成 SIGO-<n>" });

const deviationSchema = z.strictObject({
  what: z.string().trim().min(1, { error: "偏差要写 what（和画板哪里不同）" }),
  why: z.string().trim().min(1, { error: "偏差要写 why（为什么这样做）" }),
  ticket: ticketSchema,
});

const targetSchema = z.strictObject({
  route: z.string().min(1).optional(),
  component: z
    .string()
    .regex(/^[^#\s]+#[A-Za-z_$][\w$]*$/, { error: "component 写成 <仓库相对路径>#<导出名>" })
    .optional(),
});

export const boardEntrySchema = z.strictObject({
  board: z.string().min(1),
  state: z.record(z.string(), z.string().min(1)),
  platform: z.enum(PLATFORMS),
  target: targetSchema,
  fixture: z.string().min(1).optional(),
  status: z.enum(STATUSES),
  deviations: z.array(deviationSchema),
});

export const manifestSchema = z.strictObject({
  $comment: z.string().optional(),
  entries: z.array(boardEntrySchema),
});

export type BoardEntry = z.infer<typeof boardEntrySchema>;
export type Manifest = z.infer<typeof manifestSchema>;
export type Platform = BoardEntry["platform"];
export type Status = BoardEntry["status"];

export type ManifestRead = { ok: true; manifest: Manifest } | { ok: false; problems: string[] };

/** 读 manifest 并用 zod 校验；错误带出字段路径和可读原因。 */
export function readManifest(root: string): ManifestRead {
  const read = readJsonFile(root, MANIFEST_PATH, manifestSchema);
  if (read.status === "ok") return { ok: true, manifest: read.data };
  if (read.status === "missing") return { ok: false, problems: [`缺少 ${MANIFEST_PATH}`] };
  return { ok: false, problems: read.problems };
}

export function stateValues(value: string): string[] {
  return value.split(STATE_ALTERNATIVE);
}
