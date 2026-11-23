# @sigla/design-canvas

Sigla Design canvas（https://claude.ai/artifact/JiFvo67iRhEWjLa6GUh17X）的生成器。输出是 canvas `project/` 下的 `.dc.html`，由 Claude 用 Artifact 工具发布到 canvas，再经 `design-pull` 镜像回仓库 `design/`（ADR-0194）。

本目录不进运行时产物，CI 不跑；生成器用 Python 3，只依赖标准库。

| 目录 | 内容 | 状态 |
|---|---|---|
| `src/gen_kit.py` | Mobile kit：23 个 `Mobile<Name>.dc.html`，名称 / 尺寸 / 配色对齐 `apps/mobile/src/ui`（ADR-0193 决策 2）。`ICONS` 表即 `MobileIcon` 的图标全集 | **现役**：改 kit 改这里再生成 |
| `src/gen_showcase.py` | 「Mobile kit」页的示例板：每组深色 `mobile-kit-<组>.dc.html` + 浅色孪生 `mobile-kit-<组>-light.dc.html`（完整副本，各自可钉 sha），变体 + 容器样板（Card / Sheet / SettingsGroup） | **现役** |
| `legacy-screens/` | ADR-0193 迁移期一次性生成 56 屏的生成器（交易 / 钱包与账户 / Explore / Bot）+ 屏外壳 `mobile_common.py` | **退役**：屏以 canvas 为准，直接改 `.dc.html`，不再重跑这里（会覆盖 canvas 上的手改） |

## 用法

```sh
mkdir -p /tmp/canvas/project
pnpm --filter @sigla/design-canvas kit /tmp/canvas/project        # = python3 -I src/gen_kit.py <dir>
pnpm --filter @sigla/design-canvas showcase /tmp/canvas/project
pnpm design:lint /tmp/canvas/project                              # 发布前校验
```

输出目录不要指向仓库 `design/project/`：那是只读镜像，手改会被 `design:check` 拦下。生成 → 发布到 canvas → `design-pull`，三步走完镜像才更新。`gen_kit.py` 还会在输出目录的上一级写 `kit-index.json`（组件尺寸与标题，排版 `canvas.json` 时用）；`gen_showcase.py` 同处写 `showcase-index.json`（示例板深浅相邻并排的整条 `boards` 条目，含 `x`/`y`，合进 `canvas.json` 时照抄）。

## 现状

2026-10-25 入库后核对：全部生成器的输出与 `design/project/`（canvas version `1792936155-734e`）逐字一致。入库时差的 4 个 kit 组件（图标下拉缺新增图标）已补发。

生成器入库前住在某个会话的临时 scratchpad 里；`sheets_v2.py` / `trade_block_v2.py` 两份未被引用的片段没有带进来。
