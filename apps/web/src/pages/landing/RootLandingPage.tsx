/**
 * `/` 的 landing 组件 —— 唯一职责是把默认 locale 喂给 `LandingPage`。
 *
 * 单独成文件是因为 `routes/*.lazy.tsx` 只许把 **import 进来的** page component 接到
 * `createLazyFileRoute`（`pnpm arch:thin-routes`），route 文件里写不了这一行绑定。
 */
import { DEFAULT_LOCALE } from "@sigla/i18n-locales";

import { LandingPage } from "./LandingPage";

export function RootLandingPage() {
  return <LandingPage locale={DEFAULT_LOCALE} />;
}
