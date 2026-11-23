# Decisions Log

执行中产生的重要决策（ADR-lite）。每条决策一个 section，按时间倒序。

格式：

```
## D-NNN: [决策标题] (YYYY-MM-DD)

**Context**: 为什么需要做这个决策？
**Options considered**:
- A: ...
- B: ...
**Decision**: 选 B，因为 ...
**Consequences**: 后续影响 / 反向 trade-off
**References**: PR / fact / ADR 链接
```

---

## D-002: 老 `stores/perpetuals/symbol.ts` + `user.ts` 不在本 PR 拆 (2026-05-30)

**Context**：用户要求「不考虑历史设计负担、尽量减少技术债」。最干净的做法是同步把老旧架构 stores 改写为 `coin` 主键。但实测 grep `currentSymbol` / `currentContractId` 影响 50+ 文件（含 portfolio / account / chart / orderbook 全链路），单本 PR 拆会失控。

**Options considered**:
- A：本 PR 一并洗 store + 改所有 consumer → blast radius 太大，不能保证 S8b/c 之前页面还能跑
- B：本 PR 仅切常量 import（`DEFAULT_PERPETUALS_SYMBOL` → 内联字面量），不动 store 内部 → 留 tech-debt 但保证 PR 边界清晰
- C：保留 `DEFAULT_PERPETUALS_SYMBOL` 常量做兼容层 → 违反「不留兼容层」洁癖

**Decision**：选 B。把 `DEFAULT_PERPETUALS_SYMBOL` 常量删掉，老 store 改用内联 `"ETHUSDC"` 字面量 + `// TODO PR 11` 注释。Store 内部旧 symbol 形态留到 S8b/c 重写 hooks/repos 时一并洗。

**Consequences**：
- PR 10 体积可控，blast radius 仅 routes + Header + 极少量 store 注释
- 老 `/perpetuals/:symbol` 路由删除后，老 stores 的 `currentSymbol` 字段事实上变成 orphan 状态（虽然在内存里维护，但没有页面读它）——S8b 重写时随手清
- 没有违反「不留兼容层」：兼容层是路由 / API / 公共接口；store 内部字段是模块私有，不算

**References**：本计划 §任务 6 / 范围（不包含）；tech-debt-tracker.md 待补条目

---

## D-001: 不做老 URL 301 redirect 兼容层 (2026-05-30)

**Context**：handoff 文档原写「`/perpetuals/ETHUSDC` 301 redirect 到 `/trade/ETH-USDC`」，但 PRD §Out-of-scope (line 536) 显式 non-goal：「旧架构旧 URL `/trade/ETHUSDC` 的 301 重定向：不做」。两者方向冲突。

**Options considered**:
- A：照 handoff 做 redirect → 违反 PRD non-goal；引入兼容层
- B：照 PRD 不做 redirect，老路由直接删，老书签 404（或被通配 `*` 兜底 redirect 到默认）

**Decision**：选 B。PRD 是单一权威，handoff 是会话笔记，PRD 优先。

**Consequences**：
- 用户老书签 `/perpetuals/ETHUSDC` 全部 404 或落到默认（看 routes 通配兜底）
- 不留兼容层债务（符合用户「不考虑历史设计负担」要求）
- 任务 7.3 手动 smoke 必须验证：老 URL `/zh-CN/perpetuals/ETHUSDC` 命中 `*` 通配 redirect 到 `/zh-CN/trade/ETH-USDC`，这是兜底而非 301，符合 PRD 精神

**References**：
- PRD `docs/prd/perpetuals/hyperliquid-builder-migration.md:536`
- 本计划 §范围（不包含）
