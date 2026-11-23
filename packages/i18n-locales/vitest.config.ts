import { createVitestConfig } from "@sigla/vitest-config";

// 用共享预设。本包只有纯数据 + 仓库不变量闸（catalogs.test.ts 读文件系统）。
export default createVitestConfig();
