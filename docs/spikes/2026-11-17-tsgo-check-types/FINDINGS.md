# tsgo（TypeScript 7 native）替换 `check-types` 的 tsc（spike，2026-11-17）

起因：CI 的 `typecheck` job 在 develop push 上几乎全量冷跑（缓存键随上游包连锁失效），单 job 5m19s（run 44080401255：`web` 99s / `mobile` 51s）。
问：把 `scripts/workspace-check-types.mjs` 里的 `tsc -p <cfg> --noEmit` 换成 tsgo，能快多少、诊断是否一致、能不能整体升级到 TS 7。

- 版本：仓库 `typescript@6.0.3`；对照 `typescript@7.0.2`（npm `latest`，native 编译器正式版），装在仓库外临时目录，**未改 lockfile**。
- 机器：本地 Apple M2 Pro（12 核）。CI runner 是 3 核 / 5G 容器，绝对值不可直接搬，倍率可参考。
- 方法：用 `scripts/typecheck.mjs` 的 `discoverPackageProjects` 枚举全部 workspace 的全部 tsconfig（与 CI 同一份清单），每个 config 依次跑 TS 6（`node --max-old-space-size=3584`，与 CI 同堆上限）和 TS 7，记耗时 / exit / 归一化后的 `error TS` 行做差集。

## 结论

| 问题 | 结论 |
|---|---|
| 能不能把 `typescript` 整体升到 7 | **不能**。`typescript-eslint@8.73`（当前 latest）peer 仍是 `typescript >=4.8.4 <6.1.0`；type-aware lint、Lingui / Vite 插件、仓库脚本（`scripts/typecheck.mjs`、`i18n-visible-source.mjs`、`arch-order-ticket.mjs`、`arch-thin-routes.mjs`）都走 TS 6 的 JS API。只能**双版本并存**：`typescript@6` 不动，tsgo 以别名包只接管 `check-types` |
| 快多少 | 全仓 85 个 tsconfig 串行合计 **215.3s → 57.7s（3.7×）**；大包 4–7×：`mobile` 33.8→4.8s（7.0×）、`web` 21.0→3.5s（6.1×）、`server` 9.5→1.7s（5.7×）。小包受进程启动地板限制约 3× |
| 诊断一致吗 | 85 个 config 里 **83 个完全一致**，只有 `apps/web/tsconfig.json` 与 `tsconfig.test.json` 同一处 TS 7 独有报错（见下）。TS 6 独有报错 0 条 |
| 内存（CI 容器 5G） | 默认多线程 checker 比 TS 6 **更吃内存**：`mobile` 2.55G → 3.23G，`web` 2.14G → 2.54G。`--checkers 1 --singleThreaded`：`mobile` 2.45G / 8.3s（仍 4.4×）。CI 维持 turbo `--concurrency=1` 时默认模式就放得下；想提并发得用单线程模式并重新实测峰值 |

## 唯一的诊断差异

`apps/web/src/pages/prediction/predictionFormat.ts:159`，`mergeSeriesRows`：

```ts
const row = byTimestamp.get(point.t) ?? { t: point.t };
row[seriesKey(index)] = point.probability.toNumber(); // TS 7: TS7053
```

TS 6 把 `row` 推成 `MultiSeriesRow`，TS 7 推成含 `{ t: number }` 的联合，字符串索引写入报 TS7053。是推断行为差异，不是缺陷；预期给 `row` 显式标注 `MultiSeriesRow` 即可两版都过（本 spike 未落改、未验证）。

## 落地形态（建议，未实施）

1. 根 `package.json` 加别名依赖（如 `"tsgo": "npm:typescript@7.0.2"`，或 `@typescript/native-preview`），`typescript@6.0.3` 不动。
2. `workspace-check-types.mjs` 的 `TSC` 指向 tsgo 二进制；去掉 `--max-old-space-size`（native 不吃 V8 堆参数），OOM 防线改靠 `--concurrency` + 实测峰值。
3. 先修 `predictionFormat.ts` 那一处，让 TS 6 / 7 同时通过。
4. 口径分叉：CI 用 tsgo 判红、IDE 默认用 TS 6，会出现「编辑器绿 / CI 红」。过渡期二选一：CI 两版都跑（TS 6 降为 nightly），或编辑器切 TS 7 语言服务。
5. 等 typescript-eslint 等生态支持 TS 7 后再整体升级、删 TS 6 —— 另起票，不在本次范围。

预期 CI 收益（推算，未在 runner 上实测）：`typecheck` job 的 `check-types` 段 319s 按 3.7× 约降到 90s 左右；runner 只有 3 核，多线程 checker 的加速会比本地 12 核打折。上 runner 实测是落地票的验收项。

## 未覆盖

- 没在 CI runner（3 核 / 5G）上实测。
- 没跑 `tsc -b` / project references 增量（仓库 `check-types` 不走 build 模式）。
- 没验 TS 7 的 LSP / 编辑器体验。
