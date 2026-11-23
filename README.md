# Herdbeat

在普通浏览器配对 Herdbeat 环境，查看 herdr-core 中正在运行的终端。

## 安装

需要 Node.js 24、package.json 指定的 pnpm 和一个可连接的 herdr-core。浏览器验收支持 Chromium。

```sh
pnpm install --frozen-lockfile
pnpm build
```

## 配对

1. 在运行 core 的机器上，用该 core 的 Unix socket 绝对路径启动 Companion。

   ```sh
   HC_SOCKET=/path/to/core.sock pnpm start
   ```

2. 在同一台机器上另开一个终端，生成一条 10 分钟内有效的邀请。

   ```sh
   pnpm --silent invite
   ```

3. 在浏览器中打开 Companion 打印的地址，默认是 `http://127.0.0.1:8787`。粘贴邀请码并配对。配对完成后，页面会显示 core、终端名称和地址。
4. 使用 **Refresh terminals** 重新读取目录。使用 **Sign out** 结束当前会话。已配对的浏览器可用本地设备密钥重新连接。

`HERDBEAT_STATE_DIR` 默认为 `~/.herdbeat`。如果自定义，启动和签发邀请时使用同一目录，且目录仅允许当前用户访问。监听端口可用 `HERDBEAT_PORT` 修改。

Companion 绑定回环地址。如果需要从另一台设备直连，在回环监听前配置受信任的 HTTPS 反向代理，保留客户端的 `Host` 和 `Origin` 请求头，并将 `HERDBEAT_ORIGIN` 设为该 HTTPS origin。浏览器将设备密钥绑定到该 origin，访问需要浏览器可用的 Web Crypto 和 IndexedDB。

## 验证

```sh
pnpm exec playwright install chromium
pnpm check
HERDBEAT_TEST_HC="$(command -v hc)" pnpm test
python3 docs/prototypes/dual-viewer/replay.py
```

`pnpm check` 与 GitHub Actions 使用本地 Unix socket 协议夹具。设置 `HERDBEAT_TEST_HC` 后，浏览器验收会启动和停止真实的隔离 core。复跑双 viewer 原型需要 Python 3 和 PATH 中的 hc。

- [产品规格](./docs/specs/SPEC.md)和[交付切片](./docs/specs/TICKETS.md)
- [术语](./CONTEXT.md)和[领域模型](./docs/domain-model.md)
- [独立工程与首次配对决策](./docs/adr/0001-independent-workspace-and-web-pairing.md)和[终端体验决策](./docs/adr/0004-terminal-experience.md)
