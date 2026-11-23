# apps/web/src/pages — 功能目录名对照表（ADR-0331 §3）

`apps/web/src/pages/<面>/` 与 `apps/mobile/src/screens/<面>/` 的一级目录、以及两边都有的面下的二级目录必须同构；`pnpm arch:shell-symmetry` 拦新增不对称，存量冻在 `scripts/arch-shell-symmetry.baseline.json`。**新建面 / 子目录先查下表取目标名，两壳同名同建**。判据依次：① web URL 与 mobile deeplink 共有的第一段路径 → ② 产品面名（`CONTEXT-MAP.md` / 导航文案）→ ③ 列给大佬。两边都不是准绳，目标名不等于任何一壳的现名。

| 现状（壳 · 目录） | 目标名 | 判据 |
|---|---|---|
| ~~mobile `transfer`~~ | `funding`（SIG-158 已迁） | ② 产品面名（context `funds`）；web 现名即目标名 |
| ~~web `users` ↔ mobile `traders`~~ | `users` + `traders`（SIG-159 已迁） | ① 两壳首段都有 `users` 与 `traders`；web TraderPage 拆出 `traders/`，mobile 公开用户屏并入 `users/`（SIG-158） |
| ~~web `referrals` ↔ mobile `more/referrals`~~ | `referrals`（SIG-159 已迁） | ① 首段共有；mobile 自 `more/` 升一级 |
| ~~web `join`~~ | `join`（SIG-159 已迁） | ① 首段共有（mobile `app/join/[code]`）；mobile 新建 `screens/join/` |
| ~~mobile `chart`~~ | `trade/chart`（SIG-156 已迁） | ② web 图表在 `trade/chart` |
| ~~mobile `outcome-detail`~~ | `trade/outcome`（SIG-156 已迁） | ② web 在 `trade/outcome` |
| mobile `more` | 解散 | ① 其下各屏按 deeplink 首段升一级 |
| ~~web `earn`~~ | `earn/{lend,vaults,staking}`（SIG-157 已迁） | ② 产品面名 Earn；mobile 自 `explore/` 提出 `earn/`，web 现名即目标名 |
| ~~mobile `history`~~ | `portfolio/activity`（SIG-157 已迁） | ② 产品面名；web 账本现名 `portfolio/activity` 即目标名 |
| ~~mobile `account`~~ | `settings/account` + `users`（SIG-158 已拆） | 账户管理归 settings，公开用户面归 `users` |
| ~~mobile `explore`；web `leaderboard`~~ | `earn` + `leaderboard`（SIG-159 已迁） | 大佬授权代拍：Explore 壳解散，Leaderboard 升一级与 web 同名（路由 `/leaderboard`），Earn / Vaults / Staking 三子 tab 壳并入 `earn/`（路由 `/earn`） |
| web `landing` / `api-wallets` / `pair-download`；mobile `dev` / `navigation` / `wallet` / `desktop-approval` | 单壳面 | 白名单，理由见 `scripts/arch-shell-symmetry.mjs` |

本表只出目标名，改名归各域批次（ADR-0331 §7）：每批同时清该域的同名镜像（`pnpm arch:shell-mirror`）、目录不对称与壳内 `.times(100)` 三份 baseline。同名镜像的 `.ts` 逻辑进所属 context `headless/`，不再两壳各写一份。
