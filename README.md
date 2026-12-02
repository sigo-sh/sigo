# Sigo

登录 Sigo 账号后，在浏览器、iOS 和 Android 上打开自己的电脑，查看终端并直接输入。

## 安装

需要 Node.js 26、package.json 指定的 pnpm 和一个可连接的 herdr-core。使用 nvm 时，在仓库根目录运行 `nvm use` 切换到 `.nvmrc` 指定的版本。浏览器验收支持 Chromium。

```sh
pnpm install --frozen-lockfile
pnpm build
```

在运行 core 的电脑或服务器上，把 Companion 的 `sigo` 命令装到 PATH（首次使用 pnpm 全局命令前先运行一次 `pnpm setup`）：

```sh
pnpm --dir apps/companion link --global
sigo help
```

`sigo` 指向仓库里的构建产物，更新仓库后重新运行 `pnpm build` 即可。子命令：`sigo login` 挂到账号，`sigo start` 运行 Companion，`sigo status` 查看账号链接和 Companion 是否在运行，`sigo devices` 管理设备。不带参数只打印用法，不会启动 Companion。

## 启动 Companion

1. 先按下文「把电脑挂到账号」用 `sigo login` 把这台电脑挂到你的 Sigo 账号。
2. 在运行 core 的机器上启动 Companion。它出站连接账号所在服务的中继，不对外监听。core 按「`HC_SOCKET` → 桌面里保存的 core 选择 → 本机扫描」的顺序取，和桌面工作台同一个来源；要指定 socket 时用绝对路径设置 `HC_SOCKET`。

   ```sh
   sigo start
   ```

   启动后输出一行 core 状态，例如「已连上 core（本机扫描）。」。同一状态目录上已有 Companion（桌面 App 或另一个 `sigo start`）在运行时，`sigo start` 说明持有者后以 1 退出。要让它常驻见下文「常驻运行」。

3. 在浏览器或手机上登录同一账号，在「我的电脑」打开这台电脑（见「从浏览器打开」与「手机查看与接管」）。没有邀请码或配对，其他设备都经账号与中继接入；在这台电脑上（或经 `ssh -L` 转发端口）可直接打开本机工作台，不要账号（见下文 `sigo open`）。
4. 点击运行中的终端名称即可进入实时画面。地址栏是 path 路由 `/computers/<环境 id>/terminals/<core id>/<终端地址>`（带 `?service=`），标识电脑、core 实例和终端地址。已授权浏览器刷新同一链接时会重新读取 core 当前画面。打开终端、窗口重新获得焦点时按本页窗格尺寸接管，画面铺满；别的设备接走后不自动抢回，切回本页时再接管（ADR-0016）。滚动不改变电脑上的 PTY 尺寸。
5. 直接在终端里键入、粘贴，或在 **Reply draft** 编辑后发送，第一次输入会自动接管，把 PTY 调整到本浏览器视口再送出这次输入。中文候选确认后可继续编辑，使用 Shift+Enter 可在草稿中换行。
6. 同一 Companion 下的其他浏览器会收到控制权变更：别处输入后，标题栏写「<设备名> 刚输入过」，继续在这里输入即切回本机尺寸。直连 core 的 CLI 仍可输入和调整 PTY。断线时，同一页面保留未发送草稿。使用 **Reconnect viewer** 恢复查看，再输入即重新接管。
7. 使用 **Refresh terminals** 重新读取目录。使用 **退出这台电脑** 结束本页在这台电脑上的访问会话，**重新连接** 凭本浏览器的设备钥恢复。
8. 在 **设备** 页按名称、类型和添加日期识别设备，选择 **撤销** 收回另一设备的访问。该设备的会话和活动终端流会关闭，账号也不能再让它接入；误撤销时在电脑上运行 `sigo devices restore`（见下文）。

在 **Workspace** 选择终端并命名，可创建空间或在当前空间新建标签。用 **Split right** 或 **Split down** 将所选终端加入当前标签。多 core 环境在侧栏按 core 选择空间，地址栏用 `?core=` 与 `?space=` 记下当前选中。每个 core 的布局更新会同步给其他已接入的浏览器。窄屏可以展开一个窗格，字号和滚动位置保存在当前浏览器。关闭窗格后，仍可在 **Terminals** 找回程序。

`SIGO_STATE_DIR` 默认为 `~/.sigo`。如果自定义，`login`、`devices` 和启动时使用同一目录，且目录仅允许当前用户访问。Companion 只在回环地址上监听一个系统分配的端口：提供本机工作台页面（本机主人身份，不要账号），也供中继隧道转入 API；需要固定端口时设置 `SIGO_PORT`。`sigo start` 启动时打印带一次性 token 的本机地址（5 分钟内有效、只能用一次），之后用 `sigo open` 现签新地址并打开浏览器（`--print` 只打印，服务器上配合 `ssh -L` 转发端口）。

单个 Companion 可读取同一环境中的多个本机 core。用 `HC_SOCKET` 指定第一个 socket，额外的绝对路径以 JSON 数组传给 `SIGO_CORE_SOCKETS`，例如 `SIGO_CORE_SOCKETS='["/path/to/second.sock"]'`。只读画面需要支持 framed attach 和尺寸通知的 core，已验证 hc 0.1.21。

### 常驻运行

`sigo start` 在前台运行，收到 SIGTERM 或 SIGINT 时停止并释放状态目录的锁。要让它一直运行，交给系统的服务管理器。下面的命令在装好 `sigo`、完成 `sigo login` 的那个用户下执行，生成文件时把 `sigo` 和 `node` 的绝对路径写进去：服务管理器的 PATH 很短，找不到 nvm、Homebrew 等装的 Node。服务里不设 `HC_SOCKET` 时，core 按「保存的选择 → 本机扫描」取；要固定 core 或自定义 `SIGO_STATE_DIR` 时，在 unit 的 `Environment=` 或 plist 的 `EnvironmentVariables` 里加上。同一状态目录上已有桌面 App 托管的 Companion 时，服务里的 `sigo start` 说明持有者后以 1 退出，服务管理器按间隔重试，日志里能看到原因。

**Linux（systemd user unit）**

```sh
mkdir -p ~/.config/systemd/user
cat > ~/.config/systemd/user/sigo.service <<EOF
[Unit]
Description=Sigo Companion
After=network-online.target

[Service]
ExecStart=$(command -v sigo) start
Environment=PATH=$(dirname "$(command -v node)"):/usr/local/bin:/usr/bin:/bin
Restart=on-failure
RestartSec=10

[Install]
WantedBy=default.target
EOF
systemctl --user daemon-reload
systemctl --user enable --now sigo    # 启用并立即启动
sudo loginctl enable-linger "$USER"   # 没有登录会话时也保持运行（服务器上需要）
journalctl --user -u sigo -f          # 看日志
systemctl --user restart sigo         # 更新 sigo 后重启
systemctl --user disable --now sigo   # 停止并取消开机启动
```

**macOS（launchd LaunchAgent）**

```sh
mkdir -p ~/Library/LaunchAgents ~/Library/Logs
cat > ~/Library/LaunchAgents/sh.sigo.companion.plist <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>sh.sigo.companion</string>
  <key>ProgramArguments</key>
  <array>
    <string>$(command -v sigo)</string>
    <string>start</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>$(dirname "$(command -v node)"):/usr/local/bin:/usr/bin:/bin</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key>
    <false/>
  </dict>
  <key>ThrottleInterval</key>
  <integer>10</integer>
  <key>StandardOutPath</key>
  <string>$HOME/Library/Logs/sigo-companion.log</string>
  <key>StandardErrorPath</key>
  <string>$HOME/Library/Logs/sigo-companion.log</string>
</dict>
</plist>
EOF
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/sh.sigo.companion.plist   # 启用并立即启动，登录后自动运行
tail -f ~/Library/Logs/sigo-companion.log                                         # 看日志
launchctl kickstart -k gui/$(id -u)/sh.sigo.companion                             # 更新 sigo 后重启
launchctl bootout gui/$(id -u)/sh.sigo.companion                                  # 停止；不再自启时删掉 plist
```

`sigo status` 显示「Companion 正在运行：命令行（进程 …）」即服务已起来。LaunchAgent 在用户登录后运行；在有图形界面的 Mac 上，用桌面 App 的开机启动托管 Companion 更省事，两者不要同时用在同一状态目录上。

## 浏览器跨网连接

跨网连接统一走 Sigo 账号和中继（ADR-0002）。同一个 Cloudflare Worker 提供账号服务（better-auth，数据在 D1 `sigo`）和中继。Companion 出站连接中继，用环境私钥签中继下发的挑战证明身份，不需要任何共享密钥；只有已挂到账号的环境能接入，换了密钥的环境会被拒。浏览器通过独立托管的 Sigo Web 工作台登录账号，在「我的电脑」点开在线的电脑即可查看和输入终端。

### 部署

1. 运行 `pnpm build`。将 `apps/web/dist` 部署到你信任的 HTTPS 静态站点。这个站点的来源必须独立于 Worker，且由你控制发布权限。设置响应头 `Referrer-Policy: no-referrer`；如配置 CSP，将 Worker 的 HTTPS 和 WSS 地址加入 `connect-src`。
2. 应用 D1 迁移：`pnpm --filter @sigo/relay-worker db:migrate:remote`（本地 `db:migrate:local`）。
3. 在 GitHub 注册 OAuth App，Authorization callback URL 填 `https://<Worker>/api/auth/callback/github`；在 Google Cloud 建 Web 应用类型的 OAuth 客户端，已授权的重定向 URI 填 `https://<Worker>/api/auth/callback/google`。只配其中一个时，登录页只显示该方式。
4. Worker 变量：`SIGO_WEB_ORIGIN` 设为静态站点的 origin，`SIGO_SERVICE_ORIGIN` 设为 Worker 的 HTTPS origin。Secrets：`BETTER_AUTH_SECRET`（至少 32 字节随机值，可用 `node -p "require('node:crypto').randomBytes(32).toString('base64url')"` 生成；更换会使已有会话和签名钥失效）、`GITHUB_CLIENT_ID`、`GITHUB_CLIENT_SECRET`、`GOOGLE_CLIENT_ID`、`GOOGLE_CLIENT_SECRET`。缺 `BETTER_AUTH_SECRET` 或 origin 时账号路由与浏览器隧道都不可用。在工作区之外创建 secrets 文件，从仓库根目录部署：

   ```sh
   pnpm --filter @sigo/relay-worker exec wrangler deploy \
     --var SIGO_WEB_ORIGIN:https://workbench.example.com \
     --var SIGO_SERVICE_ORIGIN:https://relay.example.com \
     --secrets-file /absolute/path/to/relay-secrets.env
   ```

### 自建服务

同一个 Worker 也可以一键部署到你自己的 Cloudflare 账号：用 `self-host` 分支上的一体包（「Deploy to Cloudflare」按钮，或 `pnpm --filter @sigo/relay-worker pack:self-host <目录>` 本地生成后用命令行部署），步骤和 OAuth App 注册见 [apps/relay/self-host/README.md](apps/relay/self-host/README.md)。Web 和手机登录页底部可以「使用自建服务器」：填服务地址（可省略 `https://`），客户端先读 `/.well-known/sigo` 校验，通过才切换，填错时说明原因并留在原服务。设计、idToken 结论和 Docker 评估见 [docs/self-host.md](docs/self-host.md)。

构建 Web 时可用 `VITE_SIGO_OFFICIAL_SERVICE=<官方服务 origin>` 指定官方服务，登录页显示「服务器 · 官方」并提供「切回官方」；不设时同一份产物照样经 `?service=` 对接任意服务。

### 把电脑挂到账号

没有图形界面的服务器用设备码把环境挂到账号：

```sh
SIGO_SERVICE_ORIGIN=https://<Worker> sigo login
```

终端显示短码和确认地址（`https://<Web 站点>/device?service=…&user_code=…`），在手机或浏览器上登录同一账号、核对短码后点「确认登录」。Companion 用环境身份密钥登记 EnvironmentLink，随后退出这次的账号会话，环境本机只记下挂在哪个服务的哪个账号上。每个账号默认最多挂 3 台电脑（Worker 变量 `SIGO_ENVIRONMENT_QUOTA` 可改），手机和浏览器不占名额；满额时 CLI 和确认页都会提示。之后按上文「启动 Companion」运行 `sigo start`（要常驻见「常驻运行」），它会自动连到登录时的服务（也可用 `SIGO_RELAY_ORIGIN` 显式指定）。

### 从浏览器打开

1. 打开 `https://<Web 站点>/?service=https://<Worker>`，用 GitHub 或 Google 登录，看到「我的电脑」（路由 `/`）：打开一台电脑进入 `/computers/<环境 id>`，设置是叠在工作台上的弹窗，地址带 `?settings=<分区>`（外观、账号与设备）。每台电脑显示在线状态、Companion 到中继的延迟，离线时显示上次在线时间。
2. 在线的电脑点「打开 →」。新浏览器第一次打开时，中继为本浏览器的设备公钥代签一次性 BootstrapGrant（60 秒、只对这台电脑和这把设备钥有效）；浏览器与 Companion 经中继完成端到端握手，在加密通道里出示 grant 和持钥证明，环境兑换后信任这台浏览器并建立访问会话。之后再打开时浏览器凭自己的设备钥直接连接，不再申请 grant。
3. 中继重启后 Companion 自动重连，页面用 **Reconnect viewer** 恢复查看。**退出这台电脑** 只结束本浏览器在这台电脑上的访问会话，**重新连接** 凭设备钥恢复。
4. 任一受信浏览器都能在 **设备** 页撤销其他设备。撤销后该浏览器的会话立即关闭，账号也不能再为它代签，页面显示「无法打开这台电脑」。

### 新设备已连接与设备列表

新设备经账号第一次接入时，Companion 在本机输出「新设备已连接」，已受信的浏览器在工作台顶部看到「<设备名> 刚通过你的账号连上这台电脑」，可选 **是我** 或 **不是我，撤销**。**设备** 页列出能访问这台电脑的设备：名称、类型、添加方式、添加日期和最近活跃时间。设备名由设备自报（浏览器按 User-Agent 写成「Chrome · macOS」），只用来辨认，不参与信任判断。

环境本机用 CLI 做同样的事（设备用列表里的前 8 位以上标识指定）：

```sh
sigo devices                    # 列出设备，未确认的标「新设备，待确认」
sigo devices confirm <设备>     # 是我
sigo devices revoke <设备>      # 撤销：会话立即断开、推送登记删除
sigo devices restore <设备>     # 解除撤销或拒绝：设备可以再经账号接入
```

撤销在同一事务里删除该设备的全部访问会话，正在打开的终端流一秒内断开；账号之后也不能再为它代签 grant。`devices` 列表末尾列出撤销或拒绝过的设备；`restore` 只删撤销记录，设备下次经账号打开这台电脑时重新接入，开着「新设备需批准」时仍要核对码。

### 新设备需批准与核对码

在 **设备** 页底部打开「新设备需批准」，或在环境本机运行 `devices approval on`。开启后，登录同一账号的新设备打开这台电脑时进入「等待 <电脑名> 批准」页，显示 `XXXX-XXXX` 核对码；同一个码出现在 Companion 的本机输出、`devices` 列表和受信浏览器顶部的「<设备名> 请求访问」横幅里。码一致才批准：

```sh
sigo devices approval on|off     # 开关只能在本机或受信设备上改
sigo devices approve <设备>       # 批准：同一事务建立受信设备与访问会话，新设备自动打开
sigo devices deny <设备>          # 拒绝：新设备显示「已拒绝」，账号也不能再为它代签
```

核对码由环境公钥、设备公钥、本次 grant 挑战和设备随机数派生（设备在取挑战前先交随机数的承诺，看到挑战后换钥或换随机数都会被拒），10 分钟内有效；过期后等待页自动重新请求，换一个新码。云端代签的 grant 在批准前拿不到访问会话，也改不了开关。

默认模式下环境信任它所链接的服务：服务被攻破时，攻击者能签发 grant，也能给浏览器换环境公钥做中间人（ADR-0002「后果」）。开启「新设备需批准」后，这两种情况都要过核对码这一关。中继可见环境 ID、在线状态、流量大小和时序，看不到终端内容，也拿不到访问会话。浏览器按服务与电脑分别保管设备密钥。

### 账号与删除

「我的电脑」底部可以删除账号（会话须在一天内登录，否则先退出重新登录）：服务解除账号下全部电脑的链接，删除会话和登录身份，此后不再为任何设备代签。电脑上运行 `sigo status`（Companion 启动时也会检查一次）会显示「账号已解除」；环境上已信任的设备不受影响，是否撤销由你决定。

`https://<Worker>/.well-known/sigo` 返回服务版本、可用登录方式、JWKS 地址和允许登录的 Web origin；Companion 用其中的 JWKS 验证 grant。Web 把账号会话 token 存在本站点的 `localStorage`，退出登录即删除并让服务端会话失效。

## 桌面本机工作台

在运行 herdr-core 的 macOS 或 Linux 桌面上，构建后启动 Electron。

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm --filter @sigo/desktop start
```

首次准备 Electron 时需要下载运行时。启动后，桌面从系统运行目录和 herdr-core 的本机状态目录发现 core，即使云端离线也能使用。本机有多个 core 时，在「已连上本机 herdr-core」旁点 **更改** 选一个；连不上 core 时点 **换一个 socket** 改选。选择保存在状态目录里，工作台、桌面托管的 Companion 和命令行 Companion 都按它取 core，重启后仍然保留。保存的 core 不在时显示「连不上本机 core」，不会悄悄换到别的 core。用绝对路径设置 `HC_SOCKET` 时它优先于保存的选择，此时桌面不提供改选。新启动的 core 可用 **Refresh terminals** 或 **立即重连** 重新发现。

桌面和浏览器使用同一份 core 布局。选择终端后可新建标签、向右或向下分屏，使用 Tab 和 Enter 操作工作台。直接在终端里输入即接管，PTY 按当前窗口尺寸重排。桌面在终端输出区按 Enter 进入输入，按 Shift+Escape 返回输出。Web 需要先点「校准退出键」，在对话框试按并确认系统、浏览器和辅助技术没有触发其他动作，再保存。未校准时仍可访问输出和窗格菜单。校准保存在当前浏览器站点和操作系统的偏好中，刷新和退出账号后仍保留。若组合有冲突，可在对话框里试按另一个组合。桌面窗口、本机浏览器和手机都是 Companion 客户端，接管由它统一裁决。直连 core 的 CLI 仍可发送输入或调整 PTY 尺寸。

关闭窗格、关闭窗口和退出 Sigo 都会断开相应的查看连接。程序继续由 core 运行，重新打开 Sigo 后可从终端列表找回。在 core 中使用 `hc kill <终端地址>` 可结束程序。

桌面在后台托管一个 Companion（Electron utility process），它和工作台发现同一组本机 core，状态目录同样取 `SIGO_STATE_DIR`（默认 `~/.sigo`），本机监听端口由系统分配。设置 `SIGO_SERVICE_ORIGIN` 后，工作台显示「使用 GitHub 继续」等登录按钮：在系统浏览器里登录后经 `sh.sigo.desktop:` 深链回到桌面，桌面用环境密钥把这台电脑挂到账号，Companion 随即接入中继，Web「我的电脑」里显示在线。工作台窗口也经这个 Companion 访问本机 core（主进程以本机主人身份经 loopback 转发），不登录或断网时照样可用；Companion 意外退出时画面短暂断开，桌面重启它后页面自动重连。关闭所有窗口后 Sigo 和 Companion 继续运行：所有平台都有托盘图标（macOS 在菜单栏），第一行显示 Companion 状态，可从这里打开窗口或退出，macOS 另可从 Dock 找回窗口。退出 Sigo 时 Companion 一起停止；在线时无论从托盘、应用菜单、Dock 还是 Cmd+Q 退出都会先确认，系统关机或注销时不确认。同一状态目录上不能再运行 `sigo start`：后起的 Companion 会说明持有者并退出。反过来，`sigo start` 已在运行时打开桌面，桌面直接连这个 Companion，托盘和设置写「Companion 由命令行运行」，退出桌面不停它；命令行的 Companion 停下后桌面接手托管，页面自动重连。

桌面主进程不持有任何环境状态，只负责窗口、标题栏、菜单快捷键、托盘、开机自启、深链、系统通知、托管 Companion 和桌面的账号会话；终端、Inbox、设备管理、core 选择这些都由 Companion 提供，桌面窗口和本机浏览器拿到的是同一份（[ADR-0014](./docs/adr/0014-one-environment-service-per-computer.md)）。

### 打包 macOS DMG

**Desktop package** 只在向 GitHub 推送新的 `desktop-vX.Y.Z` tag 时运行。tag 必须指向已经进入默认分支、且包含该工作流的提交。以下命令以默认分支 `main` 和版本 `0.1.0` 为例。

```sh
git fetch origin
git tag -a desktop-v0.1.0 origin/main -m "Sigo Desktop 0.1.0"
git push origin desktop-v0.1.0
```

工作流从 tag 读取版本号，在 Apple Silicon 和 Intel runner 上分别编译原生终端 Host，从 DMG 启动工作台并核对 Host 握手。完成后从该次运行的 **Artifacts** 下载对应架构的 DMG 和 `SHA256SUMS`，可用 `shasum -a 256 -c SHA256SUMS` 核对下载结果。

默认生成用于测试的临时签名包。需要面向用户分发时，用仓库 ruleset 将 `desktop-v*` tag 的创建、更新和删除权限限制给发布者。在 GitHub 创建 `desktop-signing` 环境，将部署规则设为仅允许 `desktop-v*` tag，配置以下环境 secrets，再将仓库 Actions 变量 `SIGO_DESKTOP_SIGNED` 设为 `true`。随后推送新的桌面 tag，工作流会公证 App 和 DMG，并核验票据及 App 的 Gatekeeper 判定。

| Secret                 | 内容                                                     |
| ---------------------- | -------------------------------------------------------- |
| `MAC_CSC_LINK`         | 含私钥的 Developer ID Application `.p12`，以 Base64 编码 |
| `MAC_CSC_KEY_PASSWORD` | `.p12` 密码                                              |
| `APPLE_API_KEY_BASE64` | App Store Connect 团队 API 私钥 `.p8`，以 Base64 编码    |
| `APPLE_API_KEY_ID`     | App Store Connect Key ID                                 |
| `APPLE_API_ISSUER`     | App Store Connect Issuer ID                              |

本机装齐 Zig 0.16、Rust 和 `wasm32-unknown-unknown` 目标后，可以构建和验收本机架构的预览包。桌面 bundle ID 为 `sh.sigo.desktop`，与登录回调 scheme 对齐。

```sh
pnpm install --frozen-lockfile
pnpm exec turbo run build --filter=@sigo/desktop...
pnpm --filter @sigo/desktop package:mac 0.1.0
# Apple Silicon 用 arm64，Intel 用 x64。
bash apps/desktop/scripts/verify-dmg.sh .scratch/desktop-package/Sigo-0.1.0-mac-arm64.dmg
```

上游工作流和取舍见 [macOS DMG 打包调研](./docs/research/desktop-packaging.md)。

### 终端 Host（原生模块）

桌面在独立的 utility process（`Sigo Terminal Host`）里加载终端 Host。Rust 模块经 napi-rs 链接原生 libghostty-vt。`packages/terminal-host/ghostty.json` 锁定和 herdr-core 相同的 Ghostty 提交及 Sigo 的只读搜索扩展。页面每次加载时经 preload 取得一条 MessagePort，随后从端口收到 Host v2 握手与搜索能力，再用同一端口传输终端数据。构建和握手约定见 [ADR-0017](./docs/adr/0017-terminal-host-owns-terminal-state.md)。

`pnpm build` 按本机工具链选一条路：

- **装了 Zig 0.16 和 Rust（cargo）**：下载并校验锁定的 Ghostty 源码（缓存在 `~/.cache/sigo/ghostty/`，`XDG_CACHE_HOME` 优先）。构建会先核对搜索扩展的 SHA-256，再把它应用到本检出的源码副本，最后编出 `packages/terminal-host/dist/native/<平台>-<架构>/terminal-host.node`。macOS 用 `brew install zig@0.16`（keg-only，构建脚本会在 Homebrew 目录里找到它）或设 `ZIG=<zig 路径>`。Rust 用 rustup 装 stable，带 rustfmt 与 clippy。
- **没装 Zig（干净环境）**：照常执行上面的 `pnpm install --frozen-lockfile`、`pnpm build`、`pnpm --filter @sigo/desktop start` 即可启动桌面。构建会按 `packages/terminal-host/prebuilds.json` 从 GitHub Release 下载本平台预编译包（mac arm64/x64、Linux x64、Windows x64），校验 sha256 后放进被忽略的 `packages/terminal-host/prebuilds/`。本平台还没有发布或离线时，构建提示「终端 Host 不可用，桌面照常运行」，桌面能正常启动，控制台报不可用的原因，终端走现有链路。装了 Zig 也想用预编译包时设 `SIGO_TERMINAL_HOST_PREBUILT=1`；预编译包放在镜像或本地目录时用 `SIGO_TERMINAL_HOST_PREBUILD_BASE=<地址或目录>`（目录结构 `<release>/terminal-host-<平台>-<架构>.node`）。
- 运行时也可用 `SIGO_TERMINAL_HOST_NATIVE=<.node 路径>` 指定模块，优先于以上两者。

`pnpm check` 包含终端 Host 的 Rust 质量门（`pnpm rust:check`、`cargo fmt --check`、Clippy 拒绝警告和 `cargo test`）。缺少 Zig 时只跑 fmt，CI 要求工具链齐全。发布预编译包时，在 `Terminal Host prebuilds` 工作流填 release，再把它打印的搜索扩展身份和各平台 SHA-256 写进 `prebuilds.json`。构建校验 Ghostty 提交、扩展身份和产物摘要。所有 addon 来源在加载时按本版本的锁定值校验已声明的搜索扩展。缺少扩展的旧本地或指定 v2 模块继续提供普通终端功能，搜索栏会标明暂不支持。

在有图形会话的环境中，可用真实 core 跑桌面端到端验收。测试会创建并停止隔离的 core。

### 本地终端引擎（wasm 版 libghostty-vt）

`packages/terminal-vt` 把同一个锁定的 Ghostty 提交、同一个搜索补丁和 Sigo 的 wasm 扩展（`zig/sigo_vt.zig`：按行打包导出格子、事件缓冲、历史与搜索）编成 `wasm32-freestanding`、ReleaseSmall 的 `dist/ghostty-vt.wasm`，在解析 worker 池里跑（[ADR-0028](./docs/adr/0028-local-terminal-presentation.md)）。二进制不入库，`wasm.json` 记录构建输入的摘要和产物 SHA-256：

- **装了 Zig 0.16**：`pnpm build` 从源码编，并核对产物 SHA-256 与 `wasm.json` 一致。本地不一致只告警，CI 直接失败；同一输入在 macOS 与 Linux 上编出的字节相同。改了 `sigo_vt.zig`、补丁或锁定提交后运行 `pnpm --filter @sigo/terminal-vt exec node scripts/build.ts --update` 改写 `wasm.json`。
- **没装 Zig**：按 `wasm.json` 从 GitHub Release（`<release>/ghostty-vt.wasm`）下载并校验 SHA-256，缓存进被忽略的 `packages/terminal-vt/prebuilds/`。`SIGO_TERMINAL_VT_PREBUILT=1` 强制用预编译，`SIGO_TERMINAL_VT_PREBUILD_BASE=<地址或目录>` 换发布处。发布在 `Terminal VT wasm` 工作流里填 release。

引擎单测在 Node 里加载同一份 wasm。设了 `SIGO_TEST_HC` 时，`core-parity` 用例把同一段字节灌进隔离 core，以 `hc read --lines` 的文字为期望值现场对照。没设时，只与 `test/fixtures` 里记录的 core 读数对照；`SIGO_VT_FIXTURE_UPDATE=1` 可重录这份读数。

```sh
SIGO_TEST_DESKTOP=1 SIGO_TEST_HC="$(command -v hc)" pnpm test
```

`desktop-companion.spec.ts` 只需 `SIGO_TEST_DESKTOP=1`：本地 Worker 扮演账号服务、GitHub 由夹具替身，验证登录后 Web「我的电脑」在线、关窗后仍在线、退出后离线。

## 手机查看与输入

iOS 构建需要 Xcode 和 CocoaPods。Android 构建需要 JDK 17、Android SDK 36、NDK 和 CMake，支持 arm64-v8a 和 x86_64。开发构建使用 Expo CLI 生成原生工程，并下载校验和固定的 Ghostty 库。

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm --filter @sigo/mobile ios --device
pnpm --filter @sigo/mobile android --device
```

构建时用 `EXPO_PUBLIC_SIGO_SERVICE_ORIGIN` 指定服务地址。App 登录同一账号后在「我的电脑」打开电脑：首次打开时中继为本机设备钥代签一次性 grant，之后凭设备钥直接连接。冷启动恢复上次打开的终端。

终端打开后即可查看；打开、聚焦、滚动、旋转和软键盘开合都不改变电脑上的 PTY 尺寸，尺寸不同时按本机可视区域缩放或留边。可横向或纵向平移当前画面。选择「滚动终端历史」后，纵向手势滚动 Ghostty 的历史。长按可选择文字，也可用「读取屏幕文字」打开供 VoiceOver 或 TalkBack 朗读的可选文本。

底部始终是回复框。用系统输入法编辑草稿，键盘回车可确认候选或换行，点「发送回复」才会把草稿和末尾回车一起发给终端；第一次发送会自动接管，并先把 PTY 调整到本机可见区域。iPad 上终端视图也可直接收硬件键盘，第一次按键同样隐式接管。旋转和软键盘开合后，持有输入权的设备会重新测量并发尺寸；输入范围限于同一 Companion，直连 core 的 CLI 仍可操作。

解锁或重连后，App 恢复同一终端的最新画面。当前页面保留未发送草稿；别的设备刚输入过时，顶部提示「<设备名> 刚输入过 · 按对方尺寸」，草稿仍在输入框里，再发送即切回本机尺寸。如果提交时掉线，先看终端画面确认是否送达，再决定是否重新发送。

真机验收时，在 iOS、Android 和浏览器打开隔离 core 中的同一探针。检查多屏中文宽字符、滚动、选区和复制。让两端交替输入，检查接管回执到达前的按键按序送达、PTY 尺寸跟随最后输入的设备、标题栏提示刚输入过的设备。打开中文输入法，确认候选和换行后检查探针没有多收输入，点「发送回复」后核对字节。保持输入权并旋转手机，核对软键盘和发送按钮可用、PTY 尺寸随可见区域变化。锁屏后在另一端输入并更新画面，再解锁，核对探针 PID、最新画面、别处输入提示和输入记录。

## 手机待处理事项与加密推送

打开电脑上的终端后，从终端页面打开「待处理事项」。列表读取该环境中由 core 报告为 `blocked` 的当前请求。点击条目或系统通知时，App 会再次向环境核实。旧请求分别显示已处理、被替代或原终端失效。有效请求先进入终端画面，发送回复即隐式接管。core 缺少请求身份时，列表显示提示并提供终端入口。当前 core 没有可核验请求身份并防止重复执行的结构化提交接口，因此所有请求通过终端回复。

启用后台通知需在 Expo 项目中为 Sigo 应用标识配置 APNs 和 FCM。Android 构建还需要设置 `expo.android.googleServicesFile`。将项目 ID 写入 Expo 的 `extra.eas.projectId`，或在打包时设置 `EXPO_PUBLIC_EAS_PROJECT_ID`。挂在账号上的 Companion 经服务的推送网关发提醒：网关只保存推送 token 和转发记录，Expo 项目启用了推送访问令牌时在 Worker 上设置 secret `EXPO_ACCESS_TOKEN`。服务没有网关或 Companion 没挂账号时直连 Expo；设置 `SIGO_EXPO_ACCESS_TOKEN`（或 `SIGO_EXPO_PUSH_ORIGIN`）的 Companion 也只直连 Expo。安装原生构建后，在手机的待处理页面选择「登记加密提醒」并允许通知。提醒登记在某台电脑上；点开提醒时 App 经中继连回这台电脑核实请求。[Expo 推送配置](https://docs.expo.dev/push-notifications/push-notifications-setup/)

Companion 读事件驱动的 Agent 投影推送三档提醒：等你处理用 time-sensitive，出错用 active，已完成用 passive。等你处理按请求身份去重，出错和已完成按「设备 × 终端 × turn × 状态」去重；有受信设备正在前台查看该终端时不推送。同一终端的提醒归到一个 thread，角标等于这台电脑上未读的等你处理数。Expo 只收到占位文案、路由所需的 token、随机登记标识和 AES-256-GCM 密文（不超过 3 KB，超了先截掉末尾几行）。iOS 的 Notification Service Extension（`apps/mobile/plugins/with-notification-service.js` 加入）在显示前解密，换成标题、问题原文和终端末尾几行，锁屏是否显示正文由系统「显示预览」决定；Android 只收 data 消息，App 在显示前解密。解不开时显示「无法解密这条提醒」。Expo 票据表示服务已受理，投递回执表示 APNs 或 FCM 已受理。用户点开后记录已读，core 状态变化决定请求是否已处理。发送结果未知时保留去重记录，当前请求仍可从待处理列表打开。撤销设备授权会一并删除其推送登记和投递记录。

等你处理的提醒带通知动作：1、2、⏎、回复…、标记已读、1 小时后提醒。按键和回复要求解锁才执行（iOS 的 `authenticationRequired`；Android 12 及以上由 `patches/expo-notifications@58.1.9.patch` 调用 `setAuthenticationRequired(true)`，Android 12 以下改为打开 App 在快速回复页确认）；执行时 App 在后台走与快速回复同一个 `inbox/reply` 核对，请求过期或结果未知时换成一条本地通知，点开进快速回复页看过期说明。已读和稍后提醒不需要解锁，锁着时发不出去就先记下，回到前台补发。请求在别处处理（或被新请求替代、终端结束）后，Companion 用同一个替换键（iOS `collapseId`，Android 由 App 作通知 tag）再发一条密封的「已在别处处理」，答复过或点开过它的设备不再收到；App 打开时还会把通知中心里 Inbox 已经没有的请求清掉。

## 开发

日常开发只用浏览器：

```sh
pnpm install --frozen-lockfile
pnpm dev
```

`pnpm dev` 默认连日常 core（herdr-core 的 `default` 会话，真实终端数据；没在跑时报错，不替你拉起），在本 worktree 起 Companion 和 Vite 开发服务器，打印实例名、页面地址和所连 core，并以本机主人身份打开浏览器。开发入口直接跑工作区源码，不需要先 `pnpm build`：改 `apps/web` 热更新，终端连接不断；改 Companion、contexts 或 packages 后 Companion 自动重启，页面自动重连回原终端。开发页面的标题和状态栏写着实例名（worktree 目录名）。布局和 Space 会写进日常 core：分支代码可能写坏日常布局，只想试看或 agent 自行开实例时用 `--dev-core`。

| 命令                       | 作用                                                           |
| -------------------------- | -------------------------------------------------------------- |
| `pnpm dev`                 | 默认连日常 core（真实数据）；不起也不停它                      |
| `pnpm dev --dev-core`      | 连共享开发 core（`~/.sigo-dev`，没在跑就先起它）；退出时不停它 |
| `pnpm dev --isolated`      | 本实例起一次性隔离 core（与验收同一种隔离），退出时停掉并删除  |
| `pnpm dev --core <socket>` | 连指定 core，例如其他会话或新版本 core；退出时不停它           |
| `pnpm dev --no-open`       | 不自动打开浏览器                                               |
| `pnpm dev:desktop`         | 同上再开桌面窗口（热更新，连同一个 Companion），不开浏览器     |
| `pnpm dev:open`            | 打开当前 worktree 的开发实例；`--print` 只打印带 token 的地址  |
| `pnpm dev:api <path>`      | 以本机主人身份 POST 开发实例的 `/api/*`，例如 `/api/layout`    |
| `pnpm dev:core status`     | 共享开发 core 是否在运行，以及正在运行的实例                   |
| `pnpm dev:core stop`       | 停止共享开发 core                                              |

多个 worktree 可以同时 `pnpm dev`：Vite 端口从 5173 往上自动挑空闲的，状态目录在各自 worktree 的 `.scratch/dev/state`，Access、Inbox 标记和本机凭据互不影响；所有实例连同一个 core 时看到同一份终端和 Spaces。Ctrl+C 只清理本实例。测新版 core 用 `--isolated` 或 `--core`。改标题栏、菜单快捷键、托盘这类原生壳能力，或要在桌面窗口里看 Web 改动时用 `pnpm dev:desktop`：桌面窗口的页面来自本实例的 Vite，`/api` 连本实例的 Companion，与浏览器同时打开时由同一个 Companion 裁决接管；改桌面主进程要重新跑一次。细节见 `verify-desktop` skill。实例 A 里输入抢走输入权时，实例 B 只看到尺寸变化、写不出是谁，与直连 core 的 CLI 输入是同一条产品边界。

## 验证

```sh
pnpm exec playwright install chromium
pnpm check        # 日常快档：不含 Playwright
pnpm check:full   # 本地复现整轮时才跑：快档 + 全量 Playwright，按代码树记录
SIGO_TEST_HC="$(command -v hc)" pnpm test
python3 docs/prototypes/dual-viewer/replay.py
```

`pnpm check` 是日常快档，依次跑格式检查、lint、类型检查和 `pnpm test:unit`：核对 tokens 生成物、构建各包、检查 D1 迁移漂移，再用 `vitest run` 跑全部单元测试（web、mobile、relay、tooling 四个 project）。它不跑 Playwright，开发中改哪块就单独跑相关的 `playwright test <spec>`。全量 Web e2e 由 CI 的 `e2e` job 跑；本地只有需要复现整轮时才手动跑 `pnpm check:full`（快档 + 全量 Playwright，所有 worktree 共用一把锁排队，结果按代码树记录）。格式由 oxfmt 统一（含 import 排序与 Tailwind/NativeWind class 排序），格式检查失败时运行 `pnpm format` 一键修正。首次全量格式化的提交登记在 `.git-blame-ignore-revs`，本地可用 `git config blame.ignoreRevsFile .git-blame-ignore-revs` 让 `git blame` 跳过它。lint 由 oxlint 完成（类型感知，任何 warning 都失败），规则与关闭原因见 `.oxlintrc.json`；禁用注释必须写 `-- 原因`。

`pnpm check:full` 与 `pnpm test` 默认使用本地 Unix socket 协议夹具；CI 跑快档 `pnpm check`、Web 全量 e2e、desktop project 和 Gallery 回归。设置 `SIGO_TEST_HC` 后，浏览器验收会启动和停止真实的隔离 core。只读验收同时运行两个含 `t7` 的 core，并读取探针 PID、PTY 尺寸和按键。双浏览器接管验收读取同一探针实际收到的字节和尺寸，并用真实 hc attach 验证直连边界。复跑双 viewer 原型和真实 CLI 验收需要 Python 3。加密推送验收使用真实隔离 core 和本地 Expo 替身，覆盖回执、重复打开、重启和过期反馈。

- [产品规格](./docs/specs/SPEC.md)和[交付切片](./docs/specs/TICKETS.md)
- [术语](./GLOSSARY.md)和[领域模型](./docs/domain-model.md)
- [独立工程与首次配对决策](./docs/adr/0001-independent-workspace-and-web-pairing.md)和[终端体验决策](./docs/adr/0004-terminal-experience.md)
