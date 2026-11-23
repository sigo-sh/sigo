/**
 * Web 壳共享 UI 测试 render —— 把组件包进 Lingui I18nProvider。
 *
 * 组件用 @lingui/react/macro 的 <Trans>，经 apps/web vitest 的 babel pass 展开成
 * @lingui/react 运行时 <Trans> 后，渲染期向 React context 取 i18n（I18nProvider），
 * 裸 render 抛 "Trans component was rendered without I18nProvider"。
 *
 * 同时镜像 `boot/AppRoot` 的 TooltipProvider：uikit `Tooltip` 脱离 provider 即抛，
 * 表格列头 / 单元格的说明 tooltip 遍布各面板，不该让每个测试各自包一层。
 *
 * 用法：测试把 import 源从 "@testing-library/react" 换成本模块即可，调用点零改动——
 * 本模块 re-export testing-library 全量 API，仅覆盖 render 注入 provider。
 * source-text-as-id（ADR-0020）下空 catalog 回退源文本，断言英文源文案即可。
 */
import type { ReactElement } from "react";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
// eslint-disable-next-line import-x/no-extraneous-dependencies -- 测试专用 render helper，testing-library 保持 devDependency
import { render as rtlRender, type RenderOptions } from "@testing-library/react";

import { TooltipProvider } from "@sigla/uikit/ui/tooltip";

i18n.load("en", {});
i18n.activate("en");

/** `options.wrapper`（可选）套在 i18n / tooltip provider 内层，`rerender` 时同样保留。 */
export function render(ui: ReactElement, options?: RenderOptions) {
  const { wrapper: Inner, ...rest } = options ?? {};
  return rtlRender(ui, {
    wrapper: ({ children }) => (
      <I18nProvider i18n={i18n}>
        <TooltipProvider>{Inner ? <Inner>{children}</Inner> : children}</TooltipProvider>
      </I18nProvider>
    ),
    ...rest,
  });
}

// 其余 API（screen / fireEvent / cleanup / within / act / waitFor …）原样透出；
// 本地显式 render 覆盖星号导出的同名 render。
// eslint-disable-next-line import-x/no-extraneous-dependencies -- 测试专用 re-export，testing-library 保持 devDependency
export * from "@testing-library/react";
