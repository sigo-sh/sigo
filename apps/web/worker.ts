/**
 * `apps/web` 的**唯一** Worker 逻辑：发布静态 landing 的 locale 路由（ADR-0105）。
 *
 * 为什么非要有它：静态宿主上 `/` 只会去取根 `index.html`，而 CF 的
 * `not_found_handling: "single-page-application"` **硬编码**也回退到那个文件——两者只能有
 * 一个赢。根 `index.html` 必须留给 SPA 回退壳（它伺候整个 app 的 URL 空间），于是 landing
 * 产物落 `/landing/`，`/` 需要一次**真 rewrite**（浏览器 URL 不变）才能接过去。
 *
 * 🔴 **`_redirects` 的 200 代理走不通**——staging 两次实测，两种写法都退化成 3xx 并改写浏览器
 * URL（目标 `/_shell.html` → `307 /_shell`，深链全废；目标 `/landing` → `307 /landing/`，
 * 首页地址栏变）。CF 文档的支持表把 Proxying(200) 标 ✅，实际不是。别再试。
 *
 * 🔴 **这不是「web 壳又长回服务端」**。ADR-0083 D2 要防的是 web 壳承载 **API 面 / 密钥 /
 * 服务端状态**——那些今天全在 `apps/server`，本文件一样都不沾：零 binding（除 ASSETS）、
 * 零 env、零第三方运行时依赖。往这里加第二种职责之前先回去读 ADR-0083。
 *
 * ⚠️ Cloudflare 的 `run_worker_first` 只支持 glob，无法表达「任意但恰好一个 path segment」。
 * 因此 Worker 会看到非静态资源路径，但除 locale root 外全部逐字转交 ASSETS；`/assets/*` 与
 * `/landing/*` 仍由 wrangler 负 pattern 保持 asset-first。
 */

import {
  DEFAULT_LOCALE,
  isLandingReadyLocale,
  isSupportedLocale,
} from "@sigla/i18n-locales/server";

/** ASSETS binding 的结构类型端口（不引 `@cloudflare/workers-types`，同 `apps/server` 的既有约定）。 */
interface AssetsBinding {
  fetch(request: Request): Promise<Response>;
}

interface WorkerEnv {
  readonly ASSETS: AssetsBinding;
}

/**
 * 单段路径**形状**像不像一个 locale 标签：`ll` / `lll` / 加一段 region（`CC` 或 UN M49 三位数）。
 *
 * 只用来兜**没登记过**的 locale（`/xx-YY`、`/es-419`）。登记在册的那 17 个不靠形状认——
 * 见下面 `singleSegmentLocaleRoot` 的并集，那才是 ADR-0094「加删语言只改
 * `packages/i18n-locales` 一处」在本文件的兑现方式（`fil-PH` 的语言子标签是三个字母，
 * 任何手写形状都可能漏掉它）。
 */
const LOCALE_ROOT_SHAPE = /^[a-z]{2,3}(?:-(?:[a-z]{2}|\d{3}))?$/i;

/**
 * 单段 locale root 判据 = **登记在册的 locale** ∪ **形状像 locale 标签的单段路径**。
 *
 * 🔴 判据不是「任意单段无扩展名路径」。Worker 对不认识的单段 locale root 一律 302 回 `/`，
 * 而 app 自己也有单段路由（`src/routes/earn.tsx` → `/earn`）——只看「一段且无扩展名」会把
 * 它们连坐吞掉：`/earn` 因此在生产上被 302 到首页，深链直接失效（该路由晚于本 Worker 落地，
 * 谁也没发现）。形状不像 locale 的单段路径原样交还 ASSETS，由 SPA 回退壳按既有路由处理。
 *
 * 大小写不敏感是刻意的：`/zh-cn` 是拼错的 locale 而不是应用路由，仍该 302 回 `/`。
 *
 * ⚠️ 代价是「两到三个字母」的应用路由会被误判成 locale root。`worker.test.ts` 的对拍清单
 * 逐字派生自 `src/routeTree.gen.ts`，真撞上了会红，不会静默。
 */
function singleSegmentLocaleRoot(pathname: string): string | undefined {
  const segment = /^\/([^/.]+)$/.exec(pathname)?.[1];
  if (segment === undefined) return undefined;
  return isSupportedLocale(segment) || LOCALE_ROOT_SHAPE.test(segment) ? segment : undefined;
}

function redirectToCanonicalRoot(status: 302 | 308): Promise<Response> {
  return Promise.resolve(new Response(null, { status, headers: { Location: "/" } }));
}

/**
 * 把请求**内部改写**到某份 landing 产物所在目录（浏览器 URL 不变）。
 *
 * 🔴 目标**必须带尾斜杠**：产物都是目录索引（`/landing/index.html`、`/{locale}/index.html`），
 * 而 CF Static Assets 对不带斜杠的目录路径会做 3xx 归一化（本文件顶部记着 staging 实测的
 * 同一现象：目标 `/landing` → `307 /landing/`）。ASSETS 一旦回重定向，Worker 就把它原样透给
 * 浏览器：地址栏从 `/zh-CN` 变成 `/zh-CN/`，而 canonical / hreflang / sitemap / 语言选择器
 * 声明的全是**不带**斜杠那一份 —— canonical 于是指向一个会重定向的 URL。带上斜杠就没这一跳，
 * 且与 `/` 那条已在 staging 验过的路径同形。
 */
function fetchLandingArtifact(
  env: WorkerEnv,
  request: Request,
  url: URL,
  directory: string,
): Promise<Response> {
  url.pathname = `/${directory}/`;
  return env.ASSETS.fetch(new Request(url, request));
}

export default {
  fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);
    // 显式再判一次而不是无条件改写：`run_worker_first` 将来若被放宽，
    // 这一行是「别把别的路径也悄悄改写了」的最后一道防线。
    if (url.pathname === "/") return fetchLandingArtifact(env, request, url, "landing");

    const locale = singleSegmentLocaleRoot(url.pathname);
    if (!locale) return env.ASSETS.fetch(request);

    if (isLandingReadyLocale(locale)) {
      // 默认 locale 没有自己的 `/{locale}` 产物：它由裸根承载，这里 308 归一回去（ADR-0105 决策 3）。
      return locale === DEFAULT_LOCALE
        ? redirectToCanonicalRoot(308)
        : fetchLandingArtifact(env, request, url, locale);
    }

    return redirectToCanonicalRoot(302);
  },
};
