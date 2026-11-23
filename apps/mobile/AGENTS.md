# apps/mobile — 原生 App（RN + Expo）

根 [`AGENTS.md`](../../AGENTS.md) 条律照旧；web 专属工具（`@sigla/uikit`、Tailwind v4、ego-browser、TanStack Router、`motion`）由下文取代。

## 定位

- RN + Expo，iOS 优先。消费各 context `.` 门内核，用 `src/ui` + `src/screens` 渲染（ADR-0033 / 0049）；样式 NativeWind v4 + Tailwind v3（ADR-0037）。
- 写能力（ADR-0177）：交易 action 由密钥金库静默档 agent 代签；master 只签 user-signed action，先过确认面 + user presence。读身份只读账户起步（ADR-0013）。只支持内置钱包（ADR-0182：助记词派生 / 导入私钥）。
- 一个 HL 网络一个 App（ADR-0303）：testnet = Sigla Testnet（`pro.sigla.mobile.testnet` / `sigla-testnet://`，dev client 与 preview 都是它）；mainnet = Sigla（`pro.sigla.mobile` / `sigla://`）。身份由 `appIdentity.ts` 按 `EXPO_PUBLIC_HL_NETWORK` 推出，见 README。skill / 深链示例默认用 testnet。
- `apps/web` 的「移动端 / `useIsMobile`」与 ADR-0021 / 0023 指响应式 web，与本目录无关。

## 边界（闸拦不住，靠这几条）

- 展示路径数量用 `formatSizeForDisplay`（sub-lot→"0"）；`formatSize` 会抛错。
- 金额格式化统一 `platform/format/`（含 `usd.ts`），全壳只此一处。
- `EXPO_PUBLIC_*` 直接写字面量 `process.env.EXPO_PUBLIC_X`；别名在 release 包不内联，运行时 undefined（`src/platform/network/AGENTS.md`）。
- 查出包日志只看尾部（`ship-testflight` skill）；不碰进程表——`ps aux` 会把 argv 里的凭据 dump 进上下文。
- 建号即登录（ADR-0362）：三入口建完号后经 `platform/users/signInAfterAccountCreation` 用金库登录预授权完成登录，失败安静降级、Chats 门兜底；无独立登录引导页。
- 🔒 私钥只住密钥金库，KV 层只存非秘密元数据；账户金融态（仓位 / 余额 / 订单 / PnL）不落盘缓存；mutation 断网当场失败、不补发。
- 🔴 下单票据数字框是签名活路径：`onBlur` 接 `market.roundToValidTick`，testnet QA 过才上生产。
- worklet、`SwipeTabs`、sheet 关闭行为对单测隐形：改完上机验（`verify-mobile`），测试绿不算。
- 统一聊天（ADR-0365）：正文只经 `RichText`；共用件在 `platform/chat/`。
- 图形栈上限两套（ADR-0120）：轻图手搓 `react-native-svg`，K 线 `react-native-webview` + vendored TradingView；引第三套先写新 ADR。
- 状态栏样式由 root Stack 的 `statusBarStyle` 按主题下发（ADR-0367）；不挂 `expo-status-bar` / RN `<StatusBar>`（VC-based 下 iOS 是 no-op），恒暗底的屏在路由上覆盖成 `"light"`。

## 落点（ADR-0053）

| 目录 | 装什么 |
|---|---|
| `app/` | Expo Router 文件路由（ADR-0036 / 0052）。路由文件 = 薄 wrapper：≤10 行，一行 `export { Xxx as default } from …`；装配与业务提交写进 `src/screens/<域>/` 容器 |
| `src/screens/<域>/` | 唯一业务 UI 归属：屏本体 + 子组件 / hook + sheet（body `*Sheet` + 数据装配容器）。根只留跨域占位（`Placeholder`）。`trade/`、`chart/` 另有 `AGENTS.md` |
| `src/ui/` | 自建组件库：不装业务、不读数据、不认路由。唯一入口 `ui/index.ts` |
| `src/platform/` | 壳级横切：Provider 挂 root / 纯函数格式化 / 身份（auth / i18n / deeplink / format / theme / market-picker …） |
| `src/types/` | `.d.ts` 垫片 |

两壳功能目录同构（ADR-0331 §3）：`screens/<面>/` 与 web `pages/<面>/` 同名同构，对照表见 `src/screens/AGENTS.md`；`pnpm arch:shell-symmetry` / `arch:shell-mirror` 拦新增不对称与同名 `.ts`。

bottom sheet 不是路由：由所属功能就地声明原生 sheet，不建 `app/*.tsx`、不挂 `<Stack.Screen>`。

## 单门

每行一条规则；细节在门旁文档，碰到该目录时读。

| 做什么 | 只走 | 细节 |
|---|---|---|
| 用 / 新建组件、字号、颜色、Gallery、iOS 原生控件 | `import { … } from "<…>/ui"` | `src/ui/AGENTS.md` |
| bottom sheet | `Sheet` + `useSheet` / `useSheetWith` | `src/ui/infra/sheet/AGENTS.md`（先例在同目录 `README.md`） |
| 列表 | `FlashList`；sheet 内 `SheetFlashList` | `src/ui/infra/flash-list/AGENTS.md` |
| 输入框 / 搜索框 | `Input` / `Field` / `SearchField` / `TextareaField` | `src/ui/primitives/input/AGENTS.md` |
| 键盘避让、数字键盘「完成」条 | `FormScrollView`；sheet 内 `SheetScrollView` | `src/ui/infra/form-scroll-view/AGENTS.md` |
| 横滑 tab | `SwipeTabs`（内容自撑高）/ `SwipePager`（填满父高） | `src/ui/infra/swipe-pager/AGENTS.md` |
| 图标 | `Icon` | `src/ui/primitives/icon/AGENTS.md` |
| 图片 | `expo-image`，显式 `cachePolicy="memory-disk"` | [`docs/images/README.md`](./docs/images/README.md) |
| 触觉 | `platform/haptics` 四个语义 API，白名单外不接 | `src/platform/haptics/AGENTS.md` |
| 本地存储 | `kvStore`（`platform/storage/kvStore`） | `src/platform/storage/AGENTS.md` |
| React Query 壳级档位、缓存持久化白名单 | `platform/query/` | `src/platform/query/AGENTS.md` |
| 路由形态、屏级数据需求 | `ScreenDemandBoundary`：屏常驻，失焦只断数据 | `src/platform/navigation/AGENTS.md` |
| 复数 / 插值文案写法、加语言 | `<Plural>` + 自带 CLDR 规则表 | `src/platform/i18n/AGENTS.md` |
| 动画、worklet | 裸 Reanimated 4；NativeWind 动画类禁用 | [`docs/animation/README.md`](./docs/animation/README.md) |

## 按需读

| 触发 | 去哪 |
|---|---|
| 怎么跑 / env / 校验命令 | [`README.md`](./README.md) |
| HL 协议实证（精度 / 字段 / staking / bridge） | [`FINDINGS.md`](./FINDINGS.md) |
| PRD / issue 切片 | [`.scratch/native-mobile-app/`](../../.scratch/native-mobile-app/) |
| 升级 / 新增依赖、钉版、`pnpm patch`、codegen 报错、库选型 | [`docs/dependencies/README.md`](./docs/dependencies/README.md) + ADR-0126（§4 已裁清单，§4.4 否决表） |
| 路由 / tab / overlay / deeplink | ADR-0036 + `app/` + `src/platform/deeplink/` |
| 样式 / NativeWind / metro transformer | ADR-0037 + `metro.config.js` / `babel.config.js` / `tailwind.config.js` / `global.css` |
| 内核 `.` 门导出缺口 | ADR-0049 + 对应 `contexts/<ctx>/` |
| 签名 / 写能力 | ADR-0177 + ADR-0178（原生确认面 + 原子批签）+ `src/platform/auth/`（`LocalAccountTree` / `MobileAccountProvider`）+ `src/platform/key-vault/` |
| 密钥金库原生模块（Rust 核心 / Keychain ACL / 错误码 / EAS 装 Rust）；自检页 `sigla-testnet://dev/key-vault` | [`modules/sigla-key-vault/rust/README.md`](./modules/sigla-key-vault/rust/README.md) + [spike FINDINGS](../../docs/spikes/key-vault-rust-expo-module/FINDINGS.md) §10 |
| 模拟器手动跑 | `run-mobile` skill（引擎 `scripts/ios-sim.sh`） |
| UI 验证 / 截图（agent-device） | iOS `verify-mobile`；Android `verify-android` |
| 巡检 / bug 诊断 / re-render profile | `diagnose-mobile` skill |
| 装 `.ipa` / 出 `.apk` / 发 TestFlight | `sideload-ios` / `build-apk` / `ship-testflight` skill |
| 设备档冒烟（泄漏、render-block） | `tooling/mobile-performance/`；口径见 `docs/animation/README.md` 与 `src/platform/navigation/AGENTS.md` |
| Maestro e2e：已冻结，存量可跑，新增重复执行走 `.ad` | [`.maestro/`](./.maestro/) + ADR-0116 文末补记 |
| 架构总图 / 其余 ADR | 根 [`ARCHITECTURE.md`](../../ARCHITECTURE.md) + [`docs/adr/`](../../docs/adr/) |

## 收尾校验

```bash
pnpm check --only gates                                    # 秒级闸；全量质量门在 CI
pnpm --filter mobile check-types                           # 类型
pnpm --filter mobile lint                                  # lint（整包）
pnpm --filter mobile exec vitest run                       # 单测
pnpm --filter mobile exec expo export --platform ios       # 编译层打包
```

UI 改动再走 `verify-mobile`（关键点截图）；Android 走 `verify-android`。

tsc 报路由字面量不可赋值 = `.expo/types/router.d.ts` 过期：`check-types` / `lint` task 会自动重生成；单独跑 `pnpm mobile:typed-routes`。
