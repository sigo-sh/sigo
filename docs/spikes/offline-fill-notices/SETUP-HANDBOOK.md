# Sigla 成交通知配置手册：Apple 交接与真机验收

更新：2026-10-15 · SIGLA-721 / SIGLA-722

**代码 push 之后，还需要配置推送凭据、部署通知后端、重建并安装 App，才能验证手机实际收到通知。** 本手册先走 iPhone + TestFlight + 交易 testnet；Android 的补充项在末尾。

Apple 管理同伴完成第 1–3 节并回填交接单；开发负责人完成第 4–7 节。账号已有的就复用，本轮无需购买 Quicknode。Expo 发送通知本身免费；Apple 会员、构建及 Cloudflare 运行成本另计。[Expo 费用说明](https://docs.expo.dev/push-notifications/faq/#cost-of-the-push-notification-service)

当前状态：代码已提交，本轮尚未完成远端部署和真机投递验收。最近一次本机检查发现 Expo 未登录、Cloudflare 授权过期；实际操作前重新检查。本手册中的命令、开关和配置片段是操作说明，**不表示已经执行或启用**。

## 1. 项目资料与分工

以下标识取自仓库的 `apps/mobile/app.json`、`apps/mobile/eas.json` 和 `apps/server/wrangler.jsonc`；Apple 后台必须再核对一次。若不一致，先由两位负责人确认归属，不要新建一个相似的 App 来代替。

| 项目 | 本次使用值 |
| --- | --- |
| App 名称 | Sigla Mobile |
| iOS Bundle ID | `pro.sigla.mobile` |
| Apple Team ID | `724DYNL74A` |
| App Store Connect App ID | `6785927648` |
| Expo 项目 | `@forsigner/sigla-mobile` |
| EAS Project ID | `a0fb8126-086c-40e6-8a0a-0fc7bb055ada` |
| TestFlight 构建 profile | `production-testnet` |
| 上传 profile | `production`，仅用于上传鉴权，不决定交易网络 |
| 交易网络 | `testnet` |
| API Worker / 地址 | `sigla-api-testnet` / `https://api.testnet.sigla.pro` |

| 负责人 | 需要完成 |
| --- | --- |
| Apple 管理同伴 | 确认会员和 Team、开启 App 推送能力、提供或绑定 APNs Key、协助更新签名描述文件和测试者名单 |
| 开发负责人 | Expo 凭据绑定和发送认证、Cloudflare 资源与部署、测试包重建、日志与结果记录 |
| iPhone 测试者 | 安装指定 build、允许通知、使用测试钱包操作、观察前台/后台/关闭 App 后的接收与点击 |

不要混用三类凭据：

| 名称 | 用途 | 存放位置 |
| --- | --- | --- |
| **APNs Key**，通常为 `AuthKey_<KEY_ID>.p8` | Expo 向 Apple 发送推送 | EAS 的 iOS 推送凭据 |
| **App Store Connect API Key**，本仓为 `asc-api-key.p8` | 上传构建、访问 App Store Connect | 既有发布凭据配置；不是推送密钥 |
| **Expo Access Token** | 我们的后端向 Expo 发送通知时鉴权 | 测试 Worker 的 `EXPO_ACCESS_TOKEN` secret；不放 App |

两种 Apple Key 都可能是 `.p8` 文件，**扩展名相同不代表能互换**。不要覆盖现有 `asc-api-key.p8`。

## 2. Apple 管理同伴的操作

### 2.1 确认账号和权限

登录 [Apple Developer](https://developer.apple.com/account/)，切换到 Team `724DYNL74A`。确认 Apple Developer Program 会员有效。以下能力和 Key 操作由 **Account Holder 或 Admin** 执行；能进入 TestFlight 页面不等于有这些权限。[Apple 权限要求](https://developer.apple.com/help/account/keys/create-a-private-key/)

开发负责人不需要你的 Apple 密码或验证码。你可以自己完成后台操作，通过第 3 节交接；需要 EAS 同步签名资料时，再由有权限的人在自己的终端登录。

### 2.2 为现有 App 开启推送能力

1. 进入 [Certificates, Identifiers & Profiles](https://developer.apple.com/account/resources/identifiers/list)，打开 Identifiers。
2. 找到 **Bundle ID 为 `pro.sigla.mobile`** 的 App ID，核对 Team 后进入详情。
3. 在能力列表中启用 **Push Notifications**，保存；已开启就保持原样。
4. 回到该 App ID 再确认已开启，记录操作结果。

本项目采用 APNs token Key 方案，不需要另外生成 `.cer` 推送证书。页面里的证书配置入口不等于必须再走证书流程。[Apple token 认证说明](https://developer.apple.com/help/account/capabilities/communicate-with-apns-using-authentication-tokens/)

**变更 App ID 能力后，需要重新生成使用它的 provisioning profile（签名描述文件）。** 不要只勾选后台开关就继续使用旧 profile。由开发负责人通过 EAS 更新，或由同伴手动更新后交接；详情见 2.4。[Apple 能力与 profile 规则](https://developer.apple.com/help/account/identifiers/enable-app-capabilities/)

### 2.3 准备 APNs 推送 Key

先和开发负责人核对 EAS 是否已经为这个 App 绑定有效 APNs Key。**已有可用 Key 就复用，不为测试撤销旧 Key**；同一 Key 可能服务其他 App，撤销会中断它们的推送。[Expo 凭据说明](https://docs.expo.dev/app-signing/app-credentials/)

确实需要新建时：

1. 在 Apple Developer 的 Certificates, Identifiers & Profiles → **Keys** 中新增 Key，名称可用 `Sigla APNs Production`。
2. 启用 **Apple Push Notification service (APNs)**，进入它的配置页。
3. 记录环境与范围。本轮只验 TestFlight，需可用于 **Production** 的 Key；新建采用 Team Scoped 路线，与开发负责人确认后再创建。它的权限覆盖整个 Team，不只 Sigla。
4. 确认创建，记下 **Key ID**，下载 `.p8` 文件并放到团队密钥库。Apple 只提供一次下载机会，丢失后不能从 Apple 重新下载。

以上入口与一次下载限制见 [Apple 创建 Key 指南](https://developer.apple.com/help/account/keys/create-a-private-key/)。Key ID、Team ID、所选环境与 `.p8` 必须来自同一条 Key 记录。

Apple 现在支持环境专用 Key 和 Topic Specific Key。旧的双环境 Key 仍受支持；**不要假定新建 Key 自动同时覆盖 Sandbox 和 Production**。若同伴希望使用仅限 `pro.sigla.mobile` 的 Topic Specific Key，应先与开发负责人核实当前 Expo 路径并做单条投递验证；本项目尚未验证该组合。[Apple Key 范围与环境说明](https://developer.apple.com/documentation/usernotifications/establishing-a-token-based-connection-to-apns)

#### 特别注意：交易 testnet 与 Apple Sandbox 是两件事

| 项目 | 本轮 TestFlight 测试值 |
| --- | --- |
| Sigla 交易网络 | `testnet` |
| 测试 API | `api.testnet.sigla.pro` |
| Apple 推送环境 | **Production** |

APNs 环境由签名后 App 的 `aps-environment` entitlement 决定。TestFlight 使用 Production；开发签名通常使用 Development/Sandbox。不要因为这次测的是交易 testnet 就只准备 Sandbox Key。换用开发包时，开发负责人必须重新核对最终签名环境与 Key 覆盖范围。[Apple entitlement 说明](https://developer.apple.com/documentation/bundleresources/entitlements/aps-environment)

### 2.4 更新 profile，安排 TestFlight 测试者

- 签名描述文件应对应 `pro.sigla.mobile`、正确 Team、有效签名证书，并包含推送 entitlement。已有有效分发证书可继续使用，没必要因加推送就撤销它。
- 若由 EAS 托管：同伴配合有权限的交互登录，由开发负责人更新这个 App 的 profile。若手动管理：同伴重新生成目标 profile，并经安全渠道交接 `.mobileprovision`，开发负责人导入 EAS。
- 本轮 TestFlight 需要 App Store Connect 分发 profile。**不需要为了 TestFlight 登记 iPhone UDID**；测试者需加入相应测试组。查看 [Sigla TestFlight](https://appstoreconnect.apple.com/apps/6785927648/testflight/ios)，由同伴安排受限的测试组和指定 build。[Expo TestFlight 指南](https://docs.expo.dev/submit/ios/)
- 如改走 ad hoc 内部分发，则必须先登记设备 UDID，并生成包含该设备的新 profile；不能把 TestFlight 的安装步骤照搬过去。[Expo 内部分发说明](https://docs.expo.dev/build/internal-distribution/)

## 3. 交给开发负责人的清单

同伴可复制以下模板回填。只填状态、标识和密钥库位置，不贴私钥正文。

```text
Apple 推送配置交接

负责人 / 日期：
Apple Developer 会员：有效 / 需处理
Team ID：724DYNL74A（已在后台核对：是 / 否）
Bundle ID：pro.sigla.mobile（已核对：是 / 否）
Push Notifications 能力：已开启 / 未开启

APNs Key：复用 / 新建
APNs Key ID：
Key 环境：Production / Sandbox / 旧双环境
Key 范围：Team Scoped / Topic Specific（若后者，列出 topic）
Key 状态：未撤销 / 待核实
.p8 交接方式：已绑定 EAS / 团队密钥库位置
其他 App 是否使用同一 Key：是 / 否 / 待核实

签名 profile：EAS 待更新 / 已手动更新并安全交接
TestFlight 测试组及测试者：
待配合的操作：
```

推荐由同伴直接绑定到正确的 EAS App，或用团队密码管理器的受限共享条目交接文件。需要落本地时，可放 `apps/mobile/credentials/apns/`（此目录已被 `credentials/` 规则忽略），开发负责人先用 `git check-ignore` 确认；不通过聊天正文、Git 或 issue 附件传私钥。无需交接 Apple 登录密码。

**同伴这部分的完成标准**：Team / Bundle ID 确认、推送能力已开启、APNs Key 可供 EAS 使用、profile 更新责任明确、测试者已安排。此时还不能称为“推送测试通过”。

## 4. 开发负责人：连接 Expo

所有命令从标注的工作目录执行，使用仓库要求的 Node 24 与 pnpm。

在 `apps/mobile`：

```sh
pnpm exec eas login
pnpm exec eas whoami
pnpm exec eas project:info
pnpm exec eas credentials --platform ios
```

确认项目为 `@forsigner/sigla-mobile`，Project ID 与第 1 节一致。凭据菜单选择 `production-testnet` 对应的 App，在推送凭据项中选择已有 Key，或上传同伴提供的 Key；上传项需要 `.p8` 路径、**APNs Key ID**、**Apple Team ID**。菜单措辞随 EAS CLI 版本变化，以“推送 Key”这一类为准，不进入上架 API Key 项。

已有文件时选择自行提供 Key；不要顺手让 CLI 再创建或撤销其他 Key。上传成功后复核绑定的 Bundle ID、Team ID 与 Key ID。EAS 中“存在 Key”只证明已绑定，实际有效性要靠投递验证。[Expo 凭据管理](https://docs.expo.dev/app-signing/app-credentials/)

在 [Expo 项目](https://expo.dev/accounts/forsigner/projects/sigla-mobile) 的设置中开启 **Enhanced push security**，由具有该项目访问权限的账号创建 Expo Access Token。它是我们选择的发送鉴权方式，并非 Apple Key。将值安全交给测试 Worker 的 secret 配置，不加入 `EXPO_PUBLIC_*` 或 App bundle。[Expo 发送安全设置](https://docs.expo.dev/push-notifications/sending-notifications/#additional-security)

若该 Expo 项目已有其他推送发送者，开启此安全设置前需同步为它们配置 token，否则那些请求会变成未授权。

## 5. 开发负责人：准备测试后端

操作目标只限 **`sigla-api-testnet`**。具体绑定片段、迁移和回滚约定以 [ROLLOUT.md](./ROLLOUT.md) 为准；部署前按仓库 [server 部署手册](../../../.agents/skills/deploy-cloudflare-server/SKILL.md) 检查目标分支、提交与部署工作树，不从含无关改动的目录直接发布。

在 `apps/server` 恢复登录：

```sh
pnpm exec wrangler login
pnpm exec wrangler whoami
```

确认使用现有测试 Worker 所属账户，然后依次完成：

1. 检查 D1 `sigla-notifications-testnet` 与同名 Queue 是否已经存在，缺失才创建；不要重复创建或覆盖旧数据。
2. 将实际 D1 UUID、DO、Queue、migration 与 cron 绑定加入 `wrangler.jsonc` 的 testnet 顶层，初次保持 `NOTIFICATIONS_ENABLED=false`，不修改 `env.mainnet`。
3. 对远端 D1 执行迁移，部署包含新绑定的 Worker；本地模拟数据库的 UUID 不能用于部署。
4. 在终端交互输入 `EXPO_ACCESS_TOKEN`，不把值写进命令行参数或版本库。
5. 后端及 iOS 凭据就绪后，将测试 Worker 的 `NOTIFICATIONS_ENABLED` 改为 `true` 并部署；确认 `NOTIFICATIONS_NETWORK=testnet`、`NOTIFICATIONS_ORIGIN=https://api.testnet.sigla.pro`。

对应操作命令如下；创建命令仅在资源缺失时执行，部署时机按上面的顺序安排：

```sh
pnpm exec wrangler d1 create sigla-notifications-testnet
pnpm exec wrangler queues create sigla-notifications-testnet

# 先按 ROLLOUT 写好真实绑定，才执行迁移与部署。
pnpm exec wrangler d1 migrations apply sigla-notifications-testnet --remote --config wrangler.jsonc
pnpm exec wrangler deploy --config wrangler.jsonc --env ""
pnpm exec wrangler secret put EXPO_ACCESS_TOKEN --config wrangler.jsonc --env ""
```

部署后验证 `/api/ping` 返回 200，以及 `/api/notifications/capabilities` 返回 `enabled: true`、`network: "testnet"`、`maxWallets: 5`。后者只表示服务端配置齐备，**不会验证 APNs Key 真正可投递**。

若本地也要运行维护任务，先执行：

```sh
pnpm exec wrangler d1 migrations apply sigla-notifications-local --local --config wrangler.local.jsonc
```

已复现：本地数据库绑定存在但未建表时，即使通知开关关闭，维护清理任务也会报 `no such table`；普通 API 仍可响应。执行本地迁移即可补齐表结构。

## 6. 开发负责人：重建 iOS 测试包

**现有开发包只更新 JavaScript 不够**，这次新增了 `expo-notifications` 原生模块和 plugin，必须重新构建原生 App。[Expo 推送配置与构建步骤](https://docs.expo.dev/push-notifications/push-notifications-setup/)

在 `apps/mobile/eas.json` 中，仅给本轮 `production-testnet` 构建 profile 补齐以下公开变量，保留其原有继承关系：

```json
{
  "production-testnet": {
    "extends": "production",
    "env": {
      "EXPO_PUBLIC_HL_NETWORK": "testnet",
      "EXPO_PUBLIC_FILL_NOTIFICATIONS_IOS": "true",
      "EXPO_PUBLIC_FILL_NOTIFICATIONS_ANDROID": "false"
    }
  }
}
```

这是待执行示例，本手册未修改 `eas.json`。不要把通知开关写到所有 profile 共享的环境里。该 profile 当前继承 EAS 的 `production` 环境，开发负责人还须核对 Privy、Reown 等既有公开变量是否完整；它的名称不决定 HL 网络，最终网络必须为 `testnet`。

在 `apps/mobile` 检查解析结果：

```sh
pnpm exec eas config --profile production-testnet --platform ios --non-interactive
```

本仓 TestFlight 构建和上传沿用 [ship-testflight 操作手册](../../../.agents/skills/ship-testflight/SKILL.md)，网络参数明确为 **testnet**：构建用 `production-testnet`，上传用 `production`。本地构建需完整注入所需公开环境变量并清 Metro 缓存；若已有生成的 `ios/` 工程，先同步 plugin / pods。`requireCommit:true` 要求干净工作树，先处理本次变更并保留他人的工作，不绕过检查。

构建负责人在上传前检查最终签名 App：

- Bundle ID 和 Team 正确，profile 有效。
- `aps-environment` 存在；TestFlight 包应为 `production`，所选 APNs Key 覆盖它。
- 交易网络为 testnet，API 为测试地址，iOS 通知开关开启。

可以对解包后的 `.app` 运行 `codesign -d --entitlements :- <App绝对路径>` 检查签名 entitlement；必要时用 `security cms -D -i <App绝对路径>/embedded.mobileprovision` 对照 profile。只在本地查看，不把整份 profile 或设备清单发到公开日志。

上传后记录 **Git SHA、build 号、测试网络**，请同伴在 TestFlight 测试说明标注 `HL testnet / 成交通知测试`，仅分发给本轮测试组。两个网络当前共用同一 Bundle ID，安装测试包会替换该设备上的同一 App；用指定测试 build 和测试钱包操作。

## 7. 真机验收：把“配置成功”和“收到通知”分开记录

### 7.1 先证明基础推送通道

1. 测试者安装指定 build，打开 App，完成实时钱包登录，在偏好设置中开启成交通知并允许系统通知。
2. 用测试钱包完成通知绑定签名，保持 App 前台，等待设备验证完成。当前实现会发送验证推送，前台 handler 将其隐藏；**看不到系统横幅不代表失败**，应检查绑定是否激活。
3. 若卡在验证阶段，先核对 Expo 发送结果和 APNs 凭据。需要独立诊断时，开发负责人可在本地调试中临时取得该测试安装的 ExpoPushToken，通过 [Expo 测试工具](https://expo.dev/notifications) 发送一条无敏感内容的测试通知，并填写发送鉴权 token。当前 UI 不提供 token 导出入口，不要为此提交日志泄露 token。
4. 做可见性检查时将 App 放后台或锁屏。开发负责人检查 Expo ticket / receipt，测试者同时确认手机实际显示；前台系统横幅按本项目设计被隐藏。

Expo receipt 成功表示 APNs 已接收，不保证手机一定显示；设备观察必须单独记录。[Expo 投递说明](https://docs.expo.dev/push-notifications/faq/#delivery-guarantees)

### 7.2 再测实际成交链路

使用已激活通知的测试钱包产生测试网成交；按当前实现预留约 30 秒聚合窗口，再观察网络投递。以下每项记录设备 / iOS 版本、build、时间、结果和服务端原因码，不记录私钥、签名或完整 token。

| 场景 | 期望 |
| --- | --- |
| App 前台 | 应用内 toast；无系统重复横幅、声音或震动 |
| App 后台 / 锁屏 | 收到静音成交通知；核对系统通知设置和专注模式 |
| 从多任务界面关闭 App 后再成交 | 单独实测是否收到，不能用后台结果替代 |
| 点击有效通知 | 打开正确测试网络和对应市场，重新读取当前业务数据 |
| 关闭成交通知后产生新成交 | 不再生成该安装的新通知；已提交到系统的在途通知另记 |
| 断网退出账户后恢复联网 | 本机保留撤订任务并重试，旧绑定不能继续被当作当前账户 |
| 取消通知权限 / 钱包签名 | 有明确失败反馈，不显示成已成功开启 |
| 外部钱包、内嵌钱包 | 两种登录与签名路径分别验证 |

以上是首轮清单；双设备、重装、token 轮换、过期点击、恢复与成交类型覆盖等完整发布要求见 [ROLLOUT.md](./ROLLOUT.md)。全部证据记录后再决定扩大使用范围，不能以“配置完成”代替 SIGLA-722 的真机验收。

## 8. 常见问题与停用

| 现象 | 优先检查 |
| --- | --- |
| 成交通知开关不可用 | App 是否为 testnet、iOS 构建开关是否为 true、API capabilities 是否开启 |
| `No valid aps-environment` | 最终签名 App / profile 是否含推送权限，是否仍在使用旧包 |
| `InvalidCredentials` / APNs 认证失败 | 是否误用了 ASC Key、Key ID / Team 是否配对、Key 是否撤销、是否覆盖当前 APNs 环境 |
| `UNAUTHORIZED` | Worker 的 Expo token 是否有效且能访问项目，是否已启用安全认证却漏传 token |
| `DeviceNotRegistered` | 当前设备 token / 绑定是否失效，重新打开 App 并按流程注册；不持续重发旧 token |
| 前台不出系统横幅 | 本项目有意隐藏；看验证状态或应用内 toast，后台再测系统显示 |
| receipt 成功但手机没显示 | 通知权限、专注模式、摘要投递、设备网络、前台 handler；receipt 不能单独证明显示 |
| 构建成功但装不上 | 包的分发方式；ad hoc 检查设备 UDID 是否进入 profile，TestFlight 检查组与 build |
| 只在本地维护任务报表不存在 | 执行第 5 节本地 D1 migration，不能拿清空数据替代迁移 |

Expo 错误码解释见 [发送与错误处理文档](https://docs.expo.dev/push-notifications/sending-notifications/)。当前服务端部分错误只归为失败状态；必要时由开发负责人做一次受控单条测试读取原始错误，不能据一个通用失败状态猜测 Key 已失效。

停用测试时，先关闭测试 Worker 的 `NOTIFICATIONS_ENABLED`，再关闭后续测试包的客户端开关。保留数据库、撤订接口和清理任务；不要撤销可能被其他 App 共用的 APNs Key 来代替停用本功能。回滚细节见 [ROLLOUT.md](./ROLLOUT.md)。

## 9. Android 另补什么

iPhone 验收不依赖 Firebase。后续测 Android 时，由相应负责人准备 Firebase 项目、`pro.sigla.mobile` 的 Android App 注册、FCM v1 服务账号凭据和 Google services 配置文件，绑定到同一 EAS 项目的 Android 推送凭据，再重建 Android 包并单独验收。[Expo FCM v1 指南](https://docs.expo.dev/push-notifications/fcm-credentials/)

Android 开关在通过该平台验收前保持关闭。本文未执行 Apple / Expo / Cloudflare 后台修改，也未发测试通知；会员、现有 Key 和套餐状态仍需在操作时核实。
