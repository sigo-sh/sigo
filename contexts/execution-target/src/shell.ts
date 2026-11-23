export {
  computerAllowanceNotice,
  computerMinutesToday,
} from "./domain/calculators/allowance/computerUsage";

export {
  computerCardsOf,
  threadUsesComputer,
} from "./domain/calculators/computer/computerFileView";

export { desktopAuditDays } from "./domain/calculators/desktop/desktopAuditView";

export { desktopBackgroundDisplay } from "./domain/calculators/desktop/desktopBackgroundView";

export { desktopCommandExecView } from "./domain/calculators/desktop/desktopCommandView";

export { desktopCardKey, desktopCardsOf } from "./domain/calculators/desktop/desktopView";

export { DESKTOP_NODE_NAME_MAX } from "./domain/entities/desktopNode";

export { COMPUTER_ARTIFACT_MAX_BYTES } from "./domain/tools/computer/computerArtifact";

export {
  base64UrlToBytes,
  bytesToBase64Url,
  decodeDesktopApproverPairingCode,
  desktopApprovalMessage,
  desktopApproverPairingMessage,
  ecdsaDerToRaw,
} from "./domain/value-objects/desktop/desktopApproval";

export { DESKTOP_APPROVAL_DEEP_LINK_TARGET } from "./domain/value-objects/desktop/desktopApprovalRequest";

export { BotDesktopNodesError } from "./infrastructure/client/botDesktopNodesApi";

export { COMPUTER_LIVE_TAIL_MAX_CHARS } from "./domain/value-objects/computer/computerOutputProtocol";

export { BotComputerError } from "./infrastructure/client/botComputerApi";
export type { BotComputerFailure } from "./infrastructure/client/botComputerApi";

// 线程投影 / 连接器解码用的帧与 tool 名（bot 的 headless 线程在两壳里跑，只能走 `/shell`）
export {
  COMPUTER_OUTPUT_FRAME,
  COMPUTER_STATUS_FRAME,
  decodeComputerOutputFrame,
  decodeComputerStatusFrame,
} from "./domain/value-objects/computer/computerOutputProtocol";
export {
  decodeDesktopConfirmationFrame,
  DESKTOP_CONFIRMATION_FRAME,
} from "./domain/value-objects/desktop/desktopConfirmationProtocol";
export { DESKTOP_TOOL_NAMES } from "./domain/tools/desktop/desktopToolPack";

// 云电脑产物卡的登记与卡片执行端（SIG-234：两壳按 kind 分派）
export { COMPUTER_THREAD_CARD_KINDS, executionTargetOf } from "./domain/cards/computerThreadCards";
export { EXECUTION_TARGET_SIDE_FRAMES } from "./headless/thread/threadSideState";
