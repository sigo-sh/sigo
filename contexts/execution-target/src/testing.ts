// 云电脑 `ComputerMachine` 端口的内存替身（SIGLA-2196）：单测直接 new，apps/bot 集成测经 miniflare service binding 接入。
export {
  FakeComputerMachine,
  FakeComputerMachines,
  handleFakeComputerRequest,
} from "./testing/fakeComputer";
export type {
  FakeCommandScript,
  FakeComputerScript,
  FakeComputerState,
  FakeExecRecord,
} from "./testing/fakeComputer";
// 桌面执行器替身（SIGLA-2245，SIGLA-2242 接缝 B）：真 HTTP + 真 WS 连所有者 DO，可脚本化回帧 / 断线 / 旧版本。
export {
  FAKE_DESKTOP_APP_VERSION,
  FAKE_DESKTOP_MIRROR,
  FakeDesktopNode,
} from "./testing/fakeDesktopNode";
export type {
  FakeDesktopDispatch,
  FakeDesktopDispatchHandler,
  FakeDesktopNodeOptions,
  FakeFetch,
  TicketOverrides,
} from "./testing/fakeDesktopNode";
// 审批手机的跨端签名测试向量（SIGLA-2242 接缝 F，SIGLA-2252）：手机签名器与执行器验签各跑同一组。
export { DESKTOP_APPROVAL_VECTOR, hexToBytes } from "./testing/desktopApprovalVectors";
// 包内断言测用的注册表选项：只含本 context 两个 tool 包的卡片 kind / 事实扩展 / 名单门。
export { EXECUTION_TARGET_REGISTRY_OPTIONS } from "./testing/registryOptions";
