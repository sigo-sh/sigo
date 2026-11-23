# SIGLA-579 React Compiler 发布包验证

Mobile 已按 Expo SDK 54 当前安装版本的官方入口启用 React Compiler。工程证据支持 Compiler 覆盖应用组件及导入的 workspace hooks，并在固定输入 A/B 中降低两市场的 React renderer 采样占用；证据不支持真机、签名交易或热稳定性结论，因此 SIGLA-579 仍需保持 In Progress。

## 接入与版本

- 唯一产品开关：`apps/mobile/app.json` 的 `expo.experiments.reactCompiler=true`。遵循 [Expo React Compiler 指南](https://docs.expo.dev/guides/react-compiler/)；SDK 54 会由 `babel-preset-expo` 根据 Metro caller 挂 compiler，不在 `babel.config.js` 重复注册。
- 已安装版本：Expo `54.0.35`、React Native `0.81.4`、React `19.1.0`、`babel-plugin-react-compiler` `1.0.0`；未升级依赖，lockfile 未变。React 目标为 `19`，与 [React Compiler 安装说明](https://react.dev/learn/react-compiler/installation)一致。
- Vitest preset 原先已经启用 Compiler，只继续承担行为回归；它的执行成本没有被拿来证明发布包收益。
- 没有新增手写 `memo` / `useMemo` / `useCallback`。NativeWind 的 `react-native-css-interop/jsx-runtime` 与 Reanimated worklet 转换均在同一实际 Babel 变换中保留。

## 覆盖与发布产物

[机器报告](./evidence/SIGLA-579-compiler-coverage.json)以 Expo config 生成 production/iOS/Hermes Metro caller，再用实际 `babel.config.js` 转换四个交易热组件和 perps/spot 四个 workspace hooks：**8/8 出现 compiler runtime 与 memo cache 调用**。另跑官方 healthcheck，487/487 components 编译成功，未报告 incompatible library。

两次 `expo export --platform ios --clear --source-maps` 只切换上述开关：

| 条件 | Source-map modules | Hermes bytes | SHA256 | compiler runtime modules |
| --- | ---: | ---: | --- | --- |
| off | 6770 | 13,233,308 | `a1a6299b3f4e9738cce4f5b03b9b1266dce7c1ae042f51141ff93a2fb06fa56d` | 无 |
| on | 6772 | 13,507,588 | `20aa3344178cce00764d7671d91e805800361149e1f81c99ce5e3144d268b93e` | `react/compiler-runtime.js` + production runtime |

真实 Xcode `Release-iphonesimulator` 构建成功，embed 命令为 `export:embed --dev false`，日志明确输出 `React Compiler enabled`。产物 `pro.sigla.mobile` 1.0.0 (1)，`main.jsbundle` 为 Hermes bytecode v96、21,721,698 bytes、SHA256 `c69dc1de768c6debe6a62f3a6542886a3bcaed2c7961b1a561b81c89831b270a`；universal simulator executable SHA256 `8b7a693216af36b06a64e7ccb669962f9460c932a59b29529013c3af42bdec10`。它已实际覆盖安装、启动并跑冒烟，不是只做 config 检查。

明确未覆盖：Expo 按 `isNodeModule` 排除的第三方依赖；React-free domain/application 函数；由 worklets plugin 单独序列化的 worklet callback。后两项分别不是 React Compiler 目标，或由另一编译链负责；worklet 的宿主组件仍可编译。

## 固定输入单变量 A/B

[脱敏对比](./evidence/SIGLA-579-comparison.json)沿用 SIGLA-571 revision 2 的两市场时间线，同一 iPhone 17 simulator / iOS 26.5、同一 production/minified Hermes Metro bundle 条件，唯一产品变量为 Compiler off/on。每市场在 ticks 150–249 与 800–899 做约 20 秒 Hermes sampling；原生挂载另由注入探针计 `RCTMountingManager.performTransaction`。交互为真实 Markets → Trade → Markets UI journey，行情与账户输入是 synthetic。下表的“提交”特指 React host `completeRoot` 的同步 native commit，不是 exchange 下单；后者属于签名活路径，按实际条件记为 omitted。

| 市场 | domain compute | React render | native commit（提交） | native mount 次数 / 总耗时 | 无 profiler P95 |
| --- | ---: | ---: | ---: | ---: | ---: |
| BTC | 211.080 → 198.834ms（-5.8%） | 4979.066 → 3398.657ms（-31.7%） | 1719.695 → 1429.486ms（-16.9%） | 606 → 504（-16.8%）/ -11.9% | 50.498 → 39.015ms（-22.7%） |
| HYPE/USDC | 90.490 → 67.857ms（-25.0%） | 2904.708 → 2213.710ms（-23.8%） | 890.030 → 813.396ms（-8.6%） | 396 → 398（+0.5%）/ -1.2% | 27.819 → 24.976ms（-10.2%） |

不改善也保留：BTC on 有一个 3001.723ms JS-delay 离群点，max 比 off 的 272.201ms 差；HYPE/USDC mount 次数持平、mount P95 +3.3%；notification/other bucket 方向混合。domain 是 React-free，观测差异不归功于 Compiler。采样、探针和 simulator 噪声使这些结果只能作为方向性工程证据，不能外推到温升、耗电或真机长期 P95。

两次完整订单旅程因 Maestro 交互超过 120 秒固定测量门而被 runner 正确判无效，没有混入性能表。随后在 Compiler-on 环境单独完成 perps/spot 价格输入、盘口回填、settings sheet 关闭/重开、数量输入、确认 sheet 展开/取消；该兼容性验证不计时，也不写 exchange。

## 流程验证与证据等级

| 验证 | 结果 | 等级 / 边界 |
| --- | --- | --- |
| Markets、Perps/Spot 切换、Markets → Trade | 通过 | real simulator UI；行情网络或 synthetic（按轮次区分） |
| BTC perps + HYPE/USDC spot 输入、盘口点价、settings、确认/取消 | 通过 | synthetic fixed input；真实 UI，exchange write 禁止 |
| 已登录账户外壳、钱包详情/登录方式、登出确认取消、收款 QR | Compiler-on dev-client 通过 | real simulator session；非签名写入 |
| theme light/dark/system、重启持久化 | 通过 | real simulator UI；首次失败因前一 flow 留在 spot market，显式回 BTC 后复跑通过 |
| zh-CN 切换、Trade 重渲染、恢复 English | 通过 | real simulator UI；最初使用空 ja-JP catalog 的 flow 失败并废弃，改验真实有内容的 zh-CN |
| unsigned native Release 安装/启动、Markets、spot deeplink | 通过 | real Release-iphonesimulator product |
| native Release Portfolio/account | loading，未通过 | partial；Compiler-on dev-client 同流程通过，Release 外部数据门未就绪 |
| testnet approveAgent / approveBuilderFee / 最终订单签名 | 未执行 | omitted；缺目标物理 iPhone 17、可安装签名 Release 与签名条件 |

原始 trace、transport、export、Xcode log、Maestro 日志和截图位于 `/Users/ziyi/sigla-evidence/SIGLA-579/`，不会提交凭据或庞大原始产物。报告使用 real / synthetic / partial / omitted 分级，Compiler 不替代 SIGLA-572 的 30 分钟物理设备采样。

## 残余阻塞

SIGLA-572 尚未提供目标物理 iPhone 17、可安装且可签名的 Release 与测试签名条件。故真实 Release 的登录/交易 readiness、testnet 签名活路径、30 分钟稳态 P95、thermal/energy 指标均为 omitted。Release simulator 的 account loading 也需在具备上述真实 Release 条件时复核。以上使票面全部 AC 尚未真实满足，不能转 Done。
