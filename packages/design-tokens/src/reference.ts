/**
 * token 参考 Markdown（`docs/design-system/tokens.md`）的生成器：给 agent 读的精简参考，
 * 每个语义 token 一行：名字、六档值、用途、何时不用。
 */
import { type TokenEntry, tokenCatalog } from "./catalog.ts";
import { isAbsent, MODES, type TokenValue } from "./modes.ts";

const MODE_LABELS = ["web 深", "web 浅", "iOS 深", "iOS 浅", "Android 深", "Android 浅"] as const;

const GROUPS: ReadonlyArray<{
  readonly title: string;
  readonly match: (entry: TokenEntry) => boolean;
}> = [
  { title: "面 `surface-*`", match: ({ name }) => name.startsWith("surface-") },
  { title: "文字与图标 `fg` / `fg-*`", match: ({ name }) => /^fg(?:-|$)/.test(name) },
  { title: "线 `line` / `line-*`", match: ({ name }) => /^line(?:-|$)/.test(name) },
  { title: "填充 `fill-*`", match: ({ name }) => name.startsWith("fill-") },
  {
    title: "角色色族 `accent` / `status-*` / `danger` / `tile-*`",
    match: ({ kind, name }) => kind === "color" && /^(?:accent|status-|danger|tile-)/.test(name),
  },
  { title: "阴影 `elevation-*`", match: ({ kind }) => kind === "shadow" },
];

function cell(text: string): string {
  return text.replaceAll("|", "\\|").replaceAll("\n", " ");
}

function formatValue(value: TokenValue): string {
  if (isAbsent(value)) return "—";
  const alias = /^var\(--([\w-]+)\)$/.exec(value);
  if (alias) return `→ \`${alias[1]}\``;
  return `\`${cell(value)}\``;
}

function row(entry: TokenEntry): string {
  const values = MODES.map((mode) => formatValue(entry.values[mode]));
  return `| \`${entry.name}\` | ${values.join(" | ")} | ${cell(entry.usage)} | ${cell(entry.avoid)} |`;
}

export function renderTokenReference(entries: readonly TokenEntry[] = tokenCatalog()): string {
  const header = `| token | ${MODE_LABELS.join(" | ")} | 用途 | 何时不用 |`;
  const divider = `| --- | ${MODE_LABELS.map(() => "---").join(" | ")} | --- | --- |`;
  const grouped = new Set<string>();
  const sections: string[] = [];
  for (const { title, match } of GROUPS) {
    const members = entries.filter((entry) => !grouped.has(entry.name) && match(entry));
    for (const entry of members) grouped.add(entry.name);
    if (members.length === 0) continue;
    sections.push(`## ${title}（${members.length}）`, "", header, divider, ...members.map(row), "");
  }
  const rest = entries.filter((entry) => !grouped.has(entry.name));
  if (rest.length > 0) {
    sections.push(`## 其他（${rest.length}）`, "", header, divider, ...rest.map(row), "");
  }
  return [
    "<!-- 生成产物，勿手改。由 packages/design-tokens/scripts/generate.ts 生成；改 packages/design-tokens/src 后运行 pnpm tokens:generate。手改会让 pnpm tokens:check 失败。 -->",
    "",
    "# Sigo token 参考",
    "",
    `语义 token 共 ${entries.length} 个，web、mobile、画板同名（CSS 变量 \`--<token>\`；web Tailwind 工具类 \`bg-<token>\` / \`text-<token>\` / \`shadow-<档>\`；mobile 调色板键为 camelCase）。web 档同时服务 desktop。`,
    "",
    "值列：`→ x` 引用同档的 token `x`；`—` 表示该档 absent（这个端没有这个槽，原因写在 `packages/design-tokens/src`）。命名规则见 `packages/design-tokens/src/semantic.ts` 头注释。DTCG 互通产物见 [tokens.dtcg.json](./tokens.dtcg.json)。",
    "",
    ...sections,
  ].join("\n");
}
