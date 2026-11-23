import type { InfoClient } from "@nktkas/hyperliquid";
import { describe, expect, it, vi } from "vitest";

import { PerpsInfoRepository } from "./PerpsInfoRepository";

function repositoryFor(
  metas: ReadonlyArray<unknown>,
  dexs: ReadonlyArray<unknown> | Error,
): PerpsInfoRepository {
  const allPerpMetas = vi.fn().mockResolvedValue(metas);
  const perpDexs =
    dexs instanceof Error ? vi.fn().mockRejectedValue(dexs) : vi.fn().mockResolvedValue(dexs);
  return new PerpsInfoRepository({ allPerpMetas, perpDexs } as unknown as InfoClient);
}

describe("PerpsInfoRepository.getPerpDexMultiverse（collateral 投影）", () => {
  it("按官方 perpDexs/allPerpMetas 同序关系发布每个 DEX 的 collateral token", async () => {
    const repository = repositoryFor(
      [
        { collateralToken: 0, universe: [], marginTables: [] },
        { collateralToken: 5, universe: [], marginTables: [] },
        { collateralToken: 150, universe: [], marginTables: [] },
      ],
      [null, { name: "xyz" }, { name: "hype" }],
    );

    const { collateralTokens, dexRosterComplete } = await repository.getPerpDexMultiverse();

    expect(collateralTokens).toEqual(
      new Map([
        ["", 0],
        ["xyz", 5],
        ["hype", 150],
      ]),
    );
    expect(dexRosterComplete).toBe(true);
  });

  it("perpDexs 挂掉（429）时名单判为不完整——collateral map 只剩主 DEX，不能当成齐了", async () => {
    const repository = repositoryFor(
      [
        { collateralToken: 0, universe: [], marginTables: [] },
        { collateralToken: 5, universe: [], marginTables: [] },
      ],
      new Error("429 Too Many Requests"),
    );

    const { collateralTokens, dexRosterComplete } = await repository.getPerpDexMultiverse();

    expect(dexRosterComplete).toBe(false);
    expect([...collateralTokens.keys()]).toEqual([""]);
  });

  it("只有主 DEX 一份 meta 时，perpDexs 挂掉仍判不完整——同序没断裂也不能算名单齐了", async () => {
    // 这条是 `perpDexs` 调用成功与否那一条判据的**独有**路径：metas 只有主 DEX，
    // 同序守卫永不触发，唯一能把名单判成残缺的就是「这次 perpDexs 失败了」。
    const repository = repositoryFor(
      [{ collateralToken: 0, universe: [], marginTables: [] }],
      new Error("429 Too Many Requests"),
    );

    const { collateralTokens, dexRosterComplete } = await repository.getPerpDexMultiverse();

    expect(dexRosterComplete).toBe(false);
    expect([...collateralTokens.keys()]).toEqual([""]);
  });

  it("同序断裂（index > 0 的 meta 取不到 dex 名）同样判为不完整", async () => {
    const repository = repositoryFor(
      [
        { collateralToken: 0, universe: [], marginTables: [] },
        { collateralToken: 5, universe: [], marginTables: [] },
      ],
      [null],
    );

    const { collateralTokens, dexRosterComplete } = await repository.getPerpDexMultiverse();

    expect(dexRosterComplete).toBe(false);
    expect([...collateralTokens.keys()]).toEqual([""]);
  });

  it("meta 为 null 的槽位不算断裂——名单仍完整", async () => {
    const repository = repositoryFor(
      [{ collateralToken: 0, universe: [], marginTables: [] }, null],
      [null, { name: "xyz" }],
    );

    const { collateralTokens, dexRosterComplete } = await repository.getPerpDexMultiverse();

    expect(dexRosterComplete).toBe(true);
    expect([...collateralTokens.keys()]).toEqual([""]);
  });
});
