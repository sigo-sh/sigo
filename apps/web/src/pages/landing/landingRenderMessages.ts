import type { Messages } from "@lingui/core";

import type { LandingReadyLocale } from "@sigla/i18n-locales";

import { messages as englishMessages } from "@/locales/lingui/en-US/messages.po";
import { messages as simplifiedChineseMessages } from "@/locales/lingui/zh-CN/messages.po";

/**
 * 逐 landing-ready locale 的渲染 catalog —— head 与正文的唯一 catalog 取值点。
 *
 * 🔴 `Record<LandingReadyLocale, …>` 是**闸**不是类型糖：往 `LANDING_READY_LOCALES` 加一个
 * locale 却忘了在这里接上它的 catalog，tsc 立刻红。少了这条，产出的会是「URL 是该 locale、
 * 正文是英文」的可索引产物，而浏览器 e2e 与产物 guard 都可能看不出来（SIGLA-535 的教训）。
 *
 * 🔴 **单独成文件是刻意的**：`apps/web/vitest.config.ts` 没有 `lingui()` 插件（加了会顶掉
 * 同配置里的 babel macro pass，实测打红 3 个 portfolio 测试文件），所以任何 `import .po` 的
 * 模块都进不了 vitest 的模块图。把 catalog 隔在这里，`landingI18n.ts` / `landingSeo.ts` 才
 * 留得住可被单测直接引用的纯逻辑。**别往本文件加需要被单测覆盖的逻辑**。
 */
export const LANDING_RENDER_MESSAGES: Readonly<Record<LandingReadyLocale, Messages>> = {
  "en-US": englishMessages,
  "zh-CN": simplifiedChineseMessages,
};
