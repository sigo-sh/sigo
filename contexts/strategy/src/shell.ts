// `@sigla/strategy/shell`：两壳**非渲染代码**与纯投影专用门（ADR-0323 §5 落地注 SIG-111，ADR-0341）。消费方：
// - 请求失败的判别（错误码 / 校验问题 / 脚本失败位置）：渲染期的查询 `error` 与写操作 promise 回调里的失败同一份判别；
// - 表单取值与即时校验、列表筛选、部署页 / 回测页 / 代码页的数字与投影：壳给在手的值，拿算好的结果只做格式化（ADR-0009）。
// 无 React / zustand；要订阅数据的走 `.` 门的 hook，类型也在 `.` 门。只放壳确有消费的名字。
export { readStrategyError } from "./infrastructure/client/strategyErrorInfo";
// 回测 / 启动表单的默认值、周期与费率档，开实盘设置步的即时校验（SIGLA-1883 / SIGLA-2053）
export { liveStartInputCheck, RUN_CONFIG_OPTIONS } from "./application/views/runConfigForm";
export { perpTakerFeeTierOf } from "./domain/value-objects/runConfig";
// 策略列表的筛选与计数（SIGLA-1881 / SIGLA-1883）
export { strategyListFilterView } from "./application/views/strategyListFilter";
export { dormantPausedCount } from "./domain/calculators/strategyListFilters";
// 部署页顶部的收益 / 回撤、能不能直接恢复、每日盈亏摘要、仓位偏差、下一根收盘、手续费合计、删 Bot 时在跑的部署
//（SIGLA-1882 / 1884 / 2053 / 2190）
export {
  botRunningDeploymentsOf,
  dailyPnlSummaryOf,
  deploymentStandingOf,
  nextCandleCloseOf,
  resumeGateOf,
  signedPositionOf,
  withTotalFees,
} from "./application/views/deploymentFigures";
export { marketDataWait, positionDriftComparison } from "./domain/calculators/deploymentStanding";
// 改名表单的即时校验（同服务端规则，2026-11-23 策略稿裁决 #5）
export { isValidStrategyName, STRATEGY_NAME_MAX_LENGTH } from "./application/views/strategyName";
// 部署 Events「Rule alert」行的规则名（2026-11-23 策略稿裁决 #11，两壳共用）
export { ruleNameOf } from "./domain/structured/ruleNames";
export { totalFees } from "./domain/calculators/strategyFigures";
// 代码逐行、两个版本的逐行对比、对话里点策略卡看到的摘要、回测净收益与跨度（SIGLA-1881 / 1882 / 2189）
export {
  backtestNetChangeOf,
  backtestSpanOf,
  sourceDiffOf,
  strategySummaryOf,
} from "./application/views/strategyScriptFigures";
export { scriptLines } from "./domain/calculators/scriptLines";
// 一组部署的运行 / 暂停 / 活跃计数与有无实盘 / 模拟（策略列表、详情、Bot 资料页，两壳共用）
export { runTally } from "./domain/calculators/runTally";
// 两壳共用的文案表与事件分类（SIG-160）：暂停 / 停止原因、回测失败、版本出处、部署事件里的几张原因表、风控限额代码判别
export {
  LIVE_SKIP_REASON,
  PAUSE_REASON,
  RESOLVED_STATUS,
  SKIP_REASON,
  STOP_REASON,
  backtestFailureLabel,
  isRiskLimitRejection,
  latestEvent,
  savedByLabel,
  savedByText,
} from "./headless/copy/strategyCopy";
// 观察点库的措辞（Gives / Reads / 「被谁用」一行，SIG-211 / SIG-213，两壳共用）
export { givesLabel, readsLabel, usageLine } from "./headless/copy/observationCopy";
// 观察点库「被谁用」：能否更新、列表与页头的提示、引用的策略数（SIG-211 / SIG-213，两壳共用）
export {
  canUpdateObservationUse,
  observationHasUpdate,
  observationLibraryHasUpdate,
  observationStrategyCount,
} from "./domain/calculators/observations/observationUsage";
// 模板选择区只放结构化模板（SIG-207）；回测报告里分钟行情观察点的数据起点（SIG-209），两壳共用
export { pickableTemplates } from "./domain/templates/templateChoices";
export { marketCoverageLines } from "./domain/calculators/observations/marketCoverage";
// 规则视图与直接编辑（SIG-210 / SIG-212，两壳共用）：只读「How it trades」的投影、编辑页的 reducer / 投影 / 保存入参 / 问题
// 映射、内置观察点目录。React 状态与保存请求在 `.` 门的 `useRuleEditor`。
export { ruleDraftDefinition, ruleIssuesOf } from "./application/views/rule-editor/issues";
export { ruleEditorReducer, ruleEditorStateOf } from "./application/views/rule-editor/reducer";
export { ruleEditorView, strategyRulesOf } from "./application/views/rule-editor/view";
export {
  BUILTIN_OBSERVATIONS,
  builtinObservationEntry,
  builtinObservationOf,
} from "./domain/structured/observationCatalog";
