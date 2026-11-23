// 现货追价循环的原生生命周期 adapter（SIGLA-594 / ADR-0117 把现货 Chase 纳入原生交易面）。
//
// 三条被动停机语义与 perps 逐字相同，故只在这里接线 runner，映射本身复用
// `useChaseLifecycle`（语义与依据见 `MobileChaseLifecycle` 文件头）。
// 单独成文件是为了不让 `@sigla/spot` barrel 渗进 perps 那份 adapter 的依赖闭包。
import { useSpotChaseRunner } from "@sigla/spot";

import { useChaseLifecycle } from "./MobileChaseLifecycle";

export function MobileSpotChaseLifecycle() {
  useChaseLifecycle(useSpotChaseRunner());
  return null;
}
