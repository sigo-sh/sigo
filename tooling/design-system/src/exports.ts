// window.Sigla 导出面的推导（ADR-0228 决策 1）：不再手写 EXPORTS，从 uikit 的 `ui/*.tsx` 与包根推导。
// 构建入口（build.mjs）与覆盖闸（exports.test.ts）共用这里。
import fs from "node:fs";
import path from "node:path";

import * as esbuild from "esbuild";

/** 包根（`@sigla/uikit`）：cn + patterns/ 的 index */
export const ROOT_MODULE = "@sigla/uikit";

/**
 * 显式排除名单：模块 specifier → 排除理由。不在此处的 `ui/*.tsx` 一律进 `window.Sigla`。
 * 每条写理由；新增重依赖或 canvas 无意义的件时在此登记。
 */
export const EXCLUDED_MODULES: Readonly<Record<string, string>> = {
  "@sigla/uikit/ui/chart": "recharts 重依赖；canvas 上的图表用静态位图 / 手画，不需要实时数据图",
  "@sigla/uikit/ui/resizable": "react-resizable-panels 依赖；拖拽分栏是纯交互，静态稿无意义",
  "@sigla/uikit/ui/carousel": "embla-carousel 依赖；轮播是纯交互，静态稿无意义",
  "@sigla/uikit/ui/sonner":
    "全局命令式 toast 队列（Toaster 挂 body、toast() 触发），不是可摆放的静态件",
  "@sigla/uikit/ui/submit-toast": "命令式 API（submitToast），无可渲染组件导出",
  "@sigla/uikit/ui/sidebar":
    "与 web 壳布局状态耦合的 AppShell 件（cookie 持久化、快捷键）；AppShell 以页面模板形式在 Web kit 的 Templates 组承担",
};

/**
 * 已打包（进 `window.Sigla`）但不要求 `.card.tsx` 的模块：模块 specifier → 理由。
 * 覆盖闸（ADR-0228 决策 4）以「排除名单 ∪ 本名单」为豁免面；与 EXCLUDED_MODULES 的区别是这些仍在 canvas 上可用。
 */
export const CARD_EXEMPT_MODULES: Readonly<Record<string, string>> = {
  "@sigla/uikit/ui/direction": "RTL 方向 provider + hook，无可摆放的视觉",
  "@sigla/uikit/ui/locale-provider": "locale provider + hook，无可摆放的视觉",
  "@sigla/uikit/ui/portal-container": "浮层挂载点 provider，canvas 侧由 Stage / OverlayScope 承担",
  "@sigla/uikit/ui/form":
    "react-hook-form 的 context 包装，没有独立外观；字段外观归 field / input 等卡",
  "@sigla/uikit/ui/auto-height": "高度动画包装器，无自带外观（视觉取决于被包的内容）",
};

/** 不要求卡的 `patterns/` 之外的卡文件名（无对应模块的编排卡）：Templates 组的页面模板 */
export const STANDALONE_CARD_FILES: ReadonlySet<string> = new Set(["patterns/templates.card.tsx"]);

export interface ModuleExports {
  /** 模块 specifier，如 `@sigla/uikit/ui/button` */
  module: string;
  /** 运行期（值）导出名，已排序 */
  names: string[];
}

/** uikit 里参与打包的全部模块（含被排除的），按 specifier 排序，保证产物确定。 */
export function listUikitModules(uikitSrc: string): string[] {
  const ui = fs
    .readdirSync(path.join(uikitSrc, "ui"))
    .filter((f) => f.endsWith(".tsx") && !/\.(test|card)\.tsx$/.test(f))
    .map((f) => `@sigla/uikit/ui/${f.slice(0, -".tsx".length)}`);
  return [ROOT_MODULE, ...ui].sort();
}

// 只展开工作区自己的模块，第三方包一律外置（只为读导出名，不需要它们的内容）
const externalThirdParty: esbuild.Plugin = {
  name: "external-third-party",
  setup(build) {
    build.onResolve({ filter: /^[^./]/ }, (args) =>
      args.path.startsWith("@sigla/") ? undefined : { path: args.path, external: true },
    );
  },
};

/** 用 esbuild metafile 读出模块的值导出（类型已擦除，`export *` 已展开）。 */
async function valueExports(uikitSrc: string, specifier: string): Promise<string[]> {
  const result = await esbuild.build({
    stdin: { contents: `export * from "${specifier}";`, resolveDir: uikitSrc, loader: "js" },
    bundle: true,
    format: "esm",
    jsx: "automatic",
    write: false,
    metafile: true,
    logLevel: "silent",
    absWorkingDir: uikitSrc,
    outdir: "out",
    plugins: [externalThirdParty],
  });
  const output = Object.values(result.metafile.outputs)[0];
  if (!output) throw new Error(`esbuild 没有为 ${specifier} 产出 metafile output`);
  return [...output.exports].filter((n) => n !== "default").sort();
}

export async function deriveExports(
  uikitSrc: string,
  excluded: Readonly<Record<string, string>> = EXCLUDED_MODULES,
): Promise<ModuleExports[]> {
  const modules = listUikitModules(uikitSrc);
  for (const m of Object.keys(excluded)) {
    if (!modules.includes(m)) throw new Error(`排除名单里的 ${m} 在 uikit 里不存在，删掉这条`);
  }
  const derived: ModuleExports[] = [];
  for (const module of modules.filter((m) => !(m in excluded))) {
    derived.push({ module, names: await valueExports(uikitSrc, module) });
  }
  // 同名导出会让 window.Sigla 静默丢其一；显式报错
  const owner = new Map<string, string>();
  for (const { module, names } of derived) {
    for (const name of names) {
      const prev = owner.get(name);
      if (prev)
        throw new Error(`导出名 ${name} 同时来自 ${prev} 与 ${module}，window.Sigla 会冲突`);
      owner.set(name, module);
    }
  }
  return derived.filter((d) => d.names.length > 0);
}

export function renderEntry(exports: readonly ModuleExports[]): string {
  return exports.map((e) => `export { ${e.names.join(", ")} } from "${e.module}";`).join("\n");
}

/** 模块对应的卡片文件（相对 uikit src）。包根按 patterns/ 逐文件，返回多个。 */
export function cardFilesOf(uikitSrc: string, module: string): string[] {
  if (module === ROOT_MODULE) {
    return fs
      .readdirSync(path.join(uikitSrc, "patterns"))
      .filter((f) => f.endsWith(".tsx") && !f.includes(".test.") && !f.endsWith(".card.tsx"))
      .map((f) => `patterns/${f.slice(0, -".tsx".length)}.card.tsx`)
      .sort();
  }
  return [`ui/${module.slice("@sigla/uikit/ui/".length)}.card.tsx`];
}

/** 覆盖闸的豁免面：排除名单 ∪ 卡豁免名单 */
function waivedModules(): Set<string> {
  return new Set([...Object.keys(EXCLUDED_MODULES), ...Object.keys(CARD_EXEMPT_MODULES)]);
}

/** 覆盖闸（ADR-0228 决策 4）：每个导出模块要么有 `.card.tsx`，要么在排除 / 豁免名单。返回缺卡的卡文件路径。 */
export function missingCardFiles(uikitSrc: string): string[] {
  const waived = waivedModules();
  return listUikitModules(uikitSrc)
    .filter((m) => !waived.has(m))
    .flatMap((m) => cardFilesOf(uikitSrc, m))
    .filter((f) => !fs.existsSync(path.join(uikitSrc, f)));
}

/** 反向：卡文件指向已不存在 / 已排除的模块（组件被删或改名后留下的孤卡） */
export function orphanCardFiles(uikitSrc: string): string[] {
  const waived = waivedModules();
  const expected = new Set(
    listUikitModules(uikitSrc)
      .filter((m) => !waived.has(m))
      .flatMap((m) => cardFilesOf(uikitSrc, m)),
  );
  const present = ["ui", "patterns"].flatMap((dir) =>
    fs
      .readdirSync(path.join(uikitSrc, dir))
      .filter((f) => f.endsWith(".card.tsx"))
      .map((f) => `${dir}/${f}`),
  );
  return present.filter((f) => !expected.has(f) && !STANDALONE_CARD_FILES.has(f)).sort();
}
