import { basenameOf } from "./computerArtifact";

// 用户上传进云电脑工作区（SIGLA-2204，ADR-0257 §8，规格 `docs/bot/computer.md` §3.5）：
// - 上传不是 tool：composer 附文件 → `/workspace/uploads/<文件名>`（重名追加序号）→ 用户消息带一行「Uploaded to `<path>`」；
// - 机器待机时先暂存 R2，下一次 `computer__*` 调用唤醒后先落盘再执行，上传本身不唤醒机器；
// - 文件按 untrusted 处理：读它的工具输出照常 nonce 包装（本文件不碰输出包装，只定路径 / 暂存键）。
//
// 纯函数：文件名清洗、重名序号、目标路径、R2 暂存键。执行（判运行中 / 写盘 / 落盘暂存）在 `BotComputer`。

/** 上传文件的固定目录（ADR-0257 §8）。 */
export const COMPUTER_UPLOAD_DIR = "/workspace/uploads";

/** 暂存对象在 R2 的前缀：`upload-staging/<ownerId>/`。 */
export function computerUploadStagingPrefix(ownerId: string): string {
  return `upload-staging/${ownerId}/`;
}

/** 一份暂存上传的 R2 键：`upload-staging/<ownerId>/<uploadId>/<urlencoded path>`。路径进键，list 时不用依赖 customMetadata。 */
export function computerUploadStagingKey(ownerId: string, uploadId: string, path: string): string {
  return `${computerUploadStagingPrefix(ownerId)}${uploadId}/${encodeURIComponent(path)}`;
}

/** 从暂存键取回目标路径；不是本前缀 / 形状不对回 null。 */
export function computerUploadStagedPathOf(ownerId: string, key: string): string | null {
  const prefix = computerUploadStagingPrefix(ownerId);
  if (!key.startsWith(prefix)) return null;
  const rest = key.slice(prefix.length);
  const at = rest.indexOf("/");
  if (at <= 0 || at === rest.length - 1) return null;
  try {
    const path = decodeURIComponent(rest.slice(at + 1));
    return path.startsWith(`${COMPUTER_UPLOAD_DIR}/`) ? path : null;
  } catch {
    return null;
  }
}

/**
 * 文件名清洗：只留最后一段（浏览器 / 桌面节点都可能带目录），去控制字符，压到 200 字符内。
 * 空名 / `.` / `..` 回 null（调用方回 `invalid_name`）。
 */
export function uploadFileName(raw: string): string | null {
  const last = basenameOf(raw.replaceAll("\\", "/"))
    // 控制字符（含 NUL）一律去掉：文件名要能安全落进 shell / 路径。
    .split("")
    .filter((character) => {
      const code = character.codePointAt(0) ?? 0;
      return code > 0x1f && code !== 0x7f;
    })
    .join("")
    .trim();
  if (last === "" || /^\.+$/.test(last)) return null;
  if (last.length <= 200) return last;
  const at = last.lastIndexOf(".");
  if (at <= 0 || at === last.length - 1) return last.slice(0, 200);
  const extension = last.slice(at);
  const budget = Math.max(1, 200 - extension.length);
  return `${last.slice(0, budget)}${extension}`;
}

/** 目标路径：第 0 份用原名，之后在扩展名前追加 `-N`（`notes.csv` → `notes-1.csv`）。 */
export function computerUploadPath(fileName: string, sequence = 0): string {
  if (sequence <= 0) return `${COMPUTER_UPLOAD_DIR}/${fileName}`;
  const at = fileName.lastIndexOf(".");
  const numbered =
    at <= 0
      ? `${fileName}-${String(sequence)}`
      : `${fileName.slice(0, at)}-${String(sequence)}${fileName.slice(at)}`;
  return `${COMPUTER_UPLOAD_DIR}/${numbered}`;
}

/** 从一条已存在的上传路径取回文件名（落盘重名时复用清洗口径）。 */
export function computerUploadFileNameOf(path: string): string {
  return basenameOf(path);
}

/** `BotOwner` → `BotComputer` 的上传请求（字节走结构化克隆，单文件 ≤ 25 MB）。 */
export interface ComputerUploadRequest {
  readonly fileName: string;
  readonly bytes: ArrayBuffer;
  /** 单文件上限（KV `computer.artifactMaxMb`，与产物同值）。 */
  readonly maxBytes: number;
}

/**
 * 上传结局：`staged` = 机器没在跑、先暂存 R2，等下一次 `computer__*` 唤醒后落盘。`owner_storage_full` = 所有者存储越过硬上限
 *（ADR-0328 §4，`BotOwner` 判，不到 `BotComputer`）。
 */
export type ComputerUploadResult =
  | { readonly ok: true; readonly path: string; readonly staged: boolean }
  | {
      readonly ok: false;
      readonly error:
        "too_large" | "invalid_name" | "unavailable" | "owner_storage_full" | "internal";
    };
