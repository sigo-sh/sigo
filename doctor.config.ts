import type { ReactDoctorConfig } from "react-doctor";

/**
 * react-doctor 配置 —— 见 ADR-0020。
 *
 * 定位：agent 时刻护栏（`.claude/skills/react-doctor` + `pnpm doctor`）；CI 的 react-doctor job 用同一份配置
 * 离线跑增量（scripts/ci-react-doctor.mjs，ADR-0308 §4），不进 husky。
 * 人类卡口走既有 eslint/typecheck baseline，这里不重复。
 *
 * 这里只做「本仓库特有」的偏离；其余走 react-doctor 默认（已相当克制，
 * nextjs/rn/server/firebase/supabase/redux/jotai 等规则因无匹配代码天然不触发）。
 */
const config: ReactDoctorConfig = {
  ignore: {
    // 砍掉非 app 代码扫描（占默认全量噪音的 ~75%）。
    files: [
      "**/docs/**", // 设计稿 mockup / PRD / spike —— 非生产代码
      "**/vendor/**", // charting-library 等 vendored 第三方 bundle
      // Gallery 故事文件（`ui/AGENTS.md` 决策 7）：一屏内的 Demo 组件按 `defineStory` 契约与 story 同文件声明，
      // 不是生产组件、不进 App 产物（mainnet 包整体剔除）。no-multi-comp / only-export-components 在此为结构误报。
      "**/*.gallery.tsx",
    ],
  },

  rules: {
    // ── 顶撞架构，必关 ──
    // 本仓库以 bounded-context 的 `index.ts`（Published Language）为跨 context 唯一入口，
    // context 内部也广泛用 barrel 收口领域分层。no-barrel-import 的「bundle size」诉求
    // 与该架构基石直接冲突。见 ADR-0007 / CONTEXT-MAP.md。
    "react-doctor/no-barrel-import": "off",

    // ── 架构级误报，必关 ──
    // 本项目是 HL 下游 WS 推送客户端：写操作（下单/平仓/出入金/approve*）的结果经
    // 共享 WS 频道（openOrders/clearinghouseState/userFills，ADR-0008）或自有 refresh()
    // 推送刷新，而非 React Query 缓存 invalidate。少数真用 React Query 的（usePositionTpsl）
    // 把 invalidateQueries 放在 .mutate(vars,{onSuccess}) 调用点回调里，该规则静态分析追不到。
    // 8/8 命中全为误报 → 规则的检测模型不适配本仓库写模型，关闭。
    "react-doctor/query-mutation-missing-invalidation": "off",

    // ── 纯风格洁癖，关 ──
    // JSX.Element → React.ReactNode 的偏好。团队无此约定，且默认标 error 会大量虚高严重度。
    "react-doctor/no-jsx-element-type": "off",

    // ── UI kit 系统性误报，降 warn（不整条关，保留真 raw-text 崩溃信号）──
    // apps/mobile/src/ui 的视觉原语（Tag/Coin/Row/Button…）均「内部包 <Text>」（见 Tag.tsx），
    // `<Tag>{`${x}×`}</Tag>` 的文本其实落在 Tag 内部 Text 里、绝不会崩。但 rn-no-raw-text 看不穿
    // 自定义组件，凡 `<原语>{模板字面量}` 一律误报为「raw text outside Text」（规则自带 test-noise
    // 标签）。整条关会丢掉真·裸文本崩溃的护栏价值 → 降 warn：保留可见信号、不 hard-fail gate。
    "react-doctor/rn-no-raw-text": "warn",
  },
};

export default config;
