import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterEach, describe, expect, test } from "vitest";

import { DESIGN_CHECKS, checkDesign } from "./check.ts";
import { generateDesign } from "./generate.ts";

// 每个用例在临时目录里搭一份最小仓库：两张画板、canvas.json、一个组件源文件、manifest 和生成的 README。
const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const props = (value: object) => `data-props='${JSON.stringify(value)}'`;

const README = `# 设计稿

<!-- design:boards:start -->
<!-- design:boards:end -->

## 实现与画板的偏差

<!-- design:deviations:start -->
<!-- design:deviations:end -->
`;

type Manifest = { entries: Record<string, unknown>[] };

function validManifest(): Manifest {
  return {
    entries: [
      {
        board: "DeskThing",
        state: { mode: "a" },
        platform: "desktop",
        target: { component: "apps/web/src/thing.tsx#Thing" },
        status: "implemented",
        deviations: [],
      },
      {
        board: "DeskThing",
        state: { mode: "b", open: "true|false" },
        platform: "web",
        target: { component: "apps/web/src/thing.tsx#OtherThing" },
        status: "partial",
        deviations: [{ what: "没有动画", why: "等动效 token", ticket: "SIGO-7" }],
      },
      {
        board: "IOSPlain",
        state: {},
        platform: "ios",
        target: {},
        status: "not-started",
        deviations: [],
      },
    ],
  };
}

function write(root: string, path: string, content: string) {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content);
}

/** 搭一份通过检查的仓库；`edit` 在生成 README 之前改输入。 */
function repo(edit: (manifest: Manifest) => void = () => {}) {
  const root = mkdtempSync(join(tmpdir(), "design-check-"));
  roots.push(root);
  const thing = {
    theme: { editor: "enum", options: ["dark", "light"], default: "dark" },
    mode: { editor: "enum", options: ["a", "b"], default: "a" },
    open: { editor: "boolean", default: false },
    lines: { editor: null },
    $preview: { width: 100, height: 100 },
  };
  write(root, "docs/design/DeskThing.dc.html", `<div ${props(thing)}></div>`);
  write(root, "docs/design/IOSPlain.dc.html", `<div ${props({ $preview: {} })}></div>`);
  write(
    root,
    "docs/design/canvas.json",
    JSON.stringify({
      boards: {
        "DeskThing.dc.html": { title: "Desktop · 东西" },
        "IOSPlain.dc.html": { title: "iOS · 朴素" },
      },
    }),
  );
  write(
    root,
    "apps/web/src/thing.tsx",
    "export function Thing() {}\nfunction OtherThing() {}\nexport { OtherThing };\n",
  );
  const manifest = validManifest();
  edit(manifest);
  write(root, "docs/design/manifest.json", JSON.stringify(manifest, null, 2));
  write(root, "docs/design/README.md", README);
  generateDesign(root);
  return root;
}

const messages = (root: string) => checkDesign(root).map((problem) => problem.message);

describe("design:check", () => {
  test("完整且一致的输入通过", () => {
    expect(checkDesign(repo())).toEqual([]);
  });

  test("画板没有记录时失败", () => {
    const root = repo((manifest) => {
      manifest.entries.pop();
    });
    expect(messages(root)).toContain("画板 IOSPlain.dc.html 在 manifest 里没有记录");
  });

  test("画板的某个状态取值没有记录时失败", () => {
    const root = repo((manifest) => {
      manifest.entries[1]!.state = { mode: "a", open: "true|false" };
    });
    expect(messages(root)).toContain("画板 DeskThing.dc.html 的状态 mode=b 在 manifest 里没有记录");
  });

  test("记录引用不存在的画板、属性或取值时失败", () => {
    const root = repo((manifest) => {
      manifest.entries.push({ ...manifest.entries[0]!, board: "Ghost" });
      manifest.entries[0]!.state = { mode: "a", size: "lg" };
      manifest.entries[1]!.state = { mode: "b|c", open: "true|false" };
    });
    expect(messages(root)).toEqual(
      expect.arrayContaining([
        "entries[3]（Ghost · desktop）：画板 Ghost.dc.html 不存在",
        "entries[0]（DeskThing · desktop）：state.size 不是画板的状态属性（可选：mode、open）",
        "entries[1]（DeskThing · web）：state.mode=c 不在画板取值里（a / b）",
      ]),
    );
  });

  test("目标组件文件或导出不存在时失败", () => {
    const root = repo((manifest) => {
      manifest.entries[0]!.target = { component: "apps/web/src/missing.tsx#Thing" };
      manifest.entries[1]!.target = { component: "apps/web/src/thing.tsx#Nope" };
    });
    expect(messages(root)).toEqual([
      "entries[0]（DeskThing · desktop）：组件文件 apps/web/src/missing.tsx 不存在",
      "entries[1]（DeskThing · web）：apps/web/src/thing.tsx 没有导出 Nope",
    ]);
  });

  test("已实现的记录没有目标、或路由不存在时失败", () => {
    const root = repo((manifest) => {
      manifest.entries[0]!.target = {};
      manifest.entries[1]!.target = { route: "/settings/appearance" };
    });
    expect(messages(root)).toEqual([
      "entries[0]（DeskThing · desktop）：状态为 implemented，target 要写 component 或 route",
      "entries[1]（DeskThing · web）：路由 /settings/appearance 没有出现在任何 apps/*/src 源码里",
    ]);
    write(root, "apps/web/src/routes.ts", 'export const appearance = "/settings/appearance";\n');
    expect(messages(root)).toEqual([
      "entries[0]（DeskThing · desktop）：状态为 implemented，target 要写 component 或 route",
    ]);
  });

  test("偏差缺票号或票号格式不对时失败", () => {
    const root = repo();
    const manifest = JSON.parse(readFileSync(join(root, "docs/design/manifest.json"), "utf8"));
    manifest.entries[1].deviations = [
      { what: "没有动画", why: "等动效 token" },
      { what: "没有阴影", why: "等 token", ticket: "#12" },
    ];
    write(root, "docs/design/manifest.json", JSON.stringify(manifest));
    expect(messages(root)).toEqual([
      "docs/design/manifest.json entries[1].deviations[0].ticket：每条偏差都要带票号 ticket",
      "docs/design/manifest.json entries[1].deviations[1].ticket：票号写成 SIGO-<n>",
    ]);
  });

  test("manifest 不符合 schema 时给出字段路径", () => {
    const root = repo();
    const manifest = JSON.parse(readFileSync(join(root, "docs/design/manifest.json"), "utf8"));
    manifest.entries[0].platform = "watch";
    manifest.entries[2].status = "done";
    manifest.entries[2].extra = 1;
    write(root, "docs/design/manifest.json", JSON.stringify(manifest));
    const found = messages(root);
    expect(found).toHaveLength(3);
    expect(found[0]).toMatch(/^docs\/design\/manifest\.json entries\[0\]\.platform：/);
    expect(found[1]).toMatch(/^docs\/design\/manifest\.json entries\[2\]\.status：/);
    expect(found[2]).toMatch(/^docs\/design\/manifest\.json entries\[2\]：.*extra/);

    write(root, "docs/design/manifest.json", "{ not json");
    expect(messages(root)[0]).toMatch(/^docs\/design\/manifest\.json 不是合法 JSON/);
  });

  test("手改生成的索引或偏差节后失败，重新生成后通过", () => {
    const root = repo();
    const path = join(root, "docs/design/README.md");
    const generated = readFileSync(path, "utf8");
    expect(generated).toContain("| [Desktop · 东西](./DeskThing.dc.html) | mode=a | Desktop |");
    expect(generated).toContain(
      "- 没有动画。理由：等动效 token（SIGO-7 · Web mode=b，open=true / false）",
    );

    writeFileSync(path, generated.replace("没有动画", "没有过渡"));
    expect(messages(root)).toEqual([
      "docs/design/README.md 的 deviations 区块与 manifest 不一致，运行 pnpm design:generate（不要手改）",
    ]);
    writeFileSync(path, generated.replace("| 部分", "| 已实现"));
    expect(messages(root)).toEqual([
      "docs/design/README.md 的 boards 区块与 manifest 不一致，运行 pnpm design:generate（不要手改）",
    ]);
    // 只改表格对齐空白不算手改，对齐交给 oxfmt。
    writeFileSync(path, generated.replaceAll(" | ", "   |   "));
    expect(messages(root)).toEqual([]);

    generateDesign(root);
    expect(messages(root)).toEqual([]);
  });

  test("检查项可追加：自定义检查的问题带上检查名", () => {
    const root = repo();
    const extra = { name: "extra", run: () => ["画板含字面色值 #fff"] };
    expect(checkDesign(root, [...DESIGN_CHECKS, extra])).toEqual([
      { check: "extra", message: "画板含字面色值 #fff" },
    ]);
  });
});
