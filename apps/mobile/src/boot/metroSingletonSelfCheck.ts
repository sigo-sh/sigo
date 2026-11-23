// metro 单例收敛的 __DEV__ 运行时自检（SIGLA-716）。
//
// `metro.config.js` 的 `canonicalizeCssInterop` 把多份物理副本重写到同一份；一旦升级 / 改布局让它悄悄失配，
// 症状与配置毫无字面关联（只有文字不变色）。这里在 bundle 起来后直接数 metro 模块表：同一单例包
// 的模块来自 >1 个副本目录 ⇒ 立即抛出，信息里列全部副本路径。
//
// 🔒 只许经 `bootstrap.ts` 的 `if (__DEV__) require(...)` 加载：release 下整个模块不进产物
//（`METRO_SINGLETON_SELF_CHECK` 哨兵串即为 grep 证据）。构建期的对等闸是 `pnpm arch:metro-singletons`。

/** 必须单实例的包。新增收敛项 ⇒ metro.config.js、本表（连同同目录 .test.ts）、scripts/arch-metro-singletons.mjs 同改。 */
const SINGLETON_PACKAGES = ["react-native-css-interop"] as const;

const SENTINEL = "METRO_SINGLETON_SELF_CHECK";

export interface DuplicatedSingleton {
  readonly packageName: (typeof SINGLETON_PACKAGES)[number];
  /** 各副本的包根目录（verboseName 形态：相对 apps/mobile），按首次出现排序。 */
  readonly copies: readonly string[];
}

/** metro dev 模块表里每条记录只用到 verboseName（`__DEV__` 才有：源文件相对 projectRoot 的路径）。 */
type MetroModuleRegistry = ReadonlyMap<unknown, { readonly verboseName?: string }>;

/** 取 `.../node_modules/<pkg>` 包根；不属于该包则 null。取第一处命中，包内嵌套依赖仍归本副本。 */
function copyRootOf(verboseName: string, packageName: string): string | null {
  const padded = `/${verboseName.replaceAll("\\", "/")}`;
  const marker = `/node_modules/${packageName}`;
  const index = padded.indexOf(`${marker}/`);
  return index === -1 ? null : padded.slice(1, index + marker.length);
}

export function findDuplicatedSingletons(verboseNames: Iterable<string>): DuplicatedSingleton[] {
  const copiesByPackage = new Map(SINGLETON_PACKAGES.map((name) => [name, new Set<string>()]));
  for (const verboseName of verboseNames) {
    for (const [packageName, copies] of copiesByPackage) {
      const root = copyRootOf(verboseName, packageName);
      if (root !== null) copies.add(root);
    }
  }
  return [...copiesByPackage]
    .filter(([, copies]) => copies.size > 1)
    .map(([packageName, copies]) => ({ packageName, copies: [...copies] }));
}

export function assertMetroSingletons(modules: MetroModuleRegistry | undefined): void {
  if (modules === undefined) {
    throw new Error(
      `[${SENTINEL}] 拿不到 metro 模块表（__r.getModules），单例自检失效。` +
        "metro-runtime 的 require polyfill 可能改了形态，先修自检再继续。",
    );
  }
  const verboseNames: string[] = [];
  for (const mod of modules.values()) {
    if (mod.verboseName !== undefined) verboseNames.push(mod.verboseName);
  }
  const duplicated = findDuplicatedSingletons(verboseNames);
  if (duplicated.length === 0) return;
  const detail = duplicated
    .map(
      ({ packageName, copies }) =>
        `  ${packageName}：\n${copies.map((c) => `    ${c}`).join("\n")}`,
    )
    .join("\n");
  throw new Error(
    `[${SENTINEL}] 单例包在 bundle 里有多份模块副本，metro resolveRequest 收敛失配：\n${detail}\n` +
      "闸在 apps/mobile/metro.config.js 的 canonicalizeCssInterop；" +
      "构建期复现跑 `pnpm arch:metro-singletons`。",
  );
}

type MetroGlobal = typeof globalThis & { __r?: { getModules?: () => MetroModuleRegistry } };

/** bootstrap 入口：读 metro 全局 require 的 dev 模块表并断言。 */
export function runMetroSingletonSelfCheck(): void {
  assertMetroSingletons((globalThis as MetroGlobal).__r?.getModules?.());
}
