# Herdbeat

在浏览器配对 Herdbeat 环境并接管终端，也可以用 iOS 和 Android 客户端只读查看。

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
4. 点击运行中的终端名称即可进入只读画面。地址栏链接标识环境、core 实例和终端地址。已授权浏览器刷新同一链接时会重新读取 core 当前画面。窄屏可滚动查看，PTY 尺寸由 core 持有。
5. 选择 **Take control** 开启输入并按当前浏览器视口调整 PTY。可直接在终端中键入，也可在 **Reply draft** 编辑后按回车或点 **Send reply**。中文候选确认后可继续编辑，使用 Shift+Enter 可在草稿中换行。
6. 同一 Companion 下的其他浏览器会收到控制权变更。直连 core 的 CLI 仍可输入和调整 PTY。断线时，同一页面保留未发送草稿。使用 **Reconnect viewer** 恢复只读画面，需要输入时再接管。
7. 使用 **Refresh terminals** 重新读取目录。使用 **Sign out** 结束当前会话。已配对的浏览器可用本地设备密钥重新连接。
8. 在 **Trusted devices** 按公钥指纹识别设备，选择 **Revoke access** 收回另一设备的访问。该设备的会话和活动终端流会关闭，再次访问需要新的邀请。

在 **Workspace** 选择终端并命名，可创建空间或在当前空间新建标签。用 **Split right** 或 **Split down** 将所选终端加入当前标签。多 core 环境可用 **Layout core** 切换布局。每个 core 的布局更新会同步给其他已配对浏览器。窄屏可以展开一个窗格，字号和滚动位置保存在当前浏览器。关闭窗格后，仍可在 **Terminals** 找回程序。

`HERDBEAT_STATE_DIR` 默认为 `~/.herdbeat`。如果自定义，启动和签发邀请时使用同一目录，且目录仅允许当前用户访问。监听端口可用 `HERDBEAT_PORT` 修改。

单个 Companion 可读取同一环境中的多个本机 core。用 `HC_SOCKET` 指定第一个 socket，额外的绝对路径以 JSON 数组传给 `HERDBEAT_CORE_SOCKETS`，例如 `HERDBEAT_CORE_SOCKETS='["/path/to/second.sock"]'`。只读画面需要支持 framed attach 和尺寸通知的 core，已验证 hc 0.1.21。

Companion 绑定回环地址。如果需要从另一台设备直连，在回环监听前配置受信任的 HTTPS 反向代理，保留客户端的 `Host` 和 `Origin` 请求头，并将 `HERDBEAT_ORIGIN` 设为该 HTTPS origin。浏览器将设备密钥绑定到该 origin，访问需要浏览器可用的 Web Crypto 和 IndexedDB。反向代理需持续转发 `POST /api/observe` 的流式响应。

## 手机只读查看

iOS 构建需要 Xcode 和 CocoaPods。Android 构建需要 JDK 17、Android SDK 36、NDK 和 CMake，支持 arm64-v8a 和 x86_64。开发构建使用 Expo CLI 生成原生工程，并下载校验和固定的 Ghostty 库。

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm --filter @herdbeat/mobile ios --device
pnpm --filter @herdbeat/mobile android --device
```

连接真机时，使用手机信任的 HTTPS 反向代理和上文的 `HERDBEAT_ORIGIN` 设置。在手机浏览器打开终端页面并选择 **Open in Herdbeat mobile**，或将浏览器的终端链接粘贴到 App。首次连接该环境需在 App 中输入一次性邀请码。App 使用本设备保存的配对密钥恢复访问。

终端默认只读，可横向或纵向平移当前画面。选择「滚动终端历史」后，纵向手势滚动 Ghostty 的历史。长按可选择文字，也可用「读取屏幕文字」打开供 VoiceOver 或 TalkBack 朗读的可选文本。锁屏后解锁会重新读取同一终端的最新画面。

真机验收在两个平台分别打开隔离 core 中的探针。输出含中文宽字符的多屏内容，检查滚动、选区、复制和读屏。旋转手机并锁屏，在另一端更新探针画面，然后解锁。核对恢复画面与探针记录的 PID、PTY 行列及输入字节。

## 验证

```sh
pnpm exec playwright install chromium
pnpm check
HERDBEAT_TEST_HC="$(command -v hc)" pnpm test
python3 docs/prototypes/dual-viewer/replay.py
```

`pnpm check` 与 GitHub Actions 使用本地 Unix socket 协议夹具。设置 `HERDBEAT_TEST_HC` 后，浏览器验收会启动和停止真实的隔离 core。只读验收同时运行两个含 `t7` 的 core，并读取探针 PID、PTY 尺寸和按键。双浏览器接管验收读取同一探针实际收到的字节和尺寸，并用真实 hc attach 验证直连边界。复跑双 viewer 原型和真实 CLI 验收需要 Python 3。

- [产品规格](./docs/specs/SPEC.md)和[交付切片](./docs/specs/TICKETS.md)
- [术语](./CONTEXT.md)和[领域模型](./docs/domain-model.md)
- [独立工程与首次配对决策](./docs/adr/0001-independent-workspace-and-web-pairing.md)和[终端体验决策](./docs/adr/0004-terminal-experience.md)
