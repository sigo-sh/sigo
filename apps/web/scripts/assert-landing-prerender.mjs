#!/usr/bin/env node
// 构建门：**每个** Landing-ready Locale 都有一份真实的 landing 产物，SPA 壳一份都不许混进（ADR-0098 / ADR-0105）。
//
// 为什么需要一道产物层的闸（spec #140 的第 2 条缝）：landing 走 SSG 的全部价值就在「响应
// HTML 里直接有内容」。而一旦有人给 landing 加了个碰 `window` 的 import、或把根壳的逃生口
// 改回 `ClientOnly`，**页面在浏览器里照样好好的**（CSR 会渲出来）——e2e 抓不到，只有产物层能抓。
// 失效是静默的：SEO 悄悄归零，没人会发现。
//
// 多 locale 之后又多两类同样静默的失效（SIGLA-535 → SIGLA-357）：
//   · **URL 是该 locale、正文是英文**——渲染层没跟着发布清单走。可索引、看着正常、零测试会红。
//   · **声明了却没生成**——canonical / hreflang / sitemap 指向一个根本没产出的 locale 页面。
// 故本闸**逐字遍历 `LANDING_READY_LOCALES`**：清单里有、产物里没有，立刻红；产物里的语言、
// 正文、metadata、canonical/hreflang、OG 资产与 `<html lang>` 逐项对着该 locale 验。
//
// 反向那条同样重要：`_shell.html` 是所有未预渲染路由的静态回退，它必须停在「BootFallback」
// 那一态。壳里一旦混进**任一 locale** 的 landing 正文，deep link 就会先闪一屏落地页，且与
// 客户端首渲不一致（hydration mismatch）。这正好是根壳逃生口那半条判断的闸。
//
// 用法：
//   node scripts/assert-landing-prerender.mjs           # 由 `pnpm -F web build` 的 postbuild 自动跑
//   node scripts/assert-landing-prerender.mjs --self-test  # 红绿环：造违规样本证明闸咬得动
//
// **无条件跑，没有跳过分支**：landing 恒预渲染、不受 `PRERENDER_PAGES` 管（ADR-0098 D6），故每一次
// 构建都有产物可断。这也正是这道闸在 CI 与 staging 上真的起作用的前提——留个 env 开关跳过它，
// 就等于让「最常跑的那条构建路径」永远绕开自己的闸。
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { DEFAULT_LOCALE, LANDING_READY_LOCALES } from "@sigla/i18n-locales/manifest";

const here = dirname(fileURLToPath(import.meta.url));
const CLIENT = resolve(here, "../dist/client");

/** 与 `src/pages/landing/landingSeo.ts` 同一个常量——独立重述，改域名两边都得动。 */
const SITE_ORIGIN = "https://sigla.pro";

/**
 * 逐 locale 的正文取样标记。**逐字重述**该 locale 的定稿文案（出自设计稿 `web-home` 的 COPY），
 * 与 `src/pages/landing/` 的实现 + `.po` catalog 各写一份——闸的价值就在这份独立重述：
 * 改了文案这里必须一起改，而「忘了改实现导致产物变空 / 语言没跟着切」会被它抓住。
 */
const LANDING_MARKERS = {
  "en-US": ["Your personal", "AI trading agent.", "Launch App"],
  "zh-CN": ["你的个人", "AI 交易 Agent。", "打开 App"],
};

/** 逐 locale 的 `<title>`（`landingSeo.ts` 的 head 派生结果）。 */
const LANDING_TITLES = {
  "en-US": "Sigla — Your personal trading agent",
  "zh-CN": "Sigla — 你的个人交易 Agent",
};

/** BootFallback 的槽标记（`platform/shell/BootFallback.tsx`）。 */
const BOOT_FALLBACK_MARKER = 'data-boot-slot="client-only"';

/** 全站兜底 title（`routes/__root.tsx`）——它出现在 landing 上就说明 head 覆盖没生效。 */
const FALLBACK_TITLE_MARKER = "Personal Trading Agent on Hyperliquid";

/** 对外 URL：默认 locale 落裸根，其余各占单段 root（同 `landingSeo.ts` 的 `landingPath`）。 */
function landingUrlOf(locale) {
  return locale === DEFAULT_LOCALE ? `${SITE_ORIGIN}/` : `${SITE_ORIGIN}/${locale}`;
}

/** 产物落点：默认 locale 在 `/landing/`（根 index.html 留给 SPA 壳），其余在 `/{locale}/`。 */
function artifactPathOf(locale) {
  return locale === DEFAULT_LOCALE ? "landing/index.html" : `${locale}/index.html`;
}

/** 逐 locale 的分享图（同 `landingSeo.ts` 的 `landingOgImageUrl`）。 */
function ogAssetNameOf(locale) {
  return locale === DEFAULT_LOCALE ? "og-image.png" : `og-image-${locale}.png`;
}

/** 该 locale 的 landing 产物必须逐字含有的 head 片段。 */
function headMarkersOf(locale) {
  const url = landingUrlOf(locale);
  return [
    `<title>${LANDING_TITLES[locale]}</title>`,
    `property="og:url" content="${url}"`,
    `property="og:image" content="${SITE_ORIGIN}/${ogAssetNameOf(locale)}"`,
    `property="og:locale" content="${locale.replace("-", "_")}"`,
    `name="twitter:card" content="summary_large_image"`,
  ];
}

/**
 * canonical + hreflang：**每一份产物都要声明完整的 landing-ready 集合** + `x-default`。
 * 声明集合与实际产物集合双向一致，靠的就是本函数与外层 `for (locale of LANDING_READY_LOCALES)`
 * 用的是同一个清单。
 */
function discoveryMarkersOf(locale) {
  return [
    `rel="canonical" href="${landingUrlOf(locale)}"`,
    ...LANDING_READY_LOCALES.map(
      (alternate) => `hreflang="${alternate}" href="${landingUrlOf(alternate)}"`,
    ),
    `hreflang="x-default" href="${landingUrlOf(DEFAULT_LOCALE)}"`,
  ];
}

/**
 * @param {{ artifacts: Record<string, string|undefined>, shellHtml: string, ogAssetExists: Record<string, boolean> }} input
 *   `artifacts[locale]` = 该 locale 的产物 HTML，`undefined` 表示文件不存在。
 * @returns {string[]} 违规说明；空数组 = 绿。
 */
export function checkArtifacts({ artifacts, shellHtml, ogAssetExists }) {
  const problems = [];

  for (const locale of LANDING_READY_LOCALES) {
    const html = artifacts[locale];
    const where = artifactPathOf(locale);
    // 清单加了 locale 却没在本文件登记它的取样标记：那不是「产物坏了」而是「闸没长出来」，
    // 必须报成它自己的一条违规。少了这一支，下面的 `for (marker of LANDING_MARKERS[locale])`
    // 会抛 `undefined is not iterable`——构建照样红，但红成一段与失效无关的堆栈。
    if (!LANDING_MARKERS[locale] || !LANDING_TITLES[locale]) {
      problems.push(
        `${locale} 已进发布清单，但 assert-landing-prerender 里没登记它的正文标记 / title——` +
          `请补 LANDING_MARKERS 与 LANDING_TITLES（那份逐字重述正是本闸的价值所在）。`,
      );
      continue;
    }
    if (html === undefined) {
      problems.push(
        `缺 ${where}——发布清单里有 ${locale} 却没产出它的 landing artifact。` +
          `canonical / hreflang / sitemap 已经在对外声明这个 URL，线上会是 404。`,
      );
      continue;
    }

    if (!html.includes(`<html lang="${locale}"`)) {
      problems.push(
        `${where} 的 <html lang> 不是 ${JSON.stringify(locale)}——` +
          `产物语言标注错了，爬虫与读屏软件都会按错的语言处理整页。`,
      );
    }

    for (const marker of LANDING_MARKERS[locale]) {
      if (!html.includes(marker)) {
        problems.push(
          `${where} 里没有 ${locale} 的 landing 文案 ${JSON.stringify(marker)}——` +
            `该 locale 的产物退化成了 CSR 空壳（逃生口被改回 ClientOnly？landing 引入了浏览器依赖？）。SEO 已静默归零。`,
        );
      }
    }

    // 英文泄漏：非默认 locale 的产物里出现默认 locale 的正文标记 = 渲染层没跟着发布清单走，
    // 产出「URL 是该 locale、内容是英文」的可索引副本（SIGLA-535 点名的失效形态）。
    if (locale !== DEFAULT_LOCALE) {
      for (const marker of LANDING_MARKERS[DEFAULT_LOCALE]) {
        if (html.includes(marker)) {
          problems.push(
            `${where} 里出现了默认 locale 的文案 ${JSON.stringify(marker)}——` +
              `URL 是 ${locale}、正文却是 ${DEFAULT_LOCALE}，这是一份会被索引的语言错配副本。`,
          );
        }
      }
    }

    for (const marker of headMarkersOf(locale)) {
      if (!html.includes(marker)) {
        problems.push(
          `${where} 的 <head> 里没有 ${JSON.stringify(marker)}——` +
            `landing 的 SEO / 分享 meta 没进产物（爬虫与分享卡抓的就是这份静态 HTML）。`,
        );
      }
    }

    if (!/name="description" content="[^"]+"/.test(html)) {
      problems.push(`${where} 的 <head> 里没有非空 description——SEO metadata 不完整。`);
    }

    for (const marker of discoveryMarkersOf(locale)) {
      if (!html.includes(marker)) {
        problems.push(
          `${where} 的 <head> 里没有 ${JSON.stringify(marker)}——` +
            `canonical / hreflang 与发布清单对不上，搜索引擎会把这些 landing 当成互不相干的重复页。`,
        );
      }
    }

    if (!ogAssetExists[locale]) {
      problems.push(
        `缺 ${ogAssetNameOf(locale)}——${locale} 的产物声明了本地化 OG 图却没有这份资产，` +
          `分享出去是一张 404。`,
      );
    }

    if (html.includes(FALLBACK_TITLE_MARKER)) {
      problems.push(
        `${where} 里还留着全站兜底的 title——landing 路由的 head 覆盖没生效，它在用交易所那份 SEO 文案。`,
      );
    }

    if (html.includes(BOOT_FALLBACK_MARKER)) {
      problems.push(
        `${where} 里出现了 BootFallback 槽——该 locale 没走逃生口，产物是引导占位而非 landing。`,
      );
    }
  }

  for (const locale of LANDING_READY_LOCALES) {
    for (const marker of LANDING_MARKERS[locale] ?? []) {
      if (shellHtml.includes(marker)) {
        problems.push(
          `_shell.html 里混进了 ${locale} 的 landing 文案 ${JSON.stringify(marker)}——` +
            `SPA 回退壳必须停在 BootFallback 那一态，否则每条 deep link 都会先闪一屏落地页。`,
        );
      }
    }
  }
  if (!shellHtml.includes(BOOT_FALLBACK_MARKER)) {
    problems.push("_shell.html 里没有 BootFallback 槽——deep link 的首屏黑窗回来了。");
  }

  return problems;
}

/** 造一份该 locale 的「正常产物」样本（自检的阴性对照 / 各坏样本的基线）。 */
function goodArtifact(locale) {
  const head = [
    ...headMarkersOf(locale),
    ...discoveryMarkersOf(locale),
    'name="description" content="…"',
  ].join("");
  const body = LANDING_MARKERS[locale].join(" ");
  return `<html lang="${locale}">${head}<body>${body}</body></html>`;
}

function goodInput() {
  return {
    artifacts: Object.fromEntries(
      LANDING_READY_LOCALES.map((locale) => [locale, goodArtifact(locale)]),
    ),
    shellHtml: `<div ${BOOT_FALLBACK_MARKER}></div>`,
    ogAssetExists: Object.fromEntries(LANDING_READY_LOCALES.map((locale) => [locale, true])),
  };
}

/** 取一个非默认 landing-ready locale 做「第二语言」样本；清单只剩默认 locale 时自检自然退化。 */
const SAMPLE_LOCALE = LANDING_READY_LOCALES.find((locale) => locale !== DEFAULT_LOCALE);

/** 自检专用：一个**不在** `LANDING_MARKERS` / `LANDING_TITLES` 里的 locale 标签。 */
const UNREGISTERED_LOCALE = "xx-XX";

function selfTest() {
  if (!SAMPLE_LOCALE) {
    console.error("[assert-landing-prerender] self-test 需要至少一个非默认 landing-ready locale");
    process.exit(1);
  }

  /** @type {[string, () => object, RegExp|null][]} 用例名 / 造样本 / 期望命中的违规特征 */
  const cases = [
    ["阴性对照（正常产物）", goodInput, null],
    [
      "缺某个 locale 的 artifact",
      () => {
        const input = goodInput();
        input.artifacts[SAMPLE_LOCALE] = undefined;
        return input;
      },
      /没产出它的 landing artifact/,
    ],
    [
      "错误的 <html lang>",
      () => {
        const input = goodInput();
        input.artifacts[SAMPLE_LOCALE] = input.artifacts[SAMPLE_LOCALE].replace(
          `<html lang="${SAMPLE_LOCALE}"`,
          `<html lang="${DEFAULT_LOCALE}"`,
        );
        return input;
      },
      /<html lang> 不是/,
    ],
    [
      "英文正文泄漏进非默认 locale 产物",
      () => {
        const input = goodInput();
        input.artifacts[SAMPLE_LOCALE] = input.artifacts[DEFAULT_LOCALE].replace(
          `<html lang="${DEFAULT_LOCALE}"`,
          `<html lang="${SAMPLE_LOCALE}"`,
        );
        return input;
      },
      /出现了默认 locale 的文案/,
    ],
    [
      "缺 metadata（title 回落到全站兜底 + 无 description）",
      () => {
        const input = goodInput();
        input.artifacts[DEFAULT_LOCALE] = input.artifacts[DEFAULT_LOCALE].replace(
          `<title>${LANDING_TITLES[DEFAULT_LOCALE]}</title>`,
          `<title>Sigla - ${FALLBACK_TITLE_MARKER} …</title>`,
        ).replace('name="description" content="…"', "");
        return input;
      },
      /没有非空 description|全站兜底的 title/,
    ],
    [
      "canonical / hreflang 无效（指向别的 locale）",
      () => {
        const input = goodInput();
        input.artifacts[SAMPLE_LOCALE] = input.artifacts[SAMPLE_LOCALE].replace(
          `rel="canonical" href="${landingUrlOf(SAMPLE_LOCALE)}"`,
          `rel="canonical" href="${landingUrlOf(DEFAULT_LOCALE)}"`,
        ).replace(`hreflang="${SAMPLE_LOCALE}" href="${landingUrlOf(SAMPLE_LOCALE)}"`, "");
        return input;
      },
      /canonical \/ hreflang 与发布清单对不上/,
    ],
    [
      "缺本地化 OG 资产",
      () => {
        const input = goodInput();
        input.ogAssetExists[SAMPLE_LOCALE] = false;
        return input;
      },
      /分享出去是一张 404/,
    ],
    [
      "landing 文案污染 SPA 壳",
      () => {
        const input = goodInput();
        input.shellHtml = input.artifacts[SAMPLE_LOCALE];
        return input;
      },
      /_shell\.html 里混进了/,
    ],
    [
      "清单加了 locale 但闸里没登记它的标记",
      () => {
        const input = goodInput();
        // 模拟「`LANDING_READY_LOCALES` 多了一项、本文件没跟着补」：产物侧同样缺这一份。
        LANDING_READY_LOCALES.push(UNREGISTERED_LOCALE);
        return input;
      },
      /没登记它的正文标记/,
    ],
    [
      "landing 退化成 BootFallback",
      () => {
        const input = goodInput();
        input.artifacts[DEFAULT_LOCALE] =
          `<html lang="${DEFAULT_LOCALE}"><div ${BOOT_FALLBACK_MARKER}></div></html>`;
        return input;
      },
      /出现了 BootFallback 槽/,
    ],
  ];

  let failed = 0;
  const pristineLocales = [...LANDING_READY_LOCALES];
  for (const [name, build, expected] of cases) {
    const problems = checkArtifacts(build());
    // 上面有一例会往清单里塞哨兵 locale，跑完立刻还原，免得污染后续用例。
    LANDING_READY_LOCALES.length = 0;
    LANDING_READY_LOCALES.push(...pristineLocales);
    // 阴性对照要求零违规；坏样本要求「真的红了」**且红在它该红的那一项上**——
    // 只数条数会让某个用例因为别的原因偶然报红而假绿。
    const ok = expected
      ? problems.some((problem) => expected.test(problem))
      : problems.length === 0;
    if (!ok) failed += 1;
    console.log(`${ok ? "✅" : "❌"} ${name}：${problems.length} 条违规`);
    if (!ok) for (const problem of problems) console.log(`     · ${problem}`);
  }
  if (failed > 0) {
    console.error(`[assert-landing-prerender] self-test 失败 ${failed} 例——闸咬不动了`);
    process.exit(1);
  }
  console.log(`[assert-landing-prerender] self-test 全绿（${cases.length} 例）`);
}

function runBuildGate() {
  const shell = resolve(CLIENT, "_shell.html");
  if (!existsSync(shell)) {
    console.error(`[assert-landing-prerender] 缺 ${shell}——构建没产出？`);
    process.exit(1);
  }

  const artifacts = {};
  const ogAssetExists = {};
  for (const locale of LANDING_READY_LOCALES) {
    const file = resolve(CLIENT, artifactPathOf(locale));
    artifacts[locale] = existsSync(file) ? readFileSync(file, "utf8") : undefined;
    ogAssetExists[locale] = existsSync(resolve(CLIENT, ogAssetNameOf(locale)));
  }

  const problems = checkArtifacts({
    artifacts,
    shellHtml: readFileSync(shell, "utf8"),
    ogAssetExists,
  });
  if (problems.length > 0) {
    console.error("[assert-landing-prerender] 构建门红：");
    for (const problem of problems) console.error(`  · ${problem}`);
    process.exit(1);
  }
  console.log(
    `[assert-landing-prerender] 绿：${LANDING_READY_LOCALES.join(" / ")} 各自的 landing 产物含正文 + ` +
      `SEO meta + canonical/hreflang + 本地化 OG，_shell.html 停在 BootFallback`,
  );
}

if (process.argv.includes("--self-test")) {
  selfTest();
} else {
  runBuildGate();
}
