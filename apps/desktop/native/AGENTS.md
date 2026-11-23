# native — 原生件（`native/build.mjs` 统一编译）

壳规则见 [`apps/desktop/AGENTS.md`](../AGENTS.md)。`sandbox-spawn/` · `files-helper/` · `procs/` 的职责见 [`src/sandbox/AGENTS.md`](../src/sandbox/AGENTS.md)；`hardened-confirm/addon.mm` 见 [`src/main/hardened-confirm/AGENTS.md`](../src/main/hardened-confirm/AGENTS.md)。

## `native/keychain/` · `native/relay/`

节点密钥 Keychain addon（`keychain.node`，执行器加载，SecItem*）与 relay（`sigla-relay`，纯 C：stdin/stdout ↔ 启动路径同目录的 `relay.sock` 逐字节对拷，不解析）。`native/build.mjs` 一起编（含上一行的启动器与 Swift helper，swiftc 分架构编再 lipo），打包进 `app.asar.unpacked/native/`
