# TypeScript 工程化重构 — 总览

> 历史总结：baseline 阶段已结束，当前零错误全仓闸见 ADR-0111 与 `docs/architecture/typecheck.md`。

> ⚠️ **2026-11-16 批注**：文中提到的 `.github/workflows/{eslint,typecheck,test,i18n,e2e,bot,doc-gardening}.yml` 已于 2026-10-29（`f2bf05459`）全部删除；现行 CI 是 `.github/workflows/ci.yml`（ADR-0308），`doc-gardening` 不恢复（ADR-0308 §5）。下面是历史记录，保留原样。

> 5 分钟看懂这次重构干了啥、为啥干、要到哪儿去。
> 想看细节请跳转底部「延伸阅读」。

---

## 一句话总结

**以技术战略级别的代价（4908 条历史债务 + 全员工作流改造），换来 sigla-web 类型安全从「开了一半的 strict」彻底升级到「全开 + 守门闭环」，让金融场景的类型质量从此刻起只能严不能松。**

---

## 一、解决了什么问题（Why）

### 改造前的 5 大痛点

| 痛点 | 具体表现 | 业务影响 |
|---|---|---|
| **strict 形同虚设** | apps/web 偷偷关掉了 strictNullChecks 等严选项 | 新代码继续埋类型雷，运行时 `undefined.xxx` 频发 |
| **typecheck 慢** | 没有 Project References，每次冷启 60-90s | 改一行等一分钟，开发体验差 |
| **错误反馈散在 5 处** | dev 终端 / build 输出 / IDE / CI / 命令行各报一遍 | 同一个错被刷 5 次，且不一致，注意力被消耗 |
| **跨包跳转跳到 dist** | typescript-sdk 等内部包跳定义跳到 .d.ts 产物 | 看不到源码注释，调试困难 |
| **没有真正的守门** | CI 没有独立 typecheck job，build 不严格依赖类型 | 新错误混进 main 没人发现，债务持续滚雪球 |

### 设计上必须解决的核心矛盾

> **「想严格」 vs 「4908 条历史错误一夜修不完」**

两个极端都行不通：

- ❌ 立刻全修完 → 阻塞业务 2-4 周
- ❌ 关掉 strict → 类型检查变废按钮，新代码继续踩坑

**Baseline 守门是第三条路**：严选项全开 + 老错冻结 + 新错零容忍 + 渐进还债。

---

## 二、做了什么（What）

7 件事，按重要度排：

### 1. 建立 3 个共享 tsconfig preset（统一类型规范）

```
packages/typescript-config/
├── base.json      ← 31 个 compilerOptions，所有严选项的真实来源
├── library.json   ← 内部库用（composite + emit dts）
└── app.json       ← 应用层用（DOM lib + paths）
```

**严选项清单**：

| 选项 | 作用 |
|---|---|
| `strict: true` | 总开关 |
| `noUncheckedIndexedAccess` | 数组/对象访问返 `T \| undefined` |
| `exactOptionalPropertyTypes` | `{ x?: T }` ≠ `{ x?: T \| undefined }` |
| `noPropertyAccessFromIndexSignature` | 索引签名不能用 `.` 访问 |
| `verbatimModuleSyntax` | type-only import 必须显式 |
| `useUnknownInCatchVariables` | catch 默认 unknown |
| 其他 25 项... | 完整严格基线 |

17 个子包统一 extends，**禁止本地覆盖严格选项**。

---

### 2. 启用 TS Project References（增量构建）

- 根 `tsconfig.json` 列 15 个 project 做依赖图
- 每个 library 包 `composite: true`
- TS 自动按依赖顺序构建，缓存 `.tsbuildinfo`

**性能收益**：

| 场景 | 改造前 | 改造后 |
|---|---|---|
| 冷启动 | 60-90s | 56s |
| 增量（改一个 leaf 包） | 60-90s | 11-16s |
| IDE 加载 | 全仓 1195 文件挤一个内存 | 按 project 分块 |

---

### 3. typescript-sdk 改为 source-first

monorepo 内部包消费源码，外部 npm 发布走 dist：

```jsonc
// package.json
{
  "main": "./src/index.ts",         // 内部消费者用这个
  "exports": { ".": { "default": "./src/index.ts" } },
  "publishConfig": {                 // npm publish 时自动切换
    "main": "./dist/index.cjs",
    "exports": { ".": { "default": "./dist/index.mjs" } }
  }
}
```

**收益**：
- IDE 跨包跳转直达源码（不再跳到过时的 .d.ts）
- 移除 `prepare` 钩子，`pnpm install` 不再触发 SDK build
- dts 跟源码自动同步，不会漂移

---

### 4. bundler 与类型检查解耦

- 删除 `@rsbuild/plugin-type-check`
- `pnpm dev` / `pnpm build` 纯转译，不 fork tsc

**理念**：类型检查应该独立成 task，不该塞进 bundler 流水线。
现代前端工具链共识：esbuild/swc/rspack 只转译，tsc 只检查。

---

### 5. Baseline 守门系统

**核心机制**：

```
1. 每条错误生成「指纹」= 文件路径 + TS 错误码 + 错误信息
2. 指纹故意不带行列号 → 格式化、加注释不会误报
3. 4908 条历史指纹冻结进 typecheck-baseline.json（入 git）
4. 每次 typecheck 跟 baseline 对比：
   - 多了 → 拦
   - 少了（修复旧错未更新） → 拦
   - 一样 → 通过
```

**自写 200 行脚本**（`scripts/typecheck-baseline.mjs`）：

- `check` mode：守门用（默认）
- `update` mode：修了旧错或上游连累时用
- `snapshot` mode：首次快照 / 全量重置
- 输出带 ANSI 颜色 + 可点击 `file:line:col`
- CI / 非 TTY 自动关颜色

---

### 6. 三道守门防线

```
你写代码
   ↓
IDE 红波浪线（实时，毫秒级）
   ↓
git commit （只跑 lint-staged，不卡你）
   ↓
git push  → .husky/pre-push 跑 baseline（本地拦）
   ↓
GitHub Actions → .github/workflows/typecheck.yml（远程拦，不可绕过）
   ↓
merge
```

**关键设计**：
- pre-commit 不跑 typecheck（commit 必须快）
- pre-push 跑（本地兜底）
- CI 必跑（最终守门，可拦 `--no-verify` 绕过）

---

### 7. 文档与流程

4 份文档分工：

| 文档 | 受众 | 用途 |
|---|---|---|
| 公告 | 全员 | 切换上线时贴飞书 |
| 使用指南 | 所有开发者 | 日常工作流参考 |
| ADR | 未来想改方案的人 | 决策依据可追溯 |
| 演示脚本 | 主讲人 | 30 分钟会议现场 demo |

---

## 三、目标是什么（Goal）

### 短期（已达成 ✅）

| 目标 | 状态 |
|---|---|
| apps/web 真正开启 strict | ✅ 31 个严选项全开 |
| 类型检查可信号化（CI 退出码有意义） | ✅ baseline 让 exit code 反映「这次有没有引入新错」 |
| 新代码 0 类型错误 | ✅ pre-push + CI 双拦截 |
| dev 启动更快 | ✅ 少 fork 一个 tsc 进程 |
| 跨包跳转直达源码 | ✅ source-first exports |
| 增量构建 | ✅ Project References 启用 |

### 中期目标（3-6 个月）

| 目标 | 量化指标 |
|---|---|
| 历史债务持续收敛 | baseline `4908` → `< 2000` |
| GitLab CI 接入闭环 | devops 改 pipeline-template |
| 团队习惯新工作流 | `--no-verify` 使用率 < 5% |
| 趋势可视化 | 月度 baseline 报告（自动生成） |
| 批量清理低垂果实 | TS1484 codemod 一次性砍 ~2000 条 |

### 长期目标（一年内）

| 目标 | 含义 |
|---|---|
| **零类型债务** | baseline 归零，`typecheck-baseline.json` 删除 |
| **类型质量纳入 PR 门** | 不再依赖 baseline，直接要求 0 错误 |
| **TS 版本主动跟进** | 每个 minor 版本升级有 runbook + 影响评估 |
| **类型作为文档** | 业务逻辑通过类型自解释，注释只写「为什么」 |

---

## 四、影响范围（Impact）

### 19 个 commits 落地清单

| 类别 | commits |
|---|---|
| Preset 三件套 | 3 个 |
| 17 个子包 tsconfig 对齐 | 5 个 |
| Project References + 根 tsconfig | 1 个 |
| typescript-sdk source-first 改造 | 3 个 |
| bundler 解耦（plugin-type-check 移除） | 1 个 |
| baseline 脚本 + husky + CI | 3 个 |
| 文档 | 1 个 |
| 修复 / 收敛 | 2 个 |

**总计**：~26 commits，约 1500 行新增、800 行删除。

### 团队角色影响

| 角色 | 改变 |
|---|---|
| **业务开发** | dev 终端清爽；push 前可能被拦，按提示办即可 |
| **Code Reviewer** | PR 多了 `typecheck-baseline.json` diff，需要审查 |
| **Tech Lead** | 每月看一次 baseline 趋势，把控还债节奏 |
| **新人 onboarding** | 多读一份使用指南（10 分钟） |
| **DevOps** | GitHub Actions 自动加载；GitLab 待协调 |

---

## 五、风险与缓解

| 风险 | 概率 | 缓解 |
|---|---|---|
| baseline 长期不收敛，越积越多 | 中 | 月度评审；未来加 `:stats` 报告自动化 |
| 团队用 `--no-verify` 绕过 husky | 中 | CI 兜底；约定不能用于 main / dev 分支 |
| TS 版本升级冲击 baseline | 高 | 单独 PR 升级；commit message 强制说明 baseline 变化 |
| 上游 trade-core 类型剧变连累 apps/web | 高 | baseline `:update` 工作流；PR 描述写清来源 |
| GitLab CI 暂未接入 | 高 | 短期靠 husky + GitHub mirror 兜底；30 天内推动 |

---

## 六、关键时间节点

```
2026-04-XX  痛点累积达到阈值，spec 立项
2026-05-14  spec 完成 + 评审通过
2026-05-15  19 个 commits 落地 + 4 份文档完成
2026-05-XX  全员切换 + 主讲人值班答疑（第一周）
2026-08     首次 baseline 月度评审（目标 < 4000）
2026-12     TS 5.9 升级评审
2027-Q2     baseline 归零里程碑
```

---

## 七、延伸阅读

| 想看啥 | 去哪 |
|---|---|
| **5 分钟上手 + 日常工作流** | [使用指南](./typecheck-baseline.md) |
| **为什么这么设计（决策记录）** | [ADR-0001](./adr/0001-typescript-engineering.md) |
| **团队同步公告原文** | [公告](./typecheck-announcement.md) |
| **30 分钟会议演示脚本** | [演示脚本](./typecheck-demo-script.md) |
| **设计 spec 全文** | [`docs/specs/2026-05-14-tsconfig-best-practice-design.md`](../specs/2026-05-14-tsconfig-best-practice-design.md) |

### 关键源码入口

```
packages/typescript-config/         # 3 个 preset
scripts/typecheck-baseline.mjs      # 守门脚本
typecheck-baseline.json             # 4908 条冻结指纹
.husky/pre-push                     # 本地拦截
.github/workflows/typecheck.yml     # CI 拦截
```

---

## 八、电梯演讲（30 秒说完）

> 我们这次重构干了两件事：
>
> **1. 把 strict 真正开起来**——以前 apps/web 偷偷关了几个严选项，这次彻底锁死，全仓 31 个严格规则全开；
>
> **2. 建了一套守门体系**——历史 4908 条错误封存，新错误 push 时拦死，CI 兜底。
>
> 对开发者的影响：**dev 终端清爽了，但 push 之前会卡你一下检查类型**。看到拦截不用慌，按终端提示办就行——99% 的情况要么 Cmd+Click 跳过去修一下，要么跑一下 `:update` 命令。
>
> 长期目标是 baseline 归零，那一刻 sigla-web 就从「类型借贷度日」毕业到「类型零债务」。
