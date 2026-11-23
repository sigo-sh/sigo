---
status: accepted
date: 2026-11-21
supersedes: []
amends:
  - 0319-contract-door-v1-routes-tolerant-rpc-and-min-client-version
  - 0357-min-client-version-gate-transport-injection-per-network-policy
superseded_by: []
amended_by: []
codified_in:
  - apps/mobile/scripts/shipBuild.mjs
  - scripts/release/client-release.mjs
  - packages/client-version/src/releases.ts
---

# 0368. mobile 版本号默认复用：`ship:build --version` 才升，releases.json 记每次出包

## Status

Accepted（2026-11-21，大佬要求改回「默认不升版本，除非显式指定」）。修订
[0319](./0319-contract-door-v1-routes-tolerant-rpc-and-min-client-version.md) §6 Consequences 与
[0357](./0357-min-client-version-gate-transport-injection-per-network-policy.md) 末条。

## 背景

SIG-81（[0357](./0357-min-client-version-gate-transport-injection-per-network-policy.md)）落地时把
「每次 mobile 商店发布必须升 `app.json` 的 `version`」写成 `ship:build` 出包前硬闸：最低客户端版本闸按原生版本设线、
`releases.json` 要求同网同平台版本唯一。落地当天（2026-11-21）testnet 连出两包就吃掉了 1.0.1 / 1.0.2 两个版本号。

实际节奏相反：testnet TestFlight 是签名活路径的 QA 通道，同一版本号连发多包是常态——1.0.0 从 2026-06-29 一直用到
11-21，期间十几次出包只推进 build 号。强制每次升版制造三类无意义成本：假版本号（营销版本与内容无关）、
每个包都要重算 OTA fingerprint 基线、TestFlight 页堆积同内容多版本。

真正需要唯一版本号的两个机制各有独立护栏，不依赖出包时强制升版：

- **OTA 隔离**：`runtimeVersion = appVersion`，但 `apps/mobile/scripts/otaFingerprintGate.mjs` 已要求
  「原生 fingerprint 变了而 `expo.version` 没升 → 拦 OTA 推送」。原生面变了却不升版，OTA 推不出去；原生面没变时
  同版本多二进制本就是同一 runtime key，语义正确。
- **最低版本闸 / 契约兼容**：两者都只读 `releases.json` 的版本、日期、sha。同版本多条记录不影响支持窗口计算
  （按 semver 排序 + sha 去重），只是「版本 → 单一 sha」的映射变成「版本 → 多个 sha」。

## 决定

1. **`ship:build` 默认不动版本号**：用 `apps/mobile/app.json` 的 `expo.version` 现值出包，不查重、不写文件。
2. **显式 `--version x.y.z` 才升版**：`pnpm ship:build <net> --version 1.0.3` 依次执行
   写 `app.json` → `ota:fingerprint:write` 重算基线 → 自动提交这两个文件
   （`chore(mobile): 版本升 <v> 出 <net> TestFlight`），再出包。出包前要求工作树干净
   （`cli.requireCommit`），脚本在写文件前先验。
3. **`releases.json` 允许同网同平台同版本多条**：每次出包成功追加一条（版本 / 日期 / HEAD sha / 网络），
   台账语义从「版本唯一」改为「每次出包可追溯」。`scripts/release/client-release.mjs append` 不再因重复抛错，
   `check` 降级为只读提示。
4. **CI 闸去掉版本重复项**：`packages/client-version/src/releases.ts` 的 `checkPolicyWindow` 只保留
   「`policy.json` 下限不越支持窗口」；重复版本不再红。
5. 升版的时机由人判断：原生面变化（fingerprint 闸会红）、要抬最低版本线、或 mainnet 对外版本语义需要新号。

## Considered Options

- **保留强制升版，只给 testnet 开逃生** vs **两网都默认复用**：前者让 testnet 与 mainnet 的出包命令行为分叉，
  skill 要维护两套话术；且 mainnet 尚未发布（`policy.json` 线为 0.0.0），现在分叉没有收益。选统一默认复用。
- **不登记重复出包** vs **允许重复条目**：不登记会让契约兼容 / 支持窗口看不到该次出包的实际 sha，
  等于台账失真；允许重复只增加行数，读取方本就按 sha 去重。选允许重复。
- **`runtimeVersion` 改回 fingerprint** 换回版本号自由：eas-cli #4137 / #3954 命中本仓（SIGLA-669 实测），
  fingerprint 当 runtime key 会静默零送达，否决。

## Consequences

- 同版本多二进制无法在最低版本闸里被单独抬线：强升必须提版本（`--version`）。这是接受的代价——
  testnet QA 不需要精细强升，mainnet 强升本就该出新版本。
- 契约兼容测试会把窗口内同版本的所有 sha 都纳入比对，比之前更严（不会漏掉某次实际发布）。
- `ship:build --version` 会替人提交两个文件；跑之前工作树必须干净，否则脚本直接拒绝，不写半截状态。
- desktop-release workflow 的登记行为不变（它自己按版本节奏走），`client-release append` 放开重复对它无影响。
