---
status: accepted
date: 2026-09-10
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# ADR-0116: agent-device 作为 mobile 验证驱动，Maestro 退为 e2e 工具

状态：Accepted（2026-09-10）。用户在设计讨论中确认「项目以 agent-device 为优先，Maestro 回退为 e2e 工具」，并逐项裁决落点、安装形态、skill 拓扑、存量处置与证据分级。实测证据见 [`docs/spikes/agent-device/FINDINGS.md`](../spikes/agent-device/FINDINGS.md)（SIGLA-586）。🔴 **2026-09-10 补记**：分给 Maestro 的角色 3 已裁决不设载体，读本文前先看文末补记。

🔴 **2026-09-17 补注（交叉引用失效，本决策不受影响）**：下面那句「沿用 [ADR-0038](./0038-agent-browser-replaces-playwright-mcp.md) 的 CLI-over-MCP 取向」**已不再成立**——ADR-0038 已被 [ADR-0133](./0133-ego-browser-replaces-agent-browser-single-browser-driver.md) supersede，浏览器侧改走 **ego-browser**（CLI 里跑 Node SDK 连 GUI 浏览器服务，压根不在 CLI-vs-MCP 这个轴上）。**但 mobile 这条线一行不动**：agent-device 仍是 CLI 驱动模拟器，本 ADR 的三角色拆分、落点、skill 拓扑、证据分级全部照旧。失效的只是引用 ADR-0038 当理由的那半句。

mobile 的机器验证此前只有 Maestro 一条路径：`verify-mobile` skill 驱动 `apps/mobile/.maestro/` 的 81 条 flow。本决策把「驱动」这个角色交给 [agent-device](https://github.com/callstack/agent-device)，Maestro 保留为回归执行工具。

本决策沿用 [ADR-0038](./0038-agent-browser-replaces-playwright-mcp.md) 的 CLI-over-MCP 取向，并部分替代 `apps/mobile/AGENTS.md` 中「UI bug 复现/验证走 Maestro」的表述。[ADR-0091](./0091-local-capability-test-evidence-dashboard.md) 的证据看板不受影响。

## 三角色拆分

此前「Maestro」一个名字捆着三件事，这是判断失焦的根源。拆开：

**驱动 / 探索**——运行时读状态、当场选下一条命令。归 agent-device。
**沉淀**——存可重跑脚本。归 agent-device 的 `.ad`。
**回归执行**——跨时间、跨机器、进 CI 稳定重跑。归 Maestro。（🔴 已作废，见文末补记：该角色不设载体。）

日常判别式：**产物是否需要被重复执行。** 要重复跑走 Maestro；只回答当轮一个问题走 agent-device，产物落 `.scratch/`。（🔴 前半句已作废，见文末补记：重复执行的沉淀改走 `.ad`。）

## 为什么换驱动

Maestro 的成本几乎全长在「驱动」角色上，形态统一是**盲写 YAML 再跑，红了分不清是 flow 错还是 App 错**。已记录的实例包括：选择器 `id:` 是子串正则须手动锚定、`openLink` 在 overlay 压栈时静默不切 tab、切订单类型后不等 sheet 卸载就提交导致确认页静默不出现、checkbox 须关闭重试否则点两次又关回去、`scrollUntilVisible` 因「visible ≠ 在视口」变 no-op、`hideKeyboard` 对 gorhom sheet 直接报错。

agent-device 的模型是读真实 a11y 树取 ref、下命令、回读校验，从根上消掉这一类。其歧义匹配返回有界候选并明确不靠几何位置替调用方选择；其严格缺席等待也与 Maestro 宽松的 `notVisible` 不同——后者正是本仓假绿的已知来源之一。

三条实测尤其关键：其一，输入是**替换**语义而非追加，直接根治本仓因追加语义误下 118008 USDC 单的那类事故；其二，Maestro 时代两类 `visible=false` 陷阱（expo-router tab label 合并进父 button、列表行文本节点不暴露）在新驱动下不存在；其三，在 simulator AX bridge 熔断、全部退回 XCTest 路径的最保守条件下，复杂 RN sheet 屏 10 轮开关零崩溃。

此处需要一条订正。本次立项时把 [ADR-0060](./0060-mobile-sheets-route-based-declarative-gorhom.md) 关于 XCUITest 偶发崩溃的告诫当成了活约束，但它已随 ADR-0060 被 [ADR-0063](./0063-mobile-sheets-imperative-bottomsheetmodal-single-host.md) 完全 supersede：该崩溃绑在「用导航路由充当浮层」的形态上，而 ADR-0063 正是把那套换成命令式 sheet 单底座，**告诫描述的架构已不存在**。上述压测跑的是现行架构，结论仍成立，但它证的是「现行 sheet 架构下 XCTest 驱动不崩」。

保留一条与具体架构脱钩的降级预案：若使用中出现 XCTest 驱动打崩 App，读状态与 React profile 路径不经 XCTest 交互、照常可用，交互那半另找路并上报 upstream，不推翻本决策。

## 落点与调用面

agent-device 是开发工具、不进运行时产物，进根 `devDependencies` 并**钉死精确版本**，调用走 `pnpm exec`。理由是团队共享的最强形式是 lockfile：任何人安装得到同一个二进制，0.x 的破坏性变更不会在不同机器上表现成不同的 bug。它零 npm 依赖，成本可忽略。根 `engines.node` 随之提到工具要求的下限，否则该字段在说谎。

拒绝全局安装。Maestro 正是全局安装形态，后果是每个开发者各自安装、代码里硬编码绝对路径、MCP 配置用裸命令导致必须额外配 PATH——已知脚枪，不复制第二遍。

**调用面是 CLI，不是 MCP。** 除与 ADR-0038 同向外，还有一条硬事实：其 MCP 不暴露 React DevTools 与 CDP 两组能力，走 MCP 就拿不到 React profiling，而那正是本次引入的最大增量。

## skill 拓扑

`verify-mobile` 保持其 job（定向验证：知道要验什么），只换驱动。另建 `diagnose-mobile` 承担探索巡检、bug 复现诊断、React re-render profile（不知道哪出问题）。

同工具、不同 job、两个 skill——与 web 侧 `verify` 与 `dogfood` 同构，两者也都用 agent-browser。合并会让一份正文同时教「按剧本验」和「漫游找未知」，两套判断互相渗透。

## Maestro 存量与准入

81 条既有 flow 留着能跑，**按需迁移，不批量删改**。它们可由 agent-device 自带的 Maestro 兼容引擎执行，实测有两类不兼容各影响 4 条；不支持的语法**响亮失败而非静默跳过**，故不存在「flow 绿了但断言没执行」这一最危险情形。

🔴 **不再新增本地验证形态的 flow。** 新增 Maestro flow 的准入是**不依赖 metro / dev-client 连接**且目标进 CI。判据的近似写在文件名里：绝大多数既有 flow 带 dev-client 标记，跑 expo-dev-client 且假定 App 已连上 metro，正是被取代的那类；少数跑 Release 构建、起手是裸 deeplink、无 metro 依赖的才是 e2e 形态。判据是**运行前置**而非某条命令的有无。

不设准入会让两栈并行永久化，那是最坏结果。

🔴 **2026-09-10 补记**：CI 既已裁决不做，「目标进 CI」这半条准入恒不成立 ⇒ 上述准入实际等价于**冻结**（不再新增任何 flow），按冻结读。见文末补记。

## 证据分级

复现证据（截图、录像、复现步骤）是**一等**，可直接进 tracker。性能数是**二等**，不进能力测试证据看板，也不进 [SIGLA-582 的长跑验收口径](../../tooling/mobile-performance/README.md)——那里的判官已钉死在 Apple 工具链加本仓自校准，掺入第三方采样等同换口径填绿。

agent-device 的 React profile 与 `tooling/mobile-performance/` **互补而非重叠**：后者是采样式聚合归因（React renderer 整体开销），前者是逐组件归因（哪个组件、多少毫秒、渲染几次、变的是哪个 prop 或第几个 hook）。掉帧与 hitch 在 simulator 上取不到，仍须真机——这是 Apple 工具链的限制，与本决策无关。

## 拒绝的方案

**用 agent-device 替换 Maestro 的全部三个角色**：拒绝——其 Maestro 兼容引擎是自研实现而非 Maestro runtime，语义等价性无保证；且工具本身 pre-1.0、7 个月 158 个版本并已执行过破坏性移除，把回归执行也押上去，赌注与信息量不匹配。

**维持 Maestro 兼任驱动**：拒绝——「回归资产」在现状下是意图不是事实：81 条 flow 零 CI，只有一条被证据看板实际执行，tag 体系仅一条 flow 使用。不再执行的 flow 是流水记录，不是资产。

**把 agent-device 接进证据看板**：拒绝——看板消费回归执行的产出，而 agent-device 承担驱动/探索；把一次性产物塞进回归通道违反本决策的判别式。ADR-0091 亦自列「Maestro adapter 明显复杂」为拒绝条件。

**用导出功能把 `.ad` 沉淀成 Maestro YAML**：拒绝——导出有损，且有损点正中本仓旧伤：输入命令会被导成点击加输入的组合，语义从替换变追加。保留该功能用于将来真上 CI 时的批量起草，届时须人工复核输入段。

**为迁就工具改 App**：拒绝——其应用事件注入需要配置 deep link 路由，不配。工具不得反向要求生产代码让步。

## 后果

- mobile 本地验证与诊断改由 agent-device 驱动；`verify-mobile` 改写，`diagnose-mobile` 新建（SIGLA-587）
- Maestro 在新分工下唯一的角色是回归执行，而该角色**当前是空的**（零 CI）。补 CI 曾定为必做（SIGLA-588），**2026-09-10 裁决不做**（成本不成比例，见文末补记）⇒ Maestro 一个角色都不占，冻结为「存量可跑、不再新增」
- 工具版本钉死，升级需人工过一遍两个 skill 的正文
- 评估 Maestro 兼容率必须连命令的**字段**一起扫，只扫命令名会漏

## 2026-09-10 补记：角色 3 不设载体，Maestro 冻结

SIGLA-588（Maestro 进 CI）已裁决 **不做**（票 Canceled）。故本 ADR 分给 Maestro 的「回归执行」角色**不设载体**。以下三条覆盖上文对应表述。

**理由是成本，不是技术受阻。** 现成可上 CI 的集合只有 3 条 flow（`sigla-580-release-smoke` / `-sheet-native` / `-slider-native`，共 53 步）。三个载体单次成本 $1.2（GitHub macOS runner）到 $3.5（EAS Workflows），Maestro Cloud 是 $250/设备/月；nightly 月账 $37–250。为 3 条 flow 不成比例。（同轮查实两条留档在 SIGLA-588：CI 目标应是 **iOS Simulator 构建**而非 `eas.json` 的 `preview`——前者零 Apple 凭据；本仓是 private repo，macOS 分钟按 10× 扣免费额度。）

1. **Maestro 冻结**：`apps/mobile/.maestro/` 的 81 条存量留着能跑（本地按需，或经 agent-device 的 Maestro 兼容引擎），**不再新增任何 flow**。上文「新增准入 = 不依赖 metro / dev-client + 目标进 CI」的后半条恒不成立，故准入等价于冻结。
2. **判别式改口**：上文「要重复跑走 Maestro」失效——没有重复执行通道了。需要重复执行的沉淀一律走 agent-device 的 `.ad`。
3. **不占角色 ≠ 零执行**：ADR-0091 的证据看板仍在本地跑 `markets-nav.devclient.yaml` 一条，零改动。那是残留用途，不是角色 3 的兑现。

本 ADR 其余部分（换驱动的理由、安装形态、skill 拓扑、存量处置、被拒方案）不受影响。
