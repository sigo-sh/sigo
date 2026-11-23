---
name: push
description: 把当前分支推上 origin（pre-push 只剩防泄密 + Node 版本，<10s），推后 CI 红时按「环境债 vs 真违规」分诊修复。当用户要 push 代码、把分支落到 develop，或 push / CI 红时使用。
---

# /push — git push 与闸红分诊

**唯一完成判据：`git push` 输出 `<old>..<new> branch -> branch`，远端 refs 已更新。**

**质量门在 CI，不在本地**（ADR-0308）：pre-push 只做不可逆检查（防泄密 `*.har` + Node 版本），推送本身 < 10s。typecheck / lint / affected 测试 / build / react-doctor / fixtures 由 `.github/workflows/ci.yml` 在 develop / main 的 push 与 PR 上跑，判官是汇总 job `ci-ok`。推前想自查跑 `pnpm check`（与 CI 同一清单，`--only <job>` 挑着跑），不强制。推 develop 之后**不等 CI 再干下一件事**；CI 结论用 `node scripts/ci-baseline.mjs` 查（退出码：0 绿 / 1 红 / 2 缺失 / 3 进行中 / 4 查询失败），红了按下面分诊表修，修复提交单独推。

**推 `develop` 后要在 staging 验，不论改动内容**：develop 的 CI `ci-ok` 绿后 `ci.yml` 的 `release-testnet` job 调 `release.yml`（ADR-0318 / ADR-0334）：D1 迁移 → server → strategy → bot → web 逐个上线并确认，失败自动反序回退；不设路径过滤，只改 tooling / 文档也会整套重发。判上线：`node scripts/cf-builds.mjs deployed <sha>` 退出 0 = 最近一条成功的 testnet 发布（GitHub Deployments）已包含你的提交（按祖先判，不要求 sha 相等：连推时 CI 只验最新提交，你的提交随后续提交上线即算）。发布失败看那条 CI run 里 `release-testnet / deploy` 的 summary（失败于哪个 Worker、回退结果），飞书同时告警。

## 铁律

- **禁 `git push --no-verify`**：pre-push 两道闸（防泄密 `*.har` / Node 版本）拦的是推上去就收不回的东西，绕过没有正当理由。`git commit --no-verify` 的唯一先例见分诊表 prettier 行，只跳 pre-commit、push 闸照跑。
- force push → 停下问大佬（feature 分支 rebase 后 `--force-with-lease` 可正当，但由大佬拍板）。
- push 本身不要求工作区干净。脏 → 先判脏的内容与要推的是否同一件事：是 → `commit` skill（敏感检查 + Conventional Commits）；是无关 WIP → 停下问大佬，**绝不静默 `git add -A` 提交**。
- **`main` 受分支保护，禁直推**（ADR-0064：`main`=真钱生产，合进即上线）。日常路径 = 功能分支 push 到 origin → PR 目标 **`develop`**（自动上 testnet 验）→ 验过再 PR `develop→main`（绿灯才合，这一步就是「晋升到生产」）。本 skill push 的是**当前分支到 origin**——当前分支若正是 `main`，停下问大佬（几乎必是站错分支）。

## 把 worktree 功能分支落到 develop

主仓 checkout 停在 `develop`、多会话共用；落地在 worktree 里做，主仓只做 fast-forward。

0. `git fetch origin` 后看 `git -C <主仓> log --oneline origin/develop..develop`。非空 = 主仓本地 develop 上有别的会话没推的提交，ff 后再推会把它们一起推上去（SIG-23 实测带出 13 个）。这时不碰主仓：worktree 里先 `git branch backup/<分支>-pre-rebase-<日期>`，再 `git rebase origin/develop`、`git push origin HEAD:develop`，主仓本地 develop 留给那个会话自己 `pull --rebase` 对齐，下面 1–4 跳过。为空 → 往下走。
1. `git cherry -v develop HEAD`：有 `-` 行 = 分支的一部分已经换 hash 进了 develop（别人 rebase 过去的）。这时 `git rebase develop`（自动跳过重复提交），不 merge——merge 会让两份同内容提交对撞成几十个冲突（SIGLA-2286 实测 49 个，rebase 零冲突）。先 `git branch backup/<分支>-pre-rebase-<日期>` 留底。
2. 记下 `old=$(git rev-parse develop)`。分支合过 develop（有合并提交）→ 必跑 `pnpm check --only gates,fixtures`（约 3 分钟），绿了再往下；`i18n:check` 红 = 合并后 catalog 要对齐（`po-merge-driver` 按词条合并，看不到合并后的源码）：check 只比对不落盘，在仓库根跑 `pnpm i18n:extract`（源 catalog + 两壳生成物），冒出的 `.po` 改动整体提交、不回滚（SIG-20 实测：回滚 ⇒ develop 的 `i18n:check` 红）。**rebase 到 develop 同理**：冲突解完、rebase 成功后先 `pnpm i18n:check`，红就跑 `pnpm i18n:extract` 单独提交，再跑全量 `pnpm check`。其余情况自查 `pnpm check` 不强制。
3. 主仓 `git -C <主仓> merge --ff-only <分支>`。报 diverging = 期间别的会话动了 develop：worktree 里 `git rebase --onto develop $old`，回到 2。
4. 推 develop 走下面「循环」。

## 循环

1. `git status` 看工作区（脏 → 按铁律第三条处置）。testnet D1 迁移由发布管线在 Worker 上线前 apply（`release.yml`），推送前不再手动跑 `d1-pending`；迁移按 expand/contract 写。然后前台 `git push`（< 10s）。
2. 绿 → 完成，报告 pushed range。
3. 红（pre-push 两道闸，或推后 CI `ci-ok` 红）→ 读失败输出（CI 的先看 `node scripts/ci-baseline.mjs [--sha <sha>]`：红时打印各失败 job 闸自报的 ✗ / ❌ 汇总；不够再翻 `gh run view <run id> --log-failed`），**分诊**：环境债（本地状态陈旧，机械修复，零代码改动）还是真违规（代码问题，要真修 + 提交）。判据一句话：**typecheck 绿而 eslint 红成片 = 几乎必是环境债；单文件少量新错 = 真违规。**
4. 按分诊表修复；环境债修完直接重推，真违规修完提交后重推。回到 1，直到完成判据达成。多层问题会叠着出现——每修一层重推一次，别预判「这是最后一层」。**同一症状修一轮后仍红 → 停下报告，别换着花样重试。**

## 分诊表

| 症状 | 根因 | 修法 |
|---|---|---|
| eslint 涌 `no-unsafe-*`「type could not be resolved」但 typecheck 绿 | merge 后主仓缺新增依赖（工作发生在 worktree），resolver 类型解析退化 | 验证 `node_modules` 缺包 → `pnpm install` + `rm -rf node_modules/.cache/eslint node_modules/.cache/eslint-repo`（缓存在 `.cache/` 目录，不是 `.eslintcache` 文件）重跑 |
| 装齐依赖后反冒 `no-unnecessary-type-assertion` | 「类型是 any 所以 `as`」的断言前提被新装类型推翻 | 删断言（真违规里的最小档），**同步改准**解释该断言的注释 / AGENTS.md 指引，别留说谎文档 |
| 本次没碰的包冒类型错（任意错误码：TS2307 找不到 `@sigla/*`、TS2339 三方库成员不存在等） | 主仓 `node_modules` 被别的会话改了（加依赖没装 / 装别的分支），报错包缺软链或解析到错版本 | `ls <报错包>/node_modules/<依赖>` 确认缺链 → `pnpm install --frozen-lockfile` |
| TS2307 找不到刚新增 / 移动的本地模块 | tsc 增量缓存陈旧 | `tsc -b --force` |
| 英文源护栏红（en-US catalog msgid 含 CJK） | 新增文案直接写了中文进 `<Trans>`/`t` 源串（sourceLocale=en-US，ADR-0012） | 源文案改英文 + zh-CN/zh-TW catalog 回填翻译；修存量同 commit 跑 `i18n-english-source.mjs update` |
| pre-commit prettier 崩 `tailwindcss/theme.css ENOENT`（staged 含 mobile ts/tsx） | prettier-plugin-tailwindcss 找 v4 的 theme.css，mobile 钉 Tailwind v3 | 仅此场景 `git commit --no-verify` |
| baseline 闸红但改动是在**减少**存量 | 双向闸：修复已冻结违规也 exit 1（英文源 / quote-gate baseline 同理） | 同一 commit 内跑对应 `*:update` |
| pre-push「入库闸」红（被跟踪的 `*.har`） | 抓包文件进了提交，推上去就收不回 | `git rm --cached <文件>` 后 amend / 补提交，`.gitignore` 已覆盖就别再 `add -f` |
| pre-push「Node 版本」红 | 没 `pnpm install`，钩子退回全局 node | 在该检出 `pnpm install`（托管 Node 由 devEngines 装进 `node_modules/.bin`） |
| CI gates 的某个脚本崩（如探针读不存在的文件） | 脚本引用的真相源已被早前 commit 退役 | 按现行真相源修脚本本体（不是删检查），单独 commit |
| 单文件少量新 lint 错，指向本次改动 | 真违规 | 真修；确属合理例外（如三方类型缺失）用带理由的 `eslint-disable-next-line <rule> -- 原因`，禁裸 disable |
| CI test job 红 | 真违规（affected 集，基准 = 上一个 `ci-ok` 绿的提交，见 `scripts/ci-plan.mjs`） | 真修被测代码或测试；红的包与本次改动无依赖关系 → 先本地单跑该测试文件判抖动，抖动就 `gh run rerun <run id> --failed` 并报告开票 |
| push 被拒 non-fast-forward，或 `cannot lock ref ... but expected <sha>`（期间远端被推） | 远端有新 commit | `git pull --rebase=merges` 后重推（保住本地 `--no-ff` 合并提交）；冲突 → resolving-merge-conflicts skill |
| push 到 `main` 被拒（`protected branch` / `GH006`） | `main` 开了分支保护（ADR-0064，禁直推） | 不是环境债、别绕。改推功能分支或 `develop`，走 PR 合 `main`（见铁律第四条） |
