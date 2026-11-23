import { createHash } from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it, vi } from "vitest";

import { CARD_GROUPS, loadCards } from "./cards";
import {
  KIT_MARKER,
  KIT_THEMES,
  kitBoardFile,
  renderDsPreview,
  renderKitBoard,
  renderKitBoards,
} from "./kit";
import { boardHeight } from "./kit-layout";

const require = createRequire(import.meta.url);
const UIKIT_SRC = path.dirname(require.resolve("@sigla/uikit"));
const MIRROR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../design/project",
);

// 首次加载全部卡要 transform 整个 uikit，冷启动慢
vi.setConfig({ testTimeout: 60_000 });

describe("组件卡 → DS 卡 / Web kit 板（ADR-0228 决策 2、3）", () => {
  it("全部卡声明合法（分组、name 唯一、height）且每个分组都有卡", async () => {
    const cards = await loadCards(UIKIT_SRC);
    expect(cards.length).toBeGreaterThan(0);
    for (const group of CARD_GROUPS) {
      expect(
        cards.some((c) => c.group === group),
        `分组 ${group} 没有任何卡`,
      ).toBe(true);
    }
  });

  it("DS 组件卡：第 1 行 @dsCard 头，挂 Sigla.KitCard", async () => {
    const [card] = await loadCards(UIKIT_SRC);
    const html = renderDsPreview(card!);
    expect(html.split("\n")[0]).toMatch(/^<!-- @dsCard group="[A-Za-z]+" height=\d+ -->$/);
    expect(html).toContain(`name: ${JSON.stringify(card!.name)}`);
  });

  it("Web kit 板：首行标记的哈希 = 正文哈希，板内只有 Sigla.KitGroup 实例", async () => {
    const cards = await loadCards(UIKIT_SRC);
    const html = renderKitBoard("Actions", "web-dark", cards);
    const marker = KIT_MARKER.exec(html);
    expect(marker).not.toBeNull();
    const body = html.slice(marker![0].length);
    expect(createHash("sha256").update(body).digest("hex")).toBe(marker![1]);
    expect(body.match(/<x-import /g)).toHaveLength(1);
    expect(body).toContain('component-from-global-scope="Berth.KitGroup"');
  });

  it("每个分组 dark / light 各一张，板高 = 卡高之和", async () => {
    const cards = await loadCards(UIKIT_SRC);
    const boards = renderKitBoards(cards);
    expect(boards.size).toBe(CARD_GROUPS.length * KIT_THEMES.length);
    for (const group of CARD_GROUPS) {
      const heights = cards.filter((c) => c.group === group).map((c) => c.height);
      for (const theme of KIT_THEMES) {
        expect(boards.get(kitBoardFile(group, theme))?.height).toBe(boardHeight(heights));
      }
    }
  });

  it("canvas 镜像里的 web-kit 板与生成器输出逐字一致（改了卡没重新发布 / 拉取即红）", async () => {
    const cards = await loadCards(UIKIT_SRC);
    const stale: string[] = [];
    for (const [file, board] of renderKitBoards(cards)) {
      const mirror = path.join(MIRROR, file);
      if (!fs.existsSync(mirror) || fs.readFileSync(mirror, "utf8") !== board.html)
        stale.push(file);
    }
    expect(stale).toEqual([]);
  });
});
