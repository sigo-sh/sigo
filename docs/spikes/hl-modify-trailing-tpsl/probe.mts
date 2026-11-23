/**
 * Spike（SIGLA-1837）：bot `hl__modify_order` / `hl__set_position_tpsl` 落地前的协议空白，testnet 实测。
 *
 * 判官（文档已写的部分）：
 *   https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#modify-an-order
 *   https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#modify-multiple-orders
 *   https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#place-a-trailing-stop-order
 *   https://hyperliquid.gitbook.io/hyperliquid-docs/trading/order-types（Trailing Stop 段）
 * 文档没写、要实测的：
 *   T. trailingStop `activationPx` 的方向语义（按 side 定 above/below，还是按下单时相对 mark？已越过的激活价怎么处理？）、
 *      reduce-only 的 `sz` 能不能给 "0" / 大于仓位、能不能被 modify。
 *   P. positionTpsl（size 0）重复下：替换旧的还是并存？
 *   M. modify / batchModify：oid 是否保留、cloid 是否保留、`a`（always_place）省略时改触发单 / 改成可成交价 / 改已撤单的行为、
 *      batchModify 部分失败的回执形状、single modify 的回执形状。
 *
 * 做法：一次性 master（DEV_WALLET_PK 经 Core sendAsset 入金），master 自签 L1（与 agent 签同一 action 语义）。全程 testnet，结束撤单 +
 * 平仓 + 余额退回资金钱包。
 * 用法：`docs/spikes/hl-modify-trailing-tpsl/run-spike.sh`（复制到 packages/shared-kernel/ 借它的 SDK / viem / bignumber.js）。
 * 🔒 私钥只按变量名从 ENV_FILE 读，不打印、不落盘；result.json 只有地址 / oid / HL 原文。
 */
import { readFileSync, writeFileSync } from "node:fs";

import { ExchangeClient, HttpTransport, InfoClient } from "@nktkas/hyperliquid";
import { signL1Action } from "@nktkas/hyperliquid/signing";
import BigNumber from "bignumber.js";
import type { Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

const API = "https://api.hyperliquid-testnet.xyz";
const transport = new HttpTransport({ isTestnet: true });
const info = new InfoClient({ transport });

function loadFunderPk(): Hex {
  const line = readFileSync(process.env.ENV_FILE!, "utf8")
    .split("\n")
    .find((l) => l.startsWith("DEV_WALLET_PK="));
  if (!line) throw new Error("DEV_WALLET_PK not found");
  return line.slice("DEV_WALLET_PK=".length).trim() as Hex;
}
const funder = privateKeyToAccount(loadFunderPk());
const masterKey = generatePrivateKey();
const master = privateKeyToAccount(masterKey);
const ex = new ExchangeClient({ wallet: master, transport, signatureChainId: "0x66eee" });

const log: Array<Record<string, unknown>> = [];
function note(step: string, data: unknown) {
  log.push({ step, at: new Date().toISOString(), data });
  console.log(`\n## ${step}\n${JSON.stringify(data)}`);
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let lastNonce = 0;
const nonce = () => (lastNonce = Math.max(Date.now(), lastNonce + 1));

async function post(path: "exchange" | "info", body: unknown): Promise<unknown> {
  const response = await fetch(`${API}/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return response.json();
}
function split(signature: `0x${string}`) {
  return {
    r: `0x${signature.slice(2, 66)}`,
    s: `0x${signature.slice(66, 130)}`,
    v: Number.parseInt(signature.slice(130, 132), 16),
  };
}
async function userSigned(
  key: { signTypedData: typeof master.signTypedData },
  primaryType: string,
  fields: { name: string; type: string }[],
  action: Record<string, unknown> & { nonce: number },
) {
  const message = Object.fromEntries(
    fields.map(({ name, type }) => [
      name,
      type === "uint64" ? BigInt(action[name] as number) : action[name],
    ]),
  );
  const signature = await key.signTypedData({
    domain: {
      name: "HyperliquidSignTransaction",
      version: "1",
      chainId: 0x66eee,
      verifyingContract: "0x0000000000000000000000000000000000000000",
    },
    types: { [primaryType]: fields },
    primaryType,
    message,
  });
  return post("exchange", { action, nonce: action.nonce, signature: split(signature) });
}
const SEND_ASSET_FIELDS = [
  { name: "hyperliquidChain", type: "string" },
  { name: "destination", type: "string" },
  { name: "sourceDex", type: "string" },
  { name: "destinationDex", type: "string" },
  { name: "token", type: "string" },
  { name: "amount", type: "string" },
  { name: "fromSubAccount", type: "string" },
  { name: "nonce", type: "uint64" },
];
const TESTNET_USDC = "USDC:0xeb62eee3685fc4c43992febcd9e75443";
function sendAsset(from: typeof master, destination: string, amount: string, sourceDex: string) {
  return userSigned(from, "HyperliquidTransaction:SendAsset", SEND_ASSET_FIELDS, {
    type: "sendAsset",
    signatureChainId: "0x66eee",
    hyperliquidChain: "Testnet",
    destination,
    sourceDex,
    destinationDex: "spot",
    token: TESTNET_USDC,
    amount,
    fromSubAccount: "",
    nonce: nonce(),
  });
}

/** 原样签 L1 action 发出（trailingStop 等 SDK 没有的）。键序即签名的一部分。 */
async function raw(action: Record<string, unknown>) {
  const n = nonce();
  const signature = await signL1Action({ wallet: master, action, nonce: n, isTestnet: true });
  return post("exchange", { action, nonce: n, signature });
}
async function sdk<T>(run: () => Promise<T>): Promise<unknown> {
  try {
    return await run();
  } catch (error) {
    const e = error as { message?: string; response?: unknown };
    return { thrown: e.message, response: e.response };
  }
}

const COIN = "ETH";
const user = master.address.toLowerCase() as `0x${string}`;

async function openOrders() {
  return (await info.frontendOpenOrders({ user })).filter((o) => o.coin === COIN);
}
async function markOf(): Promise<BigNumber> {
  const [meta, ctxs] = await info.metaAndAssetCtxs();
  const index = meta.universe.findIndex((u) => u.name === COIN);
  return new BigNumber(ctxs[index]!.markPx);
}

async function main() {
  note("accounts", { master: user, funder: funder.address });
  note("fund", await sendAsset(funder, user, "80", "spot"));
  note(
    "toPerp",
    await userSigned(
      master,
      "HyperliquidTransaction:UsdClassTransfer",
      [
        { name: "hyperliquidChain", type: "string" },
        { name: "amount", type: "string" },
        { name: "toPerp", type: "bool" },
        { name: "nonce", type: "uint64" },
      ],
      {
        type: "usdClassTransfer",
        signatureChainId: "0x66eee",
        hyperliquidChain: "Testnet",
        amount: "70",
        toPerp: true,
        nonce: nonce(),
      },
    ),
  );

  const meta = await info.meta();
  const asset = meta.universe.findIndex((u) => u.name === COIN);
  const szDecimals = meta.universe[asset]!.szDecimals;
  const maxPxDecimals = 6 - szDecimals;
  /** 5 位有效数字 + 小数位上限（https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/tick-and-lot-size）。 */
  const px = (value: BigNumber) =>
    new BigNumber(value.toPrecision(5))
      .decimalPlaces(maxPxDecimals, BigNumber.ROUND_DOWN)
      .toFixed();
  const mark = await markOf();
  note("market", { asset, szDecimals, mark: mark.toFixed() });
  const size = new BigNumber(25).div(mark).decimalPlaces(szDecimals, BigNumber.ROUND_UP).toFixed();

  // —— 开一个多仓（市价 = mark+3% IOC）——
  note(
    "open long",
    await sdk(() =>
      ex.order({
        orders: [
          {
            a: asset,
            b: true,
            p: px(mark.times(1.03)),
            s: size,
            r: false,
            t: { limit: { tif: "Ioc" } },
          },
        ],
        grouping: "na",
      }),
    ),
  );
  const state = await info.clearinghouseState({ user });
  const position = state.assetPositions.find((p) => p.position.coin === COIN)?.position;
  note("position", position);
  const posSize = position!.szi;

  // —— T: trailingStop activationPx 语义 ——
  const trailing = (
    isBuy: boolean,
    reduceOnly: boolean,
    sz: string,
    activationPx: string | null,
    pct = "5.0000%",
  ) =>
    raw({ type: "trailingStop", asset, isBuy, sz, reduceOnly, retracement: { pct }, activationPx });
  const m0 = await markOf();
  note("T1 sell reduceOnly activation null", await trailing(false, true, posSize, null));
  note(
    "T2 sell reduceOnly activation above mark (+5%)",
    await trailing(false, true, posSize, px(m0.times(1.05))),
  );
  note(
    "T3 sell reduceOnly activation below mark (-5%, already passed)",
    await trailing(false, true, posSize, px(m0.times(0.95))),
  );
  note(
    "T4 buy (open) activation below mark (-5%)",
    await trailing(true, false, size, px(m0.times(0.95))),
  );
  note(
    "T5 buy (open) activation above mark (+5%, already passed)",
    await trailing(true, false, size, px(m0.times(1.05))),
  );
  note("T6 sell reduceOnly sz=0", await trailing(false, true, "0", null));
  note(
    "T7 sell reduceOnly sz=2x position",
    await trailing(false, true, new BigNumber(posSize).times(2).toFixed(), null),
  );
  note("T8 buy reduceOnly on long (would increase)", await trailing(true, true, posSize, null));
  note(
    "T9 retracement px",
    await raw({
      type: "trailingStop",
      asset,
      isBuy: false,
      sz: posSize,
      reduceOnly: true,
      retracement: { px: px(m0.times(0.02)) },
      activationPx: null,
    }),
  );
  note(
    "T10 activation just above mark (+0.05%)",
    await trailing(false, true, posSize, px(m0.times(1.0005)), "1.0000%"),
  );
  await sleep(2_000);
  note("T orders after placement", {
    mark: (await markOf()).toFixed(),
    orders: await openOrders(),
  });

  // —— T11: trailing 能不能 modify ——
  const anyTrailing = (await openOrders()).find((o) => o.orderType.startsWith("Trailing"));
  if (anyTrailing)
    note(
      "T11 modify trailing (as trigger sl)",
      await sdk(() =>
        ex.batchModify({
          modifies: [
            {
              oid: anyTrailing.oid,
              order: {
                a: asset,
                b: false,
                p: px(m0.times(0.8)),
                s: posSize,
                r: true,
                t: { trigger: { isMarket: true, triggerPx: px(m0.times(0.9)), tpsl: "sl" } },
              },
            },
          ],
        }),
      ),
    );
  // 观察 T10 能否在 2 分钟内激活（best 从哪开始）
  for (let i = 0; i < 6; i += 1) {
    await sleep(20_000);
    const t10 = (await openOrders()).filter((o) => o.orderType.startsWith("Trailing"));
    note(`T watch ${i}`, {
      mark: (await markOf()).toFixed(),
      trailing: t10.map((o) => ({
        oid: o.oid,
        side: o.side,
        sz: o.sz,
        triggerPx: o.triggerPx,
        cond: o.triggerCondition,
        limitPx: o.limitPx,
      })),
    });
  }
  // 清掉全部 trailing
  const trailingOids = (await openOrders())
    .filter((o) => o.orderType.startsWith("Trailing"))
    .map((o) => o.oid);
  note(
    "T cleanup",
    await sdk(() => ex.cancel({ cancels: trailingOids.map((o) => ({ a: asset, o })) })),
  );
  await sleep(61_000); // 每分钟 action 不是 HL 限制，但给 rate limit 留余量

  // —— P: positionTpsl 重复下 ——
  const m1 = await markOf();
  const ptpsl = (tp: BigNumber) =>
    sdk(() =>
      ex.order({
        orders: [
          {
            a: asset,
            b: false,
            p: px(tp.times(0.9)),
            s: "0",
            r: true,
            t: { trigger: { isMarket: true, triggerPx: px(tp), tpsl: "tp" } },
          },
        ],
        grouping: "positionTpsl",
      }),
    );
  note("P1 positionTpsl tp +10%", await ptpsl(m1.times(1.1)));
  note("P2 positionTpsl tp +12% again", await ptpsl(m1.times(1.12)));
  note(
    "P2b positionTpsl sl -10%",
    await sdk(() =>
      ex.order({
        orders: [
          {
            a: asset,
            b: false,
            p: px(m1.times(0.9).times(0.9)),
            s: "0",
            r: true,
            t: { trigger: { isMarket: true, triggerPx: px(m1.times(0.9)), tpsl: "sl" } },
          },
        ],
        grouping: "positionTpsl",
      }),
    ),
  );
  note(
    "P3 positionTpsl tp+sl together",
    await sdk(() =>
      ex.order({
        orders: [
          {
            a: asset,
            b: false,
            p: px(m1.times(1.15).times(0.9)),
            s: "0",
            r: true,
            t: { trigger: { isMarket: true, triggerPx: px(m1.times(1.15)), tpsl: "tp" } },
          },
          {
            a: asset,
            b: false,
            p: px(m1.times(0.85).times(0.9)),
            s: "0",
            r: true,
            t: { trigger: { isMarket: true, triggerPx: px(m1.times(0.85)), tpsl: "sl" } },
          },
        ],
        grouping: "positionTpsl",
      }),
    ),
  );
  note("P4 positionTpsl tp below mark (would fire immediately)", await ptpsl(m1.times(0.97)));
  await sleep(2_000);
  const pOrders = await openOrders();
  note("P orders", pOrders);

  // —— M: modify ——
  // M-a 一个 positionTpsl 单的 triggerPx 改动（s "0"）
  const pTp = pOrders.find((o) => o.isPositionTpsl && o.orderType.startsWith("Take Profit"));
  if (pTp)
    note(
      "M1 batchModify positionTpsl tp (s=0, no a)",
      await sdk(() =>
        ex.batchModify({
          modifies: [
            {
              oid: pTp.oid,
              order: {
                a: asset,
                b: false,
                p: px(m1.times(1.2).times(0.9)),
                s: "0",
                r: true,
                t: { trigger: { isMarket: true, triggerPx: px(m1.times(1.2)), tpsl: "tp" } },
              },
            },
          ],
        }),
      ),
    );
  if (pTp)
    note(
      "M2 batchModify positionTpsl tp (s=0, a=true)",
      await sdk(() =>
        ex.batchModify({
          modifies: [
            {
              oid: pTp.oid,
              order: {
                a: asset,
                b: false,
                p: px(m1.times(1.2).times(0.9)),
                s: "0",
                r: true,
                t: { trigger: { isMarket: true, triggerPx: px(m1.times(1.2)), tpsl: "tp" } },
              },
            },
          ],
          a: true,
        }),
      ),
    );
  await sleep(1_500);
  note("M2 orders after", await openOrders());
  const allNow = await openOrders();
  note(
    "P/M cleanup",
    await sdk(() => ex.cancel({ cancels: allNow.map((o) => ({ a: asset, o: o.oid })) })),
  );

  // M-b 普通限价挂单（不可成交）+ cloid
  const cloid = `0x${"ab".repeat(8)}${Date.now().toString(16).padStart(16, "0")}` as `0x${string}`;
  const m2 = await markOf();
  const restBuy = await sdk(() =>
    ex.order({
      orders: [
        {
          a: asset,
          b: true,
          p: px(m2.times(0.8)),
          s: size,
          r: false,
          t: { limit: { tif: "Gtc" } },
          c: cloid,
        },
      ],
      grouping: "na",
    }),
  );
  note("M3 rest buy limit -20% with cloid", { cloid, restBuy });
  const restOid = (await openOrders()).find((o) => o.cloid === cloid)?.oid;
  note(
    "M4 batchModify price (keep c)",
    await sdk(() =>
      ex.batchModify({
        modifies: [
          {
            oid: restOid!,
            order: {
              a: asset,
              b: true,
              p: px(m2.times(0.78)),
              s: size,
              r: false,
              t: { limit: { tif: "Gtc" } },
              c: cloid,
            },
          },
        ],
      }),
    ),
  );
  await sleep(1_000);
  note("M4 orders after", await openOrders());
  note("M4 orderStatus by old oid", await info.orderStatus({ user, oid: restOid! }));
  note("M4 orderStatus by cloid", await info.orderStatus({ user, oid: cloid }));
  const afterM4 = (await openOrders()).find((o) => o.cloid === cloid) ?? (await openOrders())[0];
  note(
    "M5 single modify by cloid, omit c",
    await sdk(() =>
      ex.modify({
        oid: cloid,
        order: {
          a: asset,
          b: true,
          p: px(m2.times(0.77)),
          s: size,
          r: false,
          t: { limit: { tif: "Gtc" } },
        },
      }),
    ),
  );
  await sleep(1_000);
  note("M5 orders after", await openOrders());
  const current = (await openOrders()).find((o) => o.side === "B" && !o.isTrigger);
  // M-c 改成可成交价（GTC 越过 mark）、不带 a
  note(
    "M6 batchModify to marketable GTC (no a)",
    await sdk(() =>
      ex.batchModify({
        modifies: [
          {
            oid: current!.oid,
            order: {
              a: asset,
              b: true,
              p: px(m2.times(1.02)),
              s: size,
              r: false,
              t: { limit: { tif: "Gtc" } },
            },
          },
        ],
      }),
    ),
  );
  await sleep(1_000);
  note("M6 orders after", {
    orders: await openOrders(),
    position: (await info.clearinghouseState({ user })).assetPositions.find(
      (p) => p.position.coin === COIN,
    )?.position.szi,
  });
  // M-d 普通（非 position）触发单，不带 a / 带 a
  const m3 = await markOf();
  note(
    "M7 place plain sl trigger (reduceOnly, fixed size)",
    await sdk(() =>
      ex.order({
        orders: [
          {
            a: asset,
            b: false,
            p: px(m3.times(0.85).times(0.9)),
            s: size,
            r: true,
            t: { trigger: { isMarket: true, triggerPx: px(m3.times(0.85)), tpsl: "sl" } },
          },
        ],
        grouping: "na",
      }),
    ),
  );
  await sleep(1_000);
  const sl = (await openOrders()).find((o) => o.isTrigger && !o.isPositionTpsl);
  note(
    "M8 batchModify trigger (no a)",
    await sdk(() =>
      ex.batchModify({
        modifies: [
          {
            oid: sl!.oid,
            order: {
              a: asset,
              b: false,
              p: px(m3.times(0.84).times(0.9)),
              s: size,
              r: true,
              t: { trigger: { isMarket: true, triggerPx: px(m3.times(0.84)), tpsl: "sl" } },
            },
          },
        ],
      }),
    ),
  );
  note(
    "M9 batchModify trigger (a=true)",
    await sdk(() =>
      ex.batchModify({
        modifies: [
          {
            oid: sl!.oid,
            order: {
              a: asset,
              b: false,
              p: px(m3.times(0.84).times(0.9)),
              s: size,
              r: true,
              t: { trigger: { isMarket: true, triggerPx: px(m3.times(0.84)), tpsl: "sl" } },
            },
          },
        ],
        a: true,
      }),
    ),
  );
  await sleep(1_000);
  note("M9 orders after", await openOrders());
  // M-e 改一个已撤的单：不带 a / 带 a（看会不会凭空下出新单）
  const rest2 = await sdk(() =>
    ex.order({
      orders: [
        {
          a: asset,
          b: true,
          p: px(m3.times(0.8)),
          s: size,
          r: false,
          t: { limit: { tif: "Gtc" } },
        },
      ],
      grouping: "na",
    }),
  );
  const rest2Oid = (
    rest2 as { response?: { data?: { statuses?: Array<{ resting?: { oid: number } }> } } }
  ).response?.data?.statuses?.[0]?.resting?.oid;
  note("M10 rest2", { rest2Oid });
  note("M10 cancel rest2", await sdk(() => ex.cancel({ cancels: [{ a: asset, o: rest2Oid! }] })));
  note(
    "M11 batchModify cancelled oid (no a)",
    await sdk(() =>
      ex.batchModify({
        modifies: [
          {
            oid: rest2Oid!,
            order: {
              a: asset,
              b: true,
              p: px(m3.times(0.79)),
              s: size,
              r: false,
              t: { limit: { tif: "Gtc" } },
            },
          },
        ],
      }),
    ),
  );
  note(
    "M12 batchModify cancelled oid (a=true)",
    await sdk(() =>
      ex.batchModify({
        modifies: [
          {
            oid: rest2Oid!,
            order: {
              a: asset,
              b: true,
              p: px(m3.times(0.79)),
              s: size,
              r: false,
              t: { limit: { tif: "Gtc" } },
            },
          },
        ],
        a: true,
      }),
    ),
  );
  await sleep(1_000);
  note("M12 orders after", await openOrders());
  // M-f batchModify 部分失败：一个有效 + 一个已撤
  const live = (await openOrders()).find((o) => !o.isTrigger);
  if (live)
    note(
      "M13 batchModify partial (valid + cancelled)",
      await sdk(() =>
        ex.batchModify({
          modifies: [
            {
              oid: live.oid,
              order: {
                a: asset,
                b: live.side === "B",
                p: px(m3.times(0.76)),
                s: size,
                r: false,
                t: { limit: { tif: "Gtc" } },
              },
            },
            {
              oid: rest2Oid!,
              order: {
                a: asset,
                b: true,
                p: px(m3.times(0.75)),
                s: size,
                r: false,
                t: { limit: { tif: "Gtc" } },
              },
            },
          ],
        }),
      ),
    );
  await sleep(1_000);
  note("M13 orders after", await openOrders());
  // M-g 改 size
  const live2 = (await openOrders()).find((o) => !o.isTrigger);
  if (live2)
    note(
      "M14 batchModify size x2",
      await sdk(() =>
        ex.batchModify({
          modifies: [
            {
              oid: live2.oid,
              order: {
                a: asset,
                b: true,
                p: live2.limitPx,
                s: new BigNumber(size).times(2).toFixed(),
                r: false,
                t: { limit: { tif: "Gtc" } },
              },
            },
          ],
        }),
      ),
    );
  // M-h 单笔 modify 的错误回执（已撤 oid）
  note(
    "M15 single modify cancelled oid",
    await sdk(() =>
      ex.modify({
        oid: rest2Oid!,
        order: {
          a: asset,
          b: true,
          p: px(m3.times(0.79)),
          s: size,
          r: false,
          t: { limit: { tif: "Gtc" } },
        },
      }),
    ),
  );
  await sleep(1_000);
  note("M orders final", await openOrders());

  // —— 清场：撤全部、平仓、退款 ——
  const left = await info.frontendOpenOrders({ user });
  if (left.length > 0)
    note(
      "cleanup cancel",
      await sdk(() => ex.cancel({ cancels: left.map((o) => ({ a: asset, o: o.oid })) })),
    );
  const pos = (await info.clearinghouseState({ user })).assetPositions.find(
    (p) => p.position.coin === COIN,
  )?.position;
  if (pos && !new BigNumber(pos.szi).isZero()) {
    const mk = await markOf();
    const long = new BigNumber(pos.szi).gt(0);
    note(
      "cleanup close",
      await sdk(() =>
        ex.order({
          orders: [
            {
              a: asset,
              b: !long,
              p: px(long ? mk.times(0.97) : mk.times(1.03)),
              s: new BigNumber(pos.szi).abs().toFixed(),
              r: true,
              t: { limit: { tif: "Ioc" } },
            },
          ],
          grouping: "na",
        }),
      ),
    );
  }
  await sleep(2_000);
  const final = await info.clearinghouseState({ user });
  note("final perp", {
    accountValue: final.marginSummary.accountValue,
    withdrawable: final.withdrawable,
    positions: final.assetPositions.length,
    openOrders: (await info.frontendOpenOrders({ user })).length,
  });
  const back = new BigNumber(final.withdrawable).minus(1).decimalPlaces(2, BigNumber.ROUND_DOWN);
  if (back.gt(0))
    note(
      "refund perp→funder",
      await sendAsset(master, funder.address.toLowerCase(), back.toFixed(), ""),
    );
}

main()
  .catch((error) =>
    note("FATAL", { message: (error as Error).message, stack: (error as Error).stack }),
  )
  .finally(() => writeFileSync(process.env.OUT!, JSON.stringify(log, null, 2)));
