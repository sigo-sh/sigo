# 加仓 + 减仓 testnet 实测（SIG-205）

验证加仓、减仓在 HL 逐仓下的保证金与强平价，以及交易所上的整仓止盈止损（`positionTpsl`）是否跟随新的数量。结论见 [FINDINGS.md](./FINDINGS.md)。

只访问 `https://api.hyperliquid-testnet.xyz`。`facts` / `dust` 只记 HL 行为；`run` 的策略侧全部用产品代码（[`strategy.ts`](./strategy.ts)）：结构化定义 → 编译 → 信号运行时 → `planLiveWrites` → `applyLiveReceipt` → `ensureLiveExitOrders`。[`run.ts`](./run.ts) 只把算出的写按 Bot 写管线的 wire 口径翻成 HL action 签名发出，再逐根核对交易所上的仓位与挂单。

从仓库根目录运行：

```sh
# 只读 testnet 行情
pnpm exec tsx docs/spikes/strategy-add-reduce/probe.ts read SOL
# 签名实测（测试账户，单笔名义约 $12，收尾平仓撤单并核对无残留）
HL_ENV_FILE=<含 HL_TESTNET_TEST_PRIVATE_KEY 的 .env.local> pnpm exec tsx docs/spikes/strategy-add-reduce/probe.ts facts SOL
HL_ENV_FILE=<同上> pnpm exec tsx docs/spikes/strategy-add-reduce/probe.ts dust SOL
HL_ENV_FILE=<同上> pnpm exec tsx docs/spikes/strategy-add-reduce/probe.ts run SOL
pnpm exec tsc -p docs/spikes/strategy-add-reduce/tsconfig.json
```

关于凭据与币种：

- 私钥只从 `HL_ENV_FILE` 指向的文件读进进程，缺省读仓库根的 `.env.local`（已被 gitignore）。不打印，不写进证据。
- 证据写到 `results/<UTC>-<mode>.jsonl`，其中地址和 64 位 hex 都已脱敏。
- 测试账户由几个会话共用，所以只允许 SOL / AVAX，缺省 SOL。
- 签名之前会确认这个币上没有仓位和挂单。收尾只撤本实验的单号，只平这个币，并核对其他仓位和挂单没有变。

`tsconfig.json` 继承 `contexts/strategy` 的编译选项，因为探针直接导入产品源码。spike 不进 workspace，解析不到 `@sigla/strategy` 的门，所以 `hl.ts` / `strategy.ts` 对这批相对导入单独关掉了 `import-x/no-relative-packages`。
