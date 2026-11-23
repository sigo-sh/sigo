import { createVitestConfig } from "@sigla/vitest-config";

// 用共享预设（babel lingui-macro 展开 + unit(node) / dom(jsdom) 两 project + setup stub）。见 .scratch/unit-test-infra/issues/02。
export default createVitestConfig();
