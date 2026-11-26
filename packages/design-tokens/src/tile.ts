// Space 首字母方块的四色分配：web 与 mobile 共用同一算法，同一个 Space 在电脑和手机上同色。

/** 四个 tile-n 槽（绿 / 青 / 粉 / 琥珀）。 */
export type SpaceTileTone = 1 | 2 | 3 | 4;

/** 按名字给默认色：码点按 31 进制累乘取模，同名永远同色。 */
export function spaceTileTone(name: string): SpaceTileTone {
  let hash = 0;
  for (const char of name) hash = (hash * 31 + (char.codePointAt(0) ?? 0)) >>> 0;
  return ((hash % 4) + 1) as SpaceTileTone;
}
