import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

import { describe, expect, it } from "vitest";

import { CHART_CHROME_DARK, CHART_SURFACE, CHART_TOKEN_SOURCES } from "./chartSurface";
import { customCssText } from "./customCssText";

/**
 * TV 跑在 iframe/canvas 里读不到我们的 CSS 变量 ⇒ 图表的每一格颜色都是 `theme.css` 的**手抄镜像**。
 * 手抄就会漂：ADR-0118 把 dark 整套换成冷蓝 hue 262，`theme.css` 改了、这份镜像停在改动前的
 * 中性灰（`--card` 还写着 `#141414`），于是图表画布与四周面板差了一个色相族，**没有任何东西报红**。
 *
 * 本文件就是补上的那道闸。它**不做 oklch→sRGB 换算**——要拦的是「`theme.css` 动了而镜像没动」，
 * 不是「换算写错了」。故比对的是 `CHART_TOKEN_SOURCES` 记的 oklch 字面量与 `theme.css` 里的实际值：
 * 那边一改，这边不改就红，红的时候照新 oklch 重算 hex 填回 `chartSurface.ts` 即可。
 */
const themeCss = readFileSync(
  createRequire(import.meta.url).resolve("@sigla/uikit/styles/theme.css"),
  "utf8",
);

/** 从 `theme.css` 的某个作用域块里读一个 token 的值。 */
function readToken(scope: ":root" | ".dark", token: string): string {
  const block = new RegExp(`(?:^|\\n)${scope.replace(".", "\\.")}\\s*\\{([\\s\\S]*?)\\n\\}`).exec(
    themeCss,
  );
  expect(block, `theme.css 里找不到 ${scope} 块`).not.toBeNull();
  const decl = new RegExp(`(?:^|\\n)\\s*${token}:\\s*([^;]+);`).exec(block?.[1] ?? "");
  expect(decl, `${scope} 块里找不到 ${token}`).not.toBeNull();
  // 去掉尾随的行内注释与多余空白，只留值本身。
  return (decl?.[1] ?? "").replace(/\/\*[\s\S]*$/, "").trim();
}

describe("图表色镜像与 theme.css 对账", () => {
  // light 档的 `--card` 在 `:root`（shadcn 基准），dark 档全部在 `.dark`。
  const scopeOf = (key: string) => (key.endsWith(".light") ? ":root" : ".dark");

  it.each(Object.entries(CHART_TOKEN_SOURCES))(
    "%s 仍是它所镜像的 token 当前的值",
    (key, { token, oklch }) => {
      expect(readToken(scopeOf(key), token), `${key} 镜像的 ${token}`).toBe(oklch);
    },
  );

  it("镜像表覆盖每一个手抄常量，不多不少（新增常量必须同时登记来源）", () => {
    const declared = [
      ...Object.keys(CHART_SURFACE).map((t) => `CHART_SURFACE.${t}`),
      ...Object.keys(CHART_CHROME_DARK).map((k) => `CHART_CHROME_DARK.${k}`),
    ].sort();
    expect(Object.keys(CHART_TOKEN_SOURCES).sort()).toEqual(declared);
  });

  // 注入 TV iframe 的那块 CSS 是个大模板串，漏掉一处插值就会留下旧的写死灰值。
  it("注入 TV 的 CSS 里不再出现 ADR-0118 之前的中性灰", () => {
    for (const stale of ["#141414", "#181818", "#242424", "#404040", "#808080", "#1fd6d6"]) {
      expect(customCssText, `残留旧值 ${stale}`).not.toContain(stale);
    }
  });
});
