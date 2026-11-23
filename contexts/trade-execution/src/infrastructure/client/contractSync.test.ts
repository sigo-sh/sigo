import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

/** 名单取 `export type { … } from` 里的具名项。 */
function typeNames(file: string): string[] {
  const source = readFileSync(new URL(file, import.meta.url), "utf8");
  return [...source.matchAll(/export type \{([^}]*)\}/g)].flatMap((match) =>
    (match[1] ?? "")
      .split(",")
      .map((name) => name.trim())
      .filter((name) => name !== ""),
  );
}

describe("contract.ts 与 `.` 门的契约类型名单同步", () => {
  it("`.` 门导出 contract.ts 的每一个类型（`.` 不允许 `export *`，名单是手抄的）", () => {
    const published = new Set(typeNames("../../index.ts"));
    const missing = typeNames("../../contract.ts").filter((name) => !published.has(name));
    expect(missing).toEqual([]);
  });
});
