// sigla-content-scroll 原生模块的 JS 入口（壳内只由 `src/ui/infra/content-scroll-anchor` 消费，iOS only）。
import type { ViewProps } from "react-native";
import { requireNativeView } from "expo";

export const ContentScrollAnchorView = requireNativeView<ViewProps>(
  "SiglaContentScroll",
  "ContentScrollAnchorView",
);
