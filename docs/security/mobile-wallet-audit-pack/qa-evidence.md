# testnet 端到端 QA 证据（2026-10-18）

签名活路径要在 testnet 跑通才能上生产（CLAUDE.md 铁律；ADR-0177 Consequences）。三条全程分别在 iOS 和 Android 各跑一遍，截图在 [`evidence/`](./evidence/)。

**环境**

- 代码：`develop` @ `39f037989`，加上本票改动。Rust 核心升级（argon2 0.6 / chacha20poly1305 0.11 / base64 0.23）之后，两端各补跑了一轮，见第 4 节。
- iOS：模拟器 iPhone 17（iOS 26.5，`D6A7A1D8…`），由 dev-slot 独占，metro 8081，agent-device 驱动。用 `notifyutil` 模拟 Face ID 匹配。
- Android：模拟器 Medium Phone API 36（arm64-v8a），Debug 包，metro 8090。锁屏 PIN 由 `locksettings` 设置，指纹用 `emu finger touch`。
- web 桌面端：dev-slot web 7001（`DEV_AUTO_AUTH`），master = `0x7FEA6971Eb1663623690Edbb779a05DD9440d824`。
- 资金：测试钱包 0x7FEA 小额转入，**只用 testnet**。

**秘密不入证据**：没有任何截图含助记词或私钥。iOS 的助记词展示页没有截图，抽查失败页截图当场删除；Android 的这类界面截出来本身就是黑的（`FLAG_SECURE`）。全程没有录像，因为录像会拍到秘密界面（iOS 模拟器的帧缓冲绕过安全层）。

## 1. Flow 1：新建钱包 → 备份 → 收款 → 桥入 → 两签 → 下单 → 提现

| 步骤 | iOS（钱包 `0x87576fdcd71f42eb5507c92b943cd10b6f8c9563`） | Android（钱包 `0x37c3bbb866178971f7dbf8a51b6d98b9617b1387`） |
|---|---|---|
| 设备安全门 | 模拟器恒有密码，无法测拒建（L-13） | ✅ 无锁屏时点「新建」被拒，提示「Set a screen lock first」并给出 Open Settings 入口；设 PIN 后建成（`android/01-no-lock-refused`、`02-created-after-pin`） |
| 新建 → 稍后 → 收款被弹回备份屏 | ✅ `ios/flow1-new-wallet/02-after-create`、`05-deposit-after-later` | ✅ |
| 手抄 + 3 处抽查（先错一次再对） | ✅ 错一次回到短语页，再对通过（`08-verify-ok`） | ✅ 助记词页与抽查页截图全黑（`android/12-mnemonic-adb`），通过（`13-backup-done`） |
| 收款屏 | ✅ 四条路线（`09-after-continue`、`10-receive-bottom`、`11-arb-usdc`） | ✅ 三条：本机只有这一个可签账户，「本机另一账户转入」按 `receiveAccess` 规则隐藏（`15-deposit`、`16-receive-bottom`） |
| 到账 → 桥入确认 | ✅ 0x7FEA 转入 0.003 ETH（`0x7a9c…221d`）+ 5 USDC（`0xb8cd…c68a`）。App 显示「5 USDC received」和「Deposit 5 USDC」按钮，**不会自动发出**。一面确认列出「授权 USDC 转账 + 发桥 tx」，Face ID 1 次，桥 tx `0xc3358b6d…c573` 上链（`12`、`13`、`14`）。HyperCore 未到账，是 testnet 对全新地址的已知限制（L-18） | 未重复跑：签名路径与 iOS 是同一份代码、同一个 Rust 核心；改用 Core `sendAsset` 入金 |
| 入金（Core sendAsset，spot→spot） | ✅ 12 USDC，`{"status":"ok"}` | ✅ 12 USDC，`0x8f0a4cd0…9e60` |
| Spot→Perps 8 USDC（master 确认面 + presence） | ✅ `20-transfer-confirm` | ✅ `0x34448c88…7c72`（`20-transfer-confirm`） |
| Enable Trading：一面确认、两签、一次认证 | ✅ `sigla-mobile` = `0x6b049ca1…1423`；`maxBuilderFee` = 50（`24`、`25`） | ✅ `sigla-mobile` = `0x0d01539f…cba9`（`23-enable-confirm`、`24-enabled`） |
| 市价单开平（agent 静默，无认证弹窗） | ✅ ETH 0.006 开仓 `0x8986de65…87e0`，平仓 `0x5cd44fc4…ef95`（`27`、`28`、`30`） | ✅ ETH 0.0046 开仓 `0x7a63a5ff…a091`（builderFee 0.005551），平仓 `0x10b0f6f3…3981`（`29`、`31`） |
| 提现 2 USDC → 0x7FEA（确认面 + presence） | ✅ ledger `0x844bf921…936a`，Arbitrum Sepolia 到账 1.8 USDC（手续费 0.2）（`33`、`35`） | ✅ `0xe6f388e4…53d0`（`34`、`35`） |

## 2. Flow 2：扫码关联桌面钱包

| 步骤 | iOS | Android |
|---|---|---|
| 手机出码 | ✅ 安全码 `MZ55-KX5E-HWSE`，设备名「iPhone」（`ios/flow2-link/01-qr`） | ✅ 安全码 `H5FH-K2MJ-B6D4`，设备名 `sdk_gphone64_arm64`（`android/round2/17-link-qr`） |
| QR 载荷 | ✅ `zbarimg` 解码结果与「Copy link instead」的内容一致，只有 `v / network / agent / device / exp` 五个参数，不含任何秘密 | ✅ 同上 |
| web `/link`：核对安全码 → 勾选 → 批准 | ✅ `web/flow2-ios/01..03` | ✅ `web/flow2-android/01..02` |
| 链上 | ✅ `extraAgents(0x7FEA)` 中 `sigla-mobile` = `0x610f05d0…c77d`，`validUntil` 约为批准时间 +180 天 | ✅ `sigla-mobile` = `0x1f80ace7…35ba` |
| 手机自动入列并 Ready | ✅ web 批准后约 8～10 s，「Linked desktop wallet 0x7fea…d824」成为活跃账户（`02`、`03`、`04-trade-ready`） | ✅ < 26 s（受轮询粒度限制，`20-switcher-linked`、`22-trade`） |
| 下单（agent 静默，fill 带 builderFee） | ✅ SOL 0.11 开仓 `0x8181eb63…9482`，reduce-only 平仓 `0x09d0ab56…1a24` | ✅ SOL 0.11 开 / 平（builderFee 0.005708 / 0.005706） |
| 提现被引导回桌面 | ✅ 「Finish this on your computer」（`12-withdraw`） | ✅（`34-withdraw`） |
| 收款屏不列桥入项 | ✅ 只有 Unit 直入和本机另一账户（`13-receive`） | ✅（`36-deposit`） |

## 3. Flow 3：云备份 → 卸载重装 → 恢复

| 步骤 | iOS | Android |
|---|---|---|
| 派生第二个账户并改名 | ✅ `0x58a6470B…5D4B`「QA 1490 B」（`ios/flow3-cloud-restore/07-renamed`） | — |
| 密码强度门 | ✅ `password1234` 时按钮禁用；29 字符强密码时四格全亮（`11-weak-pw`、`12-strong-pw`） | ✅ 弱密码时按钮禁用、强密码时启用（截图为黑，按 a11y 树与按钮状态判定） |
| 加密云备份 | ✅「Wallet backed up」（`14-backup-done`）。目标是 Debug 包的「Simulator cloud」，真 iCloud 未测（L-19） | ⛔ **未跑通**：没有 GCP Android OAuth client，Google 登录走不下去（`android/41-google-signin`）。取消登录后回到密码页，没有任何提示（后续票） |
| 卸载重装 = 新设备 | ✅ iOS InstallGuard 清空 Keychain，首启没有任何账户（`16-first-launch`） | ✅ 系统删除 Keystore，重装后没有钱包（`44-reinstall`） |
| 恢复：列表 → 错误密码 → 正确密码 | ✅ 错误密码提示「Couldn't unlock this backup」；正确密码后「2 accounts restored」，地址集与昵称一致（`18`、`21`、`22`、`23`） | ⛔ 同上，没有备份可恢复 |
| 恢复后重新 Enable Trading | ✅ 只有一签（builder fee 沿用）；`sigla-mobile` 换成新地址 `0x11f6b338…b63c`（`25`、`26`） | — |
| 下单开平 | ✅ 开仓 `0xb482374b…be35`，平仓 `0x3f511a00…3a11`（`29`、`30`） | — |

两端信封互通由构造保证：两端是同一份 Rust 核心，壳只负责搬字节，入库向量里含 iOS 实封的文件。真机跨端互通未测（L-19）。

## 4. 升级 Rust 核心后复测（argon2 0.6 / chacha20poly1305 0.11 / base64 0.23）

| 项 | 结果 | 证据 |
|---|---|---|
| iOS 确认装的是新核心 | ✅ 手动 `build-ios.sh` 编出 argon2 0.6.0、chacha20poly1305 0.11.0、base64 0.23.1；已安装 dylib 的 `strings` 中也能看到这三个版本。`dev-slot --build` 不会触发重编，见 L-28（SIGLA-1495 已关闭：script phase 按指纹重编） | `evidence/ios/upgrade-verify/rust-rebuild.log.txt` |
| iOS：**新核心打开旧核心封的云备份** | ✅ 卸载重装后，从云恢复早先由旧核心封的 `0x8757…9563` 备份，「2 accounts restored」。同一文件用独立的 Python argon2 + XChaCha20-Poly1305 解密也通过 | `ios/upgrade-verify/02-restored-old-envelope` |
| iOS：签名 | ✅ Enable Trading，`sigla-mobile` 换成 `0xb6e89496…07ae`；ETH 开仓 `0x96e13859…f45c`，平仓 `0xf2a8fce4…adb9` | `04c-after-buy`、`04d-after-close` |
| iOS：新核心重新封装 | ✅「Wallet backed up」；新文件用独立 Python 解密通过 | `05-resealed-new-binary` |
| Android 确认装的是新核心 | ✅ gradle `buildRustCore` 实际执行（不是 UP-TO-DATE），编出上述三个版本；`libsigla_key_vault.so` sha256 `590652fc…f002` | `evidence/android/round2/rust-rebuild.log.txt` |
| Android：新建钱包 + 手抄抽查 + `FLAG_SECURE` | ✅ | `android/round2/09-mnemonic-secure`、`10-verify` |
| Android：Flow 2 全程 | ✅ 见第 2 节 | `android/round2/*` |

## 5. 测试资金动作（全部 testnet）

- 0x7FEA → iOS 钱包：Arbitrum Sepolia 0.003 ETH + 5 USDC（这 5 USDC 被 testnet 新地址限制吞掉，L-18）；Core `sendAsset` 12 USDC。
- 0x7FEA → Android 钱包：Core `sendAsset` 12 USDC。第二轮的新钱包「QA 1490 C」只做备份验证，没有入金。
- 两个钱包各提现 2 USDC 回 0x7FEA。
- 0x7FEA 自己（经 Flow 2）：SOL 0.11 开平各两次。原有的 ETH 0.025 逐仓仓位没有动。

## 6. 驱动侧注意（不是 App 问题）

- agent-device 对 iOS 安全输入框执行 `fill` 是追加，不是替换，会把密码搅乱。应先 `press` 再 `type`。
- 点 sheet 背景关闭时，agent-device 点的是元素中心，会落在正中的账户行上，把活跃账户切走。Flow 2 和升级复测里两次「活跃账户变成 QA 1490 B」都是这个原因。
- iOS 模拟器上，在共享的 iPhone 17 上卸载 App 抹掉了另一个会话依赖的 Privy 登录态。测重装应该用空闲的模拟器。

## 7. 原生签名确认面 + 原子批签（SIGLA-1502 ~ 1504，模拟器，ADR-0178）

真机全量 QA 与篡改证据归 SIGLA-1506（L-13 ⑥–⑨）。以下是子票留下的模拟器证据，截图 / a11y dump 在实现会话的 scratchpad，未入库：

| 项 | iOS（iPhone 17 sim，SIGLA-1502） | Android（API 36 模拟机，SIGLA-1503） |
|---|---|---|
| dev 自检页 `sigla://dev/key-vault` 四流程（开启交易两签、CCTP 意图、提现、Core 内转），签名者 anvil #0 | ✅ 都亮原生面，签名产物经 viem 验签 / 恢复；字段与 Rust `prepare_batch` dump 的 preview 逐字一致（地址按 4 位分组） | ✅ 同上；`FLAG_SECURE` 使截图全黑，字段证据取 a11y 树文本 |
| 桌面关联（外部 agent `0x1111…`） | ✅ 红色警示 +「External device」 | ✅ 同 |
| 策略拒签（builder = `0x…dEaD`） | ✅ `ERR_VAULT_POLICY_REJECTED BuilderNotAllowed`，确认面未出现 | ✅ 同，焦点始终在 MainActivity |
| 取消 | ✅ `ERR_VAULT_USER_CANCELED` | ✅ 确认面 Cancel / 系统返回键 / BiometricPrompt 返回均同码 |
| 锁定 | ⚠️ 只有代码级映射：锁定后系统回落设备密码 | ⚠️ 同（`dumpsys fingerprint` 显示 `lockout:1`，PIN 后签成） |
| 静默档 agent 单签 / 确认档 key 走单签 | ✅ 无 view 无认证 / `ConfirmationRequired`；自检 8/8 | ✅ 同 |

**testnet 三流程（SIGLA-1504，iPhone 17 Pro Max sim，App 内新建本地钱包 `0xAa4b…2e52`）：**

- 开启交易：**一面**原生确认（Step 1/2 Authorize trading agent，原生判定「Trading agent on this device」；Step 2/2 Approve builder fee 0.05%），整批一次 Face ID，之后可下单。全程无 JS 确认面。
- 提现 5 USDC（CCTP 路线）到 0x7FEA：Arbitrum Sepolia 到账 4.8 USDC。**两面原生确认、两次 Face ID**（`UsdClassTransfer` Spot→Perps 补足，再 `SendToEvmWithData`），见 L-34。
- CCTP 入金：**一面**原生确认（金额 5299999、maxFee 200000、gasLimit 300000，见 L-35），一次 Face ID，tx `0xffc27398c387260f03c38415300ad48f8560a5794160c393bcb6f7a764380ad8` 上链；HyperCore 未到账是 testnet 新地址限制（L-18）。
- 驱动侧事故：前一个 QA 钱包 `0xfe15…a9eC` 在共享模拟器上被别的会话重装 App 时由 InstallGuard 清掉，助记词未导出，测试资金丢失（预期行为，测重装用空闲模拟器）。

