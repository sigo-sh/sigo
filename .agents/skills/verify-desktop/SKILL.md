---
name: verify-desktop
description: 用隔离 core 启动 Sigo 桌面工作台（Electron），验收本机 core 发现、终端查看、接管、布局和关窗找回，并留下实测证据。预览指定分支，或改 apps/desktop、桌面入口或本机 core 发现逻辑后，需要跑桌面真实 core 验收、给票附桌面证据，或排查桌面起不来/看不到终端时使用。移动端和纯浏览器验收不用本 skill；没有图形会话时按「未验证范围」如实记录。
---

# 桌面启动与定向验收

桌面壳在 `apps/desktop`，渲染复用 `apps/web` 的静态资源：自定义协议 `sigo-local://workbench/` 直接从 web 产物目录返回文件（SPA 壳带本机环境标记），对应不到文件的页面路径回退 SPA 壳。协议内的非页面路径都在 `/api/` 下，主进程以本机主人身份原样转给这台电脑唯一的环境服务 Companion 的回环监听（ADR-0014），自己不连 core、不持有环境状态。主进程在 utility process 里托管这个 Companion（`companion-process.js`，`getAppMetrics()` 里 name 为 `Sigo Companion`），登录账号后它接入中继，关窗后继续运行，退出 App 时停止；命令行 `sigo start` 先在运行时桌面直接连它。账号下另一台电脑不经协议：渲染进程用 Web 的中继客户端直接开中继 WebSocket，设备钥在 `persist:sigo-workbench` 分区的 IndexedDB（SIGO-167）。

共享事实（隔离边界、证据格式、清理纪律）见 [`docs/agents/acceptance.md`](../../../docs/agents/acceptance.md)；本 skill 只写桌面特有步骤。启动和产品行为见 [README.md](../../../README.md)「桌面本机工作台」。

## 1. 前置条件

在仓库根目录逐项确认，缺哪项就缩小验收范围，不要把推断写成实测。

```sh
node --version                       # 主版本须与 .nvmrc 一致
pnpm --version                       # packageManager 指定 10.34.3
command -v hc && hc --version        # 真实 core CLI
pnpm --filter @sigo/desktop exec electron --version
echo "${DISPLAY-}${WAYLAND_DISPLAY-}"   # Linux 必须有值；macOS 忽略
```

- **图形会话**：Electron 需要已登录的桌面会话。macOS 使用当前登录会话；Linux 需要可用的 `DISPLAY` 或 `WAYLAND_DISPLAY`。纯 SSH、CI 无头环境不能跑原生桌面验收；可执行质量门和具备条件的浏览器夹具，原生行为标未验证。
- **Electron 运行时**：首次在新检出跑 Playwright 前，先执行 `pnpm --filter @sigo/desktop exec install-electron`。这一步提前下载运行时，让测试夹具读取的 stdout 只包含可执行文件路径。
- **hc 版本**：README 记录已验证 0.1.21；本机实测 0.1.22 可用。协议不兼容时以 hc 自身报错为准，不要修改日常 core。
- **Python 3**：探针 `docs/prototypes/dual-viewer/probe.py` 和直连 CLI 验收 `tooling/tests/direct-viewer.py` 需要，读探针状态也用它。

## 2. 构建与启动

日常开发与验收分开：只改 Web 界面本身（不涉及桌面分支）时不需要起桌面，用 `pnpm dev`（默认日常 core + Vite 热更新，见 `worktree` skill）在浏览器里开发；改标题栏、菜单快捷键截获、托盘这类原生壳能力，或改动在 Electron 里有独立分支（窗口焦点、可见性、关窗找回），或要在桌面窗口里看 Web 改动时，用 `pnpm dev:desktop`。要附证据的验收用第 3 节的隔离 core，不用开发入口。

`pnpm dev:desktop`（= `pnpm dev --desktop --no-open`，可加 `--dev-core` / `--isolated` / `--core <socket>`）：

- 在 `pnpm dev` 之上先构建桌面主进程及其依赖（turbo 缓存命中时一两秒，不构建 `@sigo/web`），再起 Electron。窗口仍是 `sigo-local://workbench/`，页面和静态文件由主进程转给本实例的 Vite，改 `apps/web` 在桌面窗口里热更新；改主进程（`apps/desktop/src`）要重新跑一次。
- 桌面只做客户端：经本实例状态目录 `.scratch/dev/state` 的本机凭据连 `pnpm dev` 起的 Companion，不托管第二个。所以桌面窗口与浏览器连的是同一个 Companion（一端接管，另一端显示「另一个窗格刚输入过」）；托盘只反映桌面自己的托管状态（开发模式不托管）；设备管理、添加手机、core 选择都是本机主人 API，开发桌面里与浏览器一样可用。
- userData 在 `.scratch/dev/electron`，与日常 Sigo 和其他 worktree 的桌面互不占单实例锁。
- 开发模式只由 `SIGO_DEV_WEB_ORIGIN`（回环 http origin）与 `SIGO_DEV_USER_DATA` 打开，打包产物一律忽略；开发 CSP 只为这一个 Vite 来源放行 HMR WebSocket 和内联脚本/样式，生产 CSP 不变（`apps/desktop/test/dev-workbench.test.ts` 核对）。
- Ctrl+C 或开发入口被强杀时，看守进程只结束本次起的 Electron；单独关掉桌面 App 不影响浏览器和开发服务。

不用开发入口、要跑构建产物时按下面构建后启动：

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm --filter @sigo/desktop start
```

- `pnpm build` 必须先跑：主进程从 `@sigo/web/assets` 解析静态资源，未构建时窗口加载失败或空白。
- `start` 等价于在 `apps/desktop` 执行 `electron .`，读取同目录 `dist/main.js`。桌面由 tsdown 构建（`apps/desktop/tsdown.config.ts`）：主进程输出 ESM 的 `dist/main.js`，sandbox preload 单独输出 CommonJS 的 `dist/preload.cjs`；`tsc` 只做 `--noEmit` 类型检查。
- 日常桌面就是这条命令，可直接连本机已有 core。**做验收时不要用它**，改用下一节的隔离环境。
- 退出用 Cmd+Q 或关窗（macOS 关窗后 app 仍在，可从 Dock 恢复）。关闭窗口或退出只断开查看连接，core 里的程序继续运行。

### 给大佬预览分支

大佬要「启动看看效果」时，从待预览的检出构建，连接大佬日常的 core，并将 Electron 用户数据放入该检出的独立目录。预览窗口里由大佬操作，需要验收证据时用第 3 节的隔离 core。

macOS 使用 LaunchServices，让窗口在命令退出后继续运行。

```sh
pnpm build
SIGO_PREVIEW_DIR="$PWD/.scratch/preview-electron"
mkdir -p "$SIGO_PREVIEW_DIR"
SIGO_ELECTRON=$(node -p "require('./apps/desktop/node_modules/electron')")
env -u HC_SOCKET -u SIGO_DEV_WEB_ORIGIN -u SIGO_DEV_USER_DATA \
  open -n -a "${SIGO_ELECTRON%/Contents/MacOS/Electron}" \
  --stdout "$SIGO_PREVIEW_DIR/desktop.log" --stderr "$SIGO_PREVIEW_DIR/desktop-error.log" \
  --args "$PWD/apps/desktop" --user-data-dir="$SIGO_PREVIEW_DIR"
```

等本次进程拥有可见窗口再报启动成功。若刚启动时找不到 PID 或窗口，稍后再查一次。仍找不到时读 `desktop-error.log`。

```sh
SIGO_PREVIEW_PID=$(ps ax -o pid=,command= | awk -v path="$SIGO_PREVIEW_DIR" \
  'index($0,"/Contents/MacOS/Electron") && index($0,"--user-data-dir=" path) && !index($0,"awk -v") { print $1; exit }')
test -n "$SIGO_PREVIEW_PID" && swift -e '
import CoreGraphics
import Foundation
guard let pid = Int32(CommandLine.arguments[1]) else { exit(1) }
let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID)
  as? [[String: Any]] ?? []
let visible = windows.contains {
  ($0[kCGWindowOwnerPID as String] as? Int32) == pid &&
  ($0[kCGWindowLayer as String] as? Int) == 0
}
exit(visible ? 0 : 1)
' "$SIGO_PREVIEW_PID"
```

- Electron 运行时缺失时，先执行 `pnpm --filter @sigo/desktop exec install-electron`。
- Linux 可在持久终端前台运行本地 `electron`，用检出中的 `apps/desktop` 绝对路径和同样的独立 `--user-data-dir`。
- 结束时用 ⌘Q 退出预览窗口。

## 3. 隔离 core 与本机发现

在仓库根目录执行验收约定的[共享隔离块](../../../docs/agents/acceptance.md#共享隔离块)，再起第二个终端：

```sh
ROOT=$(bash tooling/accept/isolated-core.sh up) && . "$ROOT/env.sh"
hc run --bg --no-parent --no-notify --name other-terminal /bin/sleep 120
```

探针名是 `acceptance-probe`，终端地址在 `$ROOT/probe-run.json`。探针旁路 socket 随时可读：

```sh
python3 -c 'import socket,sys;s=socket.socket(socket.AF_UNIX);s.connect(sys.argv[1]);print(s.makefile().read())' \
  "$ROOT/probe.sock"
```

输出 `{pid, grid: [cols, rows], keys: "<hex>"}`。输入和尺寸以这里为准，不要靠截图推断。

桌面、托管的 Companion 和命令行 Companion 取 core 的规则（`contexts/environment/src/infrastructure/core-source.ts` 与 `local-core-sockets.ts`）：

1. 设置 `HC_SOCKET` 时只用它，且必须是绝对路径，否则报 `HC_SOCKET must be an absolute socket path.`。此时界面不提供「更改」。
2. 否则用 `$SIGO_STATE_DIR/environment.sqlite` 里保存的 core 选择（「更改」「换一个 socket」写入）。选中的 core 不在时显示「连不上本机 core」，不回退到扫描。
3. 没选过时扫 `xdg_runtime/herdr-core/*.sock`（跳过带 `.holder.` 的）和 `xdg_state/herdr-core/<name>/<name>.sock`；`xdg_state` 默认 `$HOME/.local/state`。
4. 扫描时设置了 `HC_SESSION` 只保留文件名为 `$HC_SESSION.sock` 的 socket。

共享隔离块的 socket 位于 `XDG_RUNTIME_DIR/herdr-core` 且 basename 匹配 `HC_SESSION`，因此**在桌面进程环境里去掉 `HC_SOCKET`** 就能验证本机发现。脚本的 `desktop` 子命令就做这件事：没有 Electron 运行时先下载，再用本地 `electron` 加 `--user-data-dir="$ROOT/electron"` 后台启动，PID 写进 `$ROOT/desktop.pid`，日志在 `$ROOT/desktop.log`：

```sh
bash tooling/accept/isolated-core.sh desktop "$ROOT"
```

- 用本地 `electron` 可执行文件而不是 `pnpm`：临时 `HOME` 下 `pnpm` 是 corepack shim，会重新下载 pnpm；离线或不想污染缓存时直接用本地二进制，也避免 `--user-data-dir` 被额外的 `--` 吞掉。
- `--user-data-dir` 隔离 Electron 配置和会话分区，避免和日常 Sigo 抢单实例状态。
- 要直连指定 socket 时保留 `HC_SOCKET`，重启桌面即可。**不要**把 `HC_SOCKET` 指向日常 core 的 socket。

## 4. 定向验收步骤

1. **本机发现**：全新隔离状态会先显示「欢迎使用 Sigo」；做离线本机验收时点「暂不登录，只在这台电脑上用」，随后进入 `/computers/<本机环境 id>`。在侧栏 Inbox 降级说明下按终端名称找到 `acceptance-probe` 和 `other-terminal`，不要等待 `Terminals` 区域。验收环境不配 `SIGO_RELAY_ORIGIN`（或指向不可达地址），列表仍应出现，证明离线也能用。
2. **查看**：点击终端名，进入 `/computers/<本机环境 id>/terminals/<core id>/<终端地址>`，打开即按本窗格尺寸接管（ADR-0016），没有键入前探针 `grid` 变成本窗格行列、`keys` 为空；滚动不改 PTY 尺寸。核对画面里的 `KEYS[...]` 与探针 `keys` 一致。
3. **接管**：获得注意即按本窗格尺寸接管；窗口回前台、切回可见标签、重连就绪后都应核对 grid，keys 不应新增。没有有效回执时键入、粘贴或草稿发送先接管再发送；后台不可见窗格不抢回。接管触发条件以验收约定与 ADR-0016 为准。
4. **输入**：在 `终端画面` 上按 Enter 进入键盘输入，键入字符后核对探针 `keys` 的十六进制；按 Shift+Escape 回到输出导航。
5. **中文输入**：当前桌面复用 Web 的「终端输入」，没有 `Reply draft`。先记录 keys 前缀；粘贴 `你好` 再按 Enter 时应只追加 `e4bda0e5a5bd0d`。真实输入法单独验证：候选未确认时无新增字节，确认后 UTF-8 只提交一次，确认候选的 Enter 不额外提交回车。粘贴通过不等于输入法组合通过。
6. **布局**：按当前快照中的可访问名称，从侧栏新建 Space、标签栏新建终端、窗格菜单拆分或关闭；逐项核对 core 布局与切回后的窗格数。需要具体定位时参照当前 `desktop.spec.ts`，不套用历史英文标签。
7. **直连边界**：桌面接管期间，用真实 hc 直连同一终端（`hc attach <address>`，或用 `tooling/tests/direct-viewer.py`）仍能输入和改尺寸；桌面窗格不出现「<设备名> 刚输入过」（CLI 直连不改持有者）。
8. **关窗找回**：关闭窗口（Linux 需重新启动 app，macOS 从 Dock 恢复），布局保留，侧栏仍能找到同一程序，重新打开后前台窗格就绪即接管，探针 `pid` 不变、keys 没有额外输入。

涉及托盘恢复时，必须从实际托盘菜单恢复窗口并检查同一布局、终端和 Companion；Dock 恢复或重启 App 不能替代托盘检查。

自动覆盖范围以当前 `tooling/tests/desktop*.spec.ts` 的断言与本轮执行结果为准，逐项记录 passed／skipped。历史用例若仍断言「未输入时尺寸不变」，不能拿它证明 ADR-0016 已通过；注意力切换和未被断言覆盖的原生交互补实测。

## 5. 自动验收命令

临时自动化交互可参考当前 `tooling/tests/desktop.spec.ts` 的 `_electron.launch`：使用本地 Electron、本轮独立 userData 与共享隔离变量；验本机发现时去掉 `HC_SOCKET`。保存启动参数和确切 PID，最终先关闭 app 再 down。直接 launch 不等于实测了 `isolated-core.sh desktop` 子命令，两条启动路径分别记录。

账号登录与 Companion 生命周期另有 `tooling/tests/desktop-companion.spec.ts`（只需 `SIGO_TEST_DESKTOP=1`，不需要 hc）：本地 Worker 当账号服务，登录后 Web「我的电脑」显示在线，关窗等过一次刷新仍在线，退出 App 后 Companion 进程消失、转为离线。手动验收登录时给桌面加 `SIGO_SERVICE_ORIGIN=<服务 origin>`；不设时工作台不显示登录入口。

同一个状态目录只运行一个 Companion：`tooling/tests/desktop-cli-companion.spec.ts`（只需 `SIGO_TEST_DESKTOP=1`，带 `SIGO_TEST_HC` 时改用真实 core）覆盖两种启动顺序。命令行 `sigo start` 先运行时，桌面不起第二个 Companion，作为客户端经状态目录里的本机凭据连上命令行的那个，工作台照常查看与输入；托盘第一行和「账号与设备」页的「Companion」一节显示「Companion 由命令行运行」和持有者进程号。停掉命令行后桌面盯到持有者进程退出，1 秒内接手托管，窗格自动重连回原终端，页面不重载。桌面先运行时，命令行报错退出，`sigo status` 显示持有者是「桌面 App」。

「账号与设备」页（DeskDevices 画板，工作台侧栏底栏的人像按钮，设置弹窗 `?settings=account`）由 `tooling/tests/desktop-devices.spec.ts` 覆盖（同样只需 `SIGO_TEST_DESKTOP=1`）：账号与「我的电脑」、新设备经中继 grant 接入后的「新设备已连接」与「是我」、开关开启后的批准请求与核对码（与设备一侧独立算出的码比对）、拒绝、撤销后会话 401、开关前后用 `sigo devices` 读同一状态目录核对只写本地、退出登录。设备操作是窗口经同源 `/api/access/*` 以本机主人身份调 Companion，不经主进程、不经云端。

侧栏 Spaces 按电脑分组（SIGO-101）由 `tooling/tests/spaces-by-computer.spec.ts` 在本机页面覆盖（需 `SIGO_TEST_HC`，约 15 秒；桌面窗口连同一个 Companion API，不在桌面层重复验）：两个隔离 core 的 Space 合并在主机名这一组下，界面文字和 aria-label / title 里都不出现 coreId，同名 Space 才附 core 名，组头 `+` 新建的 Space 用 `doc.get` 核对写进所选 core；Spaces 段不超过侧栏 45%、单独滚动、可折叠；另一个本机会话看到同样的分组和 `+` 结果。

接力（SIGO-79）由 `tooling/tests/desktop-handoff.spec.ts` 覆盖（只需 `SIGO_TEST_DESKTOP=1`，约 50 秒）：工作台窗口经 `POST /api/handoff/focus` 把焦点报给 Companion，主进程把 powerMonitor 的离开状态经 `POST /api/handoff/presence` 报上去（ADR-0014），锁屏 / 解锁用 `app.evaluate(({ powerMonitor }) => powerMonitor.emit("lock-screen"))` 注入，**不锁真实屏幕**。断言只扫一眼不产生、聚焦超过 30 秒后锁屏经中继的 Inbox 流带上指向同一终端的 `handoff`、解锁或设备打开查看流后消失。手机卡片的界面验收走 verify-mobile skill：桌面托管 Companion 挂到 `mobile-account-site.ts`（`MOBILE_SITE_COMPUTER=none` 后用 `sigo login` + 手机输短码挂上，再起桌面）。

```sh
# 统一全量质量门；桌面真实 core 用例需两个变量与图形会话
SIGO_TEST_DESKTOP=1 SIGO_TEST_HC="$(command -v hc)" pnpm check:full

# 只跑桌面 spec（先 pnpm build；playwright 的 testDir 就是 tooling/tests）
SIGO_TEST_DESKTOP=1 SIGO_TEST_HC="$(command -v hc)" \
  pnpm exec playwright test --config tooling/tests/playwright.config.ts desktop.spec.ts
```

`tooling/tests/desktop.spec.ts` 会自己建 `/tmp/hbd-*`、启动 `hc server`、跑探针和第二个终端，用 `--user-data-dir` 启动 Electron，最后停 core 并删目录。用例名：`桌面离线发现 core，操作布局和终端，关窗后找回同一程序`，超时 50 秒。通过时控制台打印 `桌面真实终端探针 { before, active, direct }`，把这段 JSON 原样贴进证据。

这个用例同时核对 Host 接口：`window.desktopWorkbench` 的键列表只有原生壳能力与桌面账号会话，本机环境 id 来自页面的 `<meta name="sigo-local-environment">`（ADR-0014「Host 接口」）。新能力先按 ADR 的判据放进 Companion API，只有离不开主进程的才加进 Host，并同步这份键列表。

只设 `SIGO_TEST_HC` 不设 `SIGO_TEST_DESKTOP=1` 时，该用例打印 `需要可运行 Electron 的图形会话及隔离测试用的 hc。` 并跳过；跳过等于未验证，不是通过。

## 6. 证据

**Tab / Space 切换**：改动预热、画面缓存或整窗交接时，在图形会话中从仓库根目录运行以下定向套件。用例自行启动隔离 core，并在退出时清理。

```sh
pnpm build:test && SIGO_TEST_DESKTOP=1 SIGO_TEST_HC="$(command -v hc)" pnpm test:desktop:switch
```

核对同一 Space 的 Tab 首次切入、侧栏跨 Space 首次切入与从第三个 Space 返回，以及启动未预热、缩放或超预算后的冷恢复。分别记录点击到 `published`、窗口首次出现完整目标画面和 `interactive` 的耗时，附零混帧及真实 PTY 探针结果。共享 CI runner 执行正确性断言，显式关闭交接的逐帧对照留给本地诊断。需要在 CI 环境显式启用耗时门槛时设置 `SIGO_TEST_PERF=1`。

一次性证据放 `.scratch/<任务名>/`（已 gitignore），报告写绝对路径。至少包含：

1. 结论：通过 / 不通过 / 部分通过。
2. 环境：checkout 绝对路径、`git rev-parse HEAD`、未提交改动范围、`hc --version`、`pnpm --filter @sigo/desktop exec electron --version`、图形会话类型（macOS 登录会话 / X11 / Wayland）、core socket 绝对路径、终端地址。
3. 操作与可观察结果：探针 `pid`、`grid`、`keys` 前后值；接管状态；布局和标签变化；关窗后重新打开的结果。
4. 截图：macOS 用 `screencapture -x .scratch/<任务名>/01-terminals.png`；Linux 用当前图形会话的截图工具。需要精确到窗口时，可在临时 spec 里加 `page.screenshot({ path })`，不提交测试改动。
5. 未验证项逐条写缺口和下一步。
6. 清理结果：本轮结束的进程、会话与临时目录，以及有意保留的资源。

## 7. 清理（只限本次运行）

```sh
bash tooling/accept/isolated-core.sh down "$ROOT"   # 只停命令行带本次 $ROOT 的桌面进程和本次 core，删目录
unset HOME HC_SESSION HC_SOCKET XDG_RUNTIME_DIR XDG_CONFIG_HOME \
  XDG_STATE_HOME XDG_DATA_HOME XDG_CACHE_HOME SIGO_STATE_DIR
```

- 关窗后 macOS 的 app 进程可能还在，`down` 会按 `--user-data-dir` 找到并结束它。
- **不要** `pkill Electron`、`pkill Sigo`、`pkill hc` 或按端口批量杀进程；日常桌面和日常 core 不属于本次运行。
- 启动失败时同样执行清理；进程已退出就跳过对应步骤。

## 8. 失败诊断

| 现象                                            | 先查                                                                                                                                                                                       |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| spec 被跳过                                     | 两个变量都要设：`SIGO_TEST_DESKTOP=1` 和绝对路径的 `SIGO_TEST_HC`；再确认图形会话                                                                                                          |
| `_electron.launch` 超时或退出                   | Electron 运行时未下载（见前置条件）；Linux 无 `DISPLAY`/`WAYLAND_DISPLAY`；在 `apps/desktop` 前台跑 `./node_modules/.bin/electron .` 读 stderr                                             |
| 窗口报 `ERR_FAILED ... sigo-local://workbench/` | 确认已 `pnpm build`（`apps/web/dist` 和 `apps/desktop/dist` 都在）；关掉本次 Electron 后重启一次。持续出现时看主进程 stderr                                                                |
| 窗口空白或 404                                  | `@sigo/web/assets` 没构建；重跑 `pnpm build`，不要只跑 desktop 的 `tsdown`                                                                                                                 |
| 终端列表为空                                    | `HC_SOCKET` 不是绝对路径、`HC_SESSION` 与 socket 文件名不匹配、socket 不在 XDG 目录下，或 core 没起；点 `Refresh terminals` 或 `Retry` 重新发现                                            |
| 列表里出现日常 core                             | 临时 `HOME` / `XDG_*` 没传进 Electron；确认启动命令的环境，并检查 `SIGO_STATE_DIR`                                                                                                         |
| 键入后提示「没能取得输入权，请重试。」          | 终端连接已断开或 core 不可达；看主进程 stderr，重开终端再键入                                                                                                                              |
| 桌面试图连中继或报网络错                        | 验收不配 `SIGO_RELAY_ORIGIN`；测试里用不可达地址即可，桌面本机功能不依赖它                                                                                                                 |
| 输入后探针 `keys` 不变                          | 焦点不在终端：先在 `终端画面` 按 Enter；确认窗格没有「没能取得输入权」一类的错误提示                                                                                                       |
| 临时 HOME 下 `pnpm` 卡在下载                    | corepack 在临时 `HOME` 里重新装 pnpm；改用 `apps/desktop/node_modules/.bin/electron`，或把 `COREPACK_HOME` 指向已有缓存                                                                    |
| Host 崩溃后窗格空着或提示「输入没有发出。」     | 主进程按退避自动重启 Host 并给已开窗口补发端口（日志见主进程 stderr「终端 Host 进程退出：<code>」），页面在新端口上重新订阅后先拿整屏快照；连续 5 次没稳定下来会停止重启，重新载入页面再试 |

## 9. 未验证范围

以下不在本 skill 的实测范围，报告里不要写成通过：

- **Windows**：README 只声明 macOS 和 Linux；本 skill 未覆盖。
- **Linux 图形会话**：步骤按通用 X11/Wayland 写，本机实测在 macOS；Linux 的 Electron 启动、截图工具和焦点行为需要另测。
- **打包与分发**：`@sigo/desktop` 只有 tsdown 构建和 `electron .` 启动，没有打包配置；安装包、签名、自动更新未验证（见 SIGO-33）。
- **Windows/Linux 的 app 生命周期**：`window-all-closed` 和重新启动分支与 macOS 的 `activate` 不同，只做代码核对，未实机验证。
- **多 core 布局切换**：`Layout core` 需要两个隔离 core，自动用例只起一个。
- **视觉回归**：用例断言角色和文本，不做像素比对；样式问题需人工看截图。
- **真实 OAuth 与系统深链**：`desktop-companion.spec.ts` 用替身打开浏览器、直接向 App 投递 `open-url`，不注册系统协议处理程序；真实 GitHub/Google 登录和浏览器跳回 `sh.sigo.desktop:` 需要手测（未打包的 `electron .` 在 macOS 上把深链交给通用 Electron.app，可能需要打包后才可靠）。
- **跨网终端查看**：托管 Companion 接入中继后的远程查看与接管走 verify-web skill 和中继 spec，本 skill 只看登录、在线和生命周期。
