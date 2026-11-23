// 云电脑产物卡（`computer.artifact`，SIGLA-2203，SIG-234 从核心 `threadModel` 迁来：卡由执行端发布解码与去重键，两壳把各 context 的登记合成一张表交给
// `@sigla/agent-tooling` 的 `threadCardsOf`）。只认展示字段；字节从下载接口现取，卡片里不带 URL。
import type { ThreadCardKinds } from "@sigla/agent-tooling";

import type { ComputerArtifactCard } from "../tools/computer/computerArtifact";
import type { ExecutionTarget } from "../tools/executionTarget";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isText(value: unknown): value is string {
  return typeof value === "string" && value !== "";
}

function isCountOrNull(value: unknown): value is number | null {
  return value === null || (typeof value === "number" && Number.isInteger(value) && value >= 0);
}

/** 执行端（ADR-0261 §8）：认不出的 kind（旧壳遇到新执行端）取 null——卡片照常渲染，只不标执行端。 */
function decodeExecutionTarget(value: unknown): ExecutionTarget | null {
  if (!isRecord(value)) return null;
  const kind = value["kind"];
  if (kind === "computer") return { kind: "computer" };
  const nodeId = value["nodeId"];
  const name = value["name"];
  if (kind === "desktop" && isText(nodeId) && isText(name)) {
    return { kind: "desktop", nodeId, name };
  }
  return null;
}

/** 产物卡（SIGLA-2203）：只认展示字段；字节从下载接口现取，卡片里不带 URL。 */
function decodeComputerArtifactCard(value: Record<string, unknown>): ComputerArtifactCard | null {
  const { artifactId, name, fileName, mime, sizeBytes, preview } = value;
  if (!isText(artifactId) || !isText(name) || !isText(fileName) || !isText(mime)) return null;
  if (!isCountOrNull(sizeBytes) || sizeBytes === null) return null;
  if (typeof preview !== "boolean") return null;
  return {
    kind: "computer.artifact",
    artifactId,
    name,
    fileName,
    mime,
    sizeBytes,
    preview,
    executionTarget: decodeExecutionTarget(value["executionTarget"]),
  };
}

/** `computer.*` 卡片 kind 的登记（解码 + 去重键）。 */
export const COMPUTER_THREAD_CARD_KINDS: ThreadCardKinds<ComputerArtifactCard> = {
  "computer.artifact": {
    decode: decodeComputerArtifactCard,
    key: (card: ComputerArtifactCard) => `computer.artifact:${card.artifactId}`,
    summary: (card: ComputerArtifactCard) => `File: ${card.fileName}`,
  },
};

/**
 * 卡片的执行端（ADR-0261 §8）：卡片外壳的通用字段，壳在卡头渲染「在 <名字> 上」。当前只有云电脑卡带；其余 kind 与解码侧认不出的执行端都是 null（不标）。
 */
export function executionTargetOf(card: { readonly kind: string }): ExecutionTarget | null {
  return "executionTarget" in card ? (card as ComputerArtifactCard).executionTarget : null;
}
