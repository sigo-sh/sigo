import { z } from "zod";

import type { ToolContract } from "./toolFacts";

// 给模型的 tool 定义（名字 + description + 入参 JSON Schema）与其 token 估算（ADR-0294 §2 / §6 定额）。
// 按 token 不按个数：少数大 schema 的 tool 也算得进去。估算取「4 字符 ≈ 1 token」——各家 tokenizer 不同，
// 不求精确，只求同一份定义在不同 provider 下判定稳定。

/** 粗估：每 token 约 4 字符（英文 + JSON）。 */
const CHARS_PER_TOKEN = 4;

/**
 * 常驻集定额（ADR-0294 §2）：最坏情况（所有门都开）每个 step 都直接给模型的 tool 至多这么多个、定义合计至多这么多 token。
 * 对清单的断言，装配期不过即 Worker 启动失败；调它要过评审，故进代码常量、不进 KV。
 * 12,000 → 12,100（SIGLA-2480）：ADR-0307 §4.2 把 `read_skill`（≈ 85 token，只在有可用 skill 时出现）计入常驻集，原余量 ≈ 58 token 放不下；
 * 按最坏情况只上调到放得下为止。
 * 12,100 → 12,200（SIGLA-2492）：ADR-0307 §9.1 让常驻的 `propose_routine` / `propose_routine_update` 各多一个 `skills` 入参（约束放 refine、不进 schema，
 * 合计 ≈ 70 token），原余量放不下；同样只上调到放得下为止。
 * 12,200 → 12,250（SIGLA-2091）：`hl__get_account` 描述补资金费符号约定（output schema 注释到不了模型，≈ 16 token），
 * 原余量 ≈ 1 token 放不下；同样只上调到放得下为止。
 */
export const RESIDENT_TOOL_LIMIT = 30;
export const RESIDENT_TOKEN_LIMIT = 12_250;

/** 官方 Connector 清单里单个 tool 的定义上限（ADR-0294 §2），装配期断言。 */
export const CONNECTOR_TOOL_TOKEN_LIMIT = 1_000;

/** 每个 bot 的已加载集上限（ADR-0294 §6）：个数与定义合计，超了按 LRU 淘汰。 */
export const LOADED_TOOL_LIMIT = 30;
export const LOADED_TOKEN_LIMIT = 12_000;

/** 入参 JSON Schema（按输入侧导出，`tool_search` 命中项附它）。 */
export function toolInputJsonSchema(contract: ToolContract): Record<string, unknown> {
  if (contract.inputJsonSchema !== undefined) return { ...contract.inputJsonSchema };
  return z.toJSONSchema(contract.input, { io: "input", unrepresentable: "any" });
}

export function toolDefinitionTokens(contract: ToolContract): number {
  const definition = JSON.stringify({
    name: contract.name,
    description: contract.description,
    parameters: toolInputJsonSchema(contract),
  });
  return definition.length / CHARS_PER_TOKEN;
}
