# 账号 + 中继：分阶段路线

本文件只记阶段目标和顺序。每张票的范围和验收以 Multica 父票 [SIGO-35](https://multica.sigla.pro/sigo/issues/SIGO-35) 及其子票为准；技术决策以 ADR 为准：

- [ADR-0002 账号与中继取代邀请码](../adr/0002-accounts-and-relay-replace-invites.md)
- [ADR-0003 云端数据统一用 Drizzle + D1](../adr/0003-drizzle-on-d1.md)
- 手机端加密：分支 `prototype/rn-crypto` 的 `docs/research/rn-relay-crypto.md`
- 外部事实：[better-auth 调研](../research/better-auth-cloudflare.md)

| 阶段                       | 目标                                                                     | 子票                                        | 依赖                                                                                                 |
| -------------------------- | ------------------------------------------------------------------------ | ------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| 1 云账号服务               | Web 能用 GitHub/Google 登录、退出、删除账号                              | SIGO-36、SIGO-39                            | 无                                                                                                   |
| 2 环境挂账号、Web 切换     | Web 登录后在「我的电脑」看到环境，经中继打开终端，不用邀请码或手动传链接 | SIGO-37、SIGO-38、SIGO-40、SIGO-42、SIGO-44 | 1                                                                                                    |
| 3 手机接入，删除邀请码     | 手机登录后自动看到电脑，跨网查看和接管；仓库不再有邀请码                 | SIGO-43、SIGO-45、SIGO-46、SIGO-47、SIGO-49 | 2                                                                                                    |
| 4 桌面内置 Companion、扫码 | 桌面登录即挂账号，不登录也能看本机；「添加手机」扫码一步完成登录和信任   | SIGO-41、SIGO-50、SIGO-51                   | 2；扫码还依赖 3                                                                                      |
| 5 自建一体包               | 一键部署到自己的 Cloudflare，App 切换到自建服务后体验一致                | SIGO-48                                     | 1–3                                                                                                  |
| 6 WebRTC 直连              | 能直连时自动直连，失败透明回退中继                                       | 未开票                                      | 3，加上[大陆与海外 Cloudflare 中继实测](../research/relay-latency.md)。本地回显已达标，暂留第 6 期。 |

每张票合入时 `pnpm check` 都要通过，main 上不留半成品配对路径。

## 不在本路线

- 自建服务的推送经官方网关转发（notifications 线）。
- Agent 状态、Inbox、快速回复（设计稿其他线）。
