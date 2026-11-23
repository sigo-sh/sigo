# 【重要变更】TypeScript 类型检查重构上线

> 历史公告：当前工作流见 `docs/architecture/typecheck.md`；ADR-0111 已删除全部 `typecheck:baseline*` 命令。

> 发布日期：2026-05-15
> 影响：所有写 sigla-web 代码的同学
> 阅读时长：2 分钟

## 一句话说人话

**以前**类型错误你可能看不见，**现在** push 之前一定会被拦下来。

## 你能感受到的 3 个变化

### 1. `pnpm dev` 终端清爽了

以前跑 `pnpm dev`，终端会刷一堆红色的 TS 错误。
现在只有正常的构建日志，类型错误**只在 IDE 红波浪线显示**。

> 不是不报错，是只在一个地方报，不刷屏。

### 2. `git push` 会卡你一下

现在 push 之前会自动跑一次类型检查：

- 没问题 → 几秒钟通过
- **新增了类型错误 → 拦下来不让 push**

你会看到这样的彩色提示：

```
✗ 新增 2 条类型错误

  [TS2345] Argument of type 'string' is not assignable to 'number' (+1)
    apps/web/src/foo.ts:42:10                ← Cmd+点击直接跳过去

  [TS7006] Parameter 'err' implicitly has an 'any' type (+1)
    apps/web/src/bar.ts:87:5
```

### 3. 历史错误已经冻结

我们目前有 **4908 条** 历史类型错误。**这些已经"打包封存"，不会拦你**。
拦你的只有「**你这次改动新增的错误**」。

## 你只需要记 3 个命令

| 场景 | 命令 |
|---|---|
| push 被拦了，想看具体啥错 | `pnpm typecheck:baseline` |
| 修了一条旧错，要让封存清单减一条 | `pnpm typecheck:baseline:update` |
| 想看 apps/web 全部错误（debug 用） | `pnpm -F web check-types` |

## 3 种典型场景

### 场景 A：我 push 被拦了，咋办？

**第一步**：看终端输出的 `file:line:col`，**Cmd+点击**跳过去。

**第二步**：判断这个错是不是**你这次改的代码**导致的？

- 是你写的 → 修代码
- 不是你写的（是别人改了上游连累的）→ 跑 `pnpm typecheck:baseline:update`，把变化提交进同一个 commit

**第三步**：再 push，应该过了。

### 场景 B：我修了一个老错误

也会被拦！但是是好事的拦截：

```
✓ 已修复 3 条 baseline 错误！请跑 pnpm typecheck:baseline:update 同 commit 更新 baseline。
```

跑一下 update，把它一起提交进去就行了。

### 场景 C：我急着 hotfix，能跳过吗？

**应急通道**：`git push --no-verify`

但是 **CI 跑不掉**——MR 会红，merge 不进去。所以最多用来抢救一下、临时绕开本地检查，本质问题还是要修。

## 几个常见误解先澄清

**Q：dev/build 都不跑类型检查了，那不是更不安全吗？**
A：错。类型检查搬到了 **IDE（实时）+ husky（push 前）+ CI（合并前）** 三个地方。比之前**更严**，不是更松。

**Q：4908 条历史错误难道就不管了？**
A：要修，但是**渐进**。封存只是「不阻塞业务」，每修一条都会被记录，PR review 能看到债务下降。

**Q：CI 在哪里跑？**
A：GitHub Actions 自动跑（已配好）；GitLab 这边正在跟 devops 协调，下周接入。

## 详细文档

| 想看啥 | 去哪 |
|---|---|
| 5 分钟上手 + 常见场景 | [使用指南](./typecheck-baseline.md) |
| 为什么这么设计 / 决策记录 | [ADR-0001](./adr/0001-typescript-engineering.md) |
| 工具脚本源码 | `scripts/typecheck-baseline.mjs` |

## 谁来值班

切换后第一周由 @大佬 答疑。任何问题群里 @ 即可。

切换日期：**2026-05-XX**（具体看公告群通知）
