import {
  capabilityGate,
  registerCardKinds,
  type BuiltinToolPack,
  type ToolFacts,
} from "@sigla/agent-tooling";

import {
  COMPUTER_EXPORT_ARTIFACT_TOOL,
  computerExportArtifactDescription,
  ComputerExportArtifactInputSchema,
  ComputerExportArtifactOutputSchema,
} from "./computerArtifact";
import {
  COMPUTER_EXEC_TOOL,
  computerExecDescription,
  ComputerExecInputSchema,
  ComputerExecOutputSchema,
} from "./computerExec";
import {
  COMPUTER_EDIT_FILE_TOOL,
  COMPUTER_READ_FILE_TOOL,
  COMPUTER_WRITE_FILE_TOOL,
  computerEditFileDescription,
  ComputerEditFileInputSchema,
  ComputerEditFileOutputSchema,
  computerReadFileDescription,
  ComputerReadFileInputSchema,
  ComputerReadFileOutputSchema,
  computerWriteFileDescription,
  ComputerWriteFileInputSchema,
  ComputerWriteFileOutputSchema,
} from "./computerFiles";

// 云电脑包（ADR-0216 第四层，ADR-0257 §1；层名被 ADR-0261 §1 改为「执行端」`execution`）：阶段 ① 只给聊天 Run（`sources: ["user"]`），可见还要所有者权益 `bot.computer`
//（能力门 {@link COMPUTER_GATE}）。输出恒 untrusted，调用即污染（`taintSource: { kind: "computer" }`）。包序在 hl / core 之后，不动
// 已有 prompt 前缀。文件工具（SIGLA-2200）：`read_file` 是 `read`（可重跑），`write_file` / `edit_file` 是 `unattended`
//（只改云电脑内部、不建 Approval，ADR-0257 §2）。产物（SIGLA-2203）：`export_artifact` 也是 `unattended`，出 `computer.artifact` 卡。
// 往电脑里写的三件（exec / write_file / edit_file）声明 `ext.writesIntoComputer`（ADR-0300 §4 的 `restricted_content` 闸读它）。
// 常驻集定额（ADR-0294 §2，SIGLA-2388）：只 `exec` 常驻（读写文件也能经它做），文件四件与产物 deferred。

/** GUI 操控的预留命名空间（ADR-0257 §10，被 ADR-0261 §3 修订）：`computer__gui_*`，把 `desktop__` 让给桌面节点。 */
export const COMPUTER_GUI_TOOL_PREFIX = "computer__gui";

/** 云电脑能力门（ADR-0257 §5）：所有者权益 `bot.computer` = 1。熔断 / 封禁 / 额度耗尽 / 待机不关门，只在调用时回错误码。 */
export const COMPUTER_GATE = capabilityGate("execution-target.computer");

/** 云电脑包产的卡（ADR-0221 §6）。 */
export const COMPUTER_CARD_KINDS = registerCardKinds("computer", ["computer.artifact"]);

const COMPUTER_FACTS = {
  layer: "execution",
  networks: ["mainnet", "testnet"],
  exposure: "direct",
  concurrency: "parallel",
  sources: ["user"],
  taintSource: { kind: "computer" },
  cardKinds: [],
  requires: [COMPUTER_GATE],
} as const satisfies Partial<ToolFacts>;

/** 往云电脑里写（ADR-0300 §4）。 */
const WRITES_INTO_COMPUTER = { writesIntoComputer: true } as const;

export const COMPUTER_TOOL_PACK: BuiltinToolPack = {
  id: "computer",
  layer: "execution",
  tools: [
    {
      name: COMPUTER_EXEC_TOOL,
      description: computerExecDescription(),
      input: ComputerExecInputSchema,
      output: ComputerExecOutputSchema,
      facts: { ...COMPUTER_FACTS, effect: "unattended", ext: WRITES_INTO_COMPUTER },
    },
    {
      name: COMPUTER_READ_FILE_TOOL,
      description: computerReadFileDescription(),
      input: ComputerReadFileInputSchema,
      output: ComputerReadFileOutputSchema,
      facts: { ...COMPUTER_FACTS, exposure: "deferred", effect: "read" },
    },
    {
      name: COMPUTER_WRITE_FILE_TOOL,
      description: computerWriteFileDescription(),
      input: ComputerWriteFileInputSchema,
      output: ComputerWriteFileOutputSchema,
      facts: {
        ...COMPUTER_FACTS,
        exposure: "deferred",
        effect: "unattended",
        ext: WRITES_INTO_COMPUTER,
      },
    },
    {
      name: COMPUTER_EDIT_FILE_TOOL,
      description: computerEditFileDescription(),
      input: ComputerEditFileInputSchema,
      output: ComputerEditFileOutputSchema,
      facts: {
        ...COMPUTER_FACTS,
        exposure: "deferred",
        effect: "unattended",
        ext: WRITES_INTO_COMPUTER,
      },
    },
    {
      name: COMPUTER_EXPORT_ARTIFACT_TOOL,
      description: computerExportArtifactDescription(),
      input: ComputerExportArtifactInputSchema,
      output: ComputerExportArtifactOutputSchema,
      facts: {
        ...COMPUTER_FACTS,
        exposure: "deferred",
        effect: "unattended",
        cardKinds: ["computer.artifact"],
      },
    },
  ],
};

export const COMPUTER_TOOL_NAMES = [
  COMPUTER_EXEC_TOOL,
  COMPUTER_READ_FILE_TOOL,
  COMPUTER_WRITE_FILE_TOOL,
  COMPUTER_EDIT_FILE_TOOL,
  COMPUTER_EXPORT_ARTIFACT_TOOL,
] as const;
export type ComputerToolName = (typeof COMPUTER_TOOL_NAMES)[number];
