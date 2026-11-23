# executor — 桌面节点执行器（utilityProcess）

壳规则见 [`apps/desktop/AGENTS.md`](../../AGENTS.md)；main 侧见 [`src/main/desktop-node/AGENTS.md`](../main/desktop-node/AGENTS.md)，沙箱见 [`src/sandbox/AGENTS.md`](../sandbox/AGENTS.md)。

## `src/executor/`

**执行器**（utilityProcess 入口 `index.ts` → `out/main/executor.js`，ADR-0265 §1）：协议帧驱动的核心 `executorCore.ts`（验 `actionHash` → 开关 → 扩展在不在（浏览器）/ 金丝雀与 **H2 预判**（文件：helper 在沙箱里 realpath 后比黑名单，命中或 `EPERM` 回 `blocked_protected_path`，不弹确认）→ **`browser_act` 先判 H1**（命中即回 `blocked_finance_site`，不弹确认）→ 信任 / 按确认路由（domain 状态机 `desktopConfirmationRoute`：未锁先弹 main 的加固确认窗、20 s 没人点或锁屏推审批手机（`approval_request`），先到先生效，5 min）；
手机批准帧 `approval` 由核心验五项（公钥在列表 / 签名 / `actionHash` / `ts` ±120 s / `requestId` 一次性），不过发事故 `approval_signature_invalid`（SIGLA-2253） → relay 执行 → `result`，断线结果攒到下次 `hello` 补交；
动作复验拆在 `verifiedAction.ts`）、DO 连接 `nodeConnection.ts`（Ed25519 换 ticket、退避重连、4005–4008 不重连、suspend / resume、心跳）、节点密钥 `nodeIdentity.ts`（Keychain addon）、relay 端口 `relayServer.ts`。🔒 lint 闸：本目录禁 `fs` / `child_process`（`scripts/arch-rule-fixtures.mjs` 证捕获率）。
接缝 C 测试 = 核心 + 本地假 DO（`testing/fakeOwnerDo.ts`，真 HTTP + 手写最小 WS）
