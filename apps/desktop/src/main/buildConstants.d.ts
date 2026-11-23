/** electron-vite `main.define` 构建期注入（electron.vite.config.ts）：App 的 bundle id，按 `NETWORK` 定。 */
declare const __SIGLA_APP_ID__: string;

/** 同上：本 App 的深链 scheme（testnet `sigla-testnet` / mainnet `sigla`），按 `NETWORK` 定。 */
declare const __SIGLA_DEEP_LINK_SCHEME__: string;

/** 同上：构建期 `SIGLA_DESKTOP_CONFIRM_PROBE=1` ⇒ 打包后也显示加固确认窗调试菜单（只用于 S14 实测包，发版不设）。 */
declare const __SIGLA_CONFIRM_PROBE__: boolean;

/** 同上：打包网络（`NETWORK`，testnet / mainnet），Sentry `environment` 用。 */
declare const __SIGLA_NETWORK__: string;

/** 同上：`sigla-desktop` 项目的 DSN（构建期 `SIGLA_PUBLIC_SENTRY_DSN`）；空串 = 不初始化 Sentry（ADR-0317 §2）。 */
declare const __SIGLA_SENTRY_DSN__: string;

/** 同上：Sentry release `sigla-desktop@<版本>+<构建>`，与渲染层同名（electron.vite.config.ts）。 */
declare const __SIGLA_SENTRY_RELEASE__: string;

/** 同上：构建期 `SIGLA_PUBLIC_SENTRY_PROBE=1` ⇒ 启动后上报一条探针错误（只用于本地验证包，发版不设，SIG-58）。 */
declare const __SIGLA_SENTRY_PROBE__: boolean;
