---
name: e2e
description: Sigo 端到端验收编写与审查工作流。在编写、修复或审查 `tooling/tests/*.spec.ts`，或需要决定用协议夹具、浏览器、真实隔离 core 还是桌面/真机验收时激活。覆盖账号接入、观察、接管、探针字节与 PTY 尺寸的断言选择、红绿证明、假绿识别、证据记录和未验证项声明。
---

# Sigo E2E 编写与验收

先选最低能抓住回归的层，再把断言钉在外部可观察结果上。代码生成是中间步；判断层、断言和假绿才是成本所在。

隔离 core、清理和证据格式的共用事实在 [docs/agents/acceptance.md](../../../docs/agents/acceptance.md)，本 skill 不复述 recipe，只说明测试怎么选层、怎么证红绿、哪些绿不算数。

## 测试分层

单元测试只用 Vitest：根 `vitest.config.ts` 的 `projects` 收拢 web（jsdom）、mobile、relay（Miniflare + 真实 D1 迁移）和 tooling（`tooling/tests/*.test.mjs`、skill 脚本测试），`pnpm test` 里跑 `vitest run`，单跑某层用 `pnpm exec vitest run --project <name>`。`tooling/tests/` 下的 `*.spec.ts` 是 Playwright 端到端套件；最低的协议层是 Unix socket 夹具。

| 层        | 入口                                                                                                      | 适合抓                                                                            | 不能证明                           |
| --------- | --------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- | ---------------------------------- |
| 协议夹具  | `tooling/tests/*.spec.ts` 内的 `createServer` / `startCore` 夹具分支、`notifications.spec.ts` 内联 socket | grant 单次、API 鉴权、布局版本冲突、通知去重、中继密文与重放拒绝、UI 状态流转     | hc 线协议兼容、真实 PTY 字节和尺寸 |
| 本机页面  | Playwright `page` + `startLocalEnvironment`（`sigo start` 本机工作台，本机主人）+ 协议夹具或隔离 core     | 观察、接管、Spaces、Inbox、命令面板、窗格、布局、新建终端等以浏览器为主的用户旅程 | 账号、中继、受信设备、生产 core    |
| 账号中继  | Playwright `page` + `startLinkedEnvironment`（本地 Worker + `sigo login` 挂账号的 Companion）             | 登录、经中继打开电脑、grant、新设备、批准、撤销、恢复、断线恢复、手机与推送       | 生产 core、真实 Cloudflare 中继    |
| 真实 core | 同一套 Playwright 用例 + `SIGO_TEST_HC`                                                                   | hc `hello` / `terminal.attach` / `doc.*` 兼容、真实 PTY、接管、CLI 直连、通知状态 | 真机、外部中继和推送服务           |
| 桌面      | `_electron` + 真实 core（`SIGO_TEST_DESKTOP=1`）                                                          | Electron 桥、离线发现、窗口生命周期、桌面键盘路径                                 | 无图形会话时不可执行               |
| 真机      | 无自动化入口，按 README 手工验收                                                                          | iOS/Android 触摸、输入法、旋转、读屏                                              | 不在 CI 覆盖范围                   |

`pnpm dev`（日常 core 或共享开发 core）只用于日常开发和手工试看，不出验收证据；Playwright 用例自己起协议夹具或隔离 core（`SIGO_TEST_HC`），不连共享开发 core，也不连日常 core。

选择顺序：

1. 只涉及 API 状态、grant、密文、版本冲突：放协议夹具，用 `request` 或页面驱动，不启真实 core。工作台接口在三种传输上的一致性归 `workbench-contract.spec.ts`（加用例，不加 e2e）。
2. 涉及页面可见结果或跨页面流程：加浏览器层，默认打本机页面（`startLocalEnvironment`），仍优先夹具。不起账号服务、中继和 GitHub 替身。
3. 只有账号、中继、受信设备语义时（登录、经中继打开电脑、新设备、批准、撤销、恢复、电脑失联后重试、AccessSession、设备显示名、手机与推送）才用账号中继层（`startLinkedEnvironment`）。本机页面和受信设备同时在场（例如本机看到「Ada 的 iPhone 刚输入过」、手机看到「这台电脑」）用 `linked.signInLocal(page)` 让页面走同一个 Companion 的本机页面。
4. 涉及 hc 线协议、PTY 输出/尺寸、`hc attach`、真实终端状态：必须跑真实 core。
5. 需要验证 Electron 合成帧，或涉及原生壳能力（标题栏、菜单快捷键截获 `nativeKey`、托盘、开机自启、深链、系统通知、窗口关闭/重开、Companion 宿主生命周期、`sigo-local://` 协议转发）：用桌面层。桌面窗口和本机页面连同一个 Companion API（ADR-0014），环境能力不在桌面层重复验。
6. 只有真机能力（触摸、系统输入法、旋转、读屏、推送到达）：手工验收，明确标未验证。

反向自查：改了 `contexts/terminals` 的 attach/尺寸/输入、`contexts/access` 的 grant 兑换与设备校验、`contexts/layout` 的文档版本、`contexts/environment` 的中继或 `contexts/notifications` 的投递状态时，问一句「现有 spec 里哪条会红」。没有就补一条，不要只跑绿。

## 集成评审的定向回归

改画布生命周期或网格交接（Host 帧、保护层、隐藏场景恢复）时，首次集成评审先跑 `terminal-viewport.spec.ts`、`terminal-tab-switch.spec.ts` 与 `control-holder.spec.ts`。它们覆盖滚动与字格、切回同尺寸的暖标签、交接后的可交互状态。改动影响 Electron 合成像素时，再用隔离 core 跑 `desktop-terminal-resize.spec.ts`。

## 断言目标

一条用例只守一个回归。断言放在最强边界，不断言内部字段或实现细节。

### 账号接入

浏览器和设备只经账号与中继接入，没有本机配对入口。断言外部结果，不读 Access 存储：

- 未受信设备凭密钥 `POST /api/connect` 返回 401；没有会话的 `/api/terminals`、会话用途的 `/api/challenge` 返回 401。
- 浏览器第一次打开电脑只申请一次 grant（数 `POST …/grant` 请求），刷新和「重新连接」不再申请。
- 拿到别人的 AccessSession 但没有设备钥：会话用途请求 403。
- 「退出这台电脑」后旧会话请求 401，「重新连接」凭设备钥恢复。
- Companion 本机监听是本机工作台（`GET /` 200）：本机直连的 API 没有本机主人 cookie 一律 403（含 `/api/connect`、`/api/challenge`），`Host` 非回环、非 GET 的 `Origin` 不是本机页面也 403；受信设备只经中继隧道。没有 `/api/pair`。本机认证见 `apps/companion/test/local-owner.test.ts`、`tooling/tests/local-workbench.spec.ts`。

参考 `tooling/tests/pairing.spec.ts`、`bootstrap-grant.spec.ts`。

### 观察（未输入）

画面断言用 `captureScreen` 读 canvas 的 `fillText` 记录，形如 `KEYS[<hex>]`。这是 UI 投影，不是 PTY 真相：

- 接管是隐式的，没有只读标签。Web 与桌面打开终端、获得注意即按本窗格尺寸接管（ADR-0016），不能断言打开后 `grid` 不变；未输入时断言探针 `pid` 与 `keys` 不变，且本地滚动不改 `grid`。
- 刷新或重新进入终端后 PID 不变、画面仍是最新内容。
- 真正的字节以探针为准；canvas 只用于确认页面看到了同一内容。

### 接管

接管是隐式的，没有接管按钮；核心断言在「尺寸跟随最后获得注意或输入的设备」「字节按序完整」和「旧代次不能写」：

- 两端交替输入时，PTY `grid` 跟随最后输入（或获得注意）的设备，探针 `keys` 按序完整、不丢不重，`pid` 不变。别处输入后，原持有端标题栏写「<设备名> 刚输入过」并挂 `TakeoverBanner`（「<设备名> 刚在这个终端输入」，无「接回来」按钮，文案以 `apps/web/src/features/workbench/pane-chrome.tsx` 为准），本端再输入即收起提示并切回本机尺寸。
- 同一代次并发输入（两个浏览器在同一代次同时键入，用 `installApiProbe` 的 `hold`/`release` 扣住两个 `/api/terminal/control` 请求）：只有一个成功，被拒（409）的一端显示 `takeoverConflictMessage` 对应提示（见 `apps/web/src/features/workbench/terminal-takeover.ts`：浏览器走远程 Host 通道为「这次输入没有发出」，桌面本地 Host 为「这次输入已经写进终端，不会再发第二遍」），不自动重放这次输入。
- 交接后，旧代次发送输入、尺寸或接管请求（`/api/terminal/input`、`/api/terminal/control`）均返回 409。
- 用 `direct-viewer.py` 起真实 `hc attach`，同时验证直连 CLI 仍可输入和调整尺寸，浏览器不出现「刚输入过」（CLI 直连不改持有者）。

参考 `tooling/tests/observe.spec.ts` 的 `两台浏览器争抢同一代次，过期流无法发送输入或尺寸` 与 `tooling/tests/control-holder.spec.ts`。并发用例用 `installApiProbe` 的 `hold`/`release` 卡住两个 `/api/terminal/control` 请求确认它们在同一代次同时到达（打开终端即触发一次注意力接管，先让第三端接手使两页处于同一旧代次）。

### 探针字节与尺寸

`docs/prototypes/dual-viewer/probe.py` 在真实 PTY 内运行，旁路 socket 返回：

```json
{ "pid": 123, "grid": [80, 24], "keys": "410d" }
```

- `keys` 是收到的原始字节的十六进制，不是文本。`A` 是 `41`，回车是 `0d`，`Control+c` 是 `03`，「你好」是 `e4bda0e5a5bd`。
- `grid` 是 `[cols, rows]`，用数组比较，不比较字符串。
- `pid` 用于证明刷新、断线、重连、关窗后还是同一个程序。
- 读取方式：`readProbe(monitorSocket)` 连接 `probe.sock`，等 JSON 结束。
- 断言用 `expect.poll(() => readProbe(monitor))` 等状态收敛，再整体比较对象；不要先 sleep 再读一次。

尺寸断言必须来自探针，不从截图、canvas 宽度或视口推算。输入法用例还要证明候选阶段的回车没有发给 PTY：探针 `keys` 为空，提交后才出现完整 UTF-8 加 `0d`。

### 布局

- 用 `layoutRpc(coreSocketPath, "doc.get")` 读 core 的文档版本和值。
- 冲突重放后断言版本递增、未知字段和失效窗格按规则保留、有效窗格仍在。
- 两个设备各自的字号和滚动位置是浏览器本地状态，刷新后仍保留；不要把它混进 core 文档断言。

### 中继与通知

- 中继：捕获 WebSocket 帧和请求，断言明文 `KEYS[`、其 base64 和 AccessSession 都没有出现；篡改帧和重放旧请求必须被拒绝。
- BootstrapGrant：拒绝场景（重放、错 aud、错 cnf、其他账号）用 `tooling/tests/environment-client.ts` 在 Node 侧直接开隧道，打真实 Companion，断言 403 `invalid_grant`；安全拒绝要有红绿证明（放开实现看到失败）。
- 推送：`SIGO_EXPO_PUSH_ORIGIN` 指向本地 HTTP 替身，断言请求体不含终端名，`sealed` 可用测试私钥按 `Sigo push v1\n<registration>` AAD 解开，再断言投递、已读、已处理、被替代、终端失效状态。
- 推送回执是替身收到请求，不是 APNs/FCM 真实送达；报告里写清。

## 复用现有夹具

不要重写启动逻辑。

- `tooling/tests/local-environment.ts` 的 `startLocalEnvironment({ root, coreSocket, coreSockets?, env? })`：`sigo start` 起的真实 Companion，不挂账号、不连中继，以浏览器为主的新用例默认用它。返回 `origin`（本机监听）、`environmentId`、`href`（`/computers/<环境 id>`）、`signIn(page)`（读状态目录的本机凭据签一次性 token，在 `/api/local/session` 换成 cookie 放进页面的 BrowserContext）、`owner()`（Node 侧本机主人，带 cookie 直接 POST 本机监听）、`env`、`companion`、`dispose()`。两个「设备」用两个 BrowserContext（`browser.newPage()`），各自 `signIn`，是两个独立的接管范围；本机主人彼此显示为「另一个窗格」，设备看到的是「这台电脑」。页面直接发请求用 `page.evaluate(() => fetch("/api/…"))`（cookie 自动带上）。本机 Companion 重启会轮换凭据、旧 cookie 失效，断线恢复类场景留在账号中继层。
- `tooling/tests/linked-environment.ts` 的 `startLinkedEnvironment({ browser, root, coreSocket, coreSockets?, env? })`：本地 Worker + `sigo login` 挂到账号的真实 Companion，一步到位；返回 `target`（给 `environment-client.ts` 的隧道请求用）、`remoteHref`、`signIn(page)`、`signInLocal(page)`（同一个 Companion 的本机页面，返回本机工作台地址）、`trust(device)`（Node 侧设备经 grant 接入，返回 AccessSession）、`confirmDevices(...pages)`（多浏览器用例先收起「新设备已连接」横幅，避免 `getByRole("status")` 撞车）、`restartCompanion()`、`dispose()`。只给账号、中继、受信设备和推送的用例用。
- `tooling/tests/api-probe.ts` 的 `installApiProbe(page)`：页面发往环境的 `/api/*` 请求，两种传输同一套接口。经中继时请求走加密隧道，`page.route` 拦不到，它记下加密前的请求体、扣住或丢掉隧道帧；本机页面时它包一层同源 `fetch`。能按路径扣住下一条请求（`hold`/`release`，固定并发顺序）或在环境处理后丢掉回复（`lose`，模拟回执丢失）。扣住的请求仍受页面请求超时（10 s）约束：用独立来源（如 `layoutRpc` 的版本）确认对方已写入就放行，不要等 UI。`pageAccessSession(page)` 读本标签页的 AccessSession（只有中继），配合 `environmentRequest` 从 Node 侧重放或伪造请求。
- `tooling/tests/companion-fixture.ts` 的 `runCompanion(env)`：按 `@sigo/companion` 声明的 `bin.sigo` 运行 `sigo start`（先 `pnpm build`），返回 `origin`（本机监听，只给中继隧道转入）、`output()`、`stop()`；`runLogin(env)` 跑 `sigo login` 并给出确认地址；`runSigo(env, ...args)` 同步跑任意子命令。测试里不要 `pnpm start`。
- 账号夹具：`tooling/tests/account-fixture.ts` 的 `startAccountSite({ persistRoot? })`（Web 静态站 + 本地 Worker，`service.restart(whileDown)` 模拟中继重启）、`signInAs`；`apps/relay/test/accounts.ts` 的 `createTestAccount`、`seedSigningKey`（须在服务签第一个 JWT 前调用）、`signWithTestKey`（伪造服务签的 JWT）。跨网用例一律经账号夹具，不再有共享发现密钥。
- `tooling/tests/observe.spec.ts` 的 `startCore(root, name)`：有 `SIGO_TEST_HC` 时启动真实 core 并创建 6 个占位终端加 `t7` 探针；否则启动内联协议夹具。真实 core 分支返回 `monitor` 和 `direct`，夹具分支返回 `monitor: undefined`。
- 页面地址用 path 路由（`/computers/<环境 id>/terminals/<core id>/<终端地址>`，`?service=` 保留），不要拼旧的查询串；接管是隐式的，用例靠键入触发，不找接管按钮。
- `core-fixture.ts` 的 `readProbe`、`captureScreen`、`captureInput`、`layoutRpc` 直接复用。`captureScreen` / `captureInput` / `installApiProbe` 必须在 `page.goto` 前安装。
- `tooling/tests/direct-viewer.py` 用独立 PTY 起真实 `hc attach`，发送 `C` 并等待探针画面出现 `43`，打印 `ready`；结束时发送 `0x1c`。
- 场景交接见 `tooling/tests/scene-fixture.ts`。看画面用 `waitForScene` 的 `painted` 和目标窗格探针，分享地址等 `address`，紧接着输入或切换设置等 `interactive`。从终端链接开始可用 `openTerminalScene`。覆盖交接中途的用例继续显式扣住回执、断言旧画面或输入状态。
- 直接读 Rust 画布文字的用例在首个画面断言前调用 `canvas-probes.ts` 的 `requireScreenText(page)`。Web CI 和本地测试统一使用 `pnpm build:test`，生产像素验收使用 `pnpm build` 和原生采样。
- 新 spec 放在 `tooling/tests/`，以 `.spec.ts` 结尾，相对导入写实际的 `.ts` 后缀。

每个用例自建 `mkdtempSync` 根目录，`finally` 里按顺序停 Companion、停 core、关夹具、删目录。端口用 `SIGO_PORT=0`。不要读写 `~/.sigo`。

## 流程

### 1. 先写命令与预期结果

在改代码前写下三行，作为后续判断依据：

```
层：真实 core
命令：SIGO_TEST_HC="$(command -v hc)" pnpm exec playwright test --config tooling/tests/playwright.config.ts tooling/tests/observe.spec.ts -g "用例名"
预期：1 passed；探针 keys=410d420d、grid 随接管变化、pid 不变
```

命令和预期写不出来，说明断言目标还没定，先停下。

### 2. 选层并确认断言目标

按上文分层表选最低层；在测试里写中文场景名，文件头注释说明守什么回归。外部行为至少有一条，探针/API 状态至少有一条。不要只断言「页面没崩」。

### 3. 写最小用例

一个用例一条路径，单一根目录，所有资源在 `finally` 释放。不要写条件分支掩盖缺失证据；真实 core 分支必须有独立断言，夹具分支模拟同一外部行为。

### 4. 红证

先证明测试会失败：

- 行为断言：临时破坏被测行为，或把期望值改成与实现无关的错值。例如把期望 `200/409` 改成 `[200, 200]`，或把探针期望 `keys` 改错一位。
- 跑同一条命令，确认失败信息指向断言目标，不是超时、选择器或启动错误。
- 立刻复原：`git checkout -- tooling/tests/<file>.spec.ts`，再跑一次确认绿。
- 纯渲染冒烟可以只做绿证，但要在报告里注明豁免理由。

红证失败在启动阶段不算红证，只是环境错。超时或 locator 找不到也不算断言生效。

### 5. 绿证与全套

```sh
pnpm exec playwright install chromium   # 首次
pnpm build:test && pnpm exec playwright test --config tooling/tests/playwright.config.ts
SIGO_TEST_HC="$(command -v hc)" pnpm test
pnpm check:full   # 收尾：快档 + 全量 Playwright
```

- 只跑单文件或单用例时加路径和 `-g`；`pnpm test` 会先构建，直接 `playwright test` 不会。
- 桌面：`SIGO_TEST_DESKTOP=1 SIGO_TEST_HC="$(command -v hc)" pnpm test`。
- 观察交互：加 `--headed`；调试：`--ui` 或 `--debug`；固定单 worker：`--workers=1`；保留轨迹：`--trace=on`。
- 指定本机浏览器通道：`SIGO_TEST_BROWSER=chrome`（值传给 Playwright `channel`）。

完成标准：目标用例在其适用层绿；跨协议行为在夹具和真实 core 两种模式下都绿；红证已记录并复原；`pnpm check:full` 通过；证据落到 `.scratch/<任务名>/`。

## 假绿陷阱

按出现频率排序，写新用例前逐条对照。

1. **默认套件没跑真实 core。** `pairing.spec.ts`、`observe.spec.ts`、`notifications.spec.ts`、`new-device.spec.ts` 用 `SIGO_TEST_HC` 分支；未设置时真实 core 断言被 `if (core.monitor)` 静默跳过。默认绿只证明夹具，证明不了 hc 兼容。
2. **skip 不是 pass。** `desktop.spec.ts` 缺 `SIGO_TEST_DESKTOP=1` 或缺 hc 时 skip；通知的真实 core 用例缺 hc 时 skip。读总结行里的 passed / skipped 数量，不只看退出码。
3. **条件断言永远不执行。** `if (core.monitor && before)` 之类的守卫在夹具模式直接跳过。新用例要么两条分支都断言，要么显式 `test.skip` 并说明；不要复制静默守卫。
4. **canvas 不是 PTY。** `captureScreen` 拦截 `fillText` 并按坐标拼接，清屏、滚屏和绘制顺序都会影响结果。字节和尺寸只信探针。
5. **夹具自证。** `observe.spec.ts` 的夹具用 `update(value)` 自己累加 `keys` 再画回页面，页面和夹具天然一致。这只证明 Companion 转发，不证明真实 hc。
6. **编码错位。** 把 `keys` 当 UTF-8 断言，或把十六进制写成大写。统一用小写十六进制精确比较。
7. **旧构建。** 改源码后直接 `playwright test` 会跑上一次 `dist`。先 `pnpm build:test`（带 `VITE_SIGO_TEST_HOOKS=1`，验收埋点如 `window.sigoTerminalHost.screenText` 只在测试构建里有；正式 `pnpm build` 的产物里没有），或用会构建的 `pnpm test`。
8. **状态目录复用。** 固定 `SIGO_STATE_DIR` 或端口会让旧设备、旧会话让用例假通过。每个用例新建临时根目录并断言资源都在其下。
9. **并发没真正并发。** 不卡住两个 `/api/terminal/control` 请求，就只测到先后调用；200/409 可能因为时序偶然通过。
10. **只断言 UI 文案或状态。** 提示条收起、标题栏切回或画面重绘都不代表输入送达。同时断言 API 状态或探针字节。
11. **超时掩盖问题。** 把 `expect.poll` 或 `test.setTimeout` 一味加大，会把泄漏、死锁和未启动的 core 变成慢绿。先定位哪一步没收敛。
12. **清理泄漏。** 没停的 Companion 或 core 会影响下一轮端口和 socket，制造随机绿/红。`finally` 里逐个释放，不按进程名批量杀。

## 什么时候必须真实 core

必须设置 `SIGO_TEST_HC`：

- 改动或验证 `hello`、`terminal.list`、framed `terminal.attach`、`resize_notifications`、`doc.get` / `doc.set` 的线协议。
- 断言 PTY 收到的字节、`grid` 尺寸、PID 稳定、`hc attach` 直连互操作。
- 验证接管时的尺寸调整真正作用到 PTY，而不是只改了浏览器状态。
- 验证通知所依赖的终端 `blocked` 状态和终端失效。
- 验证桌面从本机目录发现真实 core。
- 新增或修改任何会在 README 里写成「已验证 hc x.y.z」的行为。

可以只用夹具：

- grant 单次、会话与设备鉴权、401/403/409 状态。
- 布局文档版本冲突、未知字段保留、失效窗格处理。
- 中继加密、篡改拒绝、重放拒绝；中继传输本身可由 Miniflare 复现，真实 core 仍用于确认端到端联通。
- 纯 CSS、字号、滚动位置等浏览器本地状态。

真实 core 的边界：

- 本机 `hc` 版本与 README 记录可能不同（当前本机 0.1.22，README 记录 0.1.21）。报告写实际 `hc --version`，不把版本差异藏起来。
- 桌面需要图形会话，CI 的 Linux 无显示时只能 skip。
- 真机、真实 APNs/FCM、真实 Cloudflare 中继和外部 HTTPS origin 都不在自动化范围。

## 证据

按 [docs/agents/acceptance.md](../../../docs/agents/acceptance.md) 的格式记录，至少包含：

1. 结论：通过 / 不通过 / 部分通过。
2. 环境：`git rev-parse HEAD`、`hc --version`、`node --version`、Playwright 版本、浏览器或 `SIGO_TEST_BROWSER`、Companion origin、core socket、是否设置 `SIGO_TEST_HC` / `SIGO_TEST_DESKTOP`。
3. 命令与结果：完整命令、退出码、passed / failed / skipped 数量。真实 core 用例贴探针 JSON 样本，例如 `{ pid, grid, keys }`。
4. 操作与可观察结果：点击、输入、旋转等动作，对应的页面状态、API 状态和探针变化。
5. 红证：改了什么、失败信息、复原后哪条命令转绿。
6. 未验证项：逐条写缺口和下一步，例如「仅夹具验证，未跑 `SIGO_TEST_HC`」「桌面因无图形会话 skip」「真机未测」「中继使用 Miniflare，未连真实 Cloudflare」。

失败产物在 `test-results/` 和 `playwright-report/`，两者都 gitignore。需要长期保留的截图、trace、日志复制到仓库根 `.scratch/<任务名>/`，报告写绝对路径。

不要写「应该可以」「理论上通过」。没跑就是未验证。

## 失败诊断

- Companion 没有打印 `Listening at`：`pnpm build` 是否跑过、`SIGO_PORT` 是否被占用、`HC_SOCKET` 是否指向本次临时目录、Companion 是否已退出。`runCompanion` 会把退出码包进错误。
- 探针连接失败或一直超时：core 是否 `server start`、`HC_SOCKET` 是否一致、探针是否在 `t7`、前 6 个占位终端是否创建成功。
- 401 / 403：隧道请求是否带了当前 AccessSession、grant 是否过期或已用、设备是否被撤销、设备签名 purpose 是否匹配。
- 接管两个都 200：请求没有在同一代次同时到达，或放行顺序错开；检查 `installApiProbe` 的 `hold`/`release` 时机与请求体里的 `generation`，以及服务端代次比较。
- canvas 一直为空：`captureScreen` 是否在 `goto` 前安装、canvas 是否真的绘制、页面是否停在「无法打开这台电脑」或「连不上这台电脑」。
- `direct-viewer.py` 报「直连 CLI 未收到探针画面」：`hc attach` 地址是否 `t7`、hc 版本是否支持 framed attach、探针是否已启动。
- 只有真实 core 红、夹具绿：优先怀疑线协议或 PTY 行为变化，不要改夹具来迁就实现。
- 间歇超时（换着用例挂、单跑能过）：在基线提交上用 `--repeat-each=10 --workers=6` 加压复现。基线也挂就是已有 bug，按 `diagnosing-bugs` 定位，或开票记录复现命令；基线稳定就是本次改动引入的。只有这两步都做了，才能在报告里写「抖动」。先例：SIGO-62 前，多个 spec 轮流超时，根因是 Companion 停止时卡在未回复的 core 请求和中继 WebSocket 的关闭握手上。
- `布局冲突重放有效修改` 在 4 worker 下曾于 `Follow-up` 可见性 10s 超时，`--workers=1` 重跑通过；按上一条判定，能复现时按布局同步问题排查。
