# Maestro 审计 Playbook

这里只放跨平台审计特有的 Mobile 规则。启动命令、dev-client 机制和 Maestro CLI 用法以 `run-mobile` / `verify-mobile` skill 及当前仓库脚本为准，不在这里缓存一份。

## 锁定运行对象

1. 记录 `git rev-parse HEAD`、dirty 状态、模拟器机型/iOS 与 App 版本，并证明 Mobile 使用 Hyperliquid testnet；网络无法确认时禁止 `live`。
2. 确认 Metro 指向当前 worktree；涉及 native 依赖或配置时使用对应的 rebuild 档位。
3. 固定 ETH 通过 `sigla-testnet://market/ETH` 进入；`sigla-testnet://trade` 会沿用现有 active market，不能作为确定性审计入口。
4. 截首屏并记录账户、登录、Enable Trading、仓位、挂单与 locale/theme。双端前置状态对不上时先修正 fixture。

### Metro worktree 核验

`run-mobile` 会复用任何返回 `packager-status:running` 的端口，因此启动前先定位监听 PID，再核 cwd：

```bash
lsof -nP -iTCP:8081 -sTCP:LISTEN
lsof -a -p <PID> -d cwd -Fn
```

cwd 必须是当前 worktree 的 `apps/mobile`。若端口属于另一 worktree，不复用、不自动杀进程；改用空闲端口从当前 `apps/mobile` 运行 `METRO_PORT=<port> pnpm ios`，并把端口写进基线。

## 动态盘点可测性

每轮从实际环境发现锚点，不继承文档里的数量结论：

- 用 `rg` 盘点当前 `testID` / accessibility 属性和 `apps/mobile/.maestro/` flows；
- 用 Maestro hierarchy 确认当前屏元素真实暴露；
- 选择器优先级：稳定 `id:` → 稳定可见文本/role → hierarchy 证明过的组合；
- 坐标只用于探索，不能作为确认 gap 的唯一证据；
- WebView/canvas 内部若不进原生 a11y 树，改用前后截图、外层状态和 authoritative readback 取证。

现有 flow 没有该面的稳定入口时，把本轮确实运行的最小 flow 写进证据目录：从 `openLink: "sigla-testnet://market/ETH"` 起步，只包含抵达目标面和复现结论所需的操作；不把未经验证的探索 flow 加进 `apps/mobile/.maestro/`。

元素点不到时，先用同方法命中相邻正对照。能在 UI 看见但无法由 Maestro 定位，标 `blocked-selector`；这是可测性 blocker，不是功能缺失。本轮审计不顺手加 `testID`。

## 单格操作回路

1. 截操作前状态；
2. 用断言确认正确 market、tab、sheet 与输入值；
3. 执行动作；软键盘遮挡时先滚动或收起键盘，不用盲点坐标；
4. 用 `extendedWaitUntil` 等待业务结果，不靠固定长 sleep；
5. 截操作后状态并读取必要 hierarchy；
6. 对写动作补 HL `/info` 回读；
7. 清掉本格草稿、sheet、filter 与临时状态，再进下一格。

动态价格不硬编码具体数值；断言组件存在、格式、方向、状态变化和与 wire 的关系。locale、登录、特定仓位或 TWAP 等隐含前提必须写进矩阵，不能只藏在 flow 环境里。

## `live` 与 `observe`

省略调用模式时按 `live` 执行；只有用户显式指定 `observe` 才进入只读审计。

### `live`（默认）

进入条件：双端网络均已证明是 Hyperliquid testnet，且有 testnet 专用账户/子账户、可用登录与签名态。

1. 操作前保存 `openOrders`、`clearinghouseState`、相关 TWAP/Chase 状态和账户地址；
2. 为本轮订单记录 market、side、price、size、oid/cloid 与创建时间；优先用远离盘口的最小合法限价单验证提交；
3. 每个写动作完成「确认 → wire → UI」证据链；
4. 只按 oid/cloid 或本轮精确价格/数量清理自己创建的订单；
5. 使用逐单 Cancel，保持 Cancel All / Close All / 他人仓位不变；
6. 需要真实成交、平仓、Reverse、TWAP 或 Chase 时，使用专用 fixture；没有专用 fixture 就标 blocker；
7. 收尾把快照与当前状态对差，逐项列出无法恢复的残留。

真实提交遇到认证、签名或协议拒绝时保留原始错误，不用重复点击碰运气；先判断它是预期 reject、fixture 不满足还是产品静默失败。

### `observe`

- 可填写表单、切换选项、触发本地校验并打开确认界面；
- 最终提交、Approve、转账、Cancel All、Close All 等会改变金融/身份状态的动作停在确认前；没有确认框的即时写动作停在点击前；
- 因模式禁止提交而无法验证的格标 `blocked-live`；缺 fixture 才标 `blocked-state`，两者都不假绿。

## 证据目录

每面使用：

```text
.scratch/mobile-trade-parity/<YYYY-MM-DD>/<surface>/
├── FINDINGS.md
├── web-*.png
├── mobile-*.png
└── mobile-*.yaml       # 仅保留本轮确实运行过且复现结论所需的临时 flow
```

`FINDINGS.md` 记录双端基线、矩阵、tracker 去重结果（Multica + Linear 冻结存档）、每格结论、ticket/comment 结果和清理对差。失败截图与 Maestro 日志可引用原始 artifact 路径；若依赖临时目录会消失，把支撑票据的最小证据复制到本面目录。
