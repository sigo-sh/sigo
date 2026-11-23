import type { Plugin, UserConfig } from "vitest/config";

/** 见 index.mjs：入口必须是 JS（CI Node 20 不认 `.ts`），类型面由本声明文件承担。 */
export declare function createVitestConfig(overrides?: UserConfig): Promise<UserConfig>;

/** babel pass：React Compiler + 按 import 内容过滤的 lingui macro（见 index.mjs）。 */
export declare function createBabelPass(): Promise<Plugin>;

/** `unit` project（node）收集的测试文件 glob。 */
export declare const UNIT_TEST_INCLUDE: string[];
/** `dom` project（jsdom）收集的测试文件 glob。 */
export declare const DOM_TEST_INCLUDE: string[];
