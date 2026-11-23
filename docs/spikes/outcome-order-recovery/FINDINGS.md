# Outcome 提交结果恢复（SIGLA-1555）

2026-10-21，develop，基线 `cd489f2e45e6ae1b830cafc98aa68fdaec4bfdd8`。

## 协议依据

- [HL orderStatus](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#query-order-status-by-oid-or-cloid)：`user` 取实际账户，`oid` 可传原 16-byte cloid；`unknownOid` 是查无此单，不能据此证明提交被拒。`open` / `filled` / `rejected` 与取消状态按官方定义处理。
- [HL place order](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#place-an-order)：原 action 携 cloid；本实现不在 ambiguous transport failure 后重发。明确 nonce conflict 保留既有一次重试，但 TransportError 不走文本 nonce 判别。

## testnet 活路径

通过本检出 dev-slot 启动 Web（7001 / API 8787，autoAuth=true，Local master account `0x7fea6971eb1663623690edbb779a05dd9440d824`）。入口 `/en-US/trade/zec-above-13865-yes-oct-21-0300`，实际 coin `#248490`。

使用浏览器 fetch 包装器正常发送既有表单的真实签名请求；只在收到真实 HL 回执后抛出 TimeoutError，模拟响应丢失。未保存私钥、签名或签名请求全文。

| 场景 | 实际结果 |
| --- | --- |
| 首次 26 shares × 0.40 USDC，响应丢失 | exchange 1 次，按原 cloid 查到 open，页面恢复挂单成功 |
| 27 shares × 0.40，响应丢失且回读失败 | exchange 1 次，三次只读失败后 unknown、原提交按钮禁用 |
| 最终 28 shares × 0.40，响应丢失且三次回读失败 | exchange 1 次；cloid `0x0479330d6ca7fdccbfc8d32fb4565292`，oid `63268581090`；unknown 保留并提供 Check order status |
| 上一场景切 Sell 后显式重查 | 仍查上述原 cloid，权威 open；页面中性 Order accepted，不把原 Buy 显成 Sell；exchange 计数仍为 1 |
| 清理 | 本次三笔挂单均由现有 Web Cancel 撤掉，并逐笔权威回读 canceled；未动其他持仓 |

最终回读与脱敏回执见 [testnet-evidence.json](./testnet-evidence.json)。最终功能验证期间 Runtime exception=0，console error=0。浏览器 space 已关闭，dev-slot 已释放。

截图位于本机 `.scratch/sigla-1555/`：`01-before-submit.png`、`02-recovered.png`、`04-unknown-recheck.png`、`05-rechecked-neutral.png`、`06-cleanup.png`。04 的未知按钮当时使用完整警告，视觉核对发现过长，收尾改为短文案 Order result unknown；警告 toast 仍保留完整说明。

## 自动化证据与 review

- 红绿：SDK 超时携 nonce 上下文、空 statuses 由旧实现的 error/rejected 转为 unknown；延迟出现订单与 unknown 提交门的回归用例先红后绿。
- Outcome 全量：68 files / 572 tests 通过，含原 cloid 有界回读、六秒超时取消、正常受理、明确拒绝、查询失败、重复提交、显式重查去重、中性反馈、账户/网络/市场切换与迟到反馈隔离。
- Web 全量：359 files / 3267 tests 通过。最后仅抽取新增恢复按钮叶组件、缩短未知按钮文案，并定向复验表单与输入（2 files / 9 tests），Web tsc 与改动文件 ESLint 再次通过。
- 全仓 typecheck：56 项目零错误；架构审计 12/12，order-ticket 四类违规 0。
- 受影响 Outcome + Web 文件 ESLint：0 error；1 个既有 max-lines warning（未修改的 OutcomeInfoRepository.test.ts，504 行，基线同文）。
- react-doctor changed（固定基线、web + @sigla/outcome）：0 issues。默认 changed 另对 develop/main 存量差异报告其他 workspace warning，不属于本票。
- 用户级 code-review 两轴只读复审：Standards 0 / Spec 0 未关闭问题。修复了重查缺口、pending 与中性反馈。

## 范围、偏差与限制

- 与 SIGLA-1517 重叠部分：Outcome transport classification、原 cloid recovery、缺失/畸形回执 unknown；未实现 perps/spot 解析或 recovery 统一。
- 保护范围保守扩大到同账户/网络的同一 token：未知未收敛前，该 token 的新单均暂禁，避免编辑数量绕过重复保护；别的 token 不受影响。session 在网络 runtime 内按 master account 保留，跨市场重挂载不丢 unknown。
- 每轮回读最多 3 次、每次 2 秒；耗尽后只允许用户显式只读重查，不自动重发。session 不持久化到磁盘；刷新进程后仍应先核对账户订单与历史。
- 本票没有 App 交易接线，因此未执行 verify-mobile；原生接线由后续票负责。实际活路径是现有 Web，mock 未冒充签名证据。
- 新增三条用户文案补 en-US / zh-CN / zh-TW，其他已配置语言保留现有英文 fallback；提取时剔除无关既有 source-location 漂移。
- 不 push、不部署、不执行其他子票。
