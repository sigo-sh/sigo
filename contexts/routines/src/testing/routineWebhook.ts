// Routine 入站 webhook 的测试摆设（SIGLA-2439）：集成测的 MAC key 环与 hooks origin（vitest 配置注入 Worker bindings）。

/** 测试 MAC key 环：版本 1 一把固定 key（32 字节 base64url）。 */
export const FAKE_ROUTINE_WEBHOOK_MAC_KEYS = JSON.stringify({
  1: "V1dXV1dXV1dXV1dXV1dXV1dXV1dXV1dXV1dXV1dXV1c",
});

/** 测试里 hooks 主机名的对外 origin（同 staging 部署形态）。 */
export const FAKE_WEBHOOK_PUBLIC_ORIGIN = "https://hooks.testnet.sigla.pro";
