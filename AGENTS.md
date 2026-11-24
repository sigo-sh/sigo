# Herdbeat

Herdbeat 让开发者从浏览器查看 herdr-core 终端，并逐步接续工作。使用简体中文交流和写代码注释，称呼用户「大佬」。

- 命名按 [CONTEXT.md](./CONTEXT.md)。决定状态归属或跨 context 入口前，读 [领域模型](./docs/domain-model.md)。core 持有终端生命周期，Access 管设备与会话。
- `apps/` 装配可运行应用，`contexts/` 持有领域约束或投影，`packages/` 提供通用能力，`tooling/` 放质量门和测试配置。
- 跨包依赖只经声明的 `exports`。Context 的 `/contract` 发布线上结构，`/server` 发布 React-free 服务。React 渲染在客户端壳内，context 共享 hook 进入 `src/headless/`。
- 域和基础设施保持 React-free。TypeScript 使用严格检查、具名导出与明确的外部输入校验。React Compiler 管理渲染优化。
- 终端协议改动以隔离 core 验证。用临时 HOME、XDG 目录及显式 `HC_SOCKET`，结束时停止该 core。
- `pnpm check` 是统一质量门。验收场景和启动步骤见 [README.md](./README.md)。
- Herdbeat 票在 [Multica](https://multica.sigla.pro/herdbeat/issues)，用 `multica issue get HERD-<n>` 读取。实现完成后勾验收、记录实测及偏差、推进 `done`。
