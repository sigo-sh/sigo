/**
 * 两来源 × 四谓词全矩阵（SIGLA-1481 AC，ADR-0182 收成二元）。期望值按 CONTEXT.md「账户来源」表**逐列**抄写
 * （每条谓词列出为真的来源），与实现里按结构事实推出的写法是两种写法——抄错一格两边对不上就红。
 */
import { describe, expect, it } from "vitest";

import {
  ACCOUNT_SOURCE_KINDS,
  canBackup,
  canExportKey,
  canHoldAgent,
  canSignMaster,
  type AccountSourceKind,
} from "./accountSource";

const PREDICATES = {
  canSignMaster,
  canHoldAgent,
  canBackup,
  canExportKey,
} as const;

/** 每条谓词为真的来源集合；不在集合里的一律为假。`Record` 让 tsc 管谓词穷尽。 */
const TRUE_FOR: Record<keyof typeof PREDICATES, readonly AccountSourceKind[]> = {
  canSignMaster: ["localSeed", "importedKey"],
  canHoldAgent: ["localSeed", "importedKey"],
  canBackup: ["localSeed", "importedKey"],
  canExportKey: ["localSeed", "importedKey"],
};

const CELLS = ACCOUNT_SOURCE_KINDS.flatMap((kind) =>
  (Object.keys(PREDICATES) as (keyof typeof PREDICATES)[]).map(
    (predicate) => [kind, predicate, TRUE_FOR[predicate].includes(kind)] as const,
  ),
);

describe("accountSource 能力谓词（两来源 × 四谓词）", () => {
  it("矩阵 8 格齐全", () => {
    expect(CELLS).toHaveLength(8);
  });

  it.each(CELLS)("%s · %s = %s", (kind, predicate, expected) => {
    expect(PREDICATES[predicate]({ kind })).toBe(expected);
  });
});
