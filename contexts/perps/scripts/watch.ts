/**
 * agent:watch —— Perps WS 流式解码探针（agent:inspect 的流式姊妹篇）。
 *
 * 动机：`agent:inspect` 走 /info HTTP 一次性快照，覆盖不到**实时 channel 的解码路径**
 * （HL 服务端分组 l2Book、activeAssetCtx 推送）。这些路径有自己的解码坑（szDecimals 精度、
 * bid/ask 排序、spread/depth 派生），且只在「流式更新」下暴露。本探针订阅真实 WS，
 * 喂进**真实的** `HlBookSource` + `OrderBookProjection` 读模型，
 * 跑 N 秒采帧后 dump JSON，并把「WS 解码的 markPx vs HTTP 解码的 markPx」交叉核对
 * （同一字段两条 channel 的解码应一致，验证两条 ACL 没有一条偷偷错）。
 *
 * 边界：本探针只测**解码 ACL 层**。React hook 的「切 coin 重置 state」类 bug（见 memory
 * `perps-subscription-hooks-reset-on-coin-change`）是组件层状态，Node 脚本够不到——
 * 那要等浏览器/CDP driver（FINDINGS.md 列的更大后续）。
 *
 * Node 环境无 global WebSocket（Node 20）→ 用 `ws` polyfill globalThis，使真实的
 * `createHyperliquidRealtime` 工厂（rews 默认读 globalThis.WebSocket）零改动可用。
 *
 * 用法：
 *   pnpm agent:watch <COIN> [--secs N] [--mainnet|--testnet] [--pretty]
 *   pnpm agent:watch BTC --secs 4 --mainnet --pretty
 */
// ⚠️ 必须最先求值：side-effect import，在任何 HL SDK 模块求值前装好 global WebSocket（见该文件注释）。
import "./_node-ws-polyfill";

import {
  createHlBookSource,
  createHyperliquidRealtime,
  createInfoClient,
  HlBookGrouping,
  NetworkConfig,
  safeBN,
  type Network,
} from "@sigla/shared-kernel";

import type { AssetCtx } from "../src/domain/entities/AssetCtx";
import { projectOrderBook } from "../src/domain/entities/OrderBookProjection";
import { PerpsInfoRepository } from "../src/infrastructure/PerpsInfoRepository";
import {
  PerpsSubscriptionRepository,
  type L2BookSnapshot,
} from "../src/infrastructure/PerpsSubscriptionRepository";
import { decodeL2BookSnapshot } from "../src/infrastructure/realtime/perpsChannels";

interface Args {
  readonly coin: string;
  readonly secs: number;
  readonly network: Network;
  readonly pretty: boolean;
}

function parseArgs(argv: readonly string[]): Args {
  const positional: string[] = [];
  let secs = 4;
  let network: Network = "mainnet";
  let pretty = false;
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === undefined) continue;
    if (a === "--secs") {
      // 仅当下一个 token 是纯数字时才消费它，避免 `--secs --testnet` 吞掉 flag。
      const v = argv[i + 1];
      if (v !== undefined && /^\d+$/.test(v)) {
        secs = Number.parseInt(v, 10);
        i += 1;
      }
    } else if (a === "--testnet") {
      network = "testnet";
    } else if (a === "--mainnet") {
      network = "mainnet";
    } else if (a === "--pretty") {
      pretty = true;
    } else if (!a.startsWith("--")) {
      positional.push(a);
    }
  }
  const coin = positional[0];
  if (!coin) {
    process.stderr.write(
      "用法: pnpm agent:watch <COIN> [--secs N] [--mainnet|--testnet] [--pretty]\n",
    );
    process.exit(2);
  }
  // 不上推大小写：HL 币名大小写敏感（kPEPE 等带小写 k 前缀），规范化留给 main() 回填官方 coin 名。
  return { coin, secs: Math.min(Math.max(secs, 1), 30), network, pretty };
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));

  const net = new NetworkConfig(null);
  net.switchNetwork(args.network);

  // HTTP 读 ACL：先用 universe 把输入大小写不敏感规范化到官方 coin 名（kPEPE 等），
  // 再拿去订阅 WS（channel key 大小写敏感）；同一 repo 末尾复用于 markPx 交叉核对。
  const infoRepo = new PerpsInfoRepository(createInfoClient(net));
  const ctxKeys = [...(await infoRepo.getAllAssetCtxs()).keys()];
  const coin = ctxKeys.find((k) => k.toLowerCase() === args.coin.toLowerCase());
  if (!coin) {
    process.stderr.write(`未找到 perp 市场: ${args.coin}（${args.network}）\n`);
    process.exit(1);
  }

  // WS 读 ACL：真实 transport（refcount fan-out）+ SubscriptionClient（经 ws polyfill 跑在 Node）。
  const { realtime } = createHyperliquidRealtime(net);
  const subRepo = new PerpsSubscriptionRepository(realtime.transport, realtime.subscriptionClient);
  const bookSource = createHlBookSource<L2BookSnapshot>({
    rawSource: realtime.rawBookSource,
    decode: (raw, request) => decodeL2BookSnapshot(raw, request.rawCoin),
  });

  const ctxFrames: AssetCtx[] = [];
  const ctxSamples: Array<{
    readonly atMs: number;
    readonly markPx: string;
    readonly funding: string;
  }> = [];
  let lastBook: L2BookSnapshot | null = null;
  let bookFrames = 0;
  const startedAt = Date.now();

  const unsubCtx = subRepo.subscribeAssetCtx(coin, (ctx) => {
    ctxFrames.push(ctx);
    if (ctxSamples.length < 6) {
      ctxSamples.push({ atMs: Date.now() - startedAt, markPx: ctx.markPx, funding: ctx.funding });
    }
  });
  const unsubBook = bookSource.retain(
    { rawCoin: coin, grouping: HlBookGrouping.full() },
    {
      next: (book) => {
        bookFrames += 1;
        lastBook = book;
      },
      error: (error) => {
        process.stderr.write(
          `l2Book 订阅失败: ${error instanceof Error ? error.message : String(error)}\n`,
        );
      },
    },
  );

  // 采帧窗口（setTimeout 维持事件循环存活；窗口结束后退订 + 强制退出，免 WS 连接吊住进程）。
  await new Promise((resolve) => setTimeout(resolve, args.secs * 1000));
  unsubCtx();
  unsubBook();

  const lastCtx = ctxFrames.at(-1) ?? null;

  // —— 盘口块：HL 服务端 grouped levels → OrderBookProjection 累计深度派生 ——
  let bookOut: Record<string, unknown> = { frames: bookFrames, note: "本窗口未收到 l2Book 帧" };
  if (lastBook) {
    const book: L2BookSnapshot = lastBook;
    const ob = projectOrderBook(book.bids, book.asks, 20);
    bookOut = {
      frames: bookFrames,
      bookTime: book.time,
      grouping: "full",
      bestBid: ob.bestBid?.toString() ?? null,
      bestAsk: ob.bestAsk?.toString() ?? null,
      spread: ob.spread?.toString() ?? null,
      bidDepth: ob.bidDepth.toString(),
      askDepth: ob.askDepth.toString(),
      topBids: ob.bids.slice(0, 3),
      topAsks: ob.asks.slice(0, 3),
    };
  }

  // —— 交叉核对：WS 解码 markPx vs HTTP 解码 markPx（两条 ACL 解码同一字段应一致）——
  let crossCheck: Record<string, unknown> = {
    note: "本窗口未收到 activeAssetCtx 帧，跳过交叉核对",
  };
  if (lastCtx) {
    const httpCtxs = await infoRepo.getAllAssetCtxs();
    const httpMark = httpCtxs.get(coin)?.markPx ?? null;
    if (httpMark !== null) {
      const wsMark = safeBN(lastCtx.markPx);
      const httpMarkBN = safeBN(httpMark);
      const relPct = httpMarkBN.isZero()
        ? null
        : wsMark.minus(httpMarkBN).dividedBy(httpMarkBN).multipliedBy(100);
      crossCheck = {
        label: "markPx: WS-decode vs HTTP-decode",
        ws: lastCtx.markPx,
        http: httpMark,
        relDeltaPct: relPct?.toFixed(4) ?? null,
        // 两条 channel 非原子，容差放宽到 0.2%（仅排查「解码量级/符号错」而非微小漂移）。
        agree: relPct === null || relPct.abs().isLessThanOrEqualTo("0.2"),
      };
    }
  }

  const out = {
    meta: {
      coin,
      network: args.network,
      durationSecs: args.secs,
      source:
        "hl WS (activeAssetCtx + server-grouped l2Book), 解码经真实 PerpsSubscriptionRepository / HlBookSource",
    },
    ctxStream: {
      frames: ctxFrames.length,
      lastMarkPx: lastCtx?.markPx ?? null,
      lastFundingHourly: lastCtx?.funding ?? null,
      samples: ctxSamples,
    },
    book: bookOut,
    crossCheck,
  };

  process.stdout.write((args.pretty ? JSON.stringify(out, null, 2) : JSON.stringify(out)) + "\n");
  // WS 连接会吊住事件循环——显式退出（已采完、已退订）。
  process.exit(0);
}

main().catch((err: unknown) => {
  process.stderr.write(`watch 失败: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
