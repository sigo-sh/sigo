#!/usr/bin/env node
/* eslint-disable no-console -- CLI 脚本需要输出生成进度 */
// 生成 landing 的 OG / twitter 分享图（`public/og-image[-<locale>].png`，1200×630）。
//
// **逐 locale 一张**：分享图里的 headline 是位图，抓取器不会替换文字——`/zh-CN` 若复用英文
// 图，中文页面分享出去仍是英文主张（SIGLA-356 内容包的一条 AC）。文案与该 locale 的
// landing hero/manifesto 定稿逐字对齐，不另起营销主张。
//
// **一次性生成、产物入库**，不进构建流程：分享图是设计资产不是构建产物，跟着代码 commit
// 才能 review 得到；每次构建重画只会让 dist 的字节漂移。改了下面的模板就重跑一次。
//
// 用 Playwright 渲染 HTML 再截图，而不是引 canvas / sharp / satori：Playwright 本仓已经装了
// （e2e 在用），零新依赖；而且模板就是 HTML/CSS，改起来跟改页面一样。
//
// ⚠️ 颜色在这里是**写死的 hex**，且必须写死：og-image 是发给第三方抓取器的静态位图，
// 既没有 CSS 变量也没有主题上下文。品牌标只用黑白（ADR-0342），标本身直接读 `@sigla/brand`
// 生成的 `assets/mark-l.svg`（挖空标，随 `currentColor` 取文字色），不在这里另画。
//
// 用法：pnpm -F web gen:og
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { chromium } from "@playwright/test";

const here = dirname(fileURLToPath(import.meta.url));
const MARK_SVG = readFileSync(resolve(here, "../../../packages/brand/assets/mark-l.svg"), "utf8");
/**
 * 逐 locale 的图面文案。`headline` 三行照该 locale 的 hero `<h1>`；`em` 是第三行的
 * 次级色强调段（品牌只用黑白，强调靠明暗而不是品牌色）；`foot` 两格照 landing footer 的口径。
 *
 * 🔴 **新增 locale 时**：文案必须取自该 locale 已签字的 landing catalog，不在这里现译。
 */
const LOCALES = {
  "en-US": {
    file: "og-image.png",
    lang: "en",
    headline: ["Your personal", "trading agent."],
    em: "Keys stay yours.",
    footLeft: "PERSONAL TRADING AGENT",
    footRight: "POWERED BY HYPERLIQUID",
    // 拉丁字面按原设计走系统 sans；中文另配字体栈（见 zh-CN）。
    fontStack: `-apple-system, "Helvetica Neue", Arial, sans-serif`,
    headlineSize: "78px",
  },
  "zh-CN": {
    file: "og-image-zh-CN.png",
    lang: "zh-CN",
    headline: ["你的个人", "交易 Agent。"],
    em: "钥匙在你手里。",
    footLeft: "个人交易 AGENT",
    footRight: "由 HYPERLIQUID 提供支持",
    // 抓取器渲染的是本机字体：显式给中文字体栈，否则回落到不带中文字形的 Helvetica。
    fontStack: `"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans CJK SC", -apple-system, sans-serif`,
    // 中文全角字宽 ≈ 拉丁 2 倍，78px 会压到右边界；按实测降一档保住同样的留白。
    headlineSize: "70px",
  },
};

const template = (locale) => `<!doctype html>
<html lang="${locale.lang}">
<head><meta charset="utf-8" /><style>
  * { box-sizing: border-box; margin: 0; }
  html, body { width: 1200px; height: 630px; }
  body {
    background: #0a0c0d;
    color: #f5f5f5;
    font-family: ${locale.fontStack};
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    padding: 76px 80px;
  }
  .brand { display: flex; align-items: center; gap: 18px; }
  .brand svg { width: 56px; height: 56px; }
  .brand span {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 30px; letter-spacing: 0.18em; font-weight: 600;
  }
  h1 { font-size: ${locale.headlineSize}; line-height: 1.06; letter-spacing: -0.025em; font-weight: 640; }
  h1 em { font-style: normal; color: #8a8f90; }
  .foot {
    display: flex; justify-content: space-between; align-items: baseline;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 21px; letter-spacing: 0.1em; color: #8a8f90;
  }
</style></head>
<body>
  <div class="brand">
    ${MARK_SVG}
    <span>SIGLA</span>
  </div>
  <h1>${locale.headline.join("<br />")}<br /><em>${locale.em}</em></h1>
  <div class="foot">
    <span>${locale.footLeft}</span>
    <span>${locale.footRight}</span>
  </div>
</body>
</html>`;

const browser = await chromium.launch();
for (const locale of Object.values(LOCALES)) {
  const output = resolve(here, `../public/${locale.file}`);
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
  await page.setContent(template(locale), { waitUntil: "load" });
  await page.screenshot({ path: output });
  await page.close();
  console.log(`[gen-og-image] 写出 ${output}（1200×630）`);
}
await browser.close();
