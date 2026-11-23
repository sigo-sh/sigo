import { createVitestConfig } from "@sigla/vitest-config";

// 共享预设；本包只测 scripts/ 下的生成器与闸（纯 node）。
export default createVitestConfig();
