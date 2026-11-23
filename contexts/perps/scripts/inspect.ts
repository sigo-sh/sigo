/**
 * agent:inspect —— Perps 运行时真值探针（harness 运行时反馈闭环 spike）。
 *
 * 动机（见 docs/spikes/agent-inspect/FINDINGS.md）：本仓的 bug 高发区是「数字不对」——
 * szDecimals 截断、signed PnL 符号、mark/oracle 解码、F1 allMids 过滤等运行时语义。
 * 静态检查（tsc/eslint/prettier/e2e-nudge）一个都抓不到。本脚本给 agent 一条机器可读的
 * 运行时反馈：拉 HL 原始真值，喂进**我方真实的 ACL + calculator**，把「我方算的 vs HL 自报的」
 * 并排 diff 成 JSON。agent 可直接 `jq '.position.assertions[] | select(.match==false)'` 定位解码/公式漂移。
 *
 * 只读：仅走 InfoClient（`/info` HTTP 快照），无签名、无下单、无 WS 生命周期。
 *
 * 用法：
 *   pnpm agent:inspect <COIN> [--user <0xADDR>] [--testnet|--mainnet] [--pretty]
 *   pnpm agent:inspect BTC --mainnet
 *   pnpm agent:inspect ETH --user 0xabc... --mainnet | jq '.position.assertions'
 *
 * 复用既有结构（不重写解码/公式）：
 *   - createInfoClient + NetworkConfig（@sigla/shared-kernel）
 *   - PerpsInfoRepository（app 真实的 /info 读 ACL：universe→PerpMarket、clearinghouse→AccountSummary）
 *   - domain/calculators（PnL/MMR 镜像 HL 公式）
 */
import BigNumber from "bignumber.js";

import {
  asAddress,
  createInfoClient,
  isValidAddress,
  NetworkConfig,
  safeBN,
  type Network,
} from "@sigla/shared-kernel";

import { calcMaintenanceMarginRate } from "../src/domain/calculators";
import { calcUnrealizedPnL } from "../src/domain/calculators/PnLCalculator";
import { PerpsInfoRepository } from "../src/infrastructure/PerpsInfoRepository";

/** 一行 diff：我方算的 vs HL 自报的，附绝对/相对偏差与是否在容差内。 */
interface Diff {
  readonly label: string;
  /** 我方 ACL/calculator 算出的值（null = 我方判定该值不存在）。 */
  readonly ours: string | null;
  /** HL 原始自报值（真值基准）。 */
  readonly hl: string | null;
  readonly absDelta: string | null;
  /** 相对偏差（百分比，保留 4 位）；HL 基准为 0 时为 null。 */
  readonly relDeltaPct: string | null;
  /** 相对偏差是否 ≤ 容差（默认 0.5%）；偏差超限 = 解码/公式漂移信号。 */
  readonly match: boolean;
}

/** HL clearinghouseState.assetPositions[].position 的最小原始结构（真值来源，不经我方解码）。 */
interface RawHlPosition {
  readonly coin: string;
  readonly szi: string;
  readonly entryPx: string;
  readonly positionValue: string;
  readonly unrealizedPnl: string;
  readonly returnOnEquity: string;
  readonly liquidationPx: string | null;
  readonly marginUsed: string;
}

const REL_TOLERANCE = new BigNumber("0.005"); // 0.5%

/**
 * 构造一行 diff：相对偏差超容差则 match=false（agent 据此筛漂移项）。
 * `exact=true`（透传解码核对，如 liquidationPx）：两侧非 null 时按**精确相等**判定，
 * 不走相对容差——透传项任何漂移都是真 bug，0.5% 容差会漏掉亚容差解码错。
 */
function makeDiff(label: string, ours: BigNumber | null, hl: string | null, exact = false): Diff {
  // null vs null = 两侧都判定「无此值」→ 一致（如 cross 仓无近邻强平价）。
  if (ours === null || hl === null) {
    const match = ours === null && hl === null;
    return {
      label,
      ours: ours === null ? null : ours.toString(),
      hl,
      absDelta: null,
      relDeltaPct: null,
      match,
    };
  }
  const hlBN = safeBN(hl);
  const absDelta = ours.minus(hlBN);
  if (exact) {
    // 透传项：精确相等才 match；relDeltaPct 仍输出供人看偏差量级（基准为 0 时为 null）。
    return {
      label,
      ours: ours.toString(),
      hl,
      absDelta: absDelta.toString(),
      relDeltaPct: hlBN.isZero()
        ? null
        : absDelta.dividedBy(hlBN.abs()).multipliedBy(100).toFixed(4),
      match: ours.isEqualTo(hlBN),
    };
  }
  if (hlBN.isZero()) {
    // HL 基准为 0：我方也近似 0 才算 match（无法算相对偏差）。
    const match = ours.abs().isLessThanOrEqualTo("0.000001");
    return {
      label,
      ours: ours.toString(),
      hl,
      absDelta: absDelta.toString(),
      relDeltaPct: null,
      match,
    };
  }
  const relDelta = absDelta.dividedBy(hlBN.abs());
  return {
    label,
    ours: ours.toString(),
    hl,
    absDelta: absDelta.toString(),
    relDeltaPct: relDelta.multipliedBy(100).toFixed(4),
    match: relDelta.abs().isLessThanOrEqualTo(REL_TOLERANCE),
  };
}

interface Args {
  readonly coin: string;
  readonly user: string | null;
  readonly network: Network;
  readonly pretty: boolean;
}

function parseArgs(argv: readonly string[]): Args {
  const positional: string[] = [];
  let user: string | null = null;
  let network: Network = "mainnet";
  let pretty = false;
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === undefined) continue;
    if (a === "--user") {
      // 仅当下一个 token 不是 flag 时才当地址消费，避免 `--user --mainnet` 把 flag 误当地址。
      const v = argv[i + 1];
      if (v !== undefined && !v.startsWith("--")) {
        user = v;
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
      "用法: pnpm agent:inspect <COIN> [--user 0xADDR] [--testnet|--mainnet] [--pretty]\n",
    );
    process.exit(2);
  }
  // 不上推大小写：HL 币名大小写敏感（kPEPE/kBONK 等 1000× 币带小写 k 前缀），
  // 规范化留给 main() 对 universe 做大小写不敏感匹配后回填官方 coin 名。
  return { coin, user, network, pretty };
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));

  // NetworkConfig(null)：无持久化、纯内存。默认 mainnet，--testnet 内存切换（无 reload 副作用）。
  const net = new NetworkConfig(null);
  net.switchNetwork(args.network);
  const infoClient = createInfoClient(net);
  const repo = new PerpsInfoRepository(infoClient);

  // —— 市场块（恒输出）：经我方 ACL 解码的 universe + 实时 ctx ——
  const [{ markets }, ctxs] = await Promise.all([
    repo.getPerpDexMultiverse(),
    repo.getAllAssetCtxs(),
  ]);
  // 大小写不敏感匹配，命中后一律用官方 coin 名（如 kPEPE）做后续 ctx/持仓查找。
  const market = markets.find((m) => m.coin.toLowerCase() === args.coin.toLowerCase());
  if (!market) {
    process.stderr.write(`未找到 perp 市场: ${args.coin}（${args.network}）\n`);
    process.exit(1);
  }
  const coin = market.coin;
  const ctx = ctxs.get(coin);
  if (!ctx) {
    process.stderr.write(`未找到 assetCtx: ${coin}（可能 delisted / 无流动性）\n`);
    process.exit(1);
  }

  const hourlyFunding = safeBN(ctx.funding);
  const out: Record<string, unknown> = {
    meta: { coin, network: args.network, source: "hl /info snapshot (read-only)" },
    market: {
      assetIndex: market.assetIndex,
      szDecimals: market.szDecimals,
      maxLeverage: market.maxLeverage,
      onlyIsolated: market.onlyIsolated,
      // 我方 MMR calculator（镜像 HL maxLeverage→维持保证金率公式）输出，供核对。
      maintenanceMarginRate: calcMaintenanceMarginRate(market.maxLeverage).toString(),
    },
    ctx: {
      markPx: ctx.markPx,
      oraclePx: ctx.oraclePx,
      midPx: ctx.midPx,
      premium: ctx.premium,
      openInterest: ctx.openInterest,
      dayNtlVlm: ctx.dayNtlVlm,
      fundingHourly: ctx.funding,
      funding8h: hourlyFunding.multipliedBy(8).toString(),
    },
  };

  // —— 持仓块（仅 --user）：我方算的 vs HL 自报的逐项 diff ——
  if (args.user) {
    if (!isValidAddress(args.user)) {
      process.stderr.write(`非法地址: ${args.user}（需 0x + 40 位 hex）\n`);
      process.exit(2);
    }
    const addr = asAddress(args.user);
    const summary = await repo.getAccountState(addr);
    const decodedPos = summary.findPosition(coin);

    // HL 原始真值：直接读 clearinghouseState，不经我方解码（diff 的基准侧）。
    // 注：与 getAccountState 各调一次 clearinghouseState——前者拿我方解码投影、后者拿 HL 原始字段
    //（unrealizedPnl 等不落 AccountSummary）。两调换「复用真实解码 ACL」，对只读诊断脚本可接受。
    const raw = (await infoClient.clearinghouseState({ user: addr })) as unknown as {
      readonly assetPositions: ReadonlyArray<{ readonly position: RawHlPosition }>;
    };
    const hlPos = raw.assetPositions.find((p) => p.position.coin === coin)?.position ?? null;

    if (!decodedPos || decodedPos.isFlat || !hlPos) {
      out["position"] = { open: false, note: `${args.user} 在 ${coin} 无持仓` };
    } else {
      // 用 HL 自报 positionValue 反推「同一快照」的 implied mark，隔离两次 /info 调用间的价漂移。
      // 结构化 diff 只测我方公式+符号+解码是否对，不受快照非原子性污染——这是可断言的信号。
      const impliedMark = safeBN(hlPos.positionValue).dividedBy(decodedPos.absSize);
      const ourPnLStructural = calcUnrealizedPnL({
        signedSize: decodedPos.signedSize,
        entryPrice: decodedPos.entryPrice,
        markPrice: impliedMark,
      });

      // 可断言项：偏差超容差 = 真·解码/公式 bug（已隔离价漂移）。
      const assertions: Diff[] = [
        makeDiff("unrealizedPnL@hlImpliedMark", ourPnLStructural, hlPos.unrealizedPnl),
        // 解码透传核对：我方 Position.liquidationPrice 应与 HL 原始 liquidationPx 完全一致（含 null↔null）。
        makeDiff(
          "liquidationPx(decode passthrough)",
          decodedPos.liquidationPrice,
          hlPos.liquidationPx,
          true, // 透传：精确相等判定（任何漂移即解码 bug）
        ),
      ];

      // 仅供参考项：用我方 live mark 快照，对盈利仓会被价漂移放大，不计入 allMatch（避免假阳性）。
      const informational: Diff[] = [
        makeDiff(
          "unrealizedPnL@liveMark",
          calcUnrealizedPnL({
            signedSize: decodedPos.signedSize,
            entryPrice: decodedPos.entryPrice,
            markPrice: ctx.markPx,
          }),
          hlPos.unrealizedPnl,
        ),
        makeDiff(
          "positionValue@liveMark",
          decodedPos.absSize.multipliedBy(safeBN(ctx.markPx)),
          hlPos.positionValue,
        ),
      ];

      out["position"] = {
        open: true,
        user: args.user,
        decoded: {
          signedSize: decodedPos.signedSize.toString(),
          entryPrice: decodedPos.entryPrice.toString(),
          leverage: decodedPos.leverage,
          marginMode: decodedPos.marginMode,
          marginUsed: decodedPos.marginUsed.toString(),
        },
        hlReported: hlPos,
        assertions,
        informational,
        // 总判只看可断言项：任一漂移 = 解码/公式有 bug，agent 应深查。
        allMatch: assertions.every((d) => d.match),
        notes:
          "@liveMark 项受两次 /info 快照间价漂移影响，盈利仓会被小分母放大，仅供参考；" +
          "判 bug 看 assertions（已用 hl 自报 positionValue 反推 implied mark 隔离漂移）。",
      };
    }
  }

  const json = args.pretty ? JSON.stringify(out, null, 2) : JSON.stringify(out);
  process.stdout.write(json + "\n");
}

main().catch((err: unknown) => {
  process.stderr.write(`inspect 失败: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
