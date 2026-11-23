# ADR-0001：TypeScript 工程化重构

> TypeScript baseline 的操作决策已被 ADR-0111 supersede；strict 配置与历史迁移记录仍有效。

> 给「**半年后想推翻这套方案的人**」看。
> 在动手改动之前，先回答这里列的 alternatives 当时为什么被否决，避免反复重提同样的事。

## 状态

✅ Accepted (2026-05-15)

## 背景

### 改造前的现状（2026-04 之前）

| 维度 | 现状 |
|---|---|
| tsconfig 管理 | 每个包独立写一份，**没有 single source of truth** |
| strict | apps/web 偷偷关掉了好几个严选项（strictNullChecks 等） |
| 增量 | 未启用 Project References，每次 typecheck 都是冷启动（60-90s） |
| 跨包消费 | 通过 dist/.d.ts 引用，跨包跳转跳到产物而非源码 |
| 类型检查时机 | rsbuild 内置 plugin-type-check，dev / build 都 fork 一个 tsc，终端刷错误 |
| CI 守门 | 无独立 typecheck job（只有 build job，build 不严格挂在类型上） |

### 为什么必须改

1. **strict 全开是公司技术战略**（金融场景类型安全是底线，老板要求）
2. dev 启动慢、IDE 内存大、报错散在 5 处的开发体验已经触发抱怨
3. 新人对项目的类型质量信心持续下降
4. 准备接 2 个新功能（永续合约、TPSL），typescript-sdk 接口变化会大批量改类型——再不治本会雪上加霜

## 决策

按以下 5 条原则重构。每条都列了 alternatives + 否决原因。

---

### 决策 1：建立 3 个共享 preset，禁止子包自由覆盖严格选项

**选择**：`packages/typescript-config/{base,library,app}.json`
- `base.json` 是所有严选项的真实来源
- `library.json` extends base + 加 composite/emit
- `app.json` extends base + 加 DOM lib + paths

**Alternatives 否决**：

| 方案 | 否决理由 |
|---|---|
| 不抽 preset，每个包自己写 | 维护噩梦，加严选项要改 17 个文件 |
| 用 `@tsconfig/strictest` 社区包 | 升级不可控，且不符合本项目自定义需求（如 paths） |
| 写一个 base.json 不分 library / app | composite + noEmit 互斥，必须分层 |

---

### 决策 2：apps/web 必开 strict（不再有「特殊情况」）

**选择**：apps/web extends `app.json`，**禁止**用本地 tsconfig 关闭 strict 子开关。

代价：apps/web 单独贡献了约 4500 条历史错误（占总数 90%）。

**Alternatives 否决**：

| 方案 | 否决理由 |
|---|---|
| apps/web 维持现状，只让 packages/* strict | 业务代码 90% 在 apps/web，不严等于没严 |
| 渐进严格（先开几个选项） | 仍然会触发大量错误，分批做反而要多套 baseline 管理，更复杂 |
| 用 ESLint 替代 tsc 的严格性 | ESLint type-aware rules 慢且不完整，无法替代 tsc |

---

### 决策 3：启用 Project References

**选择**：根 `tsconfig.json` 列 15 个 project，每个 library 包 `composite: true`，apps/web 在 references 里声明依赖。

**收益**：冷启 56s → 增量 11-16s。

**Alternatives 否决**：

| 方案 | 否决理由 |
|---|---|
| 不启用 References，靠 turbo cache | turbo cache 跨包不感知，改一个 leaf 包整条链路重跑 |
| 用 Nx 替代 turbo | Nx 改造成本高，且 turbo 已是仓库现状 |
| 只对部分包启用 | References 是 all-or-nothing，部分启用反而触发 TS5052/6307 |

---

### 决策 4：bundler 不内置类型检查

**选择**：移除 `@rsbuild/plugin-type-check`。
类型检查只在 IDE / husky / CI 跑。

**Alternatives 否决**：

| 方案 | 否决理由 |
|---|---|
| 保留 plugin-type-check 只在 build 时跑 | build 已经走 CI，重复；且 dev 仍然 fork tsc 拖慢启动 |
| 配置 plugin-type-check 屏蔽存量错误码 | 粒度太粗，新代码犯同样错也被屏蔽 |
| 让 dev 跑 tsc 但 build 不跑 | 跟决策正好相反；dev 实时性不如 IDE TS Server |

---

### 决策 5：baseline 守门替代「一次性修完」

**选择**：写 `scripts/typecheck-baseline.mjs`，把当前 4908 条错误的指纹（file + code + msg）冻结进 `typecheck-baseline.json`。
新代码守门：

- 新增错误 → 拦
- 修复存量未更新 baseline → 拦
- husky pre-push 本地拦
- CI workflow 远程拦

**Alternatives 否决**：

| 方案 | 否决理由 |
|---|---|
| 立刻修完 4908 条再切换 strict | 阻塞业务 2-4 周，老板不批 |
| `@ts-expect-error` 注释逐一标记 | 4908 条 annotation 污染源码，且重构时容易漏 |
| 直接 strict + 接受 CI 永远红 | CI 红等于守门失效，新错混进去没人发现 |
| 用 `betterer` / 类似社区工具 | 多一个依赖，且对 Project References 兼容性未知；自写 < 200 行更可控 |

---

### 决策 6：typescript-sdk 改为 source-first

**选择**：monorepo 内部 `main/types` 指向 `src/index.ts`；通过 `publishConfig` 发布时切换到 `dist/*`。

**Alternatives 否决**：

| 方案 | 否决理由 |
|---|---|
| 维持 dist-only，每次 `pnpm install` 跑 build | install 时间从 5s 涨到 30s+，且 SDK 内任何错误都阻塞 install |
| tsup 内置 dts | 跟 Project References composite 冲突，且 dts 滞后于 src 改动 |
| 用 api-extractor 出 dts | 引入新工具链，monorepo 内部并不需要 dts |

---

## 后果（Trade-offs）

### 收益

- ✅ apps/web 类型质量从「开了一半的 strict」升到「全开 + 4 个 extra 严选项」
- ✅ dev 启动快约 30%（少 fork tsc 副车）
- ✅ IDE 跨包跳转到源码而非 dist
- ✅ 跨包改动的影响范围在 IDE / push 时立刻可见，不用等 build
- ✅ husky + CI 双守门，新错误零容忍

### 代价

- ⚠️ 4908 条存量错误是历史包袱，**需要团队约定还债节奏**
- ⚠️ 新人上手要先读使用指南（多了 baseline 这层概念）
- ⚠️ pre-push 多花 5-15s（首次或大改可能更长）
- ⚠️ CI 多了一个 typecheck job（GitHub 已配，GitLab 待接）

### 风险与缓解

| 风险 | 概率 | 缓解 |
|---|---|---|
| baseline 长期不收敛，越积越多 | 中 | 月度评审趋势；P0 还未做的 `:stats` 子命令 |
| 团队偷偷 `--no-verify` 绕过 | 中 | CI 兜底，且约定不能用于 main / dev 分支 |
| TS 版本升级冲击 baseline | 高 | TS 升级单独走 PR，commit message 必须说明 baseline 变化 |
| 上游 trade-core 类型剧变连累 apps/web | 高 | baseline `:update` 工作流处理，PR 描述写清来源 |
| Project References 死锁 | 低 | `tsc -b --dry` 检测；preset 在 library.json 维护 composite 防回退 |

---

## 关键时间节点

| 日期 | 事件 |
|---|---|
| 2026-05-14 | spec 完成 + 评审通过 |
| 2026-05-15 | 19 个 commit 落地，feature/uikit 分支验证 |
| 2026-05-15 | CI workflow + 团队公告 |
| 2026-05-XX | 全员切换 |
| 2026-08 | 首次 baseline 月度评审（目标：< 4000） |
| 2026-12 | TS 5.9 升级评审 |

---

## 关联文档

- 详细 spec：[`docs/specs/2026-05-14-tsconfig-best-practice-design.md`](../../specs/2026-05-14-tsconfig-best-practice-design.md)
- 使用指南：[typecheck-baseline.md](../typecheck-baseline.md)
- 团队公告：[typecheck-announcement.md](../typecheck-announcement.md)
- 关键 commits：
  - `8b98138a1` base preset
  - `99fa9a2d3` library preset
  - `3d34bdf96` app preset
  - `5fe469137` root tsconfig + Project References
  - `ec24964d9` baseline 脚本
  - `a4f458e45` husky pre-push
  - `9b08e496c` CI workflow

---

## 后续工作（未做项追踪）

按 ROI 排：

### P0（应在 30 天内做）
- [ ] GitLab CI 接入（联系 devops 改 pipeline-template）
- [ ] baseline 趋势报告脚本（`pnpm typecheck:baseline:stats`）
- [ ] TS1484 批量 codemod（预计能砍 ~2000 条）

### P1（90 天内）
- [ ] apps/web 也加入 Project References（实测 noEmit + buildinfo 兼容性）
- [ ] 跨包共享类型整合到 `packages/types`
- [ ] tsconfig effective config snapshot 测试

### P2（季度内）
- [ ] baseline 按文件 / 错误码 filter 子命令
- [ ] ESLint type-aware rules 接入
- [ ] HTML 趋势报告

完整列表见对应 PR 备忘。
