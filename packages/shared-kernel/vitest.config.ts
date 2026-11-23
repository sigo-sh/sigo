import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Node ≥25 默认开 webstorage：src 里探测 `globalThis.localStorage` 的代码（NetworkConfig 等）一读
    // 就打 ExperimentalWarning（缺 --localstorage-file）且值仍为 undefined。关掉内建全局，恢复
    // 「无 Storage 环境」的原语义（与 RN / workerd 运行时一致），也免掉每个 worker 一条噪音。
    execArgv: ["--no-experimental-webstorage"],
  },
});
