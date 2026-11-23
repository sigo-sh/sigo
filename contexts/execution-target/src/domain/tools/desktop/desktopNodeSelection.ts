import type { DesktopNodeView } from "../../value-objects/desktop/desktopNodeSettingsProtocol";

// 选电脑与包可见性（规格 `docs/bot/desktop-node.md` §3.2–§3.4，ADR-0261 §5 / ADR-0274 §2）：
// - 候选 = 打开了「允许 Bot 使用这台电脑」的节点；在线、能力可用、信任与否都**不影响**候选；
// - 没传 `node` 且只有 1 台：自动选；多台：`node_ambiguous`；传了对不上：`node_not_found`；两者都附候选列表；
// - 包可见性：至少一台节点开着开关，整个包可见；离线 / 停用 / 信任都不改可见集（prompt 前缀稳定）。

/** 候选列表里一项（模型据此问用户）：名字 + 在线 / 最后在线 / 信任。 */
export interface DesktopNodeCandidate {
  readonly name: string;
  readonly online: boolean;
  readonly lastSeenAt: string | null;
  readonly trusted: boolean;
}

export type DesktopNodeSelection =
  | { readonly ok: true; readonly node: DesktopNodeView }
  | {
      readonly ok: false;
      readonly error: "node_ambiguous" | "node_not_found";
      readonly candidates: readonly DesktopNodeCandidate[];
    };

/** 候选：开关开着的节点（远程关已送达的镜像也是关）。 */
export function desktopNodeCandidates(
  nodes: readonly DesktopNodeView[],
): readonly DesktopNodeView[] {
  return nodes.filter((node) => node.enabled);
}

/** 包可见性：至少一台开着开关（离线、能力停用、信任都不改）。 */
export function desktopPackVisible(nodes: readonly DesktopNodeView[]): boolean {
  return desktopNodeCandidates(nodes).length > 0;
}

/**
 * `node` 解析：按名字（不分大小写、去首尾空白）匹配，其次按 `nodeId`（模型极少用，给脚本 / 调试留一条路）。
 * 传空 = 没指定。`boundNodeId` 给 Routine 用：只解析到绑定的那一台（本票还没接 Routine，留参数）。
 */
export function selectDesktopNode(
  nodes: readonly DesktopNodeView[],
  requested: string | undefined,
  boundNodeId?: string,
): DesktopNodeSelection {
  const candidates = desktopNodeCandidates(nodes);
  const scoped =
    boundNodeId === undefined
      ? candidates
      : candidates.filter((node) => node.nodeId === boundNodeId);
  const list = candidates.map(candidateOf);
  const wanted = requested?.trim();
  if (wanted === undefined || wanted === "") {
    if (scoped.length === 1) return { ok: true, node: scoped[0]! };
    return scoped.length === 0
      ? { ok: false, error: "node_not_found", candidates: list }
      : { ok: false, error: "node_ambiguous", candidates: list };
  }
  const lower = wanted.toLowerCase();
  const node =
    scoped.find((candidate) => candidate.name.trim().toLowerCase() === lower) ??
    scoped.find((candidate) => candidate.nodeId === wanted);
  return node === undefined
    ? { ok: false, error: "node_not_found", candidates: list }
    : { ok: true, node };
}

function candidateOf(node: DesktopNodeView): DesktopNodeCandidate {
  return {
    name: node.name,
    online: node.online,
    lastSeenAt: node.lastSeenAt,
    trusted: node.trusted,
  };
}
