# 依赖更新与安全审计（ADR-0333 §7）

三件事、三个入口，互不替代：

| 谁 | 干什么 | 判官 / 结果 |
| --- | --- | --- |
| **Renovate**（GitHub App） | 每周一批依赖 / Actions / cargo 的 PR（`renovate.json5`） | `ci-ok` 绿才合；只 devDependencies 的 patch 自动合 |
| **`security-audit.yml`** | 每晚 `pnpm audit --audit-level=high` 对 develop HEAD | 红了**只通知**（Actions 失败 + job summary），不挡 PR、不挡部署 |
| **`key-vault-rust.yml`** | 每周 `cargo deny` + Rust 核心回归 | 旧有链路，不在本文范围 |

「红只通知」的根据：新公告是外部世界出的，与本仓改没改代码无关，不该连带挡住修复版发布（ADR-0316 §6 里 nightly 红是挡部署的，ADR-0333 §7 因此把 audit 单开一份 workflow）。

## Renovate

- **装 App 是一次性人工步骤**：在 GitHub 给 `siglahq/sigla` 装 Renovate App，只授权这一个仓库。装完它读默认分支（`develop`）上的 `renovate.json5`，出 Onboarding PR；合入即生效。**agent 不做这一步**。
- **配置在哪**：根 `renovate.json5`。改了要能过 `npx --yes --package renovate renovate-config-validator renovate.json5`（在仓库外跑：根 `package.json` 的 `devEngines` 会让 `npx` 在本仓内直接拒绝执行）。
- **首期范围**：只 `devDependencies`（逐条见配置文件里的注释）；`dependencies` / `optionalDependencies` / `peerDependencies` 先关，稳定两周后另开票放开。
- **PR 怎么合**：`devDependencies` 的 patch 由 Renovate 自己等 `ci-ok` 绿后合（`platformAutomerge: false`，GitHub Free 私有库没有分支保护）。其余（minor / major / Actions / cargo）开 PR 走人工：看 `ci-ok` 结论，红了照下面「audit 红怎么处理」同款分诊，别按依赖生态猜。
- **Expo SDK 管理的包不跟 Renovate**（`expo` / `expo-*` / `@expo/*` / `react-native*` / `@react-native/*` 全关）：升 SDK 走 `npx expo install --check`，抬出 SDK 区间会炸 Metro autolinking。改 SDK 版本要两壳实测（web 走 `verify`，mobile 走 `verify-mobile`）。
- **`catalog` 里单版本钉死的包**（`wrangler` / `@cloudflare/vitest-pool-workers`）也不跟：hoisted 布局下根 `node_modules/.bin` 只有一份，混版本会让 bot 的 workerd 起不来（闸见 `scripts/toolchain-single-version.mjs`，SIGLA-2509）。升级要同时改 `pnpm-workspace.yaml` 的 `catalog` 并跑 Workers 包的测试。
- **一票否决的东西不要写进配置**：需要「这版不许升」时优先在 PR 上留评论并关票，别把包名加进 `enabled: false`——关掉的包以后没有任何信号提醒你它过期了。

## audit 红怎么处理

`security-audit.yml` 每晚跑一次，手动补跑：Actions → Security Audit → Run workflow（`ref` 默认 `develop`）。workflow 里的命令是 `pnpm audit --audit-level=high --ignore-registry-errors`——公告库抖动（5xx / 超时）不等于有漏洞，红只留给真公告。本地同款命令（不带那个 flag 也行）：

```bash
pnpm audit --audit-level=high
```

红了按顺序分诊，**每条 high / critical 二选一，不许放着**：

1. **能升就升**。优先在现有 semver 区间内升（`pnpm up <pkg>` 或 `pnpm.overrides` 抬到修复版本）；升完跑受影响包的测试，本地确认锁文件变更没炸。
2. **升不动的，进忽略表**。两步都要做：
   - 把 GHSA 号写进根 `package.json` 的 `pnpm.auditConfig.ignoreGhsas`（`pnpm audit` 认这个字段）；
   - 在下面「忽略项登记表」加一行，写**理由**与**到期日**（默认 90 天）。

   理由要写清「为什么不升」：上游还没发修复版本 / 升级要跨大版本且连带两壳实测 / 只在构建期工具链里、不进运行时产物。写「暂时忽略」等于没写。
3. 到期日到了还没升：要么这一轮把它升掉，要么更新理由与到期日（续期也要写为什么）。**续期不是免死金牌**：同一 GHSA 连续两次原样续期，就该开票专门做那次升级。

跑在自建 runner 上、`permissions: contents: read`、不引用任何部署 secret；红了不开票，按 [`issue-tracker.md`](./issue-tracker.md) 手动开。

## 2026-11-18 落地时的一次性处置

本票落地时 `pnpm audit --audit-level=high` 实测：**392 条公告**（41 low / 167 moderate / 174 high / 10 critical，按 advisory 条目计；去重后 118 个 high+critical GHSA），全部落在传递依赖上。当时升掉了运行链上与易升的一批（区间内升级或 `pnpm.overrides` 抬到修复版本）：

| 包 | 处置 | 解掉的公告 |
| --- | --- | --- |
| `@tanstack/react-start` / `@tanstack/react-router` | 区间内升级（`^1.168.0` → 1.169.5 / 1.170.46） | critical：Start server-function 反射型 XSS |
| `@tanstack/router-core` | `pnpm.overrides` → `^1.171.39`（升 start 后 web 里出现一份 1.171.13 的嵌套副本，prerender 报 `_getRenderedMatches` 缺导出；统一到一份） | 构建期；不是安全公告，是上面升级的必要配套 |
| `seroval`（router-core） | `pnpm.overrides` `seroval@>=1 <1.8.2` → `^1.8.2` | critical / high：序列化相关 |
| `axios`（clob-client / allure） | `pnpm.overrides` `axios@>=1 <1.21.1` → `^1.21.1` | 5 条 high：代理绕过 / ReDoS / 原型污染 |
| `ws`（viem / ethers；metro / react-native / dev-middleware / react-devtools-core） | `pnpm.overrides` 按 major 分两条：`ws@>=8 <8.23.0` → `^8.23.0`、`ws@>=7 <7.5.11` → `^7.5.11`（7.x 链留在 7.x） | high：分片内存耗尽 DoS |
| `shell-quote`（react-devtools-core） | `pnpm.overrides` `shell-quote@>=1 <1.11.0` → `^1.11.0` | critical：命令注入 |
| `nanoid` / `postcss` / `browserslist` | `pnpm.overrides` 只抬同 major 的漏洞区间：`nanoid@>=3 <3.3.18`、`postcss@>=8 <8.5.18`、`browserslist@>=4 <4.28.7`（`agents` 的 nanoid 5.x 本就在修复版，不动） | high：CPU 死循环 / 路径穿越 / 内存增长 |

**override 一律写成「包@漏洞区间」selector，不跨 major。** 裸写 `"ws": "^8.23.0"` 会把依赖 `ws@^7` 的 metro / react-native 强行换成 8.x、把 `agents` 依赖的 `nanoid@^5` 降成 3.x——构建可能还过，运行时 API 不兼容是迟早的事。同 major 内没有修复版的（`postcss` 5.x，见下），不 override，进忽略表。

`postcss` 5.x（`svg-sprite-loader` → `svg-baker` / `postcss-prefix-selector` 链）**没有 override**：两条 GHSA（`GHSA-r28c-9q8g-f849` / `GHSA-6g55-p6wh-862q`）的修复只在 8.5.x，5.x 无修复版；强抬到 8 等于替上游跨三个 major。这条链只在 web 构建期处理 SVG sprite，不进运行时产物，进忽略表（两条 GHSA 也同时覆盖 8.x 的副本，8.x 已由上面的 override 抬到修复版，忽略表只为 5.x 兜底）。

`zod` 已统一到 4.6.7（SIG-187，提交 `4a5310d0d6`）：去掉 `pnpm.overrides` 的 `bot>zod` 钉死，eval cassette 已按新 tool 入参 schema 重录。仓内只剩 `zod@3.25.76` 由 `@cloudflare/vitest-pool-workers` 自带，全局 override 会报 `z.ostring is not a function`，不动。`renovate.json5` 里 `matchPackageNames: ["zod"]` 的 `enabled: false` 规则仍在（注释还写着已删的 4.4.3 钉死），所以 Renovate 目前不提 zod 升级 PR；要恢复自动升级须删这条规则，并接受每次升级都可能要重录 eval cassette。

剩下 **94 个 high + critical GHSA**（全部在开发 / 构建 / 打包工具链的传递依赖里，不进运行时产物）进忽略表，到期日统一 **2027-02-18**。其中值得优先处理的三个方向：`undici`（Workers 测试池 / wrangler）、`sharp`（mobile 构建期）、`@xmldom/xmldom`（EAS / electron-builder 打包链）——它们需要跨上游大版本，不是本票能顺手做完的。

落地后 `pnpm audit --audit-level=high` 退出 0，输出为 `337 vulnerabilities found / Severity: 41 low | 144 moderate | 145 high (110 ignored) | 7 critical (6 ignored)`——high / critical 全部命中忽略表，剩的 low / moderate 不设闸、不登记。

## 忽略项登记表

规则：一行一个 GHSA；`到期日`到了要重新决定（升 / 续期并更新本行）。`引入路径` 是顶层链路，方便判断改哪个上层包才解掉。

<!-- audit-ignores:start -->
| GHSA | 包 | 严重度 | 修复版本 | 引入路径（顶层） | 理由 | 到期日 |
| --- | --- | --- | --- | --- | --- | --- |
| `GHSA-27p8-2357-5qqv` | `@xmldom/xmldom` | high | `>=0.9.12` | apps__desktop>electron-builder, apps__mobile>eas-cli | EAS / electron-builder 打包链传递依赖；升级随 Expo SDK 与 electron 大版本 | 2027-02-18 |
| `GHSA-2v35-w6hq-6mfw` | `@xmldom/xmldom` | high | `>=0.8.13` | apps__mobile>eas-cli | EAS 工具链（eas-cli）传递依赖；升级随 Expo SDK 走 `npx expo install --check` | 2027-02-18 |
| `GHSA-3px3-54cx-rmw9` | `@xmldom/xmldom` | high | `>=0.9.12` | apps__desktop>electron-builder | 桌面打包工具链（electron-builder / electron）传递依赖；修复要跟 electron 大版本 | 2027-02-18 |
| `GHSA-4w3w-2rp5-g8jm` | `@xmldom/xmldom` | high | `>=0.8.14` | apps__mobile>eas-cli, apps__desktop>electron-builder | EAS / electron-builder 打包链传递依赖；升级随 Expo SDK 与 electron 大版本 | 2027-02-18 |
| `GHSA-6mj3-qw4j-hgrw` | `@xmldom/xmldom` | high | `>=0.9.12` | apps__desktop>electron-builder | 桌面打包工具链（electron-builder / electron）传递依赖；修复要跟 electron 大版本 | 2027-02-18 |
| `GHSA-8344-3jmq-59r6` | `@xmldom/xmldom` | high | `>=0.9.12` | apps__desktop>electron-builder, apps__mobile>eas-cli | EAS / electron-builder 打包链传递依赖；升级随 Expo SDK 与 electron 大版本 | 2027-02-18 |
| `GHSA-93r5-fhx6-vmg9` | `@xmldom/xmldom` | high | `>=0.9.12` | apps__desktop>electron-builder, apps__mobile>eas-cli | EAS / electron-builder 打包链传递依赖；升级随 Expo SDK 与 electron 大版本 | 2027-02-18 |
| `GHSA-965w-775f-mr7g` | `@xmldom/xmldom` | high | `>=0.9.12` | apps__desktop>electron-builder, apps__mobile>eas-cli | EAS / electron-builder 打包链传递依赖；升级随 Expo SDK 与 electron 大版本 | 2027-02-18 |
| `GHSA-c7q8-3ch8-vqpv` | `@xmldom/xmldom` | high | `>=0.9.12` | apps__desktop>electron-builder, apps__mobile>eas-cli | EAS / electron-builder 打包链传递依赖；升级随 Expo SDK 与 electron 大版本 | 2027-02-18 |
| `GHSA-f6ww-3ggp-fr8h` | `@xmldom/xmldom` | high | `>=0.8.13` | apps__mobile>eas-cli | EAS 工具链（eas-cli）传递依赖；升级随 Expo SDK 走 `npx expo install --check` | 2027-02-18 |
| `GHSA-g53g-w8rj-fmg7` | `@xmldom/xmldom` | high | `>=0.9.11` | apps__desktop>electron-builder | 桌面打包工具链（electron-builder / electron）传递依赖；修复要跟 electron 大版本 | 2027-02-18 |
| `GHSA-j759-j44w-7fr8` | `@xmldom/xmldom` | high | `>=0.8.13` | apps__mobile>eas-cli | EAS 工具链（eas-cli）传递依赖；升级随 Expo SDK 走 `npx expo install --check` | 2027-02-18 |
| `GHSA-vr34-hp96-76pp` | `@xmldom/xmldom` | high | `>=0.9.12` | apps__desktop>electron-builder | 桌面打包工具链（electron-builder / electron）传递依赖；修复要跟 electron 大版本 | 2027-02-18 |
| `GHSA-w2rr-34g9-rvrj` | `@xmldom/xmldom` | high | `>=0.8.14` | apps__mobile>eas-cli, apps__desktop>electron-builder | EAS / electron-builder 打包链传递依赖；升级随 Expo SDK 与 electron 大版本 | 2027-02-18 |
| `GHSA-wh4c-j3r5-mjhp` | `@xmldom/xmldom` | high | `>=0.8.12` | apps__mobile>eas-cli | EAS 工具链（eas-cli）传递依赖；升级随 Expo SDK 走 `npx expo install --check` | 2027-02-18 |
| `GHSA-x4fp-j954-r2f4` | `@xmldom/xmldom` | high | `>=0.8.15` | apps__mobile>eas-cli, apps__desktop>electron-builder | EAS / electron-builder 打包链传递依赖；升级随 Expo SDK 与 electron 大版本 | 2027-02-18 |
| `GHSA-x6wf-f3px-wcqx` | `@xmldom/xmldom` | high | `>=0.8.13` | apps__mobile>eas-cli | EAS 工具链（eas-cli）传递依赖；升级随 Expo SDK 走 `npx expo install --check` | 2027-02-18 |
| `GHSA-7q85-xj36-vmfc` | `adm-zip` | high | `>=0.6.1` | .>allure | 测试报告生成器（allure）传递依赖，不进运行时产物 | 2027-02-18 |
| `GHSA-8238-w5pm-2374` | `adm-zip` | high | `>=0.6.1` | .>allure | 测试报告生成器（allure）传递依赖，不进运行时产物 | 2027-02-18 |
| `GHSA-j5f4-cc29-5x44` | `adm-zip` | high | `>=0.6.1` | .>allure | 测试报告生成器（allure）传递依赖，不进运行时产物 | 2027-02-18 |
| `GHSA-rcw4-f5rp-g42v` | `adm-zip` | high | `>=0.6.1` | .>allure | 测试报告生成器（allure）传递依赖，不进运行时产物 | 2027-02-18 |
| `GHSA-xcpc-8h2w-3j85` | `adm-zip` | high | `>=0.6.0` | .>allure | 测试报告生成器（allure）传递依赖，不进运行时产物 | 2027-02-18 |
| `GHSA-27r3-jxmh-p828` | `body-parser` | high | `>=1.20.9` | apps__mobile>expo-atlas | Expo devtools（atlas）传递依赖 | 2027-02-18 |
| `GHSA-3jxr-9vmj-r5cp` | `brace-expansion` | high | `>=2.1.2` | apps__desktop>electron-builder, .>@eslint/eslintrc | 桌面打包工具链（electron-builder / electron）传递依赖；修复要跟 electron 大版本 | 2027-02-18 |
| `GHSA-6j4f-fj2g-mc7p` | `brace-expansion` | high | `>=1.1.19` | .>@eslint/eslintrc, apps__desktop>electron-builder | 桌面打包工具链（electron-builder / electron）传递依赖；修复要跟 electron 大版本 | 2027-02-18 |
| `GHSA-mh99-v99m-4gvg` | `brace-expansion` | high | `>=1.1.17` | .>@eslint/eslintrc, apps__desktop>electron-builder | 桌面打包工具链（electron-builder / electron）传递依赖；修复要跟 electron 大版本 | 2027-02-18 |
| `GHSA-qhr7-859c-m2p7` | `brace-expansion` | high | `>=1.1.20` | .>@eslint/eslintrc, apps__desktop>electron-builder | 桌面打包工具链（electron-builder / electron）传递依赖；修复要跟 electron 大版本 | 2027-02-18 |
| `GHSA-rgw5-rvv9-x895` | `brace-expansion` | high | `>=5.0.9` | .>@tanstack/eslint-plugin-query, apps__desktop>electron-builder | 桌面打包工具链（electron-builder / electron）传递依赖；修复要跟 electron 大版本 | 2027-02-18 |
| `GHSA-grv7-fg5c-xmjg` | `braces` | high | `>=3.0.3` | apps__web>svg-sprite-loader | web 构建期工具传递依赖，不进运行时产物 | 2027-02-18 |
| `GHSA-vc2v-76pw-4v95` | `compression` | high | `>=1.8.2` | apps__mobile>expo-atlas | Expo devtools（atlas）传递依赖 | 2027-02-18 |
| `GHSA-qr28-fpjm-wq7f` | `decode-uri-component` | high | `>=0.5.1` | apps__mobile>@react-navigation/core | React Navigation 传递依赖；修复版本跨 major，上游 query-string 仍钉 `^0.2` | 2027-02-18 |
| `GHSA-cg2g-xh64-v4q7` | `dompurify` | critical | `>=3.4.17` | .>allure | 测试报告生成器（allure）传递依赖，不进运行时产物 | 2027-02-18 |
| `GHSA-mrv2-3pqr-j5jr` | `dompurify` | high | `>=3.4.17` | .>allure | 测试报告生成器（allure）传递依赖，不进运行时产物 | 2027-02-18 |
| `GHSA-jr5w-w6x2-84p9` | `electron` | high | `>=44.9.1` | apps__desktop>electron | 桌面打包工具链（electron-builder / electron）传递依赖；修复要跟 electron 大版本 | 2027-02-18 |
| `GHSA-4c8g-83qw-93j6` | `fast-uri` | high | `>=3.1.3` | .>@commitlint/cli | 提交约束工具（commitlint）传递依赖，只在本地钩子 / CI 校验跑 | 2027-02-18 |
| `GHSA-7p8r-x3mc-p8w7` | `fast-uri` | high | `>=3.1.5` | .>@commitlint/cli | 提交约束工具（commitlint）传递依赖，只在本地钩子 / CI 校验跑 | 2027-02-18 |
| `GHSA-f65p-4m7j-42xc` | `fast-uri` | high | `>=3.1.6` | .>@commitlint/cli | 提交约束工具（commitlint）传递依赖，只在本地钩子 / CI 校验跑 | 2027-02-18 |
| `GHSA-fph4-wmhf-6fwf` | `fast-uri` | high | `>=3.1.6` | .>@commitlint/cli | 提交约束工具（commitlint）传递依赖，只在本地钩子 / CI 校验跑 | 2027-02-18 |
| `GHSA-jqff-g426-hqxp` | `fast-uri` | high | `>=3.1.6` | .>@commitlint/cli | 提交约束工具（commitlint）传递依赖，只在本地钩子 / CI 校验跑 | 2027-02-18 |
| `GHSA-qw65-cvwx-89v3` | `fast-uri` | high | `>=3.1.7` | .>@commitlint/cli | 提交约束工具（commitlint）传递依赖，只在本地钩子 / CI 校验跑 | 2027-02-18 |
| `GHSA-v2hh-gcrm-f6hx` | `fast-uri` | high | `>=3.1.4` | .>@commitlint/cli | 提交约束工具（commitlint）传递依赖，只在本地钩子 / CI 校验跑 | 2027-02-18 |
| `GHSA-8r5x-fm3f-whwj` | `handlebars` | critical | `>=4.7.10` | .>allure | 测试报告生成器（allure）传递依赖，不进运行时产物 | 2027-02-18 |
| `GHSA-p8wg-vrv2-v86f` | `handlebars` | critical | `>=4.7.10` | .>allure | 测试报告生成器（allure）传递依赖，不进运行时产物 | 2027-02-18 |
| `GHSA-4528-x5fx-h6hg` | `joi` | high | `>=17.13.9` | apps__mobile>eas-cli | EAS 工具链（eas-cli）传递依赖；升级随 Expo SDK 走 `npx expo install --check` | 2027-02-18 |
| `GHSA-6h2x-m376-mqjq` | `joi` | high | `>=17.13.7` | apps__mobile>eas-cli | EAS 工具链（eas-cli）传递依赖；升级随 Expo SDK 走 `npx expo install --check` | 2027-02-18 |
| `GHSA-2883-xcg3-v3hh` | `js-yaml` | high | `>=3.15.2` | apps__mobile>eas-cli, .>@commitlint/cli | EAS 工具链（eas-cli）传递依赖；升级随 Expo SDK 走 `npx expo install --check` | 2027-02-18 |
| `GHSA-5p4m-2wfm-xmqj` | `js-yaml` | high | `>=3.15.1` | apps__mobile>eas-cli, .>@commitlint/cli | EAS 工具链（eas-cli）传递依赖；升级随 Expo SDK 走 `npx expo install --check` | 2027-02-18 |
| `GHSA-gfr2-rv44-r23c` | `markdown-it` | high | `>=14.3.3` | .>allure | 测试报告生成器（allure）传递依赖，不进运行时产物 | 2027-02-18 |
| `GHSA-r7fv-28h4-cvq7` | `markdown-it` | high | `>=14.3.2` | .>allure | 测试报告生成器（allure）传递依赖，不进运行时产物 | 2027-02-18 |
| `GHSA-23c5-xmqv-rm74` | `minimatch` | high | `>=5.1.8` | apps__desktop>electron-builder | 桌面打包工具链（electron-builder / electron）传递依赖；修复要跟 electron 大版本 | 2027-02-18 |
| `GHSA-3ppc-4f35-3m26` | `minimatch` | high | `>=5.1.7` | apps__desktop>electron-builder | 桌面打包工具链（electron-builder / electron）传递依赖；修复要跟 electron 大版本 | 2027-02-18 |
| `GHSA-7r86-cg39-jmmj` | `minimatch` | high | `>=5.1.8` | apps__desktop>electron-builder | 桌面打包工具链（electron-builder / electron）传递依赖；修复要跟 electron 大版本 | 2027-02-18 |
| `GHSA-2328-f5f3-gj25` | `node-forge` | high | `>=1.4.0` | apps__mobile>eas-cli | EAS 工具链（eas-cli）传递依赖；升级随 Expo SDK 走 `npx expo install --check` | 2027-02-18 |
| `GHSA-554w-wpv2-vw27` | `node-forge` | high | `>=1.3.2` | apps__mobile>eas-cli | EAS 工具链（eas-cli）传递依赖；升级随 Expo SDK 走 `npx expo install --check` | 2027-02-18 |
| `GHSA-5gfm-wpxj-wjgq` | `node-forge` | high | `>=1.3.2` | apps__mobile>eas-cli | EAS 工具链（eas-cli）传递依赖；升级随 Expo SDK 走 `npx expo install --check` | 2027-02-18 |
| `GHSA-5m6q-g25r-mvwx` | `node-forge` | high | `>=1.4.0` | apps__mobile>eas-cli | EAS 工具链（eas-cli）传递依赖；升级随 Expo SDK 走 `npx expo install --check` | 2027-02-18 |
| `GHSA-5x38-2vff-x55p` | `node-forge` | high | `>=1.4.1` | apps__mobile>eas-cli | EAS 工具链（eas-cli）传递依赖；升级随 Expo SDK 走 `npx expo install --check` | 2027-02-18 |
| `GHSA-6qrw-m8cv-hcxf` | `node-forge` | high | `>=1.4.1` | apps__mobile>eas-cli | EAS 工具链（eas-cli）传递依赖；升级随 Expo SDK 走 `npx expo install --check` | 2027-02-18 |
| `GHSA-7wch-p9px-956x` | `node-forge` | high | `>=1.4.1` | apps__mobile>eas-cli | EAS 工具链（eas-cli）传递依赖；升级随 Expo SDK 走 `npx expo install --check` | 2027-02-18 |
| `GHSA-86w9-cpqp-85rv` | `node-forge` | high | `<0.0.0` | apps__mobile>eas-cli | EAS 工具链（eas-cli）传递依赖；升级随 Expo SDK 走 `npx expo install --check` | 2027-02-18 |
| `GHSA-8hrf-8g6f-7xwp` | `node-forge` | high | `>=1.4.1` | apps__mobile>eas-cli | EAS 工具链（eas-cli）传递依赖；升级随 Expo SDK 走 `npx expo install --check` | 2027-02-18 |
| `GHSA-hqq3-7jhf-c5jx` | `node-forge` | high | `>=1.4.1` | apps__mobile>eas-cli | EAS 工具链（eas-cli）传递依赖；升级随 Expo SDK 走 `npx expo install --check` | 2027-02-18 |
| `GHSA-jc66-7q78-782g` | `node-forge` | high | `>=1.4.1` | apps__mobile>eas-cli | EAS 工具链（eas-cli）传递依赖；升级随 Expo SDK 走 `npx expo install --check` | 2027-02-18 |
| `GHSA-ppp5-5v6c-4jwp` | `node-forge` | high | `>=1.4.0` | apps__mobile>eas-cli | EAS 工具链（eas-cli）传递依赖；升级随 Expo SDK 走 `npx expo install --check` | 2027-02-18 |
| `GHSA-q67f-28xg-22rw` | `node-forge` | high | `>=1.4.0` | apps__mobile>eas-cli | EAS 工具链（eas-cli）传递依赖；升级随 Expo SDK 走 `npx expo install --check` | 2027-02-18 |
| `GHSA-rhr8-3pm8-cq29` | `node-forge` | high | `>=1.4.1` | apps__mobile>eas-cli | EAS 工具链（eas-cli）传递依赖；升级随 Expo SDK 走 `npx expo install --check` | 2027-02-18 |
| `GHSA-fc5q-39xc-vjpf` | `picomatch` | high | `<0.0.0` | .>@rsbuild/plugin-sass, .>@rsbuild/plugin-type-check | web 构建期工具传递依赖，不进运行时产物 | 2027-02-18 |
| `GHSA-6g55-p6wh-862q` | `postcss` | high | `>=8.5.12` | apps__web>svg-sprite-loader（svg-baker / postcss-prefix-selector 钉 postcss 5.x） | 5.x 无修复版，修复要跨三个 major；web 构建期 SVG sprite 处理，不进运行时产物。8.x 副本已由 override 抬到修复版 | 2027-02-18 |
| `GHSA-r28c-9q8g-f849` | `postcss` | high | `>=8.5.18` | apps__web>svg-sprite-loader（svg-baker / postcss-prefix-selector 钉 postcss 5.x） | 同上 | 2027-02-18 |
| `GHSA-jqcg-44mw-7w3h` | `proxy-addr` | critical | `>=2.0.8` | apps__mobile>expo-atlas | Expo devtools（atlas）传递依赖 | 2027-02-18 |
| `GHSA-f88m-g3jw-g9cj` | `sharp` | high | `>=0.35.0` | apps__mobile>sharp | sharp 只在构建期跑；升到 0.35 要重编原生模块，随 Expo / RN 升级一起做 | 2027-02-18 |
| `GHSA-rgj7-g3m4-5g8c` | `sharp` | high | `>=0.35.4` | apps__mobile>sharp, apps__bot>@cloudflare/vitest-pool-workers | Workers 测试池 / 部署 CLI 的工具链传递依赖，不进 Worker 产物 | 2027-02-18 |
| `GHSA-wq5f-xc86-pv6w` | `sharp` | high | `>=0.35.5` | apps__mobile>sharp, apps__ops>wrangler | Workers 测试池 / 部署 CLI 的工具链传递依赖，不进 Worker 产物 | 2027-02-18 |
| `GHSA-7w5x-hrqm-74c2` | `smol-toml` | high | `>=1.7.1` | apps__web>knip | web 构建期工具传递依赖，不进运行时产物 | 2027-02-18 |
| `GHSA-68fv-2mgg-jv7q` | `source-map-js` | high | `>=1.2.2` | apps__web>sass | web 构建期工具传递依赖，不进运行时产物 | 2027-02-18 |
| `GHSA-f2ph-cmg5-wxc8` | `storybook` | critical | `>=10.6.2` | .>eslint-plugin-storybook, packages__uikit>storybook | lint 工具链传递依赖 | 2027-02-18 |
| `GHSA-px85-f4q5-jh77` | `storybook` | high | `>=10.6.2` | .>eslint-plugin-storybook, packages__uikit>storybook | lint 工具链传递依赖 | 2027-02-18 |
| `GHSA-2p49-hgcm-8545` | `svgo` | high | `>=3.3.4` | apps__web>svgo-loader | web 构建期工具传递依赖，不进运行时产物 | 2027-02-18 |
| `GHSA-w27v-7q3p-w38r` | `svgo` | high | `>=3.3.5` | apps__web>svgo-loader | web 构建期工具传递依赖，不进运行时产物 | 2027-02-18 |
| `GHSA-23hp-3jrh-7fpw` | `tar` | critical | `>=7.5.19` | apps__desktop>electron-builder | 桌面打包工具链（electron-builder / electron）传递依赖；修复要跟 electron 大版本 | 2027-02-18 |
| `GHSA-83g3-92jg-28cx` | `tar` | high | `>=7.5.8` | apps__desktop>electron-builder | 桌面打包工具链（electron-builder / electron）传递依赖；修复要跟 electron 大版本 | 2027-02-18 |
| `GHSA-8x88-c5mf-7j5w` | `tar` | high | `>=7.5.18` | apps__desktop>electron-builder | 桌面打包工具链（electron-builder / electron）传递依赖；修复要跟 electron 大版本 | 2027-02-18 |
| `GHSA-9ppj-qmqm-q256` | `tar` | high | `>=7.5.11` | apps__desktop>electron-builder | 桌面打包工具链（electron-builder / electron）传递依赖；修复要跟 electron 大版本 | 2027-02-18 |
| `GHSA-qffp-2rhf-9h96` | `tar` | high | `>=7.5.10` | apps__desktop>electron-builder | 桌面打包工具链（electron-builder / electron）传递依赖；修复要跟 electron 大版本 | 2027-02-18 |
| `GHSA-r292-9mhp-454m` | `tar` | high | `>=7.5.21` | apps__desktop>electron-builder | 桌面打包工具链（electron-builder / electron）传递依赖；修复要跟 electron 大版本 | 2027-02-18 |
| `GHSA-2m5v-pch6-74hx` | `undici` | high | `>=7.30.1` | apps__bot>@cloudflare/vitest-pool-workers, apps__bot>wrangler | 桌面打包工具链（electron-builder / electron）传递依赖；修复要跟 electron 大版本 | 2027-02-18 |
| `GHSA-4cwx-7wf7-3272` | `undici` | high | `>=7.29.0` | apps__bot>@cloudflare/vitest-pool-workers | Workers 测试池 / 部署 CLI 的工具链传递依赖，不进 Worker 产物 | 2027-02-18 |
| `GHSA-4w7w-5xrc-9h26` | `undici` | high | `>=7.30.1` | apps__bot>@cloudflare/vitest-pool-workers, apps__bot>wrangler | Workers 测试池 / 部署 CLI 的工具链传递依赖，不进 Worker 产物 | 2027-02-18 |
| `GHSA-qrxm-fqhp-jwvm` | `undici` | high | `>=7.30.1` | apps__bot>@cloudflare/vitest-pool-workers, apps__bot>wrangler | 桌面打包工具链（electron-builder / electron）传递依赖；修复要跟 electron 大版本 | 2027-02-18 |
| `GHSA-rfgv-xxqx-mfg5` | `undici` | high | `>=7.29.1` | apps__bot>@cloudflare/vitest-pool-workers | Workers 测试池 / 部署 CLI 的工具链传递依赖，不进 Worker 产物 | 2027-02-18 |
| `GHSA-w293-vg96-wgc3` | `undici` | high | `>=7.29.1` | apps__bot>@cloudflare/vitest-pool-workers | Workers 测试池 / 部署 CLI 的工具链传递依赖，不进 Worker 产物 | 2027-02-18 |
| `GHSA-xjj6-f33q-929c` | `undici` | high | `>=7.30.1` | apps__bot>@cloudflare/vitest-pool-workers, apps__bot>wrangler | 桌面打包工具链（electron-builder / electron）传递依赖；修复要跟 electron 大版本 | 2027-02-18 |
| `GHSA-587h-7wmj-h5pm` | `vite` | high | `>=6.4.4` | packages__uikit>vite, apps__mobile>vitest | vite dev server 传递依赖 | 2027-02-18 |
| `GHSA-mrhx-c7xc-m3w5` | `zod` | high | `>=4.6.6` | apps__bot>@cloudflare/vitest-pool-workers>zod | 仓内 app 层已是 4.6.7；剩 `@cloudflare/vitest-pool-workers` 自带的 `zod@3.25.76`（测试池工具链，不进 Worker 产物），3.x 无修复版且全局 override 会报 `z.ostring is not a function` | 2027-02-18 |
<!-- audit-ignores:end -->
