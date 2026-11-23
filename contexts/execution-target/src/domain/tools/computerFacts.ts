import { z } from "zod";

import type { FactsExtension, ToolFacts } from "@sigla/agent-tooling";

/**
 * 云电脑的 `ext` 键：`writesIntoComputer` = 往云电脑里写（执行命令 / 写文件 / 改文件）。上下文含不可训练内容时
 * 这类调用回 `restricted_content`、不执行（ADR-0300 §4）；读文件 / 导出产物照常（数据往外走）。
 */
export interface ComputerExt {
  readonly writesIntoComputer?: true;
}

/** 这个 tool 往云电脑里写吗（ADR-0300 §4 的 `restricted_content` 闸）。 */
export function writesIntoComputer(facts: ToolFacts): boolean {
  return (facts.ext ?? {})["writesIntoComputer"] === true;
}

/** 本 context 的事实扩展：组合根并进注册表（ADR-0327 §3）。 */
export const COMPUTER_FACTS_EXTENSION: FactsExtension = {
  fields: { writesIntoComputer: z.literal(true) },
};
