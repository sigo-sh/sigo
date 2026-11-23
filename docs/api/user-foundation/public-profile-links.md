# 公开主页 HTTPS 链接（SIGLA-1733）

首版链接固定为 `https://testnet.sigla.pro/users/<userId>`。`userId` 是服务端稳定身份，改用户名不改链接。链接不带钱包、用户会话、API origin 或配对载荷；公开 GET 不要求登录。Web 补默认语言后进入现有公开主页，刷新保持同一目标；iOS 通过 Expo Router 的 `+native-intent` 接入同一主页，冷启动和运行中事件共用入口。mainnet 构建只显示环境不可用，不切网或申请用户会话。

## 域名与构建

- AASA 源：`apps/web/public/.well-known/apple-app-site-association`。App ID 为 `724DYNL74A.pro.sigla.mobile`，来自当前 EAS Apple Team 与 bundle ID。
- Web 构建复制该静态文件；`cf:postbuild` 为其设置 `Content-Type: application/json`，现有 Worker 直接交还 ASSETS。发布后必须从 `https://testnet.sigla.pro/.well-known/apple-app-site-association` 得到无重定向的 JSON。
- `apps/mobile/app.json` 声明 `applinks:testnet.sigla.pro`。已有本地 `ios/` 时先执行 `pnpm --filter mobile exec expo prebuild --platform ios --no-install`，在 `apps/mobile/ios` 执行 `pod install` 后重编译；只刷新 JS 或重编已有 native 工程不会生成新 entitlement。EAS 使用 `production-testnet` profile 出 testnet 包，签名描述文件需包含 Associated Domains。
- AASA 在同一文件分别声明 `/users/*` 与 `/pair/*`，不声明全站 `/*`。主页解析器对配对等非主页路径原样透传，由各自入口校验用途与载荷。
- 主页解析拒绝非 HTTPS、非 testnet 域名、额外路径段、凭据、query、fragment 和保留的 `me` 路径，不能误入本人登录流程。系统未唤起 App 时继续正常浏览 Web，不主动重定向到 scheme 或下载页。

## 验证与交付边界

自动化沿用父票已确认的公开 HTTP adapter、Web Playwright 和 Mobile 页面交互接缝；不以路径 helper 单测代替页面装配。运行记录与截图位于 `.scratch/sigla-1733/FINDINGS.md`。

本票提交源码与构建配置，不代表远端域名或已安装 App 已更新。SIGLA-1734 联验需记录：部署 commit、testnet 包版本、签名 entitlement、AASA 响应与 Apple CDN 状态；用真实 iPhone 从其他应用点击 HTTPS 链接，分别在终止和运行中打开目标主页，再验证未安装／选择继续 Web 时的公开浏览。模拟器、scheme 和页面替身均不能算作真机 HTTPS 唤起证据。

依据：[Apple Associated Domains](https://developer.apple.com/documentation/xcode/supporting-associated-domains)、[Apple Universal Links 调试](https://developer.apple.com/documentation/technotes/tn3155-debugging-universal-links)、[Expo iOS Universal Links](https://docs.expo.dev/linking/ios-universal-links/)、[Expo Native Intent](https://docs.expo.dev/router/advanced/native-intent/)。
