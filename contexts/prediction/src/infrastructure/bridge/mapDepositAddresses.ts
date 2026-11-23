/**
 * mapDepositAddresses — `POST /deposit` DTO → domain `DepositAddresses` 的**防腐边界 mapper**（ACL）。
 *
 * 🔴 **这是 `BridgeAddress` 唯一的铸造点。** brand 只在此处授予：下游拿不到把任意 string 变成
 * `BridgeAddress` 的手段 ⇒ 「转账目标」这个语义**只能来自 bridge 的响应**，不可能被一个账户地址
 * 冒充（findings §7.5 的事故形状）。
 *
 * ⚠️ 按 **`tron`** 解析，不是文档写的 `tvm`（findings §7）。
 *
 * React-free（infrastructure 层铁律）。
 */
import type {
  BridgeAddress,
  BridgeChainFamily,
  DepositAddresses,
} from "../../domain/entities/BridgeAddress";
import type { BridgeDepositDto } from "./bridgeDto";

const FAMILIES: readonly BridgeChainFamily[] = ["evm", "svm", "tron", "btc"];

/**
 * 缺任何一族地址 → **整个响应作废（null）**，由调用方响亮报错。
 *
 * **刻意不做「有几个用几个」的部分兜底**：与持仓表那种「少一行只是少一行」不同，这里每个地址都是
 * 一条**收款指令**——把一个残缺的地址集展示出去，用户会往缺失的那族打钱（打到 `undefined` 渲出来的
 * 空白/错位上）。**宁可整面报错，也不给一个半真的收款地址。**
 */
export function mapDepositAddresses(dto: BridgeDepositDto): DepositAddresses | null {
  const set = dto.address;
  if (!set) return null;

  const result: Partial<Record<BridgeChainFamily, BridgeAddress>> = {};
  for (const family of FAMILIES) {
    const raw = set[family];
    if (typeof raw !== "string" || raw.trim() === "") return null;
    // brand 在此授予——全仓唯一一处。
    result[family] = raw.trim() as BridgeAddress;
  }
  return result as DepositAddresses;
}

/** 响应里的 warning code（`missing_builder_code` 等）——供开发期提示，不影响功能。 */
export function mapWarningCodes(dto: BridgeDepositDto): readonly string[] {
  return (dto.warnings ?? [])
    .map((warning) => warning.code)
    .filter((code): code is string => typeof code === "string");
}
