# iPhone＋Web testnet 公开主页与关注：验收记录

对应 [SIGLA-1734](https://linear.app/forsigner/issue/SIGLA-1734)，父规格为 [SIGLA-1719](https://linear.app/forsigner/issue/SIGLA-1719)。更新日期：2026-10-30（Asia/Shanghai）。10 月 29 日的验收快照保留如下，后续账户设置入口修复见文末；历史记录保留在 SIGLA-1734 的既有评论中。

**本轮结论：325 项定向单元／集成测试与 9 条 Web 旅程通过，两处验收中发现的问题已修复并发布 testnet；完整 iPhone＋Web 交付仍待验。** 大佬已明确本轮没有可用真 iPhone，也没有签名包或构建权限。SIGLA-1731 的实际扫码联调与 SIGLA-1734 的跨端真机项目不能据此关票。

## 代码、发布与设备

下面的版本号是本轮受验发布快照；后续纯文档提交不改变受验运行时代码。

| 项目 | 本轮核实结果 |
| --- | --- |
| 集成基线 | `develop` 的 `a6f2638813c859151f0d33041b0791da595ae456`，已含 SIGLA-1729／1730／1731／1732／1733 及扫码前置；此前代码分叉、未集成和 Web 功能未实现的描述已失效 |
| 本轮修复提交 | `2e4c409360eb6560500602edb85958e98dc37c12`；推送范围 `a6f263881..2e4c40936`，Cloudflare Workers Builds 的 Web／API 检查成功 |
| Web | [testnet.sigla.pro](https://testnet.sigla.pro)，Worker `sigla-testnet`，100% 版本 `e6df9b65-25cc-46fb-aabf-10c19c82af74`，2026-10-29 19:45:09 +08:00 发布 |
| API | [api.testnet.sigla.pro](https://api.testnet.sigla.pro)，Worker `sigla-api-testnet`，100% 版本 `a1ea8068-eb90-4fe8-98f8-d0337ace7835`，2026-10-29 19:44:12 +08:00 发布 |
| 浏览器 | ego-browser 的独立任务空间；Chrome 156，1716×882，Web `en-US`，访客身份 |
| 真 iPhone／签名构建 | iPhone 15 Pro 被发现但 unavailable；本机 0 个有效签名身份，EAS 未登录；大佬确认本轮无可用真机、安装包或构建权限。没有可报验的构建号／安装来源 |
| 本轮模拟器尝试 | iPhone 17 Pro／iOS 26.5，UDID `CBC1E04C-5EBB-4F3D-A87D-8F9CBDAD7BF5`，Metro 8081。旧 dev-client 为 `1.0.0(1)`，缺 ExpoCamera 与新版原生视图，不能算当前代码通过 |
| 模拟器重建 | 清缓存后识别出旧壳问题，已按项目流程重做 CNG；Pod 安装需要补齐锁定的 Rust 1.99.1。官方源实测约 16 KB/s，本轮已终止该下载／构建并保留下载缓存，尚未完成 Pods／Xcode，也未生成新模拟器产物 |
| 工作区 | 原有 4 份用户规格／规划文档内容哈希保持不变。本轮运行时相关修复仅涉及下面两处脚本；没有 mainnet 发布 |

## 本轮修复与线上证据

1. `apps/web/scripts/cf-postbuild.mjs` 重复输出两条相同 AASA 头规则，线上得到 `application/json, application/json`。删除重复输出后，构建产物只有一条规则，testnet 实际响应为 HTTP 200、单一 `application/json`、无重定向。两条 `/pair/*`、`/users/*` 路径都保留。重复规则被逗号合并的行为见 [Cloudflare Static Assets headers](https://developers.cloudflare.com/workers/static-assets/headers/)。
2. `scripts/dev-slot.mjs` 在 pnpm 10 下多转发一个 `--`，导致 `ios-sim.sh -- --clear` 直接退出。修正后实际运行得到 `ios-sim.sh --clear`，成功重启 Metro、安装旧壳并显示后续原生模块缺失，完成了该参数路径的验证。

[Apple CDN](https://app-site-association.cdn-apple.com/a/v1/testnet.sigla.pro) 已读到 appID `724DYNL74A.pro.sigla.mobile` 及上述两类路径。CDN 可读与正确响应头不能代替签名 entitlement、安装状态和真 iPhone 的 HTTPS 冷／热态证据。

真实 testnet 已确认的访客路径：稳定 ID 主页、账户菜单查找入口、非法输入提示、大小写／@／首尾空格归一查找、用键盘进入正确结果、关注入口显示实际扫码二维码、Escape 取消后保留目标、关注／粉丝空列表与返回主页。公开 API 返回仅 `userId`、`username`、`displayName`、`avatarId`、`followerCount`、`followingCount` 六个字段，未含钱包地址或会话凭据。

受验公开用户为 `9cdd18eb-f71a-4a44-bd8e-246ec0c3a1ea`（`qa1025t2158`）。本轮未使用该用户执行写入、改名或制造远端多页数据；两类线上列表均为空。后续浏览有工具元素失效与连接超时，页面正确显示连接失败与 Retry 入口；恢复成功、鼠标点选和持续稳定性没有补成通过结论。

## 本轮回归与检查

| 实际执行 | 结果与边界 |
| --- | --- |
| `pnpm --filter @sigla/users test` | 24 文件／240 条通过；领域、会话、公开查询、关系与分享契约 |
| Server `vitest run src/routes/users/users.integration.test.ts` | 1 文件／14 条通过；真实 workerd／D1，属于本地集成，不是远端数据库 |
| Mobile `vitest run src/screens/account/public-profile src/platform/deeplink` | 4 文件／51 条通过；真实 users adapter／QueryClient 的页面编排与链接处理，不代表设备交互 |
| Web users／deviceSessionStore／usePairingLogin 定向回归 | 3 文件／12 条通过 |
| Web `vitest run scripts/cf-postbuild.test.mjs` | 1 文件／8 条通过；合计上述 325 条，不重复计数 |
| `playwright.public-users.config.ts`，`public-users.spec.ts`＋`profile-users.spec.ts` | 9／9 通过；真实路由／provider 接线，外部服务与手机使用确定性 fixture／phoneStandIn，不能当实际手机会话 |
| Web testnet build＋`cf:postbuild` | 通过；生成一条 AASA JSON 规则及 staging noindex 产物 |
| ESLint／Prettier／diff 检查 | 两处改动 0 个 lint error；12 条既有 console warning。格式与 diff 检查通过 |
| React Doctor | 自动选基线的首次命令退为全仓扫描并报存量问题；明确本轮起点 `--scope changed --base a6f2638813c859151f0d33041b0791da595ae456` 重跑成功，0 个 React 文件／0 新问题，不表示全仓体检通过 |
| pre-push | 68 个 TypeScript 项目零错误、架构 14／14、其余提交闸通过；受影响测试任务 35／35 成功，35 个均命中 Turbo 缓存，不计为本轮另跑一遍测试 |
| GitHub Actions | 6 项工作流均标红，各自启动注释均为账户付款／额度限制；类型检查 job 的 steps 为空。不能称 GitHub CI 通过；Cloudflare 构建与本地检查单独列示 |

GitHub 连接工具的 combined status 不包含这些 check-run 注释，本轮用 `gh` 只读补查。具体例子：[类型检查 job](https://github.com/berthlab/berth/actions/runs/40867517861/job/123425929824)。本轮没有改 CI 计费、额度或检查配置。

## 父 Spec 的 14 项对照

“自动化通过”与“真实设备通过”分别记录；以下缺口仍保留，不能用 fixture、模拟器或自定义 scheme 补作真机证据。

| # | 父 Spec 验收标准 | 已有证据 | 尚缺证据 |
| --- | --- | --- | --- |
| 1 | 两端既有账户入口进入我的主页和精确查找 | Web 线上账户菜单；9 条 Web 旅程；Mobile 页面测试及 SIGLA-1730 既有模拟器记录 | 当前签名包的真 iPhone 账户入口与 Web 实际登录 |
| 2 | 访客主页／刷新／两类列表且无私有字段 | 本轮线上主页、空列表、公开六字段 API；D1 与 Web 旅程 | 当前 iPhone 包的访客浏览；线上非空列表的联合路径 |
| 3 | 资料回退、用户名、统计、本人编辑与未命名状态 | Mobile 51 条与 Web 本人管理旅程；D1 字段权限回归；1731 已实现 | 真实扫码会话下的 Web 本人管理与真机操作 |
| 4 | 精确查找、错误分档及旧响应隔离 | 本轮线上归一查找、非法输入及键盘进入；两壳自动化覆盖错误／竞态 | 签名真机包与后续鼠标点选实测补证 |
| 5 | 登录／设名保留目标，取消／观察账户／失效不假关注 | 线上二维码生成与 Escape 取消保留目标；Web／Mobile 自动化与1730既有记录 | 原生 App 实际批准扫码、Web 设名回流与两端联合验证 |
| 6 | 关注／取关、自关注拒绝、幂等及双向独立 | D1 公共接口、users／Mobile 与 Web 旅程通过；既有模拟器关注记录 | 当前实际 iPhone／Web 同一用户的写入路径 |
| 7 | 写结果、计数、列表收敛，失败可重试／核实 | 本轮自动化覆盖成功／失败／未知结果；既有1730计数0→1→0 | 一端写入后另一端重进、前台恢复或主动刷新收敛 |
| 8 | 分页与方向／用户隔离、空态／末尾／局部失败 | D1 同时间 keyset 分页；两壳回归与 Web 分页旅程；线上空列表 | 真实 testnet 非空／多页数据的双端连续浏览 |
| 9 | 退出、切钱包、A→B→A、旧成功／401 不污染 | users 会话与 Mobile 竞态回归；Web 会话隔离旅程 | 实际扫码身份与真机切换操作 |
| 10 | 同一 HTTPS 链接的 App 承接和 Web 兜底 | URL／路由回归；Web 稳定链接；AASA 源站及 Apple CDN 已读到两类路径 | 签名 entitlement、真机安装后冷／热态、无效目标、环境隔离及选择 Web／未安装路径 |
| 11 | 改名后身份、关系与旧链接不变 | D1 冷却／旧名保留／稳定 ID 与关系回归；Web 改名后链接旅程 | 本轮没有远端改名与真机旧链接复访，未跳过实际冷却 |
| 12 | iPhone＋Web 真实 testnet 联合验证 | 基础实现与各测试接缝已有覆盖 | 本项完整设备证据尚无；依赖可用真机、签名包和实际扫码会话 |
| 13 | 键盘／屏幕阅读器、现有语言主题与响应式 | 本轮线上键盘取消、查找结果进入；既有窄屏／中文截图及 Mobile AX 语义 | VoiceOver 完整朗读／操作及当前包的设备验证；AX 树不等于通过 |
| 14 | 类型／lint／React Doctor／架构／测试具体结果与偏差 | 本轮325＋9、构建、提交闸与固定基线记录；CI和设备限制已分列 | GitHub Actions受账户限制；未将本地检查或旧设备记录写成当前真机通过 |

## 证据与收口条件

本轮独立证据目录：`.scratch/sigla-1734/run-20261029-n9xya19u/`。包括运行基线及受保护文件哈希、各测试日志、build／push 记录、Cloudflare 版本 JSON、浏览器环境、公开 API／AASA／Apple CDN、GitHub 检查及原生构建日志；截图为 `remote-public-profile.png`、`remote-following-empty.png`、`remote-exact-search.png`。此前设备证据仍见 SIGLA-1730／1732／1733，旧 phoneStandIn 联调见 SIGLA-1731，不改写为本轮真机结果。

1. 提供含上述集成代码的签名 iOS testnet 包，记录构建号、来源 commit、API 环境、entitlement 和安装来源。
2. 使用可用真 iPhone 与至少两个独立用户，完成实际扫码批准、Web 登录／设名回流、本人编辑、双端关注与取关、计数及分页收敛；结束后核实并清理测试关系。
3. 从其他应用点击 HTTPS 链接，补真机冷／热态、未安装／选择 Web、无效目标与环境隔离，并完成 VoiceOver 操作。安装后检查见[公开主页链接说明](./public-profile-links.md)。
4. 解除 GitHub Actions 账户限制后补 CI；10 月 29 日遗留的本地模拟器工具链／构建缺口已在 10 月 30 日完成，见文末补录。
5. 证据齐备后再逐项勾 AC 并 Done。本轮保留 SIGLA-1731 的最后一项实际扫码联调 AC，以及 SIGLA-1734 尚未执行的项目；父票与同事扫码票保持原有状态和归属。

## 2026-10-30：账户设置入口修复

复核发现，`d41f5c78e` 的 Account 顶栏调整移除了“我的主页”和“查找用户”，设置中的既有 Profile 只进入本人资料管理，没有替代上述入口。此前 SIGLA-1730 的入口记录来自调整前，不能据此认定集成版本入口完整；“只剩真机测试”的判断据此更正。

本次在 `develop` 的 `64a8f7bebdab36106f47c4407f5bd2cdf45cab5d` 工作区补齐“设置 → Account → 我的主页／查找用户”，分别复用 `/users/me` 和 `/users`。沿用 iOS testnet 能力门；访客也能进入查找和公开主页，钱包、备份与私人资料设置仍由既有账户权限约束。两个入口使用既有 SettingsRow，并标注按钮语义。

- 新增 4 条跨页面回归：设置查找后进入他人主页，关注／取关时按钮及粉丝计数收敛；本人主页按当前身份跳转；无钱包访客可浏览且关注转现有登录；未开放功能的构建不显示新入口。测试复用真实 users HTTP adapter、会话 controller 和 QueryClient，路由及原生视图在测试边界替换，不是设备或远端 API 实测。
- 连同既有公开用户、关注身份隔离、资料入口和 Account 顶栏回归，共 7 文件／66 条通过；全仓类型检查 68 个项目零错误，改动文件 ESLint 零错误，React Doctor 扫描 2 个生产文件／0 问题，架构审计 14／14 通过，格式与 diff 检查通过。
- 复用现有 17 种语言的 My Profile／Find User 翻译，完成抽取并仅保留本次设置文件的来源引用更新。完整抽取还会重排行号引用的存量漂移，未夹带该类无关改动；没有变更消息 ID 或译文。
- 模拟器已完成锁定 Rust 工具链、Pod 安装及本检出原生壳重建（`BUILD SUCCEEDED`），Debug 壳为 `pro.sigla.mobile`／`1.0.0(1)`。在 iPhone 17 Pro／iOS 26.5、UDID `CBC1E04C-5EBB-4F3D-A87D-8F9CBDAD7BF5`、Metro 8081 上实际验证两条设置入口。进入设置时使用 `sigla://preferences`，原因是 dev-client 浮动齿轮遮挡了 Account 顶栏齿轮；没有将该次顶栏点击计为通过。
- 真实 testnet API 路径已跑通：设置 → Find User → 查找 `qa1025t2158` → View Profile → Follow（按钮变 Unfollow，粉丝 0→1）→ Unfollow（按钮变 Follow，粉丝 1→0）。测试账号为既有 `qa1730a`；回到设置点 My Profile，实际进入 `@qa1730a`／`QA SIGLA-1730` 的本人公开主页，显示既有编辑入口及 0 Following。测试关系已恢复，无本轮残留关注。
- 首次交互登录曾停在系统口令验证，本轮没有输入口令；重启后取消了额外的签名确认。上述写入使用已有测试账号会话，不作为重新登录、真 iPhone 或 Web 扫码批准成功的证据。真 iPhone、签名包与完整跨端验收条件仍如前述。

原生证据为 `native-settings.png`、`native-find-user.png`、`native-followed.png`、`native-unfollowed.png`、`native-my-profile.png` 及同目录 AX 文本；构建记录为 `pod-install-rustup-path.log`、`ios-build-start.log`、`ios-start-persistent.log`。构建期间识别并解决了本机 Homebrew cargo 抢先于 rustup 的 PATH 问题；初次 Metro 随启动命令退出，重启后在专用交互终端维持会话。没有修改工具链配置或登录校验。

本次证据目录为 `.scratch/sigla-1734/settings-20261030/`。本节记录随账户设置入口修复一并提交；本轮没有交付真机签名包，不据此将 SIGLA-1734 标为 Done。原有四份用户规格／规划文档未纳入本次提交。

验后已关闭本轮 `sigla-1734-settings` 驱动会话、释放 dev-slot、停止自建 Metro 与交互终端，并将本轮模拟器恢复为 Shutdown；其他 `default` 会话及其 iPhone 17 保持运行。

提交时同步了远端 `develop` 的 `d7814c5f4663c93e01ff666b509fdfe03aecb040`。设置页保留远端新增的 Devices 入口、SettingsRow 备份提示点及 `px-gutter` 规范，同时保留两条公开用户入口和访客权限边界。语言目录保留远端全部消息及译文，只重算本次设置页的来源引用；导航测试隔离了新增设备管理的独立原生存储与请求。设置组和设置整屏的既有测试同步补齐 iOS testnet 能力边界，并更新访客保留公开入口的预期；合并后扩大到 9 文件／79 条回归通过，70 个项目类型检查、改动 ESLint 及 React Doctor（3 文件／0 问题）通过。上文模拟器证据仍对应原始受验基线与改动，没有将它改写为同步后重新构建的设备证据。
