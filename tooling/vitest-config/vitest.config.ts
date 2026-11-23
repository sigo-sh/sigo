import { createVitestConfig } from "./index.mjs";

// 自消费预设，跑本包 smoke（证明预设可被 import 且 setup 生效）。
export default createVitestConfig();
