# Sigla 专属约定

编排开工前读一遍。通用流程在 [SKILL.md](../SKILL.md)，这里是本仓库特有的部分。

## 子 session 的收尾句

spawn 时发的单行 prompt：

```
/implement <ID> 收尾：commit 不 push，AC 证据只跑本票相关的测试（全量清单在 CI，不跑 pnpm check 全套）；改了用户可见行为必须实测（web /verify，mobile /verify-mobile）；勾 AC；在票上发证据 comment 写证据和偏差（小节标题用「偏差」）；状态推到已完成（Multica 票按 docs/agents/issue-tracker.md「收尾三步」）；最后 node scripts/dev-stack.mjs stop 停掉自己起的本地栈
```

`<ID>` 是子票号（`SIG-<n>` 或在途流水线的 `SIGLA-<n>`）。质量门由 CI 承担（ADR-0308）：本地钩子只做不可逆检查，合 develop 前编排者在第 5 步跑一次本地 `pnpm check`；推后的 CI 结论流水线不追，红由专职 agent 接手。子 session 想推前自查，用 `pnpm check --only <job>`（与 CI 同一清单）挑相关的 job 跑，与模拟器实测错开。

收尾规则本身写在 `CLAUDE.md`（「做完一张实现票，tracker 不会自己动」），这里不重复。

## 设计稿票

标题以「设计稿：」开头的票，以及子 session 提出要改 canvas 的情况，一律停下交给大佬：改稿走 `design-ticket` / `design-edit`，由大佬发起。照稿还原票等设计稿票 Done、镜像拉进分支后再开。

## 密钥

testnet 资金与 BYOK key 由各会话自己经脚本取用，编排者不转手，见 [`docs/agents/test-resources.md`](../../../../docs/agents/test-resources.md)。

## 合 develop

- 落地步骤（`git cherry` 判 rebase 还是 merge、主仓只 ff、develop 被并发改动后 `rebase --onto`）见 `push` skill「把 worktree 功能分支落到 develop」。
- `.po` 冲突由合并驱动自动解（`scripts/po-merge-driver.mjs`），合完在根跑 `pnpm i18n:extract` 刷新源 catalog 引用并重新生成两壳 `.po`（ADR-0332）。
- 锁文件变化由 `post-merge` 钩子自动 `pnpm install`；mobile 路由类型由 `pnpm typecheck` 自动重生成。
- 仍需人工处理的：DO / D1 迁移号与 develop 撞号时，顺延本分支的迁移号，并重录受影响的 cassette。

## 上 staging

- **发版顺序**：develop 推送后由发布管线按调用依赖自动排（server → execution → strategy → bot → ops → web，`release.targets.json` / ADR-0318），不再手动先发 server。
- **等部署**：`node scripts/cf-builds.mjs wait <sha>` 阻塞到该提交在全部 Worker 的构建进终态（失败退 1 并打印摘要与 retrigger）；别手写 sleep 轮询。
- **判据**：`node scripts/cf-builds.mjs deployed <sha>` 退出 0：最近一条成功的 testnet 发布（GitHub Deployments）的提交以我们的提交为祖先（`git merge-base --is-ancestor`），不要求 sha 相等：develop 推得快、CI 只验最新提交，精确提交可能永远不单独上线。
- **发布失败**：看该 develop CI run 里 `release-testnet / deploy` 的 summary（失败的 Worker、自动回退结果）；修好后推新提交，或在 Actions 页对 `release.yml` 手动 dispatch 同一提交重发。
- testnet 的 Cloudflare 操作已授权直接做；mainnet 先问。
