# 官方原文摘录（2026-11-01 抓取）

抓取方式：GitBook 页面 URL 后加 `.md` 取 Markdown 原文；node README 取自 hyperliquid-dex/node@405cc08（2026-08-10）。只摘与本 spike 相关的段落，未改字。

## 1. Historical data（全文）

<https://hyperliquid.gitbook.io/hyperliquid-docs/historical-data>

````markdown
# Historical data

### Exporting additional user trade history

The Enigma team has built an interface for users to export trade history <https://trade-export.hypedexer.com/?v=1>. This is a third-party integration that is independently maintained. Any issues or feedback should be reported directly to the maintainers.&#x20;

### Market Data (for advanced users)

The examples below use the AWS CLI (see <https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html>) and LZ4 (<https://github.com/lz4/lz4> or install from your package manager).

Note that the requester of the data must pay for transfer costs.

#### Asset data

Historical data is uploaded to the bucket `hyperliquid-archive`  approximately once a month. **There is no guarantee of timely updates and data may be missing.**&#x20;

L2 book snapshots are available in market\_data and asset contexts are available in asset\_ctxs. No other historical data sets are provided via S3 (e.g. candles or spot asset data). You can use the API to record additional historical data sets yourself.&#x20;

Format: `s3://hyperliquid-archive/market_data/[date]/[hour]/[datatype]/[coin].lz4` or `s3://hyperliquid-archive/asset_ctxs/[date].csv.lz4`

```
aws s3 cp s3://hyperliquid-archive/market_data/20230916/9/l2Book/SOL.lz4 /tmp/SOL.lz4 --request-payer requester
unlz4 --rm /tmp/SOL.lz4
head /tmp/SOL
```

#### Trade data

`s3://hl-mainnet-node-data/node_fills_by_block` has fills which are streamed via `--write-fills --batch-by-block` from a non-validating node. Older data is in a different format at `s3://hl-mainnet-node-data/node_fills)` and `s3://hl-mainnet-node-data/node_trades` . `node_fills` matches the API format, while `node_trades` does not.

#### Historical node data

`s3://hl-mainnet-node-data/explorer_blocks` and `s3://hl-mainnet-node-data/replica_cmds` contain historical explorer blocks and L1 transactions.

&#x20;`s3://hl-mainnet-node-data/misc_events_by_block` contains non-trade events such as transfers, staking, and funding.
````

## 2. L1 data schemas（节选：开头 + Trades + Fills）

<https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/nodes/l1-data-schemas>

````markdown
# L1 data schemas

The node writes data to `~/hl/data`. With default settings, the network will generate around 100 GB of logs per day, so it is recommended to archive or delete old files.

The command line flags to generate the auxiliary data below can be found at <https://github.com/hyperliquid-dex/node>&#x20;

#### Transaction blocks

Blocks parsed as transactions are streamed to

```
~/hl/data/replica_cmds/{start_time}/{date}/{height}
```

**State snapshots**

State snapshots are saved every 10,000 blocks to

```
~/hl/data/periodic_abci_states/{date}/{height}.rmp
```

#### Trades

Trades data is saved to&#x20;

```
~/hl/data/node_trades/hourly/{date}/{hour}
```

```json
// Example trade
{
  "coin": "COMP",
  "side": "B",
  "time": "2024-07-26T08:26:25.899",
  "px": "51.367",
  "sz": "0.31",
  "hash": "0xad8e0566e813bdf98176040e6d51bd011100efa789e89430cdf17964235f55d8",
  "trade_dir_override":"Na",
  // side_info always has length 2
  // side_info[0] is the buyer
  // side_info[1] is the seller
  "side_info": [
    {
      "user": "0xc64cc00b46101bd40aa1c3121195e85c0b0918d8",
      "start_pos": "996.67",
      "oid": 12212201265,
      "twap_id": null,
      "cloid": null
    },
    {
      "user": "0x768484f7e2ebb675c57838366c02ae99ba2a9b08",
      "start_pos": "-996.7",
      "oid": 12212198275,
      "twap_id": null,
      "cloid": null
    }
  ]
}
```

#### Fills

Fills data is saved to&#x20;

```
~/hl/data/node_fills/hourly/{date}/{hour}
```

```json
// Example fill
[                                                                              18:18:32 [11/1124]
  "0x1111111111111111111111111111111111111111",
  {
    "coin": "BTC",
    "px": "100000.0",
    "sz": "0.01",
    "side": "B",
    "time": 1721982385899,
    "startPosition": "0.0",
    "dir": "Open Long",
    "closedPnl": "0.0",
    "hash": "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    "oid": 123456789,
    "crossed": true,
    "fee": "0.55",
    "builderFee": "0.10",
    "builder": "0x2222222222222222222222222222222222222222",
    "subBuilders": [
      {
        "b": "0x3333333333333333333333333333333333333333",
        "s": 25000
      }
    ],
    "tid": 123456789012345,
    "feeToken": "USDC",
    "twapId": null
  }
]
```

````

## 3. hyperliquid-dex/node README · Flags（节选）

<https://github.com/hyperliquid-dex/node/blob/405cc08b17a727ee51b0f9128918955a84439915/README.md#flags>

````markdown
- `--write-trades`: Streams trades to `~/hl/data/node_trades/hourly/{date}/{hour}`.
- `--write-fills`: Streams fills in the API fills format to `~/hl/data/node_fills/hourly/{date}/{hour}`. Also streams TWAP statuses to `~/hl/data/node_twap_statuses/{date}/{hour}`. This overrides `--write-trades` if both are set. The `deployerFee` field is included for HIP-3 fills.
- `--batch-by-block`: Writes the above files with one block per line instead of one event per line. The batched data schema is `{local_time, block_time, block_number, events}`, where `events` is a list.
- `--stream-with-block-info`: Writes events as they are processed instead of once per block, but uses the same data schema as `--batch-by-block` to include block metadata.
````

## 4. Info endpoint · Candle snapshot（节选）

<https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#candle-snapshot>

````markdown
## Candle snapshot

<mark style="color:green;">`POST`</mark> `https://api.hyperliquid.xyz/info`

Only the most recent 5000 candles are available

Supported intervals: "1m", "3m", "5m", "15m", "30m", "1h", "2h", "4h", "8h", "12h", "1d", "3d", "1w", "1M"

**Headers**

| Name                                           | Value              |
| ---------------------------------------------- | ------------------ |
| Content-Type<mark style="color:red;">\*</mark> | "application/json" |

**Body**

| Name                                   | Type   | Description                                                                                                                                                                 |
| -------------------------------------- | ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| type<mark style="color:red;">\*</mark> | String | "candleSnapshot"                                                                                                                                                            |
| req<mark style="color:red;">\*</mark>  | Object | <p>{"coin": \<coin>, "interval": "15m", "startTime": \<epoch millis>, "endTime": \<epoch millis>}<br>For HIP-3, you need to prefix with the dex name, e.g. "xyz:XYZ100"</p> |

**Response**

{% tabs %}
{% tab title="200: OK" %}

```json
[
  {
    "T": 1681924499999,
    "c": "29258.0",
    "h": "29309.0",
    "i": "15m",
    "l": "29250.0",
    "n": 189,
    "o": "29295.0",
    "s": "BTC",
    "t": 1681923600000,
    "v": "0.98639"
  }
]
```

{% endtab %}
{% endtabs %}
````

## 5. Rate limits（节选）

<https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/rate-limits-and-user-limits>

````markdown
The following rate limits apply per IP address:

* REST requests share an aggregated weight limit of 1200 per minute.&#x20;
  * All documented `exchange` API requests have a weight of `1 + floor(batch_length / 40)`. For example, unbatched actions have weight `1` and a batched order request of length 79 has weight `2`. Here, `batch_length`is the length of the array in the action, e.g. the number of orders in a batched order action.
  * The following `info` requests have weight 2: `l2Book, allMids, clearinghouseState, orderStatus, spotClearinghouseState, exchangeStatus.`
  * The following `info` requests have weight 60: `userRole` .
  * All other documented `info` requests have weight 20.&#x20;
  * The following `info` endpoints have an additional rate limit weight per 20 items returned in the response: `recentTrades`, `historicalOrders`, `userFills`, `userFillsByTime`, `fundingHistory`, `userFunding`, `nonUserFundingUpdates`, `twapHistory`, `userTwapSliceFills`, `userTwapSliceFillsByTime`, `delegatorHistory`, `delegatorRewards`, `validatorStats` .
  * The `candleSnapshot` info endpoint has an additional rate limit weight per 60 items returned in the response.
  * All `explorer` API requests have a weight of 40. `blockList` has an additional rate limit of 1 per block. Note that older blocks which have not been recently queried may be weighted more heavily. For large batch requests, use the S3 bucket instead.
````

## 6. AWS · Requester Pays（节选）

<https://docs.aws.amazon.com/AmazonS3/latest/userguide/RequesterPaysBuckets.html>

> With Requester Pays buckets, the requester instead of the bucket owner pays the cost of the request and the data download from the bucket. The bucket owner always pays the cost of storing data.

> If you enable Requester Pays on a general purpose bucket, anonymous access to that bucket is not allowed.

> To show they accept the charges, requesters must either include `x-amz-request-payer` as a header in their API request for DELETE, GET, HEAD, POST, and PUT requests, or add the `RequestPayer` parameter in their REST request. For CLI requests, requesters can use the `--request-payer` parameter.

> The charge for successful Requester Pays requests is straightforward: The requester pays for the data transfer and the request, and the bucket owner pays for the data storage.

<https://aws.amazon.com/s3/pricing/>（Data transfer 段，「You pay for all bandwidth into and out of Amazon S3, except for the following」列表中的一项）：

> Data transferred from an Amazon S3 bucket to any AWS service(s) within the same AWS Region as the S3 bucket

## 7. 本机匿名实测（2026-11-01，curl）

```
$ curl -sI https://hl-mainnet-node-data.s3.amazonaws.com/
HTTP/1.1 403 Forbidden
x-amz-bucket-region: ap-northeast-1

$ curl -sI https://hyperliquid-archive.s3.amazonaws.com/
HTTP/1.1 403 Forbidden
x-amz-bucket-region: us-east-1

$ curl -s "https://hl-mainnet-node-data.s3.amazonaws.com/?list-type=2&max-keys=5"
<Error><Code>AccessDenied</Code><Message>Anonymous users cannot invoke requests against Requester Pays buckets. Please authenticate.</Message>…</Error>
```
