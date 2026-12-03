import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterEach, describe, expect, test } from "vitest";

import { hashSource } from "./board-source.ts";
import { readBoards } from "./boards.ts";
import { CANVAS_STYLESHEETS_PATH } from "./canvas-stylesheets.ts";
import { DESIGN_CHECKS, checkDesign } from "./check.ts";
import { generateDesign } from "./generate.ts";
import { shrinkLiteralBaseline, writeLiteralBaseline } from "./literal-colors.ts";
import { readManifest } from "./manifest.ts";
import { recordShots } from "./shots.ts";

// 每个用例在临时目录里搭一份最小仓库：两张画板、canvas.json、一个组件源文件、manifest、
// 生成的 README 和 spec.md。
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
        fixture: "gallery:thing",
        status: "implemented",
        deviations: [],
      },
      {
        board: "DeskThing",
        state: { mode: "b", open: "true|false" },
        platform: "web",
        target: { component: "apps/web/src/thing.tsx#OtherThing" },
        fixture: "e2e:tooling/tests/thing.spec.ts#Thing 用例",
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

/** 画板源码：模板（含文案、token、共享组件、控制流）+ 画布脚本。 */
function deskThing(thing: object) {
  return `<!doctype html>
<html><head><title>东西</title></head><body>
<x-dc>
<helmet><style>.t-dark{--local-bg:var(--surface-card)}</style></helmet>
<section aria-label="东西面板" class="{{themeClass}}" style="background: var(--surface-card); color: var(--fg)">
  <h1>标题文字</h1>
  <p>见 PR #128 的讨论</p>
  <svg width="8" height="8"><circle fill="url(#fade)" r="4"></circle></svg>
  <sc-if value="{{open}}">
    <button type="button" aria-label="关闭面板">关</button>
  </sc-if>
  <sc-for list="{{rows}}" as="r"><span>{{r.label}}</span></sc-for>
  <dc-import name="PaneCard" theme="{{theme}}"></dc-import>
</section>
</x-dc>
<script type="text/x-dc" data-dc-script ${props(thing)}>
class Component extends DCLogic {
  renderVals() {
    return { note: '脚本里的提示', label: 'Inbox', style: 'color: var(--fg-muted);', mode: 'keys' };
  }
}
</script>
</body></html>`;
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
  write(root, "docs/design/DeskThing.dc.html", deskThing(thing));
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
  write(root, "apps/web/src/gallery/catalog.ts", 'export const ENTRIES = [{ id: "thing" }];\n');
  write(root, "tooling/tests/thing.spec.ts", 'test("Thing 用例", async () => {});\n');
  write(
    root,
    "apps/mobile/src/dev/gallery/entries/chat.tsx",
    'export const chat = [{ component: "RequestCard" }];\n',
  );
  write(root, ".agents/skills/verify-mobile/SKILL.md", "# verify-mobile\n");
  const manifest = validManifest();
  edit(manifest);
  write(root, "docs/design/manifest.json", JSON.stringify(manifest, null, 2));
  write(root, "docs/design/README.md", README);
  write(root, "docs/design/sigo-desk.css", DESK_SHEET);
  write(root, CANVAS_STYLESHEETS_PATH, stylesheetRecord(hashSource(DESK_SHEET)));
  generateDesign(root);
  return root;
}

const DESK_SHEET = ".sd-dark { --fg: #fff; }\n";
const DESK_BLOB = "/_blob/0123456789abcdef0123456789abcdef";

function stylesheetRecord(uploaded: string, path = "docs/design/sigo-desk.css") {
  return JSON.stringify({ sheets: [{ path, uploaded, blob: DESK_BLOB }] });
}

/** 让 design:check 失败的问题。 */
const messages = (root: string) =>
  checkDesign(root)
    .filter((problem) => problem.level === "error")
    .map((problem) => problem.message);
const warnings = (root: string) =>
  checkDesign(root)
    .filter((problem) => problem.level === "warning")
    .map((problem) => problem.message);

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function shoot(root: string, files: string[], bytes = PNG) {
  for (const file of files) write(root, `docs/design/export/${file}`, bytes.toString("binary"));
}

function record(root: string, name: string) {
  const read = readManifest(root);
  if (!read.ok) throw new Error(read.problems.join("\n"));
  const board = readBoards(root).boards.find((item) => item.name === name)!;
  return recordShots(root, board, read.manifest);
}

const DESK_SHOTS = [
  "DeskThing/mode-a.dark.png",
  "DeskThing/mode-a.light.png",
  "DeskThing/mode-b__open-true.dark.png",
  "DeskThing/mode-b__open-true.light.png",
  "DeskThing/mode-b__open-false.dark.png",
  "DeskThing/mode-b__open-false.light.png",
];

describe("design:check", () => {
  test("完整且一致的输入通过", () => {
    expect(messages(repo())).toEqual([]);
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

  const fixtureMessages = (root: string) =>
    checkDesign(root)
      .filter((problem) => problem.check === "fixtures")
      .map((problem) => problem.message);

  test("fixture 四种前缀都指向真实落点时通过", () => {
    const root = repo((manifest) => {
      manifest.entries[0]!.fixture = "mobile-gallery:RequestCard";
      manifest.entries[1]!.fixture = "manual:verify-mobile";
    });
    expect(fixtureMessages(root)).toEqual([]);
  });

  test("implemented / partial 缺 fixture、not-started 写了 fixture 时失败", () => {
    const root = repo();
    const manifest = JSON.parse(readFileSync(join(root, "docs/design/manifest.json"), "utf8"));
    delete manifest.entries[0].fixture;
    manifest.entries[2].fixture = "gallery:thing";
    write(root, "docs/design/manifest.json", JSON.stringify(manifest));
    expect(fixtureMessages(root)).toEqual([
      "entries[0]（DeskThing · desktop）：状态为 implemented，fixture 要指向实现截图来源（gallery: / mobile-gallery: / e2e: / manual:）",
      "entries[2]（IOSPlain · ios）：状态为 not-started，不能写 fixture（gallery:thing）；实现后再指过去",
    ]);
  });

  test("fixture 格式不对或落点不存在时指出是哪条记录", () => {
    const root = repo();
    const path = join(root, "docs/design/manifest.json");
    const setFixture = (value: string) => {
      const manifest = JSON.parse(readFileSync(path, "utf8"));
      manifest.entries[0].fixture = value;
      write(root, "docs/design/manifest.json", JSON.stringify(manifest));
      return fixtureMessages(root);
    };
    expect(setFixture("gallery")).toEqual([
      "entries[0]（DeskThing · desktop）：fixture 要写成 <gallery|mobile-gallery|e2e|manual>:<取值>（收到 gallery）",
    ]);
    expect(setFixture("storefront:thing")).toEqual([
      "entries[0]（DeskThing · desktop）：未知 fixture 前缀 storefront（可用：gallery、mobile-gallery、e2e、manual）（收到 storefront:thing）",
    ]);
    expect(setFixture("gallery:ghost")).toEqual([
      expect.stringMatching(
        /^entries\[0\]（DeskThing · desktop）：Web Gallery 没有 id 为 ghost 的页（apps\/web\/src\/gallery\/catalog\.ts；可用：thing）$/,
      ),
    ]);
    expect(setFixture("mobile-gallery:Nope")).toEqual([
      expect.stringMatching(
        /^entries\[0\]（DeskThing · desktop）：mobile Gallery 没有组件 Nope（apps\/mobile\/src\/dev\/gallery\/entries/,
      ),
    ]);
    expect(setFixture("e2e:tooling/tests/ghost.spec.ts#Thing 用例")).toEqual([
      "entries[0]（DeskThing · desktop）：Playwright 用例文件 tooling/tests/ghost.spec.ts 不存在",
    ]);
    expect(setFixture("e2e:tooling/tests/thing.spec.ts#不存在的用例")).toEqual([
      "entries[0]（DeskThing · desktop）：tooling/tests/thing.spec.ts 里找不到用例标题「不存在的用例」",
    ]);
    expect(setFixture("manual:ghost")).toEqual([
      expect.stringMatching(
        /^entries\[0\]（DeskThing · desktop）：skill ghost 不存在（\.agents\/skills/,
      ),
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

  test("canvas.json 不是合法 JSON 时记成问题而不是抛错", () => {
    const root = repo();
    write(root, "docs/design/canvas.json", "{ not json");
    expect(() => readBoards(root)).not.toThrow();
    expect(messages(root)).toContainEqual(
      expect.stringMatching(/^docs\/design\/canvas\.json 不是合法 JSON/),
    );
  });

  test("画布样式表与上传记录一致时不提示；生成样式表变了、画板引用旧地址只提示 pending", () => {
    const root = repo();
    const sheetWarnings = () =>
      checkDesign(root)
        .filter((problem) => problem.check === "canvas-stylesheets")
        .map((problem) => `${problem.level} ${problem.message}`);
    expect(sheetWarnings()).toEqual([]);

    write(root, "docs/design/sigo-desk.css", ".sd-dark { --fg: #eee; }\n");
    const board = readFileSync(join(root, "docs/design/DeskThing.dc.html"), "utf8");
    write(
      root,
      "docs/design/DeskThing.dc.html",
      board.replace(
        "<title>",
        '<link rel="stylesheet" href="/_blob/ffffffffffffffffffffffffffffffff"><title>',
      ),
    );
    expect(messages(root).filter((message) => message.includes("样式表"))).toEqual([]);
    expect(sheetWarnings()).toEqual([
      expect.stringMatching(
        /^warning docs\/design\/sigo-desk\.css 与画布里上传的版本不一致（pending）.*重新上传.*canvas-stylesheets\.json/,
      ),
      expect.stringMatching(
        /^warning DeskThing\.dc\.html 引用的 \/_blob\/f{32} 不是记录里任何样式表的当前地址/,
      ),
    ]);
  });

  test("样式表上传记录缺失、写坏或指向不存在的样式表时失败", () => {
    const root = repo();
    rmSync(join(root, CANVAS_STYLESHEETS_PATH));
    expect(messages(root)).toContain(`缺少 ${CANVAS_STYLESHEETS_PATH}`);

    write(root, CANVAS_STYLESHEETS_PATH, JSON.stringify({ sheets: [{ path: "x" }] }));
    expect(messages(root)).toContainEqual(
      expect.stringMatching(/^docs\/design\/canvas-stylesheets\.json sheets\[0\]\.uploaded：/),
    );

    write(
      root,
      CANVAS_STYLESHEETS_PATH,
      stylesheetRecord(hashSource(DESK_SHEET), "docs/design/gone.css"),
    );
    expect(messages(root)).toContain(
      `${CANVAS_STYLESHEETS_PATH} 记录的样式表 docs/design/gone.css 不存在`,
    );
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
    expect(
      checkDesign(root, [...DESIGN_CHECKS, extra]).filter((problem) => problem.level === "error"),
    ).toEqual([{ check: "extra", message: "画板含字面色值 #fff", level: "error" }]);
  });

  test("每张画板导出 spec.md：哈希、状态、组件、token、结构和全部文案", () => {
    const root = repo();
    const spec = readFileSync(join(root, "docs/design/export/DeskThing.spec.md"), "utf8");
    expect(spec).toMatch(/^- 源码哈希：`sha256:[0-9a-f]{16}`$/m);
    expect(spec).toContain('| `mode` | 枚举 | a / b | "a" |');
    expect(spec).toContain("| mode=b，open=true / false | web | partial | 1 |");
    expect(spec).toContain(
      "| mode=b，open=false | light | `DeskThing/mode-b__open-false.light.png` |",
    );
    expect(spec).toContain("- **PaneCard**（theme={{theme}}）");
    expect(spec).toContain("`--fg`、`--fg-muted`、`--surface-card`");
    expect(spec).toContain("画板内自己定义的变量（应迁进 design-tokens）：`--local-bg`");
    expect(spec).toContain(
      [
        "- section aria-label=“东西面板”",
        "  - h1 “标题文字”",
        "  - p “见 PR #128 的讨论”",
        "  - svg",
        "  - 若 `{{open}}`",
        "    - button aria-label=“关闭面板” type=“button” “关”",
        "  - 逐项 `{{rows}}` 为 `r` “{{r.label}}”",
        "  - 组件 **PaneCard**",
      ].join("\n"),
    );
    for (const copy of ["东西面板", "标题文字", "关闭面板", "关", "脚本里的提示", "Inbox"]) {
      expect(spec).toContain(`- “${copy}”`);
    }
    for (const notCopy of ["color: var(--fg-muted);", "keys", "{{r.label}}"]) {
      expect(spec.split("## 文案")[1]).not.toContain(`- “${notCopy}”`);
    }
    const plain = readFileSync(join(root, "docs/design/export/IOSPlain.spec.md"), "utf8");
    expect(plain).toContain("- 主题：固定外观（画板没有 theme 属性）");
    expect(plain).toContain("| 默认 | fixed | `IOSPlain/default.fixed.png` |");
  });

  test("改了画板源码不重新导出时失败，重新导出后通过", () => {
    const root = repo();
    const path = join(root, "docs/design/DeskThing.dc.html");
    writeFileSync(path, readFileSync(path, "utf8").replace("标题文字", "新标题"));
    expect(messages(root)).toEqual([
      expect.stringMatching(
        /^docs\/design\/export\/DeskThing\.spec\.md 记录的源码哈希 sha256:\w+ 与 DeskThing\.dc\.html 当前的 sha256:\w+ 不一致：画板改了但没重新导出/,
      ),
    ]);
    generateDesign(root);
    expect(messages(root)).toEqual([]);
    expect(readFileSync(join(root, "docs/design/export/DeskThing.spec.md"), "utf8")).toContain(
      "- h1 “新标题”",
    );
  });

  test("手改 spec.md、缺 spec.md 或留着没有画板的 spec.md 时失败", () => {
    const root = repo();
    const path = join(root, "docs/design/export/DeskThing.spec.md");
    writeFileSync(path, readFileSync(path, "utf8").replace("标题文字", "手改"));
    rmSync(join(root, "docs/design/export/IOSPlain.spec.md"));
    write(root, "docs/design/export/Ghost.spec.md", "# 旧画板\n");
    expect(messages(root)).toEqual([
      "docs/design/export/DeskThing.spec.md 与画板源码或 manifest 生成的结果不一致（手改过，或 manifest 变了），运行 pnpm design:generate 重新导出（不要手改）",
      "缺少 docs/design/export/IOSPlain.spec.md，运行 pnpm design:generate 重新导出",
      "docs/design/export/Ghost.spec.md 对应的画板不存在，运行 pnpm design:generate 重新导出",
    ]);
    generateDesign(root);
    expect(messages(root)).toEqual([]);
  });

  test("画板写字面色值时失败；文案里的 #128 和 url(#fade) 不算", () => {
    const root = repo();
    const path = join(root, "docs/design/DeskThing.dc.html");
    const source = readFileSync(path, "utf8");
    writeFileSync(
      path,
      source
        .replace(
          "</section>",
          '<span style="color: #FFF; border: 1px solid rgba(0, 0, 0, .1)">x</span>\n</section>',
        )
        .replace("mode: 'keys'", "mode: 'keys', bg: 'white'"),
    );
    generateDesign(root);
    expect(messages(root)).toEqual([
      "DeskThing.dc.html 写了字面色值 #fff（第 14 行）：改用 design-tokens 生成的 var(--…)",
      "DeskThing.dc.html 写了字面色值 rgba(0,0,0,.1)（第 14 行）：改用 design-tokens 生成的 var(--…)",
      "DeskThing.dc.html 写了字面色值 white（第 20 行）：改用 design-tokens 生成的 var(--…)",
    ]);
  });

  test("品牌画板画的是标识本身，固定色值不按主题 token 检查", () => {
    const root = repo();
    write(
      root,
      "docs/design/BrandMark.dc.html",
      `<section aria-label="标识" style="background: #000000"><svg><path fill="#5B63F0" d="M0 0"/></svg></section>\n<script type="text/x-dc" data-dc-script ${props({ $preview: {} })}></script>`,
    );
    const canvas = JSON.parse(readFileSync(join(root, "docs/design/canvas.json"), "utf8"));
    canvas.boards["BrandMark.dc.html"] = { title: "品牌 · 标识" };
    write(root, "docs/design/canvas.json", JSON.stringify(canvas));
    const manifest = JSON.parse(readFileSync(join(root, "docs/design/manifest.json"), "utf8"));
    manifest.entries.push({
      board: "BrandMark",
      state: {},
      platform: "web",
      target: {},
      status: "not-started",
      deviations: [],
    });
    write(root, "docs/design/manifest.json", JSON.stringify(manifest, null, 2));
    generateDesign(root);
    expect(messages(root)).toEqual([]);
  });

  test("存量字面色值记在基线里只许变少：超出基线失败，清掉后要收紧基线", () => {
    const root = repo();
    const path = join(root, "docs/design/DeskThing.dc.html");
    const source = readFileSync(path, "utf8");
    const span = '<span style="color: #fff">x</span>\n</section>';
    writeFileSync(path, source.replace("</section>", span + span.replace("</section>", "")));
    generateDesign(root);
    writeLiteralBaseline(root, { DeskThing: { "#fff": 1 } });
    expect(messages(root)).toEqual([
      "DeskThing.dc.html 写了字面色值 #fff（第 14、15 行，基线只允许 1 处）：改用 design-tokens 生成的 var(--…)",
    ]);

    writeFileSync(path, source);
    generateDesign(root);
    expect(messages(root)).toEqual([
      "DeskThing.dc.html 的字面色值 #fff 已减少到 0 处，基线还记着 1 处：运行 pnpm design:baseline 收紧 docs/design/literal-colors.baseline.json",
    ]);
    // 收紧只会变少：即使当前画板又多写了，也不会被收进基线。
    expect(shrinkLiteralBaseline(root, { DeskThing: { "#fff": 3, "#000": 1 } }).boards).toEqual({
      DeskThing: { "#fff": 1 },
    });
    expect(shrinkLiteralBaseline(root, {}).boards).toEqual({});
    expect(messages(root)).toEqual([]);
  });

  test("缺状态截图只是 pending 提示，不让检查失败", () => {
    const root = repo();
    expect(messages(root)).toEqual([]);
    expect(warnings(root)).toEqual([
      "DeskThing.dc.html 待截图 6/6 张（pending）：mode-a.dark.png、mode-a.light.png 等 6 张；在画布里截图，见 docs/design/export/README.md",
      "IOSPlain.dc.html 待截图 1/1 张（pending）：default.fixed.png；在画布里截图，见 docs/design/export/README.md",
    ]);
  });

  test("截图登记后不再提示；没登记、换了图或早于当前源码时提示", () => {
    const root = repo();
    shoot(root, [...DESK_SHOTS, "IOSPlain/default.fixed.png"]);
    expect(warnings(root)).toEqual([
      "DeskThing.dc.html 有 6 张截图没登记或换过图：mode-a.dark.png、mode-a.light.png 等 6 张；运行 pnpm design:shots DeskThing",
      "IOSPlain.dc.html 有 1 张截图没登记或换过图：default.fixed.png；运行 pnpm design:shots IOSPlain",
    ]);
    expect(record(root, "DeskThing")).toEqual({ recorded: 6, expected: 6 });
    expect(record(root, "IOSPlain")).toEqual({ recorded: 1, expected: 1 });
    expect(warnings(root)).toEqual([]);
    expect(messages(root)).toEqual([]);

    // 改了画板：spec 重新导出即可通过，截图要回画布重截。
    const path = join(root, "docs/design/DeskThing.dc.html");
    writeFileSync(path, readFileSync(path, "utf8").replace("标题文字", "新标题"));
    generateDesign(root);
    expect(messages(root)).toEqual([]);
    expect(warnings(root)).toEqual([
      expect.stringMatching(
        /^DeskThing\.dc\.html 有 6 张截图早于当前源码 sha256:\w+：mode-a\.dark\.png、mode-a\.light\.png 等 6 张；在画布里重截后运行 pnpm design:shots DeskThing$/,
      ),
    ]);
    // 只重截了一张：登记时只有换过的那张记为当前源码。
    shoot(root, ["DeskThing/mode-a.dark.png"], Buffer.concat([PNG, Buffer.from([1])]));
    record(root, "DeskThing");
    expect(warnings(root)).toEqual([
      expect.stringMatching(
        /^DeskThing\.dc\.html 有 5 张截图早于当前源码 sha256:\w+：mode-a\.light\.png、/,
      ),
    ]);
  });

  test("截图目录里有 manifest 状态之外的 PNG 或登记文件写坏时失败", () => {
    const root = repo();
    shoot(root, ["DeskThing/mode-c.dark.png", "Ghost/default.fixed.png"]);
    write(
      root,
      "docs/design/export/IOSPlain/shots.json",
      JSON.stringify({ board: "IOSPlain", shots: [{ file: "x" }] }),
    );
    expect(messages(root)).toEqual([
      "docs/design/export/DeskThing/mode-c.dark.png 不对应 manifest 里的任何状态 × 主题：删掉它，或先改 manifest",
      expect.stringMatching(/^docs\/design\/export\/IOSPlain\/shots\.json shots\[0\]\./),
      expect.stringMatching(/^docs\/design\/export\/IOSPlain\/shots\.json shots\[0\]\./),
      expect.stringMatching(/^docs\/design\/export\/IOSPlain\/shots\.json shots\[0\]\./),
      expect.stringMatching(/^docs\/design\/export\/IOSPlain\/shots\.json shots\[0\]\./),
      expect.stringMatching(/^docs\/design\/export\/IOSPlain\/shots\.json shots\[0\]\./),
      "docs/design/export/Ghost/ 对应的画板不存在，删掉它",
    ]);
  });
});
