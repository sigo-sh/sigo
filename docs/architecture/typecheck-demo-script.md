# Typecheck 重构 - 30 分钟同步会议演示脚本

> 历史演示：ADR-0111 已删除 TypeScript baseline。当前只运行 `pnpm typecheck`。

> 给主讲人的现场操作清单。会前在测试分支准备好环境。

## 会前准备（10 分钟）

```bash
# 1. checkout 一个测试分支
git checkout -b demo/typecheck-sync feature/uikit

# 2. 确认环境干净
pnpm install
pnpm typecheck:baseline    # 应该 ✓ pass

# 3. 准备 2 个改动用的代码片段（贴在记事本里随时复制）
```

**改动 A（演示拦截）**：在 `apps/web/src/App.tsx` 顶部加：
```typescript
const demoBadType: number = "this is a string";
```

**改动 B（演示修复旧错）**：找一个 baseline 里的简单错误，比如 import type 漏写，加上 `type`。
（具体到时候选一条 TS1484 现场修）

---

## 会议流程（30 分钟）

### 第 1 段：开场 (2 分钟)

> 「大家好，这次会同步我们 5 月做的 TypeScript 工程化重构。
> 一句话：**以前类型错误你可能看不见，现在 push 之前一定会被拦下来**。
> 接下来我会演示 3 个场景，每个场景告诉大家：会发生什么 + 怎么应对。」

---

### 第 2 段：变化点演示 (5 分钟)

#### Demo 1：dev 启动对比

```bash
pnpm dev
```

让大家看：
- 终端**没有 TS 错误刷屏**
- 启动比之前快

> 「以前 dev 终端会刷一堆红色 TS 错误，现在只有 rsbuild 构建日志。
> **不是不报错**，是只在 IDE 红波浪线显示。」

打开 IDE 给大家看红波浪线还在。

Ctrl+C 停掉 dev。

---

### 第 3 段：守门链路图 (3 分钟)

画一个简单的图（白板 / 飞书白板）：

```
你写代码
   ↓
IDE 红波浪线（实时）
   ↓
git commit （只跑 lint，不拦你）
   ↓
git push  ← 这里拦
   ↓
GitHub Actions CI ← 这里也拦
   ↓
merge
```

强调：
- **3 道关卡**，不是更松是更严
- pre-commit 仍然只跑 lint-staged，commit 不卡

---

### 第 4 段：核心 Demo - push 被拦 (8 分钟)

#### Step 1：故意写错代码

打开 `apps/web/src/App.tsx`，加：
```typescript
const demoBadType: number = "this is a string";
```

#### Step 2：commit & push

```bash
git add apps/web/src/App.tsx
git commit -m "demo: 故意类型错误"
git push origin demo/typecheck-sync
```

#### Step 3：让大家看输出

```
✗ 新增 1 条类型错误（与 baseline 对比）

  [TS2322] Type 'string' is not assignable to type 'number' (+1)
    apps/web/src/App.tsx:5:7
```

#### Step 4：现场用 Cmd+Click 跳转

> 「看到没有？青色带下划线的 `file:line:col`，Cmd+点击就跳过去了。」

#### Step 5：修代码再 push

把那行删掉：
```bash
git checkout apps/web/src/App.tsx
git commit --amend --no-edit
git push origin demo/typecheck-sync
# ✓ Typecheck baseline OK
```

---

### 第 5 段：另一个场景 - 修复旧错 (5 分钟)

#### Step 1：现场修一条 TS1484

找一个 baseline 里有的 import 错误（场景准备时挑好），加上 `type`：

```typescript
// 改前
import { SomeType } from "...";

// 改后
import { type SomeType } from "...";
```

#### Step 2：push 看反应

```bash
git add .
git commit -m "fix: 修复一条 baseline 错误"
git push
```

输出：
```
✓ 已修复 1 条 baseline 错误！请跑 pnpm typecheck:baseline:update 同 commit 更新 baseline。

  [TS1484] 'SomeType' is a type and must be imported using a type-only import (-1)
```

#### Step 3：解释为什么

> 「这是**好事的拦截**。
> 修了旧错也会拦，是为了让 baseline 始终如实反映状态。
> 不然有人偷偷修了几条不更新 baseline，半年后没人知道哪些修了哪些没修。」

#### Step 4：跑 update

```bash
pnpm typecheck:baseline:update
git add typecheck-baseline.json
git commit --amend --no-edit
git push
```

让大家看 baseline 数从 4908 → 4907。

---

### 第 6 段：FAQ 与 Q&A (7 分钟)

提前准备的 FAQ（看大家问什么挑着答）：

| 问 | 答 |
|---|---|
| 我能 `--no-verify` 跳过吗？ | 本地能，CI 跳不掉 |
| 4908 条永远不修了吗？ | 渐进还债，月度看趋势 |
| dev 不报类型错不安全吗？ | IDE + push + CI 三道关，更严 |
| baseline diff 怎么 review？ | 看行数 + commit message 解释 |
| CI 跑多久？ | 首次 60s，缓存命中 15s |

留 3-5 分钟自由 Q&A。

---

## 散会前 (1 分钟)

> 「3 件事请大家做：
> 1. 看一下 `docs/architecture/typecheck-announcement.md`（飞书也发了）
> 2. 这周内拉一次 main，IDE 会自动用新 tsconfig
> 3. 第一次 push 被拦不要慌，按终端提示办就行
>
> 问题群里 @ 我，第一周我值班答疑。」

---

## 散会后

1. 飞书群里转发公告链接 + 会议录屏（如果录了）
2. 把 demo 分支删掉：`git push origin :demo/typecheck-sync`
3. 准备值班一周：群里看到「我 push 被拦了」就上前帮忙
