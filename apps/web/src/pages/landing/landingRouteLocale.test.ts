import { readFileSync } from "node:fs";
import path from "node:path";

import { DEFAULT_LOCALE, LANDING_READY_LOCALES } from "@sigla/i18n-locales";

import {
  LANDING_LOCALE_ROUTE_ID,
  LANDING_ROOT_ROUTE_ID,
  landingLocaleOfMatches,
} from "./landingRouteLocale";

const here = path.dirname(new URL(import.meta.url).pathname);
const readSource = (relative: string) => readFileSync(path.join(here, relative), "utf8");

function match(routeId: string, params: Record<string, unknown> = {}) {
  return { routeId, params };
}

/**
 * `/` 恒渲染默认 locale、`/{locale}` 渲它自己那一份，是 ADR-0105 的决策；而资格源是
 * `LANDING_READY_LOCALES`。SIGLA-535 修掉的那处脱钩（渲染层写死默认 locale、与资格源只是
 * 恰好同值）会在清单一长时产出「URL 是该 locale、内容是英文」的可索引产物，而 landing 的
 * e2e 当时全部只访问 `/`、零 locale 断言，没有任何东西会红。本文件就是补上的那个「东西」。
 */
describe("landing 渲染 locale 与 landing-ready 清单的耦合", () => {
  it("裸根 match 给默认 locale——`/` 是英文 canonical 与 x-default", () => {
    expect(landingLocaleOfMatches([match("__root__"), match(LANDING_ROOT_ROUTE_ID)])).toBe(
      DEFAULT_LOCALE,
    );
  });

  it("单段 locale root 给它自己那一个 locale，不是默认 locale", () => {
    expect(landingLocaleOfMatches([match(LANDING_LOCALE_ROUTE_ID, { locale: "zh-CN" })])).toBe(
      "zh-CN",
    );
  });

  it("未 landing-ready / 未支持 / 默认 locale 的单段 root 都不是 landing", () => {
    // `/en-US` 由 worker 308 归一回 `/`，客户端也不该把它当 landing 渲。
    for (const locale of [DEFAULT_LOCALE, "ja-JP", "xx-YY"]) {
      expect(landingLocaleOfMatches([match(LANDING_LOCALE_ROUTE_ID, { locale })])).toBeUndefined();
    }
  });

  it("app 深链不是 landing", () => {
    expect(
      landingLocaleOfMatches([
        match("/$locale", { locale: "zh-CN" }),
        match("/$locale/trade/$", { locale: "zh-CN" }),
      ]),
    ).toBeUndefined();
  });

  it("routeId 常量与 TanStack 生成的路由表逐字一致（改文件名即红）", () => {
    const routeTree = readSource("../../routeTree.gen.ts");
    for (const routeId of [LANDING_ROOT_ROUTE_ID, LANDING_LOCALE_ROUTE_ID]) {
      expect(routeTree, `routeTree.gen.ts 里没有 routeId ${routeId}`).toContain(`"${routeId}": {`);
    }
  });

  it("每个 landing-ready locale 都在渲染 catalog 表里接了自己的 .po", () => {
    // 该模块 import 了 `.po`，vitest 缺 `lingui()` 插件进不了模块图（见文件头注），
    // 故这里读源文本断接线。类型层另有 `Record<LandingReadyLocale, Messages>` 强制穷尽。
    const source = readSource("./landingRenderMessages.ts");
    for (const locale of LANDING_READY_LOCALES) {
      expect(source, `landingRenderMessages.ts 没接 ${locale} 的 catalog`).toContain(
        `"${locale}": `,
      );
      expect(source).toContain(`@/locales/lingui/${locale}/messages.po`);
    }
  });
});
