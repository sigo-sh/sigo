# 移动端账号与扩展场景

按本次验收项选读；服务启动与 agent-device 主循环见 [verify-mobile](../SKILL.md)。以下信号和 CLI 操作只用于本轮隔离环境。

- 在 App 点「GitHub」→ 系统浏览器自动回到 App（替身用户 Ada Lovelace）→「我的电脑」出现在线的电脑 → 点开列出终端 → 点探针终端，后续按主 skill 的定向验收场景验证。
- 自建服务切换（SIGO-48）：`EXPO_PUBLIC_SIGO_SERVICE_ORIGIN` 是「官方」服务；欢迎页底部「使用自建服务器」/「更换服务器」填 `http://127.0.0.1:8788` 即切到替身服务（选择存 SecureStore `sigo.service`）。验切换时可把官方设成连不上的地址（如 `https://official.sigo.invalid`），首页显示「连不上这个地址」并保留切换入口。Metro 和壳的归属及端口处理见 [iOS 参考](ios.md)；涉及原生改动必须使用本检出的构建。
- 首次打开某台电脑走代签 grant，之后凭设备钥直接连接；电脑上 `sigo devices` 能看到这台手机（名称为机型）。
- Inbox 标签为账号下每台在线电脑各订阅一条 Inbox 流并合并，左上角「全部电脑 ⌄」按电脑筛选；终端页右上「Inbox」盖在终端上打开同一页。「登记加密提醒」为在线的电脑逐台登记；点开提醒时 App 按登记时的服务与电脑连回去核实。
- 多电脑 Inbox（SIGO-75）：再起第二个隔离 core（同一 `ROOT` 下另一个 `HC_SOCKET`/`HC_SESSION`），设 `MOBILE_SITE_SECOND_COMPUTER=<名字>`、`MOBILE_SITE_SECOND_CORE=<第二个 socket>`、`MOBILE_SITE_SECOND_STATE=<mkdir -m 700 的目录>` 后启动站点，日志多一行 `SECOND started`。`kill -USR1 <站点 pid>` 停掉 / 重启第二台的 Companion，用来验离线标记与恢复。
- 真实 GitHub/Google 登录、真机都需要可信 HTTPS 服务地址和 OAuth 凭据，没有时标「未验证」。
- 空状态与手机确认短码：`MOBILE_SITE_COMPUTER=none` 只起服务不挂电脑，App 登录后是「还没有电脑」。再用同一组隔离变量跑
  `SIGO_SERVICE_ORIGIN=<服务> node apps/companion/dist/main.js login`，在 App「输入电脑上的短码」里输入终端显示的码并确认，
  CLI 打印「这台电脑已挂到账号 …」；之后后台启动 Companion，电脑自动出现在列表里。
- 新设备需批准：手机首次打开前在电脑上 `node apps/companion/dist/main.js devices approval on`。App 停在「等待 … 批准」，
  核对码必须等于 `devices` 列出的码（手机自算，不取环境回的码）；`devices approve <id>` 后 App 自动列出终端。受信手机上，
  另一台新设备的请求以「X 请求访问」卡片出现在电脑的终端列表上方，可直接批准或拒绝。
- 扫码添加手机（SIGO-51）：`mobile-account-site.ts` 挂好电脑后打印 `ADD_PHONE sigo://add?…`（与桌面「添加手机」二维码同款内容，
  5 分钟有效、只能用一次），`kill -USR2 <站点 pid>` 再签一张。模拟器没有相机，用 `xcrun simctl openurl <UDID> "<链接>"` 代替系统相机扫码
  （iOS 弹「Open in Sigo?」时用 agent-device 的当前快照定位并确认），App 打开「扫码登录」确认页，点「登录并连接」后直接进入那台电脑；
  `devices` 列出「扫码添加」。开着「新设备需批准」也不出核对码。App 内相机扫码（expo-camera）只能真机验证。

深链 `sigo://remote?service=<服务>&remote=<电脑 id>&environment=…&core=…&terminal=…` 直接打开某台电脑的终端（只接受当前服务）；冷启动恢复上次的终端也用它。直连环境地址和旧的 `sigo://observe?link=` 不再打开。
