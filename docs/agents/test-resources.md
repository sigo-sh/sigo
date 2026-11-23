# 验证要资金 / AI key

实现票实测时需要 testnet 资金或真模型 key，按本文用。密钥照团队约定放各自的 `.env.local`（模板：`apps/web/.env.example`、`apps/bot/.env.example`），**agent 只经下面的脚本使用，不读值**。任何会话（单票 `/implement`、流水线子会话、编排者）都可以直接跑，不用转手。

| 要什么 | 命令 | 读哪个变量 |
|---|---|---|
| 给一次性地址打 testnet USDC | `pnpm -C apps/web testnet:fund <0x 地址> [金额，缺省 30，单次 ≤100]` | `apps/web/.env.local` 的 `DEV_WALLET_PK` |
| 先看账户余额 / 命名 agent 是否 3/3 满 | `pnpm -C apps/web testnet:account <0x 地址>` | 无 |
| 把 BYOK key 放进 iOS 模拟器剪贴板 | `pnpm -C apps/bot byok:paste <模拟器 udid>` | `apps/bot/.env.local` 的 `BOT_TEST_DEEPSEEK_API_KEY` |

## 规则

- 🔴 **不读 `.env*`**：`cat` / `grep` / Read 这些文件会被 PreToolUse 闸拦下（`.claude/hooks/pre-tool-env-secret-guard.sh`）。缺变量时让大佬补，不要自己找值。
- **资金**：mobile 在 App 里新建内嵌钱包，把地址交给 `testnet:fund`；web 的 `DEV_AUTO_AUTH=1` 本身就用 `DEV_WALLET_PK` 登录，需要隔离账户时也用一次性地址。DEV 钱包同时是 web 自动登录身份，不要大额转出。
- **AI**：只有在验 BYOK 功能本身（填 key / 换模型槽 / 凭证报错）时才用 `byok:paste`。其他要 AI 的验证走托管模型，不填 key。
- **截图**：BYOK 输入框等保存后显示成掩码再截；截图、录屏、comment、日志里不能出现完整 key 或私钥。
- 只连 testnet。mainnet 资金和 key 不在本文范围内，先问大佬。
