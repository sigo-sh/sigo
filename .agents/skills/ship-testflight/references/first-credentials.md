# 新 bundle 首次建 App Store 凭证

触发：`pnpm ship:build` 报 `Credentials are not set up`，即这个 bundle id 在 EAS 上还没有分发证书和 provisioning profile。每个 bundle 只做一次（2026-11-17 给 `pro.sigla.mobile.testnet` 实测，eas-cli 20.5.0，版本钉在 `eas.json` `cli.version`）。

## 步骤

1. 由大佬在**自己的终端**跑（需要真 TTY 答提示，agent 的 shell 没有）：
   ```bash
   cd apps/mobile && pnpm ship:build <mainnet|testnet> --interactive
   ```
   脚本已带上 ASC API Key 与 `EXPO_APPLE_TEAM_TYPE=INDIVIDUAL`，Apple 认证走 API Key，不用输 Apple ID。
2. 照下表答提示：

   | 提示 | 答 |
   |---|---|
   | `Reuse this distribution certificate?`（Team 724DYNL74A，与另一个 App 共用） | Yes |
   | `Generate a new Apple Provisioning Profile?` | Yes |
   | `Would you like to set up Push Notifications for your project?` | 有人在旁边能登 Apple ID → Yes；否则 No，见下节 |

3. 出包照常走完。之后同一 bundle 的日常出包回到不带 `--interactive` 的 `pnpm ship:build`。

**完成判据**：日志出现 `All credentials are ready to build`，脚本打印 `✔ build <N> 出包完成`。

## 推送密钥只能用 Apple ID 配

设推送（APNs key）时 eas 打印 `Only user authentication is supported` 并要求 Apple ID 登录，API Key 不行。推送密钥只供 Expo 推送服务端发通知，不进包，provisioning profile 里已有推送权限，所以答 No 不影响这次的包。之后大佬用 Apple ID 补：

```bash
cd apps/mobile && pnpm exec eas credentials -p ios    # 选对应 profile → Push Notifications → 复用已有 key 或新建
```

补上之前，该 App 的成交推送收不到。

## 用 `expect` 无人值守时

agent 若经大佬授权用 `expect` 代答，三条规则：
- 选择题只放行认识的（推送那题），其余一律中止；默认第一项可能是错的（团队类型默认 Enterprise ⇒ Apple 403）。
- 中止条件匹配提示形状 `? Apple ID: ›`，别匹配裸词 "Apple ID"：日志会打印 eas.json，其注释里就有这个词。
- Tcl 里方向键写 `"\033\[B"`，`[` 不转义会被当成命令替换。
