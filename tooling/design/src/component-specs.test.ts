import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterEach, describe, expect, test } from "vitest";

import { checkDesign } from "./check.ts";
import { componentSpecs } from "./component-specs.ts";

// 每个用例在临时目录搭最小仓库：一张共享组件画板、一张普通画板、token 样式表、一个组件源文件和它的规格。
const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function write(root: string, path: string, content: string) {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content);
}

const BOARD_PROPS = {
  theme: { editor: "enum", options: ["dark", "light"], default: "dark" },
  status: { editor: "enum", options: ["idle", "busy"], default: "idle" },
  focused: { editor: "boolean", default: true },
  title: { editor: null },
  $preview: { width: 100, height: 100 },
};

const SPEC = `---
board: Card
component: apps/web/src/ui/card.tsx#Card
---

# Card 卡片

## 结构

头部加主体。

## 变体

无。

## 状态

- \`status\`：idle / busy
- \`focused\`：true / false

## Props 对应

| 画板 | 代码 | 说明 |
| --- | --- | --- |
| \`status\` | \`status\` | 同名 |
| \`focused\` | \`focused\` | 同名 |
| \`title\` | \`title\` | 同名 |

## Token

- \`surface-card\`：表面
- \`elevation-lift\`：焦点阴影

## 可访问语义

\`section\` 带 \`aria-label\`。

## 禁止

- 不写字面色值。
`;

function repo(spec: string | null = SPEC) {
  const root = mkdtempSync(join(tmpdir(), "component-specs-"));
  roots.push(root);
  write(
    root,
    "docs/design/Card.dc.html",
    `<div data-props='${JSON.stringify(BOARD_PROPS)}'></div>`,
  );
  write(root, "docs/design/DeskPage.dc.html", `<div data-props='{}'></div>`);
  write(
    root,
    "docs/design/canvas.json",
    JSON.stringify({
      boards: {
        "Card.dc.html": { title: "组件 · Card 卡片" },
        "DeskPage.dc.html": { title: "Desktop · 页面" },
      },
    }),
  );
  write(
    root,
    "packages/design-tokens/src/theme.css",
    ":root {\n  --color-surface-card: #fff;\n  --elevation-lift: none;\n}\n",
  );
  write(root, "apps/web/src/ui/card.tsx", "export function Card() {}\n");
  if (spec !== null) write(root, "apps/web/src/ui/card.spec.md", spec);
  return root;
}

const messages = (root: string) =>
  checkDesign(root, [componentSpecs]).map((problem) => problem.message);

describe("组件规格检查", () => {
  test("规格齐全且与画板、token、代码一致时通过", () => {
    expect(messages(repo())).toEqual([]);
  });

  test("共享组件画板没有规格时失败", () => {
    expect(messages(repo(null))).toEqual([
      "共享组件画板 Card.dc.html 没有组件规格（*.spec.md 里写 board: Card）",
    ]);
  });

  test("规格列了不存在的 token 时失败", () => {
    const root = repo(SPEC.replace("`elevation-lift`", "`elevation-float`"));
    expect(messages(root)).toEqual([
      "apps/web/src/ui/card.spec.md：token elevation-float 不在 design-tokens 里",
    ]);
  });

  test("规格的状态与画板 data-props 不一致时失败", () => {
    const root = repo(
      SPEC.replace("- `status`：idle / busy", "- `status`：idle / busy / done").replace(
        "- `focused`：true / false\n",
        "- `size`：sm / lg\n",
      ),
    );
    expect(messages(root)).toEqual([
      "apps/web/src/ui/card.spec.md：状态 status 写的是 idle / busy / done，画板是 idle / busy",
      "apps/web/src/ui/card.spec.md：「## 状态」缺少画板状态 focused（true / false）",
      "apps/web/src/ui/card.spec.md：状态 size 不是画板 Card.dc.html 的状态属性",
    ]);
  });

  test("Props 对应表漏了画板属性或写了不存在的属性时失败", () => {
    const root = repo(
      SPEC.replace("| `title` | `title` | 同名 |", "| `heading` | `title` | 改名 |"),
    );
    expect(messages(root)).toEqual([
      "apps/web/src/ui/card.spec.md：「## Props 对应」缺少画板属性 title",
      "apps/web/src/ui/card.spec.md：Props 对应里的 heading 不是画板属性",
    ]);
  });

  test("缺模板字段或组件导出不存在时失败", () => {
    const root = repo(
      SPEC.replace("## 禁止\n\n- 不写字面色值。\n", "").replace("#Card", "#CardBox"),
    );
    expect(messages(root)).toEqual([
      "apps/web/src/ui/card.spec.md：缺少「## 禁止」",
      "apps/web/src/ui/card.spec.md：apps/web/src/ui/card.tsx 没有导出 CardBox",
    ]);
  });

  test("还没有代码组件的规格放在待实现目录，可以不写 component", () => {
    const root = repo(null);
    write(
      root,
      "docs/design-system/components/Card.spec.md",
      SPEC.replace("component: apps/web/src/ui/card.tsx#Card\n", ""),
    );
    expect(messages(root)).toEqual([]);
    write(
      root,
      "apps/web/src/ui/card.spec.md",
      SPEC.replace("component: apps/web/src/ui/card.tsx#Card\n", ""),
    );
    expect(messages(root)).toEqual([
      "apps/web/src/ui/card.spec.md：组件旁边的规格要写 component: <仓库相对路径>#<导出名>",
    ]);
  });
});
