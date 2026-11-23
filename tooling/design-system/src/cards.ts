// `<name>.card.tsx` 的发现与加载（ADR-0228 决策 2）。构建（build.mjs）、覆盖闸与板生成共用。
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import {
  CARD_GROUPS,
  type CardGroup,
  type CardModule,
  type ComponentCard,
} from "@sigla/uikit/card";

export type { CardGroup, ComponentCard };
export { CARD_GROUPS };

/** 卡片文件所在目录（相对 uikit src）：ui 原语 + patterns 模式 */
const CARD_DIRS = ["ui", "patterns"] as const;

export const cardFileOf = (module: string) => `${module}.card.tsx`;

/** uikit src 下全部 `*.card.tsx`，按路径排序（保证产物确定）。 */
export function listCardFiles(uikitSrc: string): string[] {
  return CARD_DIRS.flatMap((dir) =>
    fs
      .readdirSync(path.join(uikitSrc, dir))
      .filter((f) => f.endsWith(".card.tsx"))
      .map((f) => path.join(uikitSrc, dir, f)),
  ).sort();
}

/** 加载全部卡片声明（顺序 = 文件序 × 数组序），并校验：分组合法、name 唯一、height 为正整数。 */
export async function loadCards(uikitSrc: string): Promise<ComponentCard[]> {
  const cards: ComponentCard[] = [];
  const seen = new Map<string, string>();
  for (const file of listCardFiles(uikitSrc)) {
    const mod = (await import(pathToFileURL(file).href)) as CardModule;
    const declared = mod.cards ?? (mod.card ? [mod.card] : []);
    if (declared.length === 0) throw new Error(`${file}: 缺具名导出 card / cards`);
    for (const card of declared) {
      const where = `${path.relative(uikitSrc, file)} 的卡 ${card.name}`;
      if (!/^[A-Z][A-Za-z0-9]*$/.test(card.name)) throw new Error(`${where}: name 须为 PascalCase`);
      if (!CARD_GROUPS.includes(card.group)) throw new Error(`${where}: 未知分组 ${card.group}`);
      if (!Number.isInteger(card.height) || card.height <= 0)
        throw new Error(`${where}: height 须为正整数`);
      const prev = seen.get(card.name);
      if (prev)
        throw new Error(`卡名 ${card.name} 重复：${prev} 与 ${path.relative(uikitSrc, file)}`);
      seen.set(card.name, path.relative(uikitSrc, file));
      cards.push(card);
    }
  }
  return cards;
}

export function cardsOfGroup(cards: readonly ComponentCard[], group: CardGroup): ComponentCard[] {
  return cards.filter((c) => c.group === group);
}
