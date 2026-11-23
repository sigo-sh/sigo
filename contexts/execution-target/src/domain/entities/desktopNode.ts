import type { DesktopNodeMirror } from "../value-objects/desktop/desktopNodeProtocol";

// 桌面节点（CONTEXT.md「桌面节点」，ADR-0262）：所有者 DO 里的一行，代表一台登记过的电脑。
//
// - `enrolling`：已发接入码（60 s 一次性），还没认领；
// - `active`：执行器带公钥认领过，可以换 ticket 连上来；
// - `revoked`：正在移除（置 revoked → 断开 → 删行，同一次 DO 调用内完成），外面看不到这一态的持久行。
//
// 节点行只住所有者 DO SQLite，不进 `USER_DB`。

export const DESKTOP_NODE_STATUSES = ["enrolling", "active", "revoked"] as const;
export type DesktopNodeStatus = (typeof DESKTOP_NODE_STATUSES)[number];

/** 接入码寿命（ADR-0262 §2）。 */
export const DESKTOP_NODE_ENROLLMENT_TTL_MS = 60_000;
/** 节点名上限（字符）。 */
export const DESKTOP_NODE_NAME_MAX = 64;

export interface DesktopNode {
  readonly nodeId: string;
  readonly name: string;
  /** 发起接入的电脑设备会话（`client = desktop`）；它结束 = 节点被移除（ADR-0262 §5）。 */
  readonly parentSessionId: string;
  readonly status: DesktopNodeStatus;
  /** Ed25519 公钥（raw 32 字节的 base64url）；`enrolling` 时为 null。 */
  readonly publicKey: string | null;
  readonly mirror: DesktopNodeMirror | null;
  /**
   * 远程关还没送达（ADR-0262 §3）：远程关时节点离线，下次握手先回 `4006`，送达即清（本机开关随之关掉，镜像同步置关）。
   * 远程打不开：没有别的路径清它。
   */
  readonly disabledRemotely: boolean;
  readonly appVersion: string | null;
  readonly lastSeenAt: string | null;
  readonly createdAt: string;
}

/**
 * 「允许 Bot 使用这台电脑」对外的值：本机开关开着（镜像）且没有待执行的远程关。三端显示与候选同用这一条。
 */
export function desktopNodeEnabled(node: DesktopNode): boolean {
  return !node.disabledRemotely && node.mirror?.enabled === true;
}

/**
 * 候选（规格 §3.2）：打开了「允许 Bot 使用这台电脑」且没被远程关的已认领节点。在线与否、能力可用与否、信任与否都不影响。
 */
export function desktopNodeIsCandidate(node: DesktopNode): boolean {
  return node.status === "active" && desktopNodeEnabled(node);
}

/**
 * 节点名去重（ADR-0261 §4）：所有者内唯一，默认取电脑名；重名时追加序号 `名字 (2)`、`名字 (3)`……（比较不分大小写、去首尾空白）。
 * 空名回落到 `Mac`；超长截断后再加序号，结果不超过 {@link DESKTOP_NODE_NAME_MAX}。
 */
export function uniqueDesktopNodeName(requested: string, taken: readonly string[]): string {
  const base = clip(requested.trim().replace(/\s+/g, " ") || "Mac", DESKTOP_NODE_NAME_MAX);
  const used = new Set(taken.map((name) => name.trim().toLowerCase()));
  if (!used.has(base.toLowerCase())) return base;
  for (let index = 2; ; index += 1) {
    const suffix = ` (${String(index)})`;
    const candidate = `${clip(base, DESKTOP_NODE_NAME_MAX - suffix.length)}${suffix}`;
    if (!used.has(candidate.toLowerCase())) return candidate;
  }
}

function clip(text: string, max: number): string {
  const chars = Array.from(text);
  return chars.length <= max ? text : chars.slice(0, max).join("").trimEnd();
}
