import { RUN_SOURCES, type RunSource } from "@sigla/agent-tooling";
import { safeBN } from "@sigla/shared-kernel/server";

// 云电脑计量（ADR-0255 §2）：实例运行秒 × 规格最坏单价，按所有者扣平台额度。单价常量在这里（同 `MODEL_CATALOG` 静态价，宁高勿低），
// 从运行秒到扣费全程 BigNumber，出入都是十进制串（铁律 3）。

/**
 * `standard-1`（0.5 vCPU / 4 GiB / 8 GB）的 Cloudflare Containers 单价（<https://developers.cloudflare.com/containers/pricing/>）：
 * 内存 $0.0000025 / GiB·s、CPU $0.000020 / vCPU·s（按 100% 利用率计）、磁盘 $0.00000007 / GB·s（按整盘预留计）。
 */
const STANDARD_1 = {
  memoryGib: "4",
  usdPerGibSecond: "0.0000025",
  vcpu: "0.5",
  usdPerVcpuSecond: "0.000020",
  diskGb: "8",
  usdPerGbSecond: "0.00000007",
} as const;

/** `standard-1` 每运行秒的最坏单价（USD 十进制串）≈ $0.074 / 小时。 */
export const COMPUTER_STANDARD_1_USD_PER_SECOND = safeBN(STANDARD_1.memoryGib)
  .times(STANDARD_1.usdPerGibSecond)
  .plus(safeBN(STANDARD_1.vcpu).times(STANDARD_1.usdPerVcpuSecond))
  .plus(safeBN(STANDARD_1.diskGb).times(STANDARD_1.usdPerGbSecond))
  .toFixed();

/** 一段运行秒的花费（USD 十进制串）。坏输入 / 负数按 0：结算永远不把额度扣回来。 */
export function computerRunCostUsd(runSeconds: string): string {
  const seconds = safeBN(runSeconds);
  if (!seconds.gt(0)) return "0";
  return seconds.times(COMPUTER_STANDARD_1_USD_PER_SECOND).toFixed();
}

const MS_PER_SECOND = 1000;

/** 两个毫秒时刻之间的运行秒（十进制串）；终点不晚于起点（时钟回拨）→ "0"。 */
export function computerRunSecondsBetween(fromMs: number, toMs: number): string {
  const elapsed = safeBN(toMs).minus(fromMs);
  return elapsed.gt(0) ? elapsed.div(MS_PER_SECOND).toFixed() : "0";
}

/** 多笔结算的运行秒合计（十进制串）：用量页「今日云电脑运行 N 分钟」的原料。 */
export function computerRunSecondsTotal(runSeconds: readonly string[]): string {
  return runSeconds.reduce((sum, seconds) => sum.plus(seconds), safeBN(0)).toFixed();
}

/**
 * 一段结算区间的在用 Run 来源集合（规格 §5 / §8，阶段 ① 只有 `user`，为 Routine 归类预留）：区间里有调用就取这些调用的来源；
 * 纯空闲尾巴（区间里没有调用）沿用上一段的来源（「Routine 尾巴算 Routine」）。去重、按 `RUN_SOURCES` 固定顺序。
 */
export function computerSettlementSources(
  seen: readonly RunSource[],
  previous: readonly RunSource[] = [],
): RunSource[] {
  const pool = seen.length > 0 ? seen : previous;
  return RUN_SOURCES.filter((source) => pool.includes(source));
}

/**
 * 一次结算（`BotComputer` → `BotOwner` RPC，ADR-0255 §2）：`settlementId` 是 `BotComputer` 生成的区间 id，作幂等键——重报同一个 id
 * 不重扣。`endedAt` 定归属的 UTC 日（用量页「今日云电脑运行 N 分钟」）。
 */
export interface ComputerUsageSettlement {
  readonly settlementId: string;
  readonly runSeconds: string;
  readonly sources: readonly RunSource[];
  readonly endedAt: string;
}

/**
 * `BotComputer` 持久化的计量游标（存在机器状态里）：
 * - `openSinceMs`：未结算部分的起点；null = 不在计费（没起过机 / 已停机且结清）。起点 = 启动请求发出那一刻，之后每次结算推进到结算时刻；
 * - `sources`：未结算部分里发起过调用的 Run 来源；`lastSources`：上一段的来源（纯空闲尾巴沿用它）；
 * - `pending`：已切出、还没送达 `BotOwner` 的结算（按切出顺序，送达即删；送达失败下次带同一个 id 重报）。
 */
export interface ComputerMeteringState {
  readonly openSinceMs: number | null;
  readonly sources: readonly RunSource[];
  readonly lastSources: readonly RunSource[];
  readonly pending: readonly ComputerUsageSettlement[];
}

export const EMPTY_COMPUTER_METERING: ComputerMeteringState = {
  openSinceMs: null,
  sources: [],
  lastSources: [],
  pending: [],
};

/** 开始计费（启动请求发出 / 发现机器其实在跑）：已经在计费就不动起点。 */
export function openComputerMetering(
  metering: ComputerMeteringState,
  nowMs: number,
): ComputerMeteringState {
  return metering.openSinceMs === null ? { ...metering, openSinceMs: nowMs } : metering;
}

/** 记一次调用的 Run 来源（进当前未结算部分）。 */
export function noteComputerMeteringSource(
  metering: ComputerMeteringState,
  source: RunSource,
): ComputerMeteringState {
  return metering.sources.includes(source)
    ? metering
    : { ...metering, sources: [...metering.sources, source] };
}

/**
 * 切一段结算（每条命令结束 / 入待机，ADR-0255 §2）：从未结算起点到此刻，排进 `pending`。`close` = 机器已停（入待机 / 意外停机 /
 * 起机失败），之后不再计费；否则起点推进到此刻继续计。不在计费、或这段为 0 秒 → 不切。
 */
export function cutComputerSettlement(
  metering: ComputerMeteringState,
  cut: { readonly nowMs: number; readonly settlementId: string; readonly close: boolean },
): ComputerMeteringState {
  if (metering.openSinceMs === null) return metering;
  const runSeconds = computerRunSecondsBetween(metering.openSinceMs, cut.nowMs);
  const sources = computerSettlementSources(metering.sources, metering.lastSources);
  const next: ComputerMeteringState = {
    openSinceMs: cut.close ? null : Math.max(cut.nowMs, metering.openSinceMs),
    sources: [],
    lastSources: sources,
    pending: metering.pending,
  };
  if (!safeBN(runSeconds).gt(0)) return next;
  return {
    ...next,
    pending: [
      ...metering.pending,
      {
        settlementId: cut.settlementId,
        runSeconds,
        sources,
        endedAt: new Date(cut.nowMs).toISOString(),
      },
    ],
  };
}

/** 一笔结算已送达：从 `pending` 去掉。 */
export function settledComputerUsage(
  metering: ComputerMeteringState,
  settlementId: string,
): ComputerMeteringState {
  return {
    ...metering,
    pending: metering.pending.filter((settlement) => settlement.settlementId !== settlementId),
  };
}
