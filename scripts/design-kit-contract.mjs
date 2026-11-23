#!/usr/bin/env node
/**
 * Mobile kit 契约对账（ADR-0228 决策 6，SIGLA-1892）。
 *
 * 每张 `design/project/Mobile<Name>.dc.html` 带一段 `<script type="application/json" data-kit-contract>`：
 *   { "export": "Chip" | null, "props": { "variant": ["filter","suggestion"], "on": "boolean", … } }
 * 声明对应的 `apps/mobile/src/ui` 导出名与各 prop 的取值集（字面量联合 → 取值数组，boolean → "boolean"）。
 * 本脚本用 TypeScript compiler API 从 `src/ui/index.ts` 的导出读出组件 props 的联合类型，与契约双向比对：
 *
 *   代码有、kit 无 → 红（稿漏了）：代码的字面量联合 prop 在契约里缺失，或缺某个取值；boolean prop 缺失同理。
 *   kit 有、代码无 → 不红，输出「代码待跟进」清单（kit 先行是常态，这份清单就是 iOS 27 对齐的 backlog）。
 *
 * 只比对「可枚举」的 prop（字面量联合 / boolean）。字符串、回调、ReactNode 这类自由类型没有取值集可比，不进契约。
 * 不比对「代码有 kit 无的导出」：src/ui 里 Blockie / Sparkline / 手势底座这类无稿件之物本来就不画成 kit 板。
 *
 * 加载方式沿用 design-lint / design-mirror：不依赖根未声明的 workspace 包；typescript 是根 devDependency，
 * 按本文件位置从仓库根 resolve（干净检出下 node_modules/@sigla 没有任何软链也能跑）。
 *
 * 用法：
 *   node scripts/design-kit-contract.mjs [project 目录]   默认 design/project；红则 exit 1，并打印待跟进清单
 *   node scripts/design-kit-contract.mjs --self-test
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const UI_ENTRY = "apps/mobile/src/ui/index.ts";
const BASELINE_FILE = "scripts/design-kit-contract.baseline.json";
const KIT_BOARD = /^Mobile[A-Z][A-Za-z0-9]*\.dc\.html$/;
const CONTRACT_TAG = /<script\s+type="application\/json"\s+data-kit-contract>([\s\S]*?)<\/script>/;

/**
 * 契约里的取值集：字面量联合 = 取值数组（字符串）；布尔 = "boolean"；图标槽（类型是 IconName 全集）= "IconName"。
 * 图标全集只在 MobileIcon 板的 `name` 里完整列一次（代码缺图标 → 那里红），其余图标槽不重复列 100 来个名字。
 */
const MARKERS = new Set(["boolean", "IconName"]);
const isMarker = (v) => typeof v === "string" && MARKERS.has(v);

/**
 * 不是设计杠杆的 prop（无障碍 / 键盘 / 原生符号名），不进契约也不比对。键 = `prop`（全组件）或 `Export.prop`。
 */
const NON_VISUAL = {
  accessibilityRole: "无障碍语义，不改外观",
  accessible: "无障碍语义，不改外观",
  "Chip.role": "无障碍角色（button / checkbox），不改外观",
  "SearchField.returnKeyType": "软键盘回车键，画布无键盘",
  "SearchField.autoCapitalize": "软键盘行为，画布无键盘",
  "Field.inputMode": "软键盘类型，画布无键盘",
  "Sheet.dismissible": "手势能否关闭（写请求在途时锁住），不改外观",
  "Field.editable": "输入框是否可编辑的行为位；kit 的 Field 恒按可编辑画",
  "GlassIconButton.symbol": "SF Symbols 原始名；kit 用 icon（IconName）画近似字形",
};

// ───────────────────────── kit 侧：读契约 ─────────────────────────

/** 读一张板的契约；返回 `{ contract }` 或 `{ error }`（缺失 / 非法 JSON / 形状不对）。 */
export function readBoardContract(html) {
  const m = CONTRACT_TAG.exec(html);
  if (!m) return { error: '缺 <script type="application/json" data-kit-contract>' };
  let contract;
  try {
    contract = JSON.parse(m[1]);
  } catch (e) {
    return { error: `契约不是合法 JSON：${e.message}` };
  }
  const okExport = contract?.export === null || typeof contract?.export === "string";
  const props = contract?.props;
  const okProps =
    props &&
    typeof props === "object" &&
    Object.values(props).every(
      (v) => isMarker(v) || (Array.isArray(v) && v.every((x) => typeof x === "string")),
    );
  if (!okExport || !okProps)
    return { error: '契约形状应为 {"export": 名字|null, "props": {prop: 取值数组|"boolean"}}' };
  return { contract };
}

export function readKitContracts(projectDir) {
  const boards = {};
  for (const file of readdirSync(projectDir)
    .filter((f) => KIT_BOARD.test(f))
    .sort()) {
    boards[file] = readBoardContract(readFileSync(path.join(projectDir, file), "utf8"));
  }
  return boards;
}

// ───────────────────────── 代码侧：TS compiler API ─────────────────────────

/**
 * 读 `src/ui/index.ts` 每个导出的 props 取值集：`{ [exportName]: { [prop]: string[] | "boolean" } }`。
 * 只收声明在 `src/ui` 自己源码里的 prop（排除继承自 react-native 的 ViewProps 之类），且只收可枚举类型。
 */
export function readCodeProps(repoRoot = REPO_ROOT) {
  const ts = createRequire(path.join(repoRoot, "package.json"))("typescript");
  const entry = path.join(repoRoot, UI_ENTRY);
  const uiRoot = path.dirname(entry) + path.sep;
  const program = ts.createProgram([entry], {
    strict: true,
    jsx: ts.JsxEmit.ReactJSX,
    target: ts.ScriptTarget.ESNext,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    types: ["node"],
    skipLibCheck: true,
    noEmit: true,
    allowJs: false,
    // src/ui 内部相对引用为主；个别 `@/` 别名随 mobile tsconfig（paths 缺省则无）
    baseUrl: path.join(repoRoot, "apps/mobile"),
  });
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(entry);
  const moduleSymbol = checker.getSymbolAtLocation(source);
  const result = {};
  for (const exp of checker.getExportsOfModule(moduleSymbol)) {
    const sym = exp.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(exp) : exp;
    if (!(sym.flags & (ts.SymbolFlags.Function | ts.SymbolFlags.Variable | ts.SymbolFlags.Class)))
      continue;
    const decl = sym.valueDeclaration ?? sym.declarations?.[0];
    if (!decl) continue;
    const type = checker.getTypeOfSymbolAtLocation(sym, decl);
    const sig = type.getCallSignatures()[0] ?? type.getConstructSignatures()[0];
    const param = sig?.getParameters()[0];
    if (!param) continue;
    const propsType = checker.getTypeOfSymbolAtLocation(param, param.valueDeclaration ?? decl);
    const props = {};
    for (const prop of checker.getPropertiesOfType(propsType)) {
      const own = prop.declarations?.some((d) => d.getSourceFile().fileName.startsWith(uiRoot));
      if (!own) continue;
      const set = enumerate(ts, checker.getNonNullableType(checker.getTypeOfSymbol(prop)));
      if (set) props[prop.name] = set;
    }
    result[exp.name] = props;
  }
  // 图标槽：值集与 Icon.name 逐项相同 → 记成 "IconName" 标记
  const iconSet = result.Icon?.name;
  if (Array.isArray(iconSet)) {
    const key = iconSet.join("\0");
    for (const [exportName, props] of Object.entries(result)) {
      if (exportName === "Icon") continue;
      for (const [prop, set] of Object.entries(props))
        if (Array.isArray(set) && set.join("\0") === key) props[prop] = "IconName";
    }
  }
  return result;
}

function enumerate(ts, type) {
  if (type.flags & ts.TypeFlags.Boolean || type.flags & ts.TypeFlags.BooleanLiteral)
    return "boolean";
  if (type.isStringLiteral()) return [type.value];
  if (!type.isUnion()) return null;
  const parts = type.types;
  if (parts.every((t) => t.flags & (ts.TypeFlags.BooleanLiteral | ts.TypeFlags.Boolean)))
    return "boolean";
  if (parts.every((t) => t.isStringLiteral())) return parts.map((t) => t.value).sort();
  return null;
}

// ───────────────────────── 对账 ─────────────────────────

/**
 * @param boards   readKitContracts 的结果
 * @param code     readCodeProps 的结果
 * @returns { red: string[], pending: string[] }
 */
export function reconcile(boards, code, { baseline = {}, nonVisual = NON_VISUAL } = {}) {
  const red = [];
  const pending = [];
  /** 代码有 kit 无的缺口：key = `Export.prop`，values = 缺的取值（整个 prop 缺则不带）。 */
  const gaps = [];
  for (const [file, board] of Object.entries(boards)) {
    if (board.error) {
      red.push(`${file}：${board.error}`);
      continue;
    }
    const { export: exportName, props: kit } = board.contract;
    if (exportName === null) {
      pending.push(`${file}：src/ui 无对应导出（整件待实现）`);
      continue;
    }
    if (!(exportName in code)) {
      red.push(`${file}：契约声明的导出 ${exportName} 不在 ${UI_ENTRY}（改名 / 删除了？）`);
      continue;
    }
    const impl = code[exportName];
    for (const [prop, codeSet] of Object.entries(impl)) {
      const key = `${exportName}.${prop}`;
      if (nonVisual[key] || nonVisual[prop]) continue;
      const kitSet = kit[prop];
      if (kitSet === undefined) {
        gaps.push({ file, key, text: `代码 ${key}（${show(codeSet)}）kit 契约里没有，稿漏了` });
      } else if (Array.isArray(codeSet)) {
        const missing = Array.isArray(kitSet)
          ? codeSet.filter((v) => !kitSet.includes(v))
          : codeSet;
        if (missing.length > 0)
          gaps.push({
            file,
            key,
            values: missing,
            text: `代码 ${key} 有取值 ${missing.map((v) => `"${v}"`).join("、")}，kit 契约里没有，稿漏了`,
          });
      } else if (kitSet !== codeSet) {
        red.push(`${file}：代码 ${key} 是 ${codeSet}，kit 契约声明为 ${show(kitSet)}`);
      }
    }
    for (const [prop, kitSet] of Object.entries(kit)) {
      const codeSet = impl[prop];
      if (codeSet === undefined) {
        pending.push(`${file}：${exportName}.${prop}（${show(kitSet)}）代码里没有该 prop`);
      } else if (Array.isArray(kitSet) && Array.isArray(codeSet)) {
        const extra = kitSet.filter((v) => !codeSet.includes(v));
        if (extra.length > 0)
          pending.push(
            `${file}：${exportName}.${prop} 取值 ${extra.map((v) => `"${v}"`).join("、")} 代码里没有`,
          );
      }
    }
  }
  // 已知缺口基线（棘轮）：登记在册的缺口不红；补齐后基线条目必须删掉，否则红（基线只减不增）
  const seen = new Set();
  for (const gap of gaps) {
    const known = baseline[gap.key];
    if (!known) {
      red.push(`${gap.file}：${gap.text}`);
      continue;
    }
    seen.add(gap.key);
    if (gap.values) {
      const left = gap.values.filter((v) => !(known.values ?? []).includes(v));
      if (left.length > 0)
        red.push(
          `${gap.file}：代码 ${gap.key} 有取值 ${left.map((v) => `"${v}"`).join("、")}，kit 契约里没有，稿漏了（不在已知缺口基线内）`,
        );
    }
  }
  for (const [key, known] of Object.entries(baseline)) {
    const gap = gaps.find((g) => g.key === key);
    if (!gap) {
      red.push(`基线过期：${key} 已补齐，从 ${BASELINE_FILE} 删掉这条`);
    } else if (!gap.values && known.values) {
      red.push(`基线过期：${key} 现在是整个 prop 缺失，基线里的 values 形状对不上，改成整条登记`);
    } else if (gap.values && known.values) {
      const fixed = known.values.filter((v) => !gap.values.includes(v));
      if (fixed.length > 0)
        red.push(
          `基线过期：${key} 的 ${fixed.map((v) => `"${v}"`).join("、")} 已补齐，从 ${BASELINE_FILE} 删掉`,
        );
    }
  }
  return { red, pending, known: gaps.filter((g) => seen.has(g.key)) };
}

const show = (set) => (Array.isArray(set) ? set.map((v) => `"${v}"`).join(" | ") : set);

/** design:check 入口：返回 { red, pending }；project 缺失时按红处理。 */
export function checkKitContracts(projectDir, repoRoot = REPO_ROOT) {
  if (!existsSync(projectDir)) return { red: [`缺目录 ${projectDir}`], pending: [], known: [] };
  const baselinePath = path.join(repoRoot, BASELINE_FILE);
  const baseline = existsSync(baselinePath) ? JSON.parse(readFileSync(baselinePath, "utf8")) : {};
  return reconcile(readKitContracts(projectDir), readCodeProps(repoRoot), { baseline });
}

export function printReport({ red, pending, known = [] }, log = console) {
  if (known.length > 0)
    log.log(
      `ℹ️  已知缺口基线（稿漏了、登记在册，不红）· ${known.length} 个 prop 在册，见 ${BASELINE_FILE}`,
    );
  if (pending.length > 0) {
    log.log(`ℹ️  代码待跟进（kit 先行，不红）· ${pending.length} 条：`);
    for (const p of pending) log.log(`  ${p}`);
  }
  if (red.length > 0) {
    log.error(`❌ Mobile kit 契约与 src/ui props 对账失败 · ${red.length} 条：\n`);
    for (const p of red) log.error(`  ${p}`);
    log.error("\n修法：改 tooling/design-canvas/src/gen_kit.py 补齐 kit 的 props / 取值，");
    log.error("按 design-edit 流程发布 → design-pull（ADR-0228 决策 6）。");
  }
}

// ───────────────────────── self-test ─────────────────────────

function selfTest() {
  const board = (contract) =>
    `<script type="application/json" data-kit-contract>${JSON.stringify(contract)}</script>`;
  const code = { Chip: { variant: ["filter", "suggestion"], on: "boolean" } };
  const run = (contract) =>
    reconcile({ "MobileChip.dc.html": readBoardContract(board(contract)) }, code);
  const full = { export: "Chip", props: { variant: ["filter", "suggestion"], on: "boolean" } };
  const cases = [
    ["契约与代码一致必绿", run(full).red.length === 0],
    [
      "kit 删掉代码已有的 variant 取值必红",
      run({ ...full, props: { ...full.props, variant: ["filter"] } }).red.some((p) =>
        p.includes('"suggestion"'),
      ),
    ],
    [
      "kit 漏整个 prop 必红",
      run({ export: "Chip", props: { on: "boolean" } }).red.some((p) => p.includes("Chip.variant")),
    ],
    [
      "kit 多出取值不红、进待跟进",
      (() => {
        const r = run({
          ...full,
          props: { ...full.props, variant: ["filter", "suggestion", "x"] },
        });
        return r.red.length === 0 && r.pending.some((p) => p.includes('"x"'));
      })(),
    ],
    [
      "kit 多出 prop 不红、进待跟进",
      (() => {
        const r = run({ ...full, props: { ...full.props, glow: "boolean" } });
        return r.red.length === 0 && r.pending.some((p) => p.includes("Chip.glow"));
      })(),
    ],
    [
      "export: null 不红、整件待实现",
      (() => {
        const r = run({ export: null, props: {} });
        return r.red.length === 0 && r.pending.some((p) => p.includes("整件待实现"));
      })(),
    ],
    [
      "已登记的缺口不红",
      reconcile(
        {
          "MobileChip.dc.html": readBoardContract(
            board({ export: "Chip", props: { on: "boolean" } }),
          ),
        },
        code,
        { baseline: { "Chip.variant": { reason: "x" } } },
      ).red.length === 0,
    ],
    [
      "缺口补齐后基线条目过期必红（棘轮）",
      reconcile({ "MobileChip.dc.html": readBoardContract(board(full)) }, code, {
        baseline: { "Chip.variant": { reason: "x" } },
      }).red.some((p) => p.includes("基线过期")),
    ],
    [
      "基线只豁免登记的取值，新漏的取值仍红",
      reconcile(
        {
          "MobileChip.dc.html": readBoardContract(
            board({ export: "Chip", props: { variant: [], on: "boolean" } }),
          ),
        },
        code,
        { baseline: { "Chip.variant": { reason: "x", values: ["filter"] } } },
      ).red.some((p) => p.includes('"suggestion"')),
    ],
    [
      "非视觉 prop 不参与比对",
      reconcile(
        { "MobileChip.dc.html": readBoardContract(board({ export: "Chip", props: {} })) },
        { Chip: { accessibilityRole: ["tab", "radio"] } },
      ).red.length === 0,
    ],
    ["契约指向不存在的导出必红", run({ export: "Nope", props: {} }).red.length === 1],
    [
      "缺契约标签必红",
      reconcile({ "MobileChip.dc.html": readBoardContract("<html></html>") }, code).red.length ===
        1,
    ],
    [
      "契约 JSON 坏了必红",
      reconcile(
        {
          "MobileChip.dc.html": readBoardContract(
            '<script type="application/json" data-kit-contract>{</script>',
          ),
        },
        code,
      ).red.length === 1,
    ],
  ];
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

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.includes("--self-test")) selfTest();
  else {
    const dir = args[0] ?? path.join(REPO_ROOT, "design/project");
    const report = checkKitContracts(path.resolve(dir));
    printReport(report);
    if (report.red.length > 0) process.exit(1);
    console.log(`✅ Mobile kit 契约与 src/ui props 对账通过`);
  }
}
