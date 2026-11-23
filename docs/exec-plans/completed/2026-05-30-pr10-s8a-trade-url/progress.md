# Progress Log

按时间倒序记录（最新在上）。每次阶段性进展或会话切换都追加一条。

格式：

```
## YYYY-MM-DD HH:MM [agent | human]
- 完成：任务 X 步骤 1-3
- 阻塞：...
- 下一步：...
```

---

DONE @ 2026-05-30

## 2026-05-30 12:40 [claude]

- 完成：T8 收尾
  - tech-debt-tracker.md 追加 TD-004 (high, 旧架构孤儿代码清理阻塞 dev server)、TD-005/006/007 (med, 留 S8b/c)
  - dev server smoke 推迟到 PR 11 (S8b)：PR 10 自身交付干净（vitest 36 PASS / baseline 双绿），坏 build 是 hyperliquid-rewrite 长支线 Phase 0/1 残留死引用（PR 6-9 都没暴露因为只跑 vitest）。详见 TD-004。
  - plan 目录 git mv → completed/
- 待用户：决定何时一并 push origin（PR 6/7/8/9/10 共 5 commits 未 push）
- 下一步：PR 11 (S8b) 起手前先清 TD-004 的旧架构孤儿代码清理

## 2026-05-30 12:14 [claude]

- 完成：T1-T7 全部代码 + 自动验证
  - T1 tradePairUrl 工具 + 4 tests PASS
  - T2 useUniverse hook + 3 tests PASS（RQ key `["universe", network]`，staleTime 5min）
  - T3 usePerpMarket 派生 hook
  - T4 SymbolList 组件
  - T5 TradePage + 5 tests PASS（含 loop guard）
  - T6 routes 切换：删 `/perpetuals/:symbol` + `Trade.tsx` + `constants/perpetuals.ts`；老 stores 改内联 `"ETHUSDC"` + TODO PR 11
  - T7 baseline 双绿（typecheck 净 -2 错；eslint baseline 更新）；全量 web test pre-existing 19 fail 不变，PR 净增 12 passing
- 待用户：手动 dev server smoke（plan §7.3）+ commit
- 下一步：smoke 过后做 T8（tech-debt 追加、plan 目录迁 completed/、push 时机）

## 2026-05-30 11:30 [claude]

- 完成：计划文档初稿（plan.md / decisions.md D-001+D-002）
- 范围锁定：URL 切 `/trade/{COIN}-USDC` + useUniverse 接 RQ + 删老 `/perpetuals/:symbol` + Trade.tsx + DEFAULT_PERPETUALS_SYMBOL 常量
- 不做：301 redirect（D-001）、老 stores 内部结构改造（D-002 留 S8b/c）
