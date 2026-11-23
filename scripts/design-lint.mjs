#!/usr/bin/env node
/**
 * 设计稿结构闸（ADR-0193 / ADR-0194）。
 *
 * 对一个 canvas `project/` 目录做静态检查：命名、`<dc-import>` / `<a href>` 引用、
 * 图标名、mobile 屏外壳（402×874 + theme 调节项）、`canvas.json` 与文件一一对应、
 * `var(--x)` 必须是 ds `tokens.css` 里有的 token、面作用域写法（ADR-0195：`data-surface` 只取
 * `grouped` / `chat`，sheet 面板声明 `data-level="elevated"`）。
 * 同一套规则两处用：发布前查临时目录里的稿（design-edit skill），CI 里查镜像 `design/project/`。
 * 写死的 hex 只告警不拦（币种色 / 头像色是数据，不是主题色）。
 * web 屏另有整体性闸（ADR-0223 决策 8，SIGLA-1851）：禁写死 hex，字号与圆角只准走 token（`type-*` 样式类 /
 * `var(--radius-*)` 四档 / `Sigla.*` 组件）。全部 web 屏一律 error，无清单。
 *
 * 用法：
 *   node scripts/design-lint.mjs [project 目录]   默认 design/project
 *   node scripts/design-lint.mjs --self-test
 */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

// 根 package.json 不声明 @sigla/design-system（不加依赖），且 import-x/no-relative-packages 禁静态相对 import：
// 按文件位置动态加载，干净检出下无需 workspace 链接。
const { isGeneratedKitBoard, KIT_MARKER, sha256 } = await import(
  new URL("../tooling/design-system/src/kit-marker.mjs", import.meta.url).href
);

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const ARTBOARD_NAME =
  /^(?:(?:web|mobile)-[a-z0-9]+(?:-[a-z0-9]+)*|Mobile[A-Z][A-Za-z0-9]*)\.dc\.html$/;
const SUPPORT_LINE = '<script src="./support.js"></script>';
const BUNDLE_LINES = [
  '<link rel="stylesheet" href="ds/berth/components/bundle.css">',
  '<script src="ds/berth/components/bundle.js"></script>',
];
/** 认 `<link … />` 自闭合等格式化差异，只看标签 + 路径。 */
const BUNDLE_PATTERNS = [
  /<link\b[^>]*\bhref="ds\/berth\/components\/bundle\.css"/,
  /<script\b[^>]*\bsrc="ds\/berth\/components\/bundle\.js"/,
];
/**
 * Web kit 板（ADR-0228 决策 3）：`web-kit-<group>[-light].dc.html` 由 tooling/design-system 从 uikit 的
 * `*.card.tsx` 生成，首行带 `@generated:web-kit sha256=<正文哈希>`，canvas 上不手改；`web-kit-theme` 是手写的主题开关板。
 * 手改 → 正文哈希对不上 → 红。与生成器输出逐字一致由 tooling/design-system 的 kit.test.ts 查。
 */
const MOBILE_SIZE = { width: 402, height: 874 };

const WEB_SCALE_ADR = "ADR-0223 决策 8";
const WEB_SCALE_FIX = {
  hex: "颜色走 token：var(--foreground) / var(--muted-foreground) / var(--card) / var(--fill) … 与数据色 var(--long) / var(--short) / var(--chart-*)；二维码 / 第三方品牌标这类 artwork 包进 <svg data-artwork> 即豁免",
  "font-size":
    "字号不写声明，走角色梯样式类 type-caption(11) / type-label(12) / type-body(13) / type-body-lg(14) / type-title(16) / type-title-lg(18) / type-headline(20) / type-display-sm(24) / type-display(30) / type-display-lg(36)，或用 Sigla.* 组件；按值落档：≤11 caption、11.5–12.5 label、13–13.5 body、14–14.5 body-lg、15–16 title、17–18 title-lg、19–22 headline、24–26 display-sm、28–30 display、34–36 display-lg",
  "border-radius":
    "圆角走四档 var(--radius-control)(6) / var(--radius-container)(10) / var(--radius-surface)(12) / var(--radius-full)；嵌套块同心 calc(var(--radius-container) - <内边距>)；菜单行 var(--radius-overlay-item)",
};

/** 合法圆角 token：四档 + 同心派生的菜单行。`--radius` / `--radius-md` / `--radius-overlay*` 等派生 / 别名不在内。 */
const ON_SCALE_RADIUS_PART =
  /^(?:0(?:px)?|var\(--radius-(?:control|container|surface|full|overlay-item)\))$/;
const CSS_WIDE_KEYWORD = /^(?:inherit|initial|unset|revert)$/;

/** 声明值里的模板插值（`{{ x }}` / `${x}`）运行时才定，静态判不了，跳过。 */
const isTemplated = (value) => value.includes("{{") || value.includes("${");

/** `font` 简写：没写长度（`font: inherit` / `font: var(--x)`）即合法。 */
const hasNoLiteralSize = (value) => !/(?:^|[\s/])\d*\.?\d+(?:px|rem|em|pt|%)/.test(value);

/** 字号只准走 `type-*` 样式类（或 Sigla.* 组件），声明里只剩继承类关键字合法。 */
const isOnScaleFontSize = (value) => CSS_WIDE_KEYWORD.test(value);

/**
 * 圆角值逐段判（多值简写 `var(--radius-surface) var(--radius-surface) 0 0`）；
 * 同心派生只认一种形：`calc(<圆角 token> - <内边距 px>)`（内 = 外 − 内边距），乘除 / 加法不是同心。
 */
const CONCENTRIC_RADIUS =
  /^calc\(\s*var\(--radius-(?:control|container|surface)\)\s*-\s*\d+(?:\.\d+)?px\s*\)$/;
function isOnScaleRadius(value) {
  if (CSS_WIDE_KEYWORD.test(value) || CONCENTRIC_RADIUS.test(value)) return true;
  const parts = value.match(/var\([^)]*\)|[^\s/]+/g) ?? [];
  return parts.length > 0 && parts.every((part) => ON_SCALE_RADIUS_PART.test(part));
}

/**
 * web 屏的写死 hex / 字号 / 圆角，返回 Map<类别, Map<值, 次数>>。
 * 扫整份源码（style 属性、<style> 块、data-dc-script 里的 JS 样式对象都算）；`<svg data-artwork>` 子树、
 * HTML 字符实体（`&#160;`）、片段链接（`href="#…"` / `url(#…)`）、CSS id 选择器（`#add {`）、
 * DOM 查询串（`querySelector('#bed')`）不是颜色。
 */
export function webScaleFindings(src) {
  const findings = new Map([
    ["hex", new Map()],
    ["font-size", new Map()],
    ["border-radius", new Map()],
  ]);
  const add = (kind, value) => {
    const bucket = findings.get(kind);
    bucket.set(value, (bucket.get(value) ?? 0) + 1);
  };
  const body = src.replace(/<svg\b[^>]*\bdata-artwork\b[^>]*>[\s\S]*?<\/svg>/g, "");
  for (const [hex] of body.matchAll(
    /(?<![&\w]|href=["']|url\(\s*|(?:querySelector(?:All)?|getElementById|closest)\(\s*["'`])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![0-9a-zA-Z_-]|\s*[{,.:[>+~])/g,
  ))
    add("hex", hex.toLowerCase());

  // CSS（kebab）、JS 样式对象（camel）与 DOM 赋值（`el.style.fontSize = …`）三种写法；值截到声明结束（; " ' } , 换行）。
  const declarations = [
    [
      "font-size",
      /(?<![\w-])(?:font-size\s*:|fontSize\s*[:=])\s*["'`]?([^;"'`}\n,]+)/g,
      isOnScaleFontSize,
    ],
    // `font` 简写里带了字号（`font: 600 13px/1.4 Inter`）同样是写死字号。
    ["font-size", /(?<![\w-])font\s*:\s*["'`]?([^;"'`}\n]*?\d[^;"'`}\n]*)/g, hasNoLiteralSize],
    [
      "border-radius",
      /(?<![\w-])(?:border(?:-(?:top|bottom|start|end)-(?:left|right|start|end))?-radius\s*:|border(?:(?:Top|Bottom|Start|End)(?:Left|Right|Start|End))?Radius\s*:)\s*["'`]?([^;"'`}\n,]+)/g,
      isOnScaleRadius,
    ],
  ];
  for (const [kind, pattern, ok] of declarations) {
    for (const [, raw] of body.matchAll(pattern)) {
      const value = raw.replace(/\s*!important\s*$/, "").trim();
      if (value === "" || isTemplated(value) || ok(value)) continue;
      add(kind, value);
    }
  }
  return findings;
}

/** web 屏里的 rgb() / rgba() / hsl() / hsla() 数值字面量（`<svg data-artwork>` 子树豁免）。 */
export function webColorFunctionLiterals(src) {
  const body = src.replace(/<svg\b[^>]*\bdata-artwork\b[^>]*>[\s\S]*?<\/svg>/g, "");
  return [...body.matchAll(/\b(?:rgba?|hsla?)\(\s*[\d.][^)]*\)/g)].map(([m]) =>
    m.replace(/\s+/g, " "),
  );
}

/** 同一 page 内矩形相交的板对（缺坐标的跳过）。 */
export function boardOverlaps(boards) {
  const placed = Object.entries(boards).filter(([, b]) =>
    [b.x, b.y, b.w, b.h].every((n) => typeof n === "number"),
  );
  const pairs = [];
  for (let i = 0; i < placed.length; i++)
    for (let j = i + 1; j < placed.length; j++) {
      const [ka, a] = placed[i];
      const [kb, b] = placed[j];
      if (a.page !== b.page) continue;
      if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h)
        pairs.push([ka, kb]);
    }
  return pairs;
}

/** 一类违规的单行摘要：`写死字号 435 处（12px ×300、14px ×80 …）`，附修法。 */
function summarize(kind, values) {
  const total = [...values.values()].reduce((a, b) => a + b, 0);
  const top = [...values.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([v, n]) => `${v} ×${n}`)
    .join("、");
  const label = { hex: "写死 hex", "font-size": "写死字号", "border-radius": "写死圆角" }[kind];
  const head = `web 整体性闸·${label} ${total} 处（${top}${values.size > 6 ? " …" : ""}）`;
  return `${head}——${WEB_SCALE_FIX[kind]}（${WEB_SCALE_ADR}）`;
}

/** `MobileIcon.dc.html` 里 `const ICONS = {...}` 的键即图标全集。 */
function iconSet(files) {
  const src = files.get("MobileIcon.dc.html");
  if (!src) return null;
  const body = /const ICONS = (\{.*?\});/s.exec(src)?.[1];
  return body ? new Set(Object.keys(JSON.parse(body))) : null;
}

/** ds `tokens.css` 里声明的全部自定义属性；没有这份文件时返回 null（不做 token 检查）。 */
function tokenSet(dir) {
  let css;
  try {
    css = readFileSync(path.join(dir, "ds/berth/tokens.css"), "utf8");
  } catch {
    return null;
  }
  return new Set([...css.matchAll(/(--[a-z0-9-]+)[^:;{}]*:/g)].map((m) => m[1]));
}

function previewOf(src) {
  // canvas 的 Tweaks 面板保存时会把属性改写成双引号 + `&quot;` 实体，两种引号都要认
  const m = /data-props=(?:'([^']*)'|"([^"]*)")/.exec(src);
  const props =
    m?.[1] ??
    m?.[2]
      ?.replaceAll("&quot;", '"')
      .replaceAll("&#39;", "'")
      .replaceAll("&lt;", "<")
      .replaceAll("&gt;", ">")
      .replaceAll("&amp;", "&");
  if (!props) return null;
  try {
    return JSON.parse(props);
  } catch {
    return null;
  }
}

const USES_SIGLA = /component-from-global-scope="Berth\./;

/**
 * 哪些板（直接或经 dc-import 链）用到 Sigla.* 组件：板 → 第一跳（直接用 = 板自己，间接 = 引到用了它的那个组件）。
 * 名字带 `{` 的动态 dc-import 解析不了，跳过。
 */
function siglaImportPaths(files) {
  const imports = new Map(
    [...files].map(([file, src]) => [
      file,
      [...src.matchAll(/<dc-import\b[^>]*?\bname="([^"]+)"/g)]
        .map(([, name]) => `${name}.dc.html`)
        .filter((dep) => !dep.includes("{") && files.has(dep)),
    ]),
  );
  const memo = new Map();
  const uses = (file, seen) => {
    if (memo.has(file)) return memo.get(file);
    if (seen.has(file)) return false;
    seen.add(file);
    const hit =
      USES_SIGLA.test(files.get(file)) || imports.get(file).some((dep) => uses(dep, seen));
    memo.set(file, hit);
    return hit;
  };
  const result = new Map();
  for (const file of files.keys()) {
    if (USES_SIGLA.test(files.get(file))) result.set(file, file);
    else {
      const dep = imports.get(file).find((d) => uses(d, new Set([file])));
      if (dep) result.set(file, dep);
    }
  }
  return result;
}

/** 返回 { errors, warnings }，每项是 `<文件>: <问题>`。 */
/** 带引号属性值里可能有 `>`（data-props 的 JSON），开始标签按引号配对切。 */
const SCRIPT_BLOCK = /<script\b((?:[^>"']|"[^"]*"|'[^']*')*)>([\s\S]*?)<\/script>/g;
const BALANCED_TAGS = [
  "div",
  "span",
  "p",
  "a",
  "button",
  "svg",
  "sc-if",
  "sc-for",
  "x-import",
  "dc-import",
];

/**
 * 模板开闭标签不配平 → canvas 照渲染但整块错位（2026-11-12 SIGLA-2317 web-ops-group-new 多一个 </div>，
 * 弹窗卡片挤到左边）。去掉注释 / script / style 后逐标签数开（不含自闭合）与闭。
 */
export function tagImbalances(src) {
  const markup = src
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(new RegExp(SCRIPT_BLOCK.source, "g"), "")
    .replace(/<style\b[\s\S]*?<\/style>/g, "");
  const found = [];
  for (const tag of BALANCED_TAGS) {
    const open = (markup.match(new RegExp(`<${tag}(?=[\\s>/])[^>]*?(?<!/)>`, "g")) ?? []).length;
    const close = (markup.match(new RegExp(`</${tag}\\s*>`, "g")) ?? []).length;
    if (open !== close) found.push(`<${tag}> 开 ${open} / 闭 ${close}`);
  }
  return found;
}

/** 内联脚本语法错 → 整板白屏（web-trade 曾因 `}),,`）。JSON 块按 JSON 解析，其余按 classic script 解析不执行。 */
export function scriptSyntaxErrors(src) {
  const found = [];
  for (const [, attrs, body] of src.matchAll(SCRIPT_BLOCK)) {
    if (/\bsrc=/.test(attrs)) continue;
    try {
      if (/application\/json/.test(attrs)) JSON.parse(body);
      else new vm.Script(body);
    } catch (e) {
      found.push(e.message);
    }
  }
  return found;
}

/** Play 切不到的状态用临时自查板看（canvas-mechanics.md「看渲染」），固定 `-tmp-` 命名，看完必删。 */
const TEMP_BOARD = /^(?:web|mobile)-tmp-/;

function lintProject(dir) {
  const errors = [];
  const warnings = [];
  const names = readdirSync(dir).filter((f) => f.endsWith(".dc.html"));
  const files = new Map(names.map((f) => [f, readFileSync(path.join(dir, f), "utf8")]));
  const icons = iconSet(files);
  const tokens = tokenSet(dir);
  if (files.has("MobileIcon.dc.html") && !icons)
    errors.push("MobileIcon.dc.html: 解析不出 const ICONS 表，图标检查无法进行");
  if (names.length === 0) errors.push(`${dir}: 没有任何 .dc.html（空集探针）`);

  const siglaVia = siglaImportPaths(files);

  for (const [file, src] of files) {
    const err = (msg) => errors.push(`${file}: ${msg}`);
    if (!ARTBOARD_NAME.test(file))
      err("文件名不合规（web-<屏> / mobile-<屏>[-sheet-<名>] / Mobile<Name>，小写连字符）");
    if (!src.includes(SUPPORT_LINE)) err(`缺 head 行 ${SUPPORT_LINE}（canvas 渲染不了）`);
    if (TEMP_BOARD.test(file))
      err("临时自查板没删：canvas.json 的 boards / order 去掉，文件传 null 后重新发布");
    for (const m of tagImbalances(src)) err(`标签不配平 ${m}（lint 外看不出，Play 里整块错位）`);
    for (const m of scriptSyntaxErrors(src)) err(`内联脚本语法错：${m}（整板白屏）`);
    if (!src.includes("data-dc-script")) err('缺 <script type="text/x-dc" data-dc-script> 块');
    // 用了 Sigla.* 组件就得在 head 加载组件库，否则全局找不到组件，canvas 只画灰色占位框
    // 组件库只认顶层板的 head：被 dc-import 的组件自己带了也不算，引用方没加载就照样画占位框（2026-11-12 web-titlebar-states 实踩）
    const via = siglaVia.get(file);
    if (via !== undefined) {
      const how =
        via === file
          ? "用了 Sigla.* 组件"
          : `经 <dc-import name="${via.replace(/\.dc\.html$/, "")}"> 间接用了 Sigla.* 组件`;
      for (const [i, line] of BUNDLE_LINES.entries())
        if (!BUNDLE_PATTERNS[i].test(src)) err(`${how}但缺 head 行 ${line}（组件渲染成占位框）`);
    }

    for (const [, name] of src.matchAll(/<dc-import\b[^>]*?\bname="([^"]+)"/g)) {
      if (!name.includes("{") && !files.has(`${name}.dc.html`))
        err(`<dc-import name="${name}"> 指向不存在的 ${name}.dc.html`);
    }
    for (const [, href] of src.matchAll(/href="([^"#?]+\.dc\.html)[^"]*"/g)) {
      if (!files.has(href)) err(`链接指向不存在的 ${href}`);
    }
    if (icons) {
      for (const [, icon] of src.matchAll(/\bicon(?:-name)?="([a-z0-9-]+)"/g)) {
        if (!icons.has(icon)) err(`图标 "${icon}" 不在 MobileIcon 的 ICONS 里`);
      }
    }

    // token 必须存在（改名 / 删槽后旧名会静默失效成透明）；文件内自己声明的局部变量放行。
    // 只查 mobile 屏与 kit：web 屏是页面快照，带 Tailwind / Radix 的运行时变量
    if (tokens && /^(?:mobile-|Mobile)/.test(file)) {
      const local = new Set([...src.matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1]));
      const unknown = new Set(
        [...src.matchAll(/var\((--[a-z0-9-]+)/g)]
          .map((m) => m[1])
          .filter((name) => !tokens.has(name) && !local.has(name)),
      );
      if (unknown.size > 0) err(`引用了 tokens.css 里没有的 token：${[...unknown].join(" ")}`);
    }

    // 面作用域（ADR-0195 + Addendum 2026-10-26）：屏型缺省 plain，grouped / chat 需要声明；sheet 面板是 elevated 层
    for (const [, surface] of src.matchAll(/data-surface="([^"]*)"/g)) {
      if (surface !== "grouped" && surface !== "chat")
        err(`data-surface="${surface}" 不合法（只取 grouped / chat，plain 为缺省不写）`);
    }
    if (file.includes("-sheet-")) {
      for (const [tag] of src.matchAll(/<div role="dialog"[^>]*>/g)) {
        if (!tag.includes('data-level="elevated"'))
          err('sheet 面板（role="dialog"）缺 data-level="elevated"（dark 档要抬一档）');
      }
    }

    // mobile 屏（不含 Mobile kit 组件与 kit 示例板）：402×874、根带 data-theme、声明 theme 调节项
    if (file.startsWith("mobile-") && !file.startsWith("mobile-kit-")) {
      const props = previewOf(src);
      const p = props?.$preview;
      if (!p || p.width !== MOBILE_SIZE.width || p.height !== MOBILE_SIZE.height) {
        err(
          `$preview 应为 ${MOBILE_SIZE.width}×${MOBILE_SIZE.height}，实为 ${p ? `${p.width}×${p.height}` : "缺失"}`,
        );
      }
      if (!props?.theme) err("缺 theme 调节项（mobile-dark / mobile-light）");
      if (!/data-theme="/.test(src)) err("根元素缺 data-theme");
    }

    // Web kit 板是生成物：首行标记 + 正文哈希，手改即红
    if (isGeneratedKitBoard(file)) {
      const marker = KIT_MARKER.exec(src);
      if (!marker)
        err(
          "web-kit-* 是生成物，缺首行 `<!-- @generated:web-kit sha256=… -->` 标记（别手写这类文件名）",
        );
      else if (sha256(src.slice(marker[0].length)) !== marker[1])
        err(
          "web-kit-* 是生成物，内容与首行哈希对不上（被手改了）：改 uikit 的 *.card.tsx 后 `pnpm --filter @sigla/design-system build`，再按 design-edit 流程重新发布",
        );
    }

    // web 屏 / 组件：theme 走全画布开关（auto 读 sigla-design-theme，同 mobile）；探索稿可不带 theme，只告警
    if (file.startsWith("web-") && !isGeneratedKitBoard(file)) {
      const theme = previewOf(src)?.theme;
      if (!theme) warnings.push(`${file}: 没有 theme 调节项（不跟全画布主题开关）`);
      else if (theme.default !== "auto" || !(theme.options ?? []).includes("auto"))
        err(
          "web 屏的 theme 调节项应为 auto / web-dark / web-light、默认 auto（auto 读全画布主题开关）",
        );
    }

    // web 屏整体性闸（ADR-0223 决策 8）：全部 web 屏 error
    if (file.startsWith("web-")) {
      for (const [kind, values] of webScaleFindings(src))
        if (values.size > 0) errors.push(`${file}: ${summarize(kind, values)}`);
      // rgb() / rgba() / hsl() 字面量同属写死色值（遮罩、阴影最常见）：存量约百处，先告警逐步还
      const colorFns = webColorFunctionLiterals(src);
      if (colorFns.length > 0)
        warnings.push(
          `${file}: 写死色值函数 ${colorFns.length} 处（${[...new Set(colorFns)].slice(0, 3).join("、")}）——遮罩用 var(--scrim)、阴影用 var(--elevation-*)`,
        );
    }

    // Design 类型禁全局 keydown（会和画布编辑器抢键）：快捷键只画成文字标注，交互挂在元素自己的 onKeyDown 上
    if (/(?:document|window)\.addEventListener\(\s*["']key(?:down|up|press)["']/.test(src))
      err(
        "挂了全局键盘监听（document / window keydown）：Design 类型禁止，改用元素 onKeyDown 或点击入口",
      );

    // 可访问性（Design 类型 craft.md）：可点的东西用 <button> / <a href>，div / span 上挂 onClick 时 Tab 跳不到
    const divClicks = (src.match(/<(?:div|span)\b[^>]*\bonClick=/g) ?? []).length;
    if (divClicks > 0)
      warnings.push(`${file}: ${divClicks} 处 div / span 挂 onClick（应换 <button> / <a href>）`);

    const hex = new Set(src.match(/#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b(?![0-9a-fA-F])/g) ?? []);
    if (file.startsWith("mobile-") && hex.size > 0)
      warnings.push(`${file}: 写死色值 ${[...hex].join(" ")}（主题色应走 token）`);
  }

  // canvas.json ⇔ 文件
  let canvas;
  try {
    canvas = JSON.parse(readFileSync(path.join(dir, "canvas.json"), "utf8"));
  } catch {
    errors.push("canvas.json: 缺失或不是合法 JSON");
    return { errors, warnings };
  }
  const boards = canvas.boards ?? {};
  const pages = new Set((canvas.pages ?? []).map((p) => p.id));
  for (const file of names)
    if (!(file in boards)) errors.push(`canvas.json: ${file} 没有 boards 条目（画布上会乱摆）`);
  for (const [key, board] of Object.entries(boards)) {
    if (!files.has(key)) errors.push(`canvas.json: boards 里的 ${key} 没有对应文件`);
    if (board.page && !pages.has(board.page))
      errors.push(`canvas.json: ${key} 的 page "${board.page}" 不在 pages 里`);
  }
  // 画布单板尺寸上限 8000（超出部分被截掉，2026-11-12 SIGLA-2262 状态板实踩）；同页板矩形相交 = 布局压叠
  const MAX_BOARD = 8000;
  for (const [key, board] of Object.entries(boards))
    if ((board.w ?? 0) > MAX_BOARD || (board.h ?? 0) > MAX_BOARD)
      errors.push(
        `canvas.json: ${key} 尺寸 ${board.w}×${board.h} 超过画布单板上限 ${MAX_BOARD}，超出部分渲染时被截掉：状态板拆成多行`,
      );
  for (const [a, b] of boardOverlaps(boards))
    warnings.push(`canvas.json: ${a} 与 ${b} 在同一页上重叠（同行间距 80、行间 120）`);

  const order = new Set(canvas.order ?? []);
  for (const key of Object.keys(boards))
    if (!order.has(key)) errors.push(`canvas.json: ${key} 不在 order 里`);
  for (const key of order)
    if (!(key in boards)) errors.push(`canvas.json: order 里的 ${key} 没有 boards 条目`);

  return { errors, warnings };
}

function selfTest() {
  const dir = mkdtempSync(path.join(tmpdir(), "design-lint-"));
  const screen = (extra = "") =>
    `<!doctype html><head>${SUPPORT_LINE}</head><x-dc><div data-theme="{{ theme }}">${extra}</div></x-dc>` +
    `<script type="text/x-dc" data-dc-script data-props='{"theme":{"editor":"enum"},"$preview":{"width":402,"height":874}}'></script>`;
  const icon = `${SUPPORT_LINE}<script data-dc-script>const ICONS = {"close": "M0"};</script>`;
  const tokensCss = ':root, [data-theme="web-dark"] {\n  --background: #000;\n  --card: #111;\n}\n';
  const lint = (files, boards = Object.keys(files)) => {
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    for (const [f, s] of Object.entries(files)) writeFileSync(path.join(dir, f), s);
    mkdirSync(path.join(dir, "ds/berth"), { recursive: true });
    writeFileSync(path.join(dir, "ds/berth/tokens.css"), tokensCss);
    writeFileSync(
      path.join(dir, "canvas.json"),
      JSON.stringify({
        pages: [{ id: "p" }],
        boards: Object.fromEntries(boards.map((b) => [b, { page: "p" }])),
        order: boards,
      }),
    );
    return lintProject(dir);
  };
  const write = (files, boards) => lint(files, boards).errors;
  const webScreen = (extra = "") =>
    screen(extra).replace(
      '"theme":{"editor":"enum"}',
      '"theme":{"editor":"enum","options":["auto","web-dark","web-light"],"default":"auto"}',
    );
  const webOffScale = webScreen(
    '<div style="color:#1A2B3C;font-size:12.5px;border-radius:8px"></div>' +
      "<script>const S = { fontSize: 13, borderRadius: 'var(--radius-md)' };</script>" +
      '<div style="font: 600 15px/1.4 Inter;border-radius:calc(var(--radius-control) * 9)"></div>' +
      '<script>el.style.fontSize = "17px";</script>',
  );
  const webOnScale = webScreen(
    '<div class="type-body" style="color:var(--foreground);border-radius:var(--radius-container);font-size:inherit"></div>' +
      '<div style="border-radius:var(--radius-surface) var(--radius-surface) 0 0"></div>' +
      '<div style="border-top-left-radius:calc(var(--radius-container) - 3px);font-size:{{ size }}"></div>' +
      "<script>const S = { borderRadius: 'var(--radius-full)' };</script>" +
      '<a href="#abc">x</a>&#160;<svg><path fill="url(#fade)"/></svg>' +
      '<svg data-artwork><path fill="#0d0f14"/></svg>' +
      "<style>#add { font: inherit } #bed, .x {}</style><script>document.querySelector('#face');</script>" +
      '<svg><rect fill="url( #fade)"/></svg>',
  );
  const webKinds = (lines) =>
    ["写死 hex", "写死字号", "写死圆角"].filter((k) => lines.some((l) => l.includes(k)));
  const base = {
    "MobileIcon.dc.html": icon,
    "mobile-a.dc.html": screen('<a href="mobile-a.dc.html"></a>'),
  };
  const kitBody = screen("<x-import></x-import>");
  const kitBoard = (body = kitBody) =>
    `<!-- @generated:web-kit sha256=${sha256(body)} test -->\n${body}`;
  const cases = [
    ["合规稿必绿", write(base).length === 0],
    [
      "生成的 web-kit 板必绿",
      write({ ...base, "web-kit-actions.dc.html": kitBoard() }).length === 0,
    ],
    [
      "web-kit 板缺生成标记必红",
      write({ ...base, "web-kit-actions.dc.html": kitBody }).some((e) => e.includes("生成物")),
    ],
    [
      "web-kit 板被手改必红",
      write({
        ...base,
        "web-kit-actions.dc.html": kitBoard().replace("<x-import>", "<x-import data-x>"),
      }).some((e) => e.includes("被手改")),
    ],
    [
      "dc-import 断引用必红",
      write({ ...base, "mobile-b.dc.html": screen('<dc-import name="MobileNope">') }).some((e) =>
        e.includes("MobileNope"),
      ),
    ],
    [
      "链接断引用必红",
      write({ ...base, "mobile-b.dc.html": screen('<a href="mobile-x.dc.html">') }).some((e) =>
        e.includes("mobile-x"),
      ),
    ],
    [
      "未知图标必红",
      write({ ...base, "mobile-b.dc.html": screen('<i icon="bogus">') }).some((e) =>
        e.includes("bogus"),
      ),
    ],
    [
      "文件名不合规必红",
      write({ ...base, "Mobile_bad.dc.html": screen() }).some((e) => e.includes("文件名")),
    ],
    [
      "mobile 屏缺 theme 必红",
      write({
        ...base,
        "mobile-b.dc.html": screen().replace('"theme":{"editor":"enum"},', ""),
      }).some((e) => e.includes("theme 调节项")),
    ],
    [
      "全局 keydown 必红",
      write({
        ...base,
        "mobile-b.dc.html": screen().replace(
          "</script>",
          'document.addEventListener("keydown", f);</script>',
        ),
      }).some((e) => e.includes("全局键盘监听")),
    ],
    [
      "web 屏 theme 默认非 auto 必红",
      write({
        ...base,
        "web-b.dc.html": screen().replace(
          '"theme":{"editor":"enum"}',
          '"theme":{"editor":"enum","options":["web-dark","web-light"],"default":"web-dark"}',
        ),
      }).some((e) => e.includes("默认 auto")),
    ],
    [
      "Tweaks 改写的双引号 data-props 必绿",
      write({
        ...base,
        "mobile-a.dc.html": screen('<a href="mobile-a.dc.html"></a>').replace(
          /data-props='([^']*)'/,
          (_, json) => `data-props="${json.replaceAll('"', "&quot;")}"`,
        ),
      }).length === 0,
    ],
    [
      "web 屏 rgba 字面量告警、artwork 内豁免",
      webColorFunctionLiterals(
        '<i style="background:rgba(0,0,0,.5)"><svg data-artwork><rect fill="rgb(1 2 3)"/></svg>',
      ).length === 1 &&
        webColorFunctionLiterals("color-mix(in oklch, var(--x) 10%, transparent)").length === 0,
    ],
    [
      "同页重叠的板必报、跨页不报",
      boardOverlaps({
        a: { page: "p", x: 0, y: 0, w: 100, h: 100 },
        b: { page: "p", x: 50, y: 50, w: 100, h: 100 },
        c: { page: "q", x: 0, y: 0, w: 100, h: 100 },
        d: { page: "p", x: 180, y: 0, w: 100, h: 100 },
      }).length === 1,
    ],
    [
      "canvas.json 漏条目必红",
      write(base, ["MobileIcon.dc.html"]).some((e) => e.includes("没有 boards 条目")),
    ],
    [
      "不存在的 token 必红",
      write({
        ...base,
        "mobile-b.dc.html": screen('<i style="background: var(--surface-2)">'),
      }).some((e) => e.includes("--surface-2")),
    ],
    [
      "已有 token 与文件内局部变量必绿",
      write({
        ...base,
        "mobile-b.dc.html": screen(
          '<i style="--local-x: 1px; background: var(--card); width: var(--local-x)">',
        ),
      }).length === 0,
    ],
    [
      "data-surface 非 grouped / chat 必红",
      write({ ...base, "mobile-b.dc.html": screen('<div data-surface="plain">') }).some((e) =>
        e.includes("data-surface"),
      ),
    ],
    [
      "data-surface=chat 必绿",
      write({ ...base, "mobile-b.dc.html": screen('<div data-surface="chat"></div>') }).length ===
        0,
    ],
    [
      "sheet 面板缺 elevated 必红",
      write({
        ...base,
        "mobile-a-sheet-x.dc.html": screen('<div role="dialog" style=""></div>'),
      }).some((e) => e.includes("data-level")),
    ],
    [
      "sheet 面板带 elevated 必绿",
      write({
        ...base,
        "mobile-a-sheet-x.dc.html": screen(
          '<div role="dialog" data-level="elevated" style=""></div>',
        ),
      }).length === 0,
    ],
    (() => {
      const { errors } = lint({ ...base, "web-b.dc.html": webOffScale });
      return [
        "web 屏违规必红（hex / 字号 / 圆角三类，带 ADR-0223 修法）",
        webKinds(errors).length === 3 && errors.every((e) => e.includes("ADR-0223")),
      ];
    })(),
    (() => {
      const { errors } = lint({ ...base, "web-b.dc.html": webOffScale });
      const detail = errors.join(" ");
      return [
        "web 闸逐类抓到 CSS / JS / font 简写 / DOM 赋值 / 非同心 calc（12.5px / 13 / 15px / 17px / 8px / var(--radius-md) / calc × / #1a2b3c）",
        [
          "12.5px",
          "13 ×",
          "600 15px/1.4 Inter",
          "17px",
          "8px",
          "var(--radius-md)",
          "calc(var(--radius-control) * 9)",
          "#1a2b3c",
        ].every((v) => detail.includes(v)),
      ];
    })(),
    (() => {
      const { errors, warnings } = lint({ ...base, "web-b.dc.html": webOnScale });
      return [
        "web 屏 token 写法 / 同心 calc / 模板插值 / 片段链接 / 字符实体 / svg data-artwork / id 选择器 / DOM 查询串必绿",
        errors.length === 0 && webKinds(warnings).length === 0,
      ];
    })(),
    [
      "mobile 屏不受 web 整体性闸约束",
      webKinds(
        lint({
          ...base,
          "mobile-b.dc.html": screen('<div style="font-size:12px;border-radius:8px">'),
        }).errors,
      ).length === 0,
    ],
    [
      "缺 support.js 必红",
      write({ ...base, "mobile-b.dc.html": screen().replace(SUPPORT_LINE, "") }).some((e) =>
        e.includes("support.js"),
      ),
    ],
    [
      "用 Sigla.* 组件缺组件库 head 行必红",
      write({
        ...base,
        "web-b.dc.html": webScreen(
          '<x-import component-from-global-scope="Berth.PageHeader"></x-import>',
        ),
      }).some((e) => e.includes("components/bundle.js")),
    ],
    [
      "经 dc-import 间接用 Sigla.* 组件、引用方缺组件库 head 行必红",
      write({
        ...base,
        "web-c.dc.html": webScreen(
          '<x-import component-from-global-scope="Berth.Button"></x-import>',
        ).replace(SUPPORT_LINE, SUPPORT_LINE + BUNDLE_LINES[0] + BUNDLE_LINES[1]),
        "web-b.dc.html": webScreen('<dc-import name="web-c">'),
      }).some((e) => e.startsWith("web-b.dc.html") && e.includes('经 <dc-import name="web-c">')),
    ],
    [
      "用 Sigla.* 组件且加载组件库（含自闭合 link）必绿",
      write({
        ...base,
        "web-b.dc.html": webScreen(
          '<x-import component-from-global-scope="Berth.PageHeader"></x-import>',
        ).replace(
          SUPPORT_LINE,
          SUPPORT_LINE + BUNDLE_LINES[0].replace(">", " />") + BUNDLE_LINES[1],
        ),
      }).length === 0,
    ],
    [
      "多一个 </div> 必红",
      write({ ...base, "mobile-b.dc.html": screen("<div></div></div>") }).some((e) =>
        e.includes("标签不配平 <div>"),
      ),
    ],
    [
      "自闭合标签与 script / 注释里的标签不计数",
      write({
        ...base,
        "mobile-b.dc.html": screen(
          '<x-import a="1"/><!-- <div> --><script>const t = "<div>";</script>',
        ),
      }).length === 0,
    ],
    [
      "dc 脚本语法错必红",
      write({
        ...base,
        "mobile-b.dc.html": screen().replace(/<\/script>$/, "foo({}),,;</script>"),
      }).some((e) => e.includes("内联脚本语法错")),
    ],
    [
      "data-props 里带 > 不误切脚本",
      write({
        ...base,
        "mobile-b.dc.html": screen().replace(
          '"theme":',
          '"x":{"editor":"text","default":"a>b"},"theme":',
        ),
      }).length === 0,
    ],
    [
      "坏 JSON 契约块必红",
      write({
        ...base,
        "mobile-b.dc.html": screen(
          '<script type="application/json" data-kit-contract>{"a":}</script>',
        ),
      }).some((e) => e.includes("内联脚本语法错")),
    ],
    [
      "临时自查板残留必红",
      write({ ...base, "web-tmp-check.dc.html": screen() }).some((e) =>
        e.includes("临时自查板没删"),
      ),
    ],
  ];
  rmSync(dir, { recursive: true, force: true });
  let failed = 0;
  for (const [name, ok] of cases) {
    if (!ok) failed++;
    console.log(`${ok ? "✅" : "❌"} ${name}`);
  }
  if (failed > 0) {
    console.error(`\n${failed} 条 self-test 失败`);
    process.exit(1);
  }
  console.log("\nself-test 全通过");
}

function check(dir) {
  const { errors, warnings } = lintProject(dir);
  const rel = path.relative(REPO_ROOT, dir) || dir;
  if (warnings.length > 0) {
    console.warn(`⚠️  ${warnings.length} 条告警（写死色值 / 可访问性 / web 主题，只告警不拦）：`);
    for (const w of warnings) console.warn(`  ${w}`);
  }
  if (errors.length > 0) {
    console.error(`❌ 设计稿结构检查 ${rel}：${errors.length} 处问题\n`);
    for (const e of errors) console.error(`  ${e}`);
    console.error(
      "\n规则见 .claude/skills/design-edit/SKILL.md。镜像 design/ 不能手改：在 canvas 上修好后 /design-pull。",
    );
    process.exit(1);
  }
  console.log(`✅ 设计稿结构检查通过：${rel}`);
}

const args = process.argv.slice(2);
if (args.includes("--self-test")) selfTest();
else check(path.resolve(args[0] ?? path.join(REPO_ROOT, "design/project")));
