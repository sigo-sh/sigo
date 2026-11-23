# 关注图迁到 SOCIAL_DB：发版顺序（SIGLA-1933）

关注图（`user_follows`）与关注计数（`user_social_counters`）从 USER_DB 迁到 SOCIAL_DB（ADR-0235 决策 2）。新版 server 只读写 SOCIAL_DB；USER_DB 迁移 `0009_drop_user_follows.sql` 删旧表。

HTTP 契约不变：`/api/user/v1/me/following/:userId`（GET / PUT / DELETE）、`/users/:id/followers|following`、资料的 `followerCount` / `followingCount`。

## 为什么顺序重要

- **部署门会在发版前自动 apply D1 迁移**（`scripts/deploy-advance.mjs migrate`，ADR-0308 §6）：testnet 推 develop 后自动跑，mainnet 在手动触发 `deploy-mainnet` 时跑。0009 不会等你手动 apply。
- 0009 带保护：`user_follows` 里还有行时 CHECK 失败、整份迁移回滚，部署门停在发版前（报 `CHECK constraint failed: unexported_user_follows = 0`）。导出脚本对账一致后才清空源表，所以「没导出就被删」不会发生——但没导出就触发部署会卡住。
- 新版 server 在没绑定 SOCIAL_DB 的网络上：关注读写与关注列表 503，资料里的计数恒为 0（与私信 / 屏蔽一致）。所以 **mainnet 绑 SOCIAL_DB 之前不能把这版晋升到 main**。
- 导出到发版之间旧版 server 仍会把新关注写进 USER_DB：这些行会让 0009 卡住，重跑导出脚本即可补齐。

## mainnet 晋升步骤

1. **建库并绑定 SOCIAL_DB**（SIGLA-1922 的 TODO）：建 `sigla-social-mainnet`，在 `apps/server/wrangler.jsonc` 的 `env.mainnet.d1_databases` 里绑 `SOCIAL_DB`（`migrations_dir: "migrations/social"`），不得指向 testnet 数据。合进 develop → main。
2. **apply SOCIAL_DB 迁移**：`node scripts/d1-pending.mjs mainnet` 先看待 apply 清单；只 apply SOCIAL_DB（USER_DB 的 0009 此时会因源表非空失败，正是保护在起作用）。也可以直接用 `cf d1 migrations apply <sigla-social-mainnet 的 id> --dir apps/server/migrations/social --profile default`。
3. **导出**：
   ```bash
   node scripts/users-follows-export.mjs --env mainnet
   ```
   先 dry-run 看「源行数 / 屏蔽跳过 / 待补 / 计数漂移」，再：
   ```bash
   node scripts/users-follows-export.mjs --env mainnet --apply
   ```
   脚本先打 SOCIAL_DB time-travel 书签（回滚命令会打印出来），导出 + 按边全量重算计数 + 对账；对账一致才清掉 USER_DB 源表里本次读到的行，并打印剩余行数。剩余非 0 = 期间旧版 server 写进的新关注，重跑一次。
4. **发 server**：触发 `deploy-mainnet`。部署门先 apply USER_DB 0009（源表已空才会成功），再推进 `deploy/mainnet` 发版。如果 0009 因期间新增的关注失败，回到第 3 步重跑导出，再触发一次。
5. **冒烟**：任选两个已命名账号互相关注 / 取关，看资料计数 ±1、关注列表能翻页；一方屏蔽另一方后关注被清、计数回退；私信 following 策略与群邀请 following 策略按关注放行。

## 回滚

- 发版前（第 3 步之后）：SOCIAL_DB 用脚本打印的书签 `cf d1 time-travel restore` 回到导出前；USER_DB 源表已清空的行在 SOCIAL_DB 里，需要的话用同样的 VALUES 反向写回（不要 time-travel 恢复 USER_DB——那会连带回滚全部用户、会话与收藏）。
- 发版后：新版 server 回滚到旧版前，必须先恢复 USER_DB `user_follows`（旧版资料读面依赖这张表，缺表 500）。

## testnet 记录

2026-11-17 SIGLA-1933：testnet USER_DB `user_follows` 为 0 行，导出脚本 `--env testnet --apply` 对账一致（0 = 0，计数漂移 0）；0009 由部署门在该提交推进 `deploy/testnet` 时自动 apply。
