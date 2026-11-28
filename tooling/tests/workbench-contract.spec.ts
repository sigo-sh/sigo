// 工作台 API 契约测试（SIGO-159）：同一份用例（workbench-contract/cases.ts）跑在每一种传输与身份上。
// 新增传输或身份：在 workbench-contract/ 下写一个 `WorkbenchTransport` 适配器，加进下面的列表。
import { defineWorkbenchContract } from "./workbench-contract/cases.ts";
import { desktopProtocol } from "./workbench-contract/desktop.ts";
import { loopbackDevice } from "./workbench-contract/loopback.ts";
import { relayDevice } from "./workbench-contract/relay.ts";

for (const transport of [desktopProtocol, loopbackDevice, relayDevice])
  defineWorkbenchContract(transport);
