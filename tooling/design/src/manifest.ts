import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { z } from "zod";

import { DESIGN_DIR } from "./boards.ts";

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

function pathOf(path: readonly PropertyKey[]): string {
  return path
    .map((key, index) =>
      typeof key === "number" ? `[${key}]` : `${index === 0 ? "" : "."}${String(key)}`,
    )
    .join("");
}

/** 读 manifest 并用 zod 校验；错误带出字段路径和可读原因。 */
export function readManifest(root: string): ManifestRead {
  const file = join(root, MANIFEST_PATH);
  if (!existsSync(file)) return { ok: false, problems: [`缺少 ${MANIFEST_PATH}`] };
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    return { ok: false, problems: [`${MANIFEST_PATH} 不是合法 JSON：${String(error)}`] };
  }
  const parsed = manifestSchema.safeParse(raw);
  if (parsed.success) return { ok: true, manifest: parsed.data };
  return {
    ok: false,
    problems: parsed.error.issues.map(
      (issue) => `${MANIFEST_PATH} ${pathOf(issue.path) || "(根)"}：${issue.message}`,
    ),
  };
}

export function stateValues(value: string): string[] {
  return value.split(STATE_ALTERNATIVE);
}
