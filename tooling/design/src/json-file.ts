import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import type { z } from "zod";

/** 读一个仓库内 JSON 文件并用 schema 收窄；缺失、不是合法 JSON、不符合 schema 分开返回，不抛错。 */
export type JsonRead<T> =
  | { status: "ok"; data: T }
  | { status: "missing" }
  | { status: "invalid"; problems: string[] };

/** zod 问题路径写成 `entries[0].platform`；根上的问题写成 `(根)`。 */
export function issuePath(path: readonly PropertyKey[]): string {
  const text = path
    .map((key, index) =>
      typeof key === "number" ? `[${key}]` : `${index === 0 ? "" : "."}${String(key)}`,
    )
    .join("");
  return text || "(根)";
}

/** `path` 相对仓库根，问题消息以它开头。 */
export function readJsonFile<Schema extends z.ZodType>(
  root: string,
  path: string,
  schema: Schema,
): JsonRead<z.output<Schema>> {
  const file = join(root, path);
  if (!existsSync(file)) return { status: "missing" };
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    return { status: "invalid", problems: [`${path} 不是合法 JSON：${String(error)}`] };
  }
  const parsed = schema.safeParse(raw);
  if (parsed.success) return { status: "ok", data: parsed.data };
  return {
    status: "invalid",
    problems: parsed.error.issues.map(
      (issue) => `${path} ${issuePath(issue.path)}：${issue.message}`,
    ),
  };
}
