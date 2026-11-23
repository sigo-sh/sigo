// Lingui i18n 实例（ADR-0012 + ADR-0020 + ADR-0048 + ADR-0095）。全应用唯一文案链路。
//
// 决策1（ADR-0095 → ADR-0332）：web 渲染的全部文案只有**一份 catalog**——壳自己的 + `packages/*` 里
//   web UI 包的，由 packages/i18n-catalog 的源 catalog 按引用行生成到 `src/locales/lingui`。包不再
//   自持 catalog，故本模块也不再有「多 catalog 按序 merge + 包侧空 msgstr 不覆盖壳侧译文」那套
//   合并逻辑——一个 locale 一个文件，加载即生效。
// 决策2：按 locale lazy-load——`import.meta.glob` 不 eager，Vite 为每个 .po 切独立 chunk，
//   首包只下当前语言；切语言时动态拉目标 locale 的 PO。
// 决策3（ADR-0094）：「支持哪些 locale」住 @sigla/i18n-locales 声明式 registry，不由本文件的
//   glob 派生。glob 在这里只是 loader 机制；registry 与实有 catalog 一致由 catalogs.test.ts
//   双向钉死。
//
// 注：i18n 是纯客户端的（AppRoot 经 __root 的 lazy + ClientOnly 加载，prerender 不渲染它），
// 故 lazy 加载无 SSR 时序问题；client 端由 AppRoot 的 ready gate 等 catalog 就绪再渲。
import { i18n, type Messages } from "@lingui/core";

import { DEFAULT_LOCALE, isSupportedLocale } from "@sigla/i18n-locales";

type CatalogModule = { messages: Messages };

const catalogLoaders = import.meta.glob<CatalogModule>("../../locales/lingui/*/messages.po", {
  eager: false,
});

/** 从 .po 物理路径提取 locale（`.../locales/lingui/en-US/messages.po` → `en-US`）。 */
function localeFromPath(path: string): string {
  const locale = path.match(/\/locales\/lingui\/([^/]+)\/messages\.po$/)?.[1];
  if (locale === undefined) throw new Error(`[lingui] Could not extract locale from path: ${path}`);
  return locale;
}

const loaderByLocale = Object.fromEntries(
  Object.entries(catalogLoaders).map(([path, load]) => [localeFromPath(path), load]),
);

const loadedLocales = new Set<string>();

/** 按需加载某 locale 的 catalog；已加载则跳过。 */
async function ensureLocaleLoaded(locale: string): Promise<void> {
  if (loadedLocales.has(locale)) return;
  const load = loaderByLocale[locale];
  // 受支持 locale 必有 catalog（catalogs.test.ts 双向断言），此守卫只为类型收窄。
  if (load === undefined) return;
  const { messages } = await load();
  i18n.load(locale, messages);
  loadedLocales.add(locale);
}

/** 加载并激活 Lingui locale；未受支持的 locale 回退源 locale。catalog 就绪后才 activate（避免闪 hash）。 */
export async function activateLinguiLocale(locale: string): Promise<void> {
  const target = isSupportedLocale(locale) ? locale : DEFAULT_LOCALE;
  await ensureLocaleLoaded(target);
  i18n.activate(target);
}

export { i18n };
