// 测试用的另一个 Companion 进程：以命令行身份在给定状态目录上启动，打印结果后一直运行到被杀掉。
import { join } from "node:path";

import { startCompanion } from "../src/daemon.ts";

const stateDirectory = process.argv[2];
if (!stateDirectory) throw new Error("Usage: hold-companion.ts <state directory>");
const result = await startCompanion({
  host: "cli",
  stateDirectory,
  coreSockets: [join(stateDirectory, "missing-core.sock")],
  port: 0,
});
console.log(result.kind);
