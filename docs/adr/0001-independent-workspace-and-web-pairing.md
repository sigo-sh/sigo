---
status: accepted（配对部分 superseded by ADR-0002）
---

> 邀请码配对、`relay-link` 与 HTTPS 反代直连已由 [ADR-0002](./0002-accounts-and-relay-replace-invites.md) 取代；工程骨架部分仍有效。

# 独立工程与 Web 配对

HERD-3 落地时，`forsigner/herdbeat` 在 GitHub 上为空，`git ls-remote --symref origin` 未列出引用。本地 `main` 已有 `1c57147c`。在该提交上替换检出树，保留本地历史。从 Sigla 延续严格 TypeScript、pnpm workspace、Turbo 任务依赖、ESLint 和四桶边界。Herdbeat 独立解析依赖并生成锁文件，CI 使用 GitHub 托管 runner。

Companion 从显式配置的 Unix socket 连接一个已有 core，读取 `hello` 与 `terminal.list`。目录发出环境 ID、core ID、终端地址、名称、标题和状态。环境 ID 由 Companion 状态库持久化，core ID 和终端元数据由 core 提供。

环境所有者在 Companion 所在机器上生成短期随机邀请。浏览器在 IndexedDB 保存不可导出的 P-256 私钥，通过签名证明持有密钥。Access 在 SQLite 的同一事务内消费邀请、登记公钥指纹并创建会话。会话 Cookie 使用 HttpOnly 和 SameSite=Strict，HTTPS 下使用 Secure 与 `__Host-` 前缀。每次读取目录还要用已配对设备签署新的单用途挑战，退出立即删除当前会话。

Web 与 API 使用同源入口。本机使用 loopback，远端直连由用户管理的 HTTPS 反向代理提供。这个切片验收配对和目录读取，终端画面与输入接管由后续切片实现。
