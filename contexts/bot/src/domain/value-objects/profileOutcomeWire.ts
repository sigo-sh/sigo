// 画像写入结果（`ProfileWriteOutcome`，SIGLA-2022）的带守卫解码：服务端从审批表读回的执行结果、客户端从 tool 输出 / 回执 / 撤销回包
// 读到的都走这一份，不各自 `as`。零运行时依赖（只用 wireGuards），经 `.` 门给两壳。
import { isOneOf, isRecord } from "@sigla/shared-kernel/server";

import {
  PROFILE_WRITE_REJECTIONS,
  type ProfileEntryChange,
  type ProfileWriteOutcome,
} from "./proposalProtocol";

export function decodeProfileEntryChange(value: unknown): ProfileEntryChange | null {
  if (
    !isRecord(value) ||
    typeof value["entryId"] !== "string" ||
    typeof value["revision"] !== "number" ||
    typeof value["body"] !== "string"
  )
    return null;
  const base = { entryId: value["entryId"], revision: value["revision"], body: value["body"] };
  switch (value["kind"]) {
    case "added":
      return { kind: "added", ...base };
    case "retired":
      return { kind: "retired", ...base };
    case "replaced": {
      const before = value["before"];
      if (
        !isRecord(before) ||
        typeof before["entryId"] !== "string" ||
        typeof before["body"] !== "string"
      )
        return null;
      return {
        kind: "replaced",
        ...base,
        before: { entryId: before["entryId"], body: before["body"] },
      };
    }
    default:
      return null;
  }
}

/** 写成了 / 被拒两种形状；别的（含执行意外出错的 `internal`）→ null。 */
export function decodeProfileWriteOutcome(value: unknown): ProfileWriteOutcome | null {
  if (!isRecord(value) || typeof value["message"] !== "string") return null;
  const message = value["message"];
  if (value["ok"] === true) {
    const change = decodeProfileEntryChange(value["change"]);
    const undoneAt = value["undoneAt"];
    if (change === null || (undoneAt !== null && typeof undoneAt !== "string")) return null;
    return { ok: true, change, undoneAt, message };
  }
  return value["ok"] === false && isOneOf(PROFILE_WRITE_REJECTIONS, value["error"])
    ? { ok: false, error: value["error"], message }
    : null;
}
