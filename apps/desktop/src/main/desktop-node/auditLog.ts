import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import type { AuditRecord } from "../../shared/executorChannel";

// 本机审计日志（规格 `docs/bot/desktop-node.md` §9，ADR-0271 §3，SIGLA-2260）：**只有 main 写**（执行器经 `MessagePort` 把记录
// 交来，自己碰不到文件），断言 JSON Lines、滚动保留 90 天、不上传；本机可查看 / 导出 / 清空。移除节点或登出时保留。
//
// 记什么（都不存输出与文件内容）：动作类别 + 目标（浏览器 host + path，去掉 query / fragment；文件路径；命令的 cwd 与完整命令）、
// 结果码、确认结果与由哪端批、后台命令启停与停止来源、信任与审批手机变化、安全信号、连接与断开。

/** 保留期：90 天（ADR-0271 §3）。 */
export const DESKTOP_AUDIT_RETENTION_MS = 90 * 24 * 60 * 60_000;
/** 最多回给渲染层的行数（查看页只做「最近」；全量走导出）。 */
export const DESKTOP_AUDIT_VIEW_LIMIT = 500;
/** 两次滚动清理之间至少隔这么久（每次写都扫全文件没必要）。 */
const PRUNE_INTERVAL_MS = 60 * 60_000;

export interface DesktopAuditLog {
  append(record: AuditRecord): void;
  /** 最近的行，新的在前（最多 {@link DESKTOP_AUDIT_VIEW_LIMIT} 条）。 */
  list(): AuditRecord[];
  /** 文件原文（JSON Lines），给「导出」。没有记录时是空串。 */
  exportJsonLines(): string;
  /** 清空（保留文件本身）。 */
  clear(): void;
}

type WithAt = { readonly at?: unknown };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 行 → 记录：坏行 / 不是对象 / 没有 `at` 一律丢（坏文件不挡查看）。 */
function parseLines(text: string): AuditRecord[] {
  const records: AuditRecord[] = [];
  for (const line of text.split("\n")) {
    if (line === "") continue;
    try {
      const parsed: unknown = JSON.parse(line);
      if (!isRecord(parsed) || typeof (parsed as WithAt).at !== "string") continue;
      records.push(parsed as AuditRecord);
    } catch {
      continue;
    }
  }
  return records;
}

function retained(records: readonly AuditRecord[], now: number): AuditRecord[] {
  return records.filter((record) => {
    const at = Date.parse(record.at);
    // 时间读不懂的行按「老」处理：不删，保留（宁可多留，不误删证据）。
    return Number.isNaN(at) || now - at <= DESKTOP_AUDIT_RETENTION_MS;
  });
}

/**
 * `file` 是 userData 下的 `desktop-audit.log`（0600）。滚动清理在写入时顺带做（每小时至多一次），读取时也过一遍，
 * 免得长时间没写日志的机器一直看到过期行。
 */
export function createDesktopAuditLog({
  file,
  now = () => new Date(),
}: {
  file: string;
  now?: () => Date;
}): DesktopAuditLog {
  let lastPrune = 0;

  const read = (): AuditRecord[] => {
    try {
      return existsSync(file) ? parseLines(readFileSync(file, "utf8")) : [];
    } catch {
      return [];
    }
  };

  const prune = (records: readonly AuditRecord[]): AuditRecord[] => {
    const kept = retained(records, now().getTime());
    if (kept.length === records.length) return [...kept];
    try {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, kept.map((record) => `${JSON.stringify(record)}\n`).join(""), {
        mode: 0o600,
      });
    } catch {
      // 清理失败不影响新记录：下次再试。
    }
    return kept;
  };

  return {
    append(record) {
      try {
        mkdirSync(dirname(file), { recursive: true });
        appendFileSync(file, `${JSON.stringify(record)}\n`, { mode: 0o600 });
      } catch {
        // 写失败只能放弃这一条：审计不能把动作打挂。
        return;
      }
      const at = now().getTime();
      if (at - lastPrune < PRUNE_INTERVAL_MS) return;
      lastPrune = at;
      // 每次启动 / 每小时一次：读一遍顺带滚动。
      prune(read());
    },
    list() {
      const kept = prune(read());
      return kept.slice(-DESKTOP_AUDIT_VIEW_LIMIT).reverse();
    },
    exportJsonLines() {
      const kept = prune(read());
      return kept.map((record) => `${JSON.stringify(record)}\n`).join("");
    },
    clear() {
      try {
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, "", { mode: 0o600 });
      } catch {
        // 清不掉就留着：不抛，渲染层按成功显示（下次再清）。
      }
      lastPrune = 0;
    },
  };
}
