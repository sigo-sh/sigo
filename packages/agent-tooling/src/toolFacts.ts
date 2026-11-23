import type { z } from "zod";

import type { RunSource } from "./runSource";

// Tool 契约与事实表（ADR-0216 §4 / ADR-0221 §3 / ADR-0288 §2，开放化见 ADR-0327 §3 方案 B；spec `docs/bot/tool-architecture.md` §5）。
// 纯数据：Worker 装配、注册表断言、客户端解码都直接读它；执行不在这里。connector 层的注册单位是 Connector 清单
//（`./connectorManifest.ts`），其余三层是内置包。能力特有的事实不进这里：放 `ext`，由持有能力的 zod schema 在装配期校验
//（`FactsExtension`），注册表与 harness 不读 `ext` 的含义。

/**
 * 四层（ADR-0216，第三层被 ADR-0288 §2、第四层被 ADR-0261 §1 改名）：核心不碰 venue 账户 · 账户跨 venue 只读汇总 ·
 * connector（外部服务，venue 是其一种）· 执行端（`execution`）。
 */
export type ToolLayer = "core" | "account" | "connector" | "execution";

/** 内置包的层：connector 层只经 Connector 清单注册（ADR-0288 §2）。 */
export type BuiltinToolLayer = Exclude<ToolLayer, "connector">;

/**
 * 影响（ADR-0327 §3）：
 * - `read`：只读，可安全重跑；
 * - `unattended`：有副作用、不建审批（授权归执行器自己的确认，或副作用只在能力内部、外部不可见）；
 * - `{ approval: K }`：建审批，`K` 是持有能力在 `ApprovalKindSpec` 里声明的审批种类（ADR-0218 写管线：tool 只构造意图，
 *   审批后才执行）。
 */
export type ToolEffect<K extends string = string> =
  "read" | "unattended" | { readonly approval: K };

/** 驱逐后的恢复：只读可安全重跑；有副作用的只报告、不重发。由 `effect` 推导，不手填。 */
export type ToolRecovery = "rerun" | "report";

export type ToolNetwork = "mainnet" | "testnet";

/**
 * 能力门（ADR-0327 §3）：能力自己声明的品牌字符串（如 `"execution-target.computer"`），tool 在 `requires` 里列出，组合根按权益与
 * 设置算出本 Run 开着的门（`ToolScope.enabledGates`）。
 */
export type CapabilityGate = string & { readonly __capabilityGate: true };

/** 声明一个能力门（名字按 `<能力>.<门>` 写）。 */
export function capabilityGate(name: string): CapabilityGate {
  return name as CapabilityGate;
}

/**
 * 调用即污染：每次调用都给 Run 记一条这个种类的污染来源（`ref` = tool 名），不看输出内容。种类取值归污染来源词表的持有方。
 */
export interface ToolCallTaint {
  readonly kind: string;
}

export interface ToolFacts {
  readonly layer: ToolLayer;
  /** connector 层必填（`hl` …），= 所属清单 id，也是名字前缀 `<connectorId>__`。 */
  readonly connector?: string;
  readonly effect: ToolEffect;
  /**
   * 缺省由 `effect` 推导（{@link recoveryOf}）。只读 tool 可声明 `report` 放弃重跑；非 read 声明 `rerun` 在装配期被拒
   * （ADR-0221 §3）。
   */
  readonly recovery?: ToolRecovery;
  /** `serial` 按（venue, network）排队（ADR-0218 签名队列）。 */
  readonly concurrency: "parallel" | "serial";
  readonly networks: readonly ToolNetwork[];
  /** `deferred` 恒经 `tool_search` 加载（ADR-0294 §1）；`direct` 计入常驻集定额（§2）。 */
  readonly exposure: "direct" | "deferred";
  /** 哪些来源的 Run 看得到它：取代手写名单。 */
  readonly sources: readonly RunSource[];
  /**
   * 输出把 untrusted 内容带进上下文：`true` = 污染位按输出内容算（网页类、venue 文本）；{@link ToolCallTaint} = 调用即污染、
   * 按声明的种类记来源（执行端）。
   */
  readonly taintSource: boolean | ToolCallTaint;
  /** 该 tool 可能产出的卡片 kind，须已登记（`registerCardKinds`）。 */
  readonly cardKinds: readonly string[];
  /** 可见性还要这些能力门都开着（ADR-0327 §3）；缺省不设门。 */
  readonly requires?: readonly CapabilityGate[];
  /** 不占每 Run 的 tool 调用预算、各自单独计次（`tool_search`、`read_skill`）。 */
  readonly budgetExempt?: boolean;
  /**
   * 清理水位推进时 output 可换占位（ADR-0242 §9）。清理水位本身（SIGLA-2012）还没做，届时改为必填、每个 tool 声明；目前只有 `read_skill`
   * 先声明 true（ADR-0307 §4.3）。
   */
  readonly clearableOutput?: boolean;
  /** 耗哪类日配额：`search` = 检索（含抓取），所有者非活跃 / 平台暂停时不挂（SIGLA-1664）。 */
  readonly quota?: "search";
  /**
   * 能力特有的事实（ADR-0327 §3）：键由持有能力在 `FactsExtension.fields` 里声明、装配期按其 zod schema 校验；注册表与 harness
   * 不读含义。
   */
  readonly ext?: Readonly<Record<string, unknown>>;
}

export interface ToolContract {
  readonly name: string;
  /** 给模型的说明：bot 的 prompt 工程，归 bot 不归 venue（ADR-0221 §2）。 */
  readonly description: string;
  readonly input: z.ZodType;
  /**
   * 给模型的入参 JSON Schema 覆盖（仅所有者自加 MCP：server 给的 schema 原样交给模型，Sigla 侧 `input` 只校验是对象，ADR-0293 §8）。
   * 不给 = 由 `input` 导出。
   */
  readonly inputJsonSchema?: Readonly<Record<string, unknown>>;
  /** 出参 zod（application 出口处校验）；propose / 网页类的出参是结构化结果联合，未上 zod。 */
  readonly output?: z.ZodType;
  readonly facts: ToolFacts;
}

/**
 * 内置包（ADR-0221 §1，ADR-0288 §2 收窄）：核心 / 账户 / 执行端是 Sigla 内置能力，不是 connector，仍按包注册；组合根
 * 装配时列包与清单，不列 tool。执行端层的 tool 名一律带 `<id>__` 前缀。
 */
export interface BuiltinToolPack {
  readonly id: string;
  readonly layer: BuiltinToolLayer;
  readonly tools: readonly ToolContract[];
}

/**
 * 把能力发布的 tool 并进另一个包的指定位置（紧跟在 `afterToolName` 之后）：保持注册单位（`tool_search` 分组名单按注册单位分组）与定义序不变，
 * 搬迁期间给模型的 tool 定义逐字节不变（ADR-0327 §3 不变量）。`afterToolName` 不在包里即抛。组合根用。
 */
export function insertToolsAfter(
  pack: BuiltinToolPack,
  afterToolName: string,
  tools: readonly ToolContract[],
): BuiltinToolPack {
  const index = pack.tools.findIndex((tool) => tool.name === afterToolName);
  if (index < 0)
    throw new Error(`insertToolsAfter: "${afterToolName}" is not in pack "${pack.id}"`);
  return {
    ...pack,
    tools: [...pack.tools.slice(0, index + 1), ...tools, ...pack.tools.slice(index + 1)],
  };
}

export function recoveryOf(effect: ToolEffect): ToolRecovery {
  return effect === "read" ? "rerun" : "report";
}

/** 建审批的 tool 的审批种类；`read` / `unattended` → null。 */
export function approvalKindOf<K extends string>(effect: ToolEffect<K>): K | null {
  return typeof effect === "object" ? effect.approval : null;
}

/** 日志 / 报错里的 effect 写法：`read` / `unattended` / 审批种类名。 */
export function effectLabel(effect: ToolEffect): string {
  return typeof effect === "object" ? effect.approval : effect;
}
