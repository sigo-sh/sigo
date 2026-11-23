import { createVitestConfig } from "@sigla/vitest-config";

// 用共享预设（babel lingui-macro 展开）：`headless/` 里有 lingui 纯函数文案（ADR-0343）。
// `--no-experimental-webstorage`：保持「无 Storage 环境」语义（经 shared-kernel 间接读到 NetworkConfig 时不打 ExperimentalWarning）。
export default createVitestConfig({
  test: {
    execArgv: ["--no-experimental-webstorage"],
  },
});
