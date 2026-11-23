# HL S3 成交记录回补 15m / 1h（SIGLA-1866 spike · 无 AWS 凭证部分）

起因：`candleSnapshot` 只回最近约 5000 根，15m 只能往回拿约 7 周、1h 约 7 个月（[spec §6](../../strategy/spec.md#6-行情归档)）。
想用 HL 官方 S3 桶 `hl-mainnet-node-data` 里的成交记录聚合 K 线，把更早的部分补上（[spec §13](../../strategy/spec.md#13-待-spike) 第 2 条）。

> 🔴 **最终的可用 / 不可用结论，要等拿到 AWS 凭证实测后给出。** 本机没有 AWS CLI 和凭证；这个桶是 requester pays，匿名请求会被拒（已实测，见 [raw §7](./raw/official-doc-excerpts.md)）。
> 本文只写**文档能确认的**、**公开 info API 能实测的**，以及**拿到凭证后要跑的命令**。没用任何第三方镜像或非官方数据源。

判官：HL 官方文档 > hyperliquid-dex 官方 GitHub（`node` README）> 公开 info API 实测。费用以 AWS 官方 Price List API 为准。
原文摘录：[`raw/official-doc-excerpts.md`](./raw/official-doc-excerpts.md)；AWS 价格：[`raw/aws-pricing-ap-northeast-1.json`](./raw/aws-pricing-ap-northeast-1.json)。

## 结论速览

| 问题 | 结论 | 证据 |
|---|---|---|
| 有哪些成交数据集 | 新：`node_fills_by_block`；旧：`node_fills`（API fills 格式）、`node_trades`（非 API 格式） | [historical-data](https://hyperliquid.gitbook.io/hyperliquid-docs/historical-data) |
| 各自从哪天开始、到哪天结束 | **文档没写** → 待 AWS 实测（命令见 §6）。spec 里「新格式约 2025-07 起」在当前文档页上找不到出处，也算待实测 | 同上 |
| 每天多大 | **文档没写** → 待实测。按公开 API 推算：近一年全市场约 **0.75–1.25 GB/天（LZ4 压缩后）**，见 §4 | 估算 |
| 桶在哪个区 | `hl-mainnet-node-data` 在 **ap-northeast-1（东京）**；`hyperliquid-archive` 在 us-east-1 | 匿名 HEAD 的 `x-amz-bucket-region` 响应头（2026-11-01） |
| 能不能按币下载 | **不能**。节点按小时把全市场写进一个文件（`{date}/{hour}`），补 1 个币和补全部币的下载量一样 | [l1-data-schemas](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/nodes/l1-data-schemas) · [node README](https://github.com/hyperliquid-dex/node#flags) |
| 一次性回补多少钱 | 只补新格式（2025-07 → 2026-09）约 **400 GB**：拉到公网约 **$46**，在东京 EC2 上拉约 **$0.01**（只付请求费）+ EC2 机时。全历史（2023-02 起）约 600 GB / $68。见 §4 | 估算 |
| 文档保证完整 / 及时吗 | 只有 `hyperliquid-archive`（L2 盘口和 asset ctxs）那段写了「**There is no guarantee of timely updates and data may be missing.**」；`hl-mainnet-node-data` 那段**什么都没承诺**，也没有否认 | [historical-data](https://hyperliquid.gitbook.io/hyperliquid-docs/historical-data) |
| 许可 / 能否商用 | **文档没有任何许可条款**，只写了「for advanced users」和「requester of the data must pay for transfer costs」。见 §5 | 同上 |
| HL 有没有现成的历史 K 线 | 没有：「No other historical data sets are provided via S3 (e.g. candles …). You can use the API to record additional historical data sets yourself.」 | 同上 |
| 接口可回溯深度（复核 spec §6） | 和 spec 一致：15m → 2026-09-09，1h → 2026-04-06，4h → 2024-07-20，1d 全量（首笔成交 2023-02-26）。见 §2 | 本次实测 |

## 1. 数据集与下载费用

### 1.1 文档原话里能拿到的

[historical-data](https://hyperliquid.gitbook.io/hyperliquid-docs/historical-data)：

> `s3://hl-mainnet-node-data/node_fills_by_block` has fills which are streamed via `--write-fills --batch-by-block` from a non-validating node. Older data is in a different format at `s3://hl-mainnet-node-data/node_fills)` and `s3://hl-mainnet-node-data/node_trades` . `node_fills` matches the API format, while `node_trades` does not.

| 数据集 | 一行是什么 | 时间字段 | 一笔成交出现几次 | 依据 |
|---|---|---|---|---|
| `node_fills_by_block`（新） | 一个块：`{local_time, block_time, block_number, events}`，`events` 是这个块里的 fill 列表 | fill 里的 `time`（毫秒） | 2 次（买卖双方各一条 fill） | [node README `--batch-by-block`](https://github.com/hyperliquid-dex/node#flags) + 下一行 |
| `node_fills`（旧） | 一条 fill：`[user, fill]`，fill 与 API `userFills` 同格式（含 `tid`、`crossed`） | `time`（毫秒） | 2 次 | [l1-data-schemas · Fills](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/nodes/l1-data-schemas) |
| `node_trades`（旧） | 一笔成交，买卖双方都在 `side_info` 里（「side_info always has length 2」） | `time`，**无时区**的 ISO 串，如 `"2024-07-26T08:26:25.899"` | 1 次（本身已去重） | 同上 · Trades |

- 新格式 `events` 里每个元素的具体形状（是不是 `[user, fill]`）文档没写，README 只说「events is a list」。比对脚本两种都兼容，并会把实际遇到的行形态打出来。
- fills 去重口径（同一笔成交两条 fill 是否共享 `tid`、是否恰有一条 `crossed=true`）**文档没写**。脚本三种口径一起算，看哪种和 candle 的 `v` 对得上，并统计每个 `tid` 出现几次（期望全是 2）。
- `node_trades` 的 `time` 默认按 UTC 解；实测对不上时脚本有 `--trades-tz-offset-min` 可调。
- 目录结构：文档只写了节点本地路径 `~/hl/data/node_fills/hourly/{date}/{hour}`（[l1-data-schemas](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/nodes/l1-data-schemas)）。桶里的 key 是不是同样的 `hourly/{date}/{hour}`、有没有 `.lz4` 后缀，**待实测**；脚本默认按 `<数据集>/hourly/{yyyymmdd}/` 找，找不到会列出桶顶层并提示用 `--prefix-template` 指定。文件是否 LZ4 压缩按文件头魔数自动判断。
- 小时文件按哪个时钟切（UTC 还是节点本地时间）文档没写。脚本按事件自带的 `time` 归桶，并多下载前一天最后一个、后一天第一个文件兜边界，所以不依赖文件名。

### 1.2 费用公式（requester pays）

[AWS 文档](https://docs.aws.amazon.com/AmazonS3/latest/userguide/RequesterPaysBuckets.html)：「The requester pays for the data transfer and the request, and the bucket owner pays for the data storage.」
单价取自 AWS Price List API（S3 价目 2026-10-15 版、数据传输价目 2026-09-16 版，ap-northeast-1）：

```
费用 = 传出费 + 请求费
传出费：
  拉到公网（本机 / Cloudflare）：  $0.114/GB（每月首 10 TB）；$0.089/GB（其后 40 TB）
  拉到同区 AWS 服务（东京 EC2）：  $0（aws.amazon.com/s3/pricing：「Data transferred from an Amazon S3 bucket
                                   to any AWS service(s) within the same AWS Region as the S3 bucket」不收费）
  拉到别的 AWS 区（如 us-east-1）：$0.09/GB
请求费：GET $0.0037/万次；LIST $0.0047/千次（每小时一个文件 → 一天 24 个 GET，可忽略）
```

- AWS 还有「每月 100 GB 免费传出（全账户合计）」；requester pays 的传出算不算进这 100 GB，AWS 文档没写清，**估算里不扣**。
- 结论：**在东京区的 EC2 上下载并聚合，只把聚合好的 K 线传出去**，下载费几乎为 0，只剩 EC2 机时（未查价）；直接拉回本机或 Cloudflare 则按 $0.114/GB 付。

## 2. 接口可回溯深度（复核 spec §6，2026-11-01 实测）

`node scripts/fetch-candles.mjs`：`startTime=0` 拉全，再请求「首根之前 30 天」确认是空的（排除分页问题）。产出 [`data/earliest.json`](./data/earliest.json)。

| 币 | 15m 最早 | 1h 最早 | 4h 最早 | 1d 首笔成交 |
|---|---|---|---|---|
| BTC | 2026-09-09 21:30（5001 根，52.1 天） | 2026-04-06 16:00（5000 根，208 天） | 2024-07-20 16:00 | 2023-02-26 |
| ETH | 2026-09-09 21:30（5001 根） | 2026-04-06 16:00（5000 根） | 2024-07-20 16:00 | 2023-02-26 |
| COMP（小币，日成交约 $14 万） | 2026-09-09 18:30（5013 根） | 2026-04-06 13:00（5003 根） | 2024-07-20 16:00 | 2023-07-17 |

- 和 spec §6 的 BTC 2026-10-31 实测一致。所有「首根之前 30 天」的请求都返回 0 根 → 首根就是硬边界。
- 「5000 根」不是精确值：实测 5000–5013 根。
- 1d 会返回 HL 上线前的**占位 candle**（`n = 0`，BTC 从 2020-08-19 起，共 921 根）。回补时要按 `n > 0` 或上线日期过滤。
- COMP 15m 的 5013 根里没有空洞，也没有 `n = 0` 的 candle；没有成交的区间 HL 是不出 candle 还是出 `n = 0`，这次的样本里没遇到——SIGLA-1871 在 XTEN 上实测到了：**出**，`v = 0`、OHLC 用上一根收盘占位，长周期的 o/h/l 只取有成交的子 K 线（[hl-candle-aggregation](../hl-candle-aggregation/FINDINGS.md)）。比对脚本会把「只在一边出现」的 candle 单独列出来。
- **对比对的影响**：15m 窗口每天往后滚。要拿接口当参考比 15m，S3 的日期必须 ≥ 2026-09-09。三个币 15m / 1h 的完整窗口已存进 [`data/candles/`](./data/candles/)（比对时加 `--ref ../data/candles`），之后窗口滚走了也还能比到 2026-09-09。
- 旧格式（`node_fills` / `node_trades`）大概率早于 2026-04，接口没有同期的 15m / 1h 可比 → 用 `--intervals 4h,1d` 比（4h 能比到 2024-07-20，1d 全量）。S3 聚合出的 4h / 1d 对得上，说明解析和归桶没问题；15m / 1h 是同一套代码，只是周期不同。

## 3. 比对脚本（有凭证后直接跑）

全在 [`scripts/`](./scripts/)，Node ≥ 20，零 npm 依赖；S3 下载调用 `aws` CLI，解压调用 `lz4` CLI（文档示例同样用这两个）。

| 文件 | 作用 |
|---|---|
| [`compare-s3-candles.mjs`](./scripts/compare-s3-candles.mjs) | 列目录 → 估费 → （加 `--yes` 后）下载到本地缓存 → 流式解压、解析三种格式 → 聚合 15m / 1h（可加 4h / 1d）→ 和 `candleSnapshot` 逐根比 OHLCV 和成交笔数 `n` → 输出不一致比例和明细（`data/compare/*.json`） |
| [`fetch-candles.mjs`](./scripts/fetch-candles.mjs) | 拉参考 K 线快照 + 探测回溯深度（§2） |
| [`estimate-size.mjs`](./scripts/estimate-size.mjs) · [`estimate-cost.mjs`](./scripts/estimate-cost.mjs) | §4 的体积和费用估算 |
| [`selftest.mjs`](./scripts/selftest.mjs) | 离线自测：按文档的三种行格式造一天的数据（含恰好落在桶起点、桶末 −1ms 的成交，别的币的干扰行，LZ4 和明文混合），期望 0 不一致。**已通过**。另用假 `aws` 验过列目录、估费、找不到目录时的提示 |
| [`hl-info.mjs`](./scripts/hl-info.mjs) | info API 客户端，按权重节流（默认 600/分钟，官方上限 1200 的一半） |

聚合口径：

- 归桶：`floor(time / 周期) × 周期`，即 `[t, t + 周期)`，与文档里 candle `T = t + 周期 − 1ms` 一致（[candleSnapshot](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#candle-snapshot) 示例：`T − t = 899999`）。
- 开 = 桶内第一笔，收 = 最后一笔（同一毫秒按文件里出现的顺序，即执行顺序）；高 / 低取极值；量 = `sz` 求和；`n` = 去重后的成交笔数。
- 价格和数量全程用 BigInt 定点数（12 位小数），不经过浮点；和 candle 比较的是**数值相等**（`"100000.0"` 与 `"100000"` 相等）。
- fills 的量同时算三种口径：按 `tid` 去重、只算 `crossed=true`（taker）一侧、全部 fill ÷ 2。报告里列出每种口径命中的根数。
- 只比**完全落在数据覆盖范围内**且已收盘的 candle。
- 不一致的明细里附「桶边界前后 1 秒内有几笔成交」，用来分辨是归桶 / 时钟口径的问题，还是缺数据。

吞吐（本机单核，合成的 100 万条 fill，未压缩 386 MB → LZ4 后 25 MB）：解压 + 解析 + 聚合约 2.5 秒，峰值内存 240 MB，约 150 MB/s（未压缩口径）。

## 4. 一次性回补全部主 DEX perp：体积 / 费用 / 耗时（估算）

**前提：下载量和要补几个币无关。** S3 文件是全市场一小时一个，主 DEX perp（`meta` 共 235 个，其中未下架 179 个）、HIP-3、spot 的成交都在同一批文件里。所以「补全部主 DEX perp」和「补 BTC 一个」下载量相同，差别只在聚合时多留几个币。

推算方法（`estimate-size.mjs` → `estimate-cost.mjs`，输入在 [`data/estimate/`](./data/estimate/)）：

1. **全市场每月成交笔数**：对全部 901 个币（主 DEX perp 235 + HIP-3 各 dex + spot 348）拉 1M candle，把 `n` 加起来。已下架、接口不再返回的 HIP-3 / spot 会漏计，所以结果**偏低**。
2. **每条 fill 多少字节**：用 `recentTrades` 里出现的 24 个真实地址拉 `userFills`（42,787 条，API 格式，即文档说的 `node_fills` 格式），按时间交错拼成新格式的块行，再用 `lz4` 默认级别压缩：**未压缩约 456 B/条，压缩后约 119 B/条（压缩比 3.8）**。旧的逐行格式约 392 B/条（未压缩）；`node_trades` 一笔成交一行，按文档示例约 443 B（未压缩），约是 fills 的 0.57 倍。
3. 每笔成交按 2 条 fill 算。

| 月份 | 全市场成交（笔/天） | 主 DEX perp 占比 | 估算日体积（LZ4） |
|---|---|---|---|
| 2025-07 | 406 万 | 84% | 0.90 GB |
| 2025-10 | 391 万 | 89% | 0.87 GB |
| 2026-01 | 315 万 | 72% | 0.70 GB |
| 2026-04 | 389 万 | 54% | 0.86 GB |
| 2026-07 | 411 万 | 44% | 0.91 GB |
| 2026-09 | 565 万 | 66% | 1.25 GB |

（完整逐月表：`node scripts/estimate-cost.mjs`。2024-11 之前全市场月成交在 3000 万笔以下，日体积 < 0.3 GB。）

| 回补范围 | 下载量（LZ4） | 解压后 | 拉到公网 | 东京 EC2 | 单核解析 |
|---|---|---|---|---|---|
| 只补新格式：2025-07 → 2026-09（457 天） | **约 400 GB** | 约 1.5 TB | **约 $46** | **约 $0.01**（请求费）+ 机时 | 约 3 小时 |
| 2024-07（接口 4h 起点）→ 2026-09 | 约 550 GB | 约 2.1 TB | 约 $63 | 约 $0.02 + 机时 | 约 4 小时 |
| 全历史：2023-02 → 2026-09 | 约 600 GB | 约 2.3 TB | 约 $68 | 约 $0.02 + 机时 | 约 4.3 小时 |

- 终点取到 2026-09：15m 接口窗口起点是 2026-09-09，之后的部分接口自己就有；1h 只需要补到 2026-04-06，但 15m 已经覆盖到那里，1h 直接由 15m 聚合，不用另下载。
- 耗时：解析可以按天并行，瓶颈在下载。东京 EC2 同区拉取，按 100–200 MB/s 算约 0.5–1 小时下完 400 GB；拉到本机，100 Mbps 约 9 小时、1 Gbps 约 1 小时。
- 2022-12 之前没有数据。2023-02 → 2025-06 能不能补，取决于旧格式到底覆盖到哪天（待实测）。旧格式这段如果是 `node_trades`，实际体积约为表里的 0.57 倍。
- 产出很小：主 DEX perp 235 个币 × 15m × 15 个月约 1000 万行 K 线，进 R2 可以忽略。
- 主要误差：① 每条 fill 的字节数来自 24 个地址的样本，和真实全市场混合的压缩比可能差 ±30%；② 已下架币漏计，体积偏低；③ 新格式起始日未知。**以 §6 第 3 步 `--summarize` 的实测为准**。

## 5. 许可与用途（文档原话）

[historical-data](https://hyperliquid.gitbook.io/hyperliquid-docs/historical-data) 关于 S3 数据的全部说法（逐字）：

> ### Market Data (for advanced users)
>
> The examples below use the AWS CLI … and LZ4 …
>
> Note that the requester of the data must pay for transfer costs.

> Historical data is uploaded to the bucket `hyperliquid-archive` approximately once a month. **There is no guarantee of timely updates and data may be missing.**

> No other historical data sets are provided via S3 (e.g. candles or spot asset data). You can use the API to record additional historical data sets yourself.

> `s3://hl-mainnet-node-data/node_fills_by_block` has fills which are streamed via `--write-fills --batch-by-block` from a non-validating node. Older data is in a different format at `s3://hl-mainnet-node-data/node_fills)` and `s3://hl-mainnet-node-data/node_trades` . `node_fills` matches the API format, while `node_trades` does not.

[rate limits](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/rate-limits-and-user-limits)（说的是 explorer 区块，不是成交）：

> All `explorer` API requests have a weight of 40. … For large batch requests, use the S3 bucket instead.

解读：

- **文档里没有任何许可、使用限制或再分发条款**，既没说可以商用，也没说不行。HL 只是公开了桶，让请求方付传输费。spec §6 选 HL 数据的理由是「只用 HL 自己的数据」，和 Binance 数据集（明确排除商用）不同；但「没写」不等于「授权」，**要不要找 HL 确认或走法务，请大佬定**。
- 我们的用法是把成交聚合成 K 线，只用于回测和模拟运行（spec §6「边界」），不对外转发原始成交。
- 「不保证及时 / 可能缺数据」那句写在 `hyperliquid-archive` 段；`hl-mainnet-node-data` 段没有任何承诺。**完整性只能靠比对实测**（§6 第 5、6 步）。
- 数据来自「a non-validating node」，即一个非验证节点写出来的流。节点重启、掉线时会不会漏块，文档没说。新格式每行带 `block_number`，除了比对之外还应检查块号是否连续（§6 第 7 步）。

## 6. 待 AWS 实测（按顺序，附命令和预计费用）

前提：装 AWS CLI v2 和 `lz4`，配一个**只有 `s3:ListBucket` / `s3:GetObject` 权限**的 IAM 用户。所有命令都要带 `--request-payer requester`，区域 `ap-northeast-1`。

```bash
export AWS_REGION=ap-northeast-1
B=s3://hl-mainnet-node-data

# 1) 桶顶层有哪些数据集（几个 LIST，< $0.01）
aws s3 ls --request-payer requester $B/

# 2) 三个数据集的目录结构和起止日期（LIST 按字典序，第一个 / 最后一个日期目录就是起止）
for d in node_fills_by_block node_fills node_trades; do
  echo "== $d"; aws s3 ls --request-payer requester $B/$d/
  aws s3 ls --request-payer requester $B/$d/hourly/ | head -3
  aws s3 ls --request-payer requester $B/$d/hourly/ | tail -3
done

# 3) 每个数据集的总体积和对象数（只 LIST 不下载；几万个 key ≈ 几十个 LIST 请求，< $0.01）
for d in node_fills_by_block node_fills node_trades; do
  echo "== $d"; aws s3 ls --request-payer requester --recursive --summarize $B/$d/ | tail -2
done
#    抽几天看日体积（新格式取最早一天、中间一天、最近一天）
aws s3 ls --request-payer requester --recursive --summarize --human-readable $B/node_fills_by_block/hourly/<YYYYMMDD>/

# 4) 看一眼真实行格式（下载一个小时文件，约 40–60 MB，拉到本机 < $0.01）
aws s3 cp --request-payer requester $B/node_fills_by_block/hourly/<YYYYMMDD>/<H>.lz4 /tmp/h.lz4
lz4 -dc /tmp/h.lz4 | head -c 3000

# 5) 新格式 vs 接口：15m / 1h，取 2026-09-10 之后的两三天（先 --list-only 看费用，再 --yes）
cd docs/spikes/strategy-hl-s3-backfill/scripts
node compare-s3-candles.mjs --dataset node_fills_by_block --date 2026-10-20 --days 2 --list-only
node compare-s3-candles.mjs --dataset node_fills_by_block --date 2026-10-20 --days 2 --yes --ref ../data/candles
#    再取新格式最早一个月里的一天：日期 ≥ 2026-04-06 能比 1h，否则比 4h / 1d
node compare-s3-candles.mjs --dataset node_fills_by_block --date <新格式起始后一周> --intervals 4h,1d --yes

# 6) 旧格式 vs 接口：比 4h / 1d（接口 4h 只到 2024-07-20）
node compare-s3-candles.mjs --dataset node_fills  --date <node_fills 区间内一天>  --intervals 4h,1d --yes
node compare-s3-candles.mjs --dataset node_trades --date <node_trades 区间内一天> --intervals 4h,1d --yes
#    新旧格式若有重叠的日子，两边各跑一次，对比两边聚合出的结果
#    目录结构和默认猜测不同时加：--prefix-template "<数据集>/<实际路径>/{yyyymmdd}/"

# 7) 新格式块号连续性（漏块检查）
lz4 -dc /tmp/h.lz4 | node -e 'let p=null,g=0;require("readline").createInterface({input:process.stdin}).on("line",l=>{const n=JSON.parse(l).block_number;if(p!=null&&n!==p+1)g++;p=n}).on("close",()=>console.log("gaps",g))'
```

看结果时关注：

- 不一致比例；不一致集中在 `v` / `n`（去重口径）还是 `o` / `c`（同毫秒排序、边界）。
- `v口径命中 tid/taker/half` 里哪个等于比对根数 → 定下回补时的去重口径。
- `每tid fill数` 是否全是 2；若有 1 或大于 2（强平、ADL、TWAP 子单等），看对应 candle 是否不一致。
- 「只在 S3 出现」/「S3 缺失」的 candle → 数据缺口。
- 新旧格式交界的那几天单独看。

费用：第 5、6 步每天约 1 个日体积（§4，约 1 GB），拉到本机约 $0.12/天；**在东京 EC2 上跑只有请求费**。整套第 1–7 步拉到本机预计 **$2 以内**。

## 7. 初步结论（只到文档层面）

1. **路线可行性（文档层面）：可行。** 三个数据集都是官方公开的逐笔成交，带价格、数量和毫秒时间，足够聚合任意周期的 OHLCV；`node_fills` 和 API 同格式，字段语义有文档背书。
2. **能补到哪天：文档没写，没法下结论。** 能确定的只有：
   - 新格式 `node_fills_by_block` 的起始日待实测（spec 写的 2025-07 没有出处）；
   - 旧格式 `node_fills` / `node_trades` 覆盖新格式之前的一段。`l1-data-schemas` 的示例日期是 2024-07-26，但那只是示例，**不能当起始日**；
   - 只要 S3 从某天起连续覆盖到 2026-09-09（15m 接口窗口起点），15m / 1h 就能补到那一天。
3. 接口 4h 能到 2024-07-20、1d 全量。S3 起始日之前的 15m / 1h 无论如何补不了；如果旧格式能覆盖到 2024-07 或更早，S3 补出的 15m / 1h 可以一直往回接上 4h 的覆盖范围。
4. **费用量级不是障碍**：全历史一次性回补拉到公网约 $70，在东京 EC2 上几乎为 0（§4，估算）。下载量和补几个币无关。
5. **最终的可用 / 不可用结论，待 AWS 凭证实测后给出**：要看 §6 的起止日期、日体积，以及比对的不一致比例。

## 8. 需要大佬提供

- 一个 AWS 账户和一个只读 IAM 访问密钥（`s3:ListBucket` + `s3:GetObject`，不需要别的权限）。最好同时允许在 **ap-northeast-1** 开一台 EC2 跑下载和聚合，省传出费。
- 预算上限：§6 的实测（列目录 + 抽几天比对）**拉到本机 $2 以内**，在东京 EC2 上接近 $0；一次性全量回补拉到公网约 **$50–70**（估算，±30%），在东京 EC2 上只有机时。建议实测阶段先批 $10，全量回补按实测体积再批。
- 许可：文档没写许可条款，要不要找 HL 确认或走法务（§5）。

## 文件

```
docs/spikes/strategy-hl-s3-backfill/
├── FINDINGS.md
├── scripts/
│   ├── compare-s3-candles.mjs   # 主比对脚本（需 aws + lz4）
│   ├── fetch-candles.mjs        # 参考 K 线 + 回溯深度
│   ├── estimate-size.mjs        # 成交笔数 / 每条 fill 字节数（公开 API）
│   ├── estimate-cost.mjs        # 体积 / 费用 / 耗时推算（离线）
│   ├── selftest.mjs             # 离线自测（已通过）
│   └── hl-info.mjs              # info API 客户端 + 节流
├── data/
│   ├── earliest.json            # §2 回溯深度
│   ├── candles/*.json.gz        # BTC / ETH / COMP × 15m / 1h 参考 K 线（2026-11-01 快照，完整 5000 根窗口）
│   └── estimate/*.json          # §4 估算输入
└── raw/
    ├── official-doc-excerpts.md # HL 文档 / node README / AWS 文档原文摘录 + 匿名访问实测
    └── aws-pricing-ap-northeast-1.json
```
