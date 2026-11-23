/* eslint-disable no-console -- CLI 脚本：stdout 就是产物 */
// 把 BYOK 测试 key 放进 iOS 模拟器剪贴板，供验证会话在 App 里长按粘贴。
//
//   pnpm -C apps/bot byok:paste <模拟器 udid>
//
// BOT_TEST_DEEPSEEK_API_KEY 优先 env，回退 apps/bot/.env.local；经 stdin 交给 `xcrun simctl pbcopy`，
// 不打印、不落盘、不进命令行参数（ps 看不到）。udid 必填：并行会话各占一台模拟器，`booted` 会撞到别人。
// 只给「验 BYOK 功能本身」的票用；其余要 AI 的验证走托管模型，见 docs/agents/test-resources.md。
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const VAR = "BOT_TEST_DEEPSEEK_API_KEY";
const [udid] = process.argv.slice(2);
if (!udid) {
  console.error(
    "用法：pnpm -C apps/bot byok:paste <模拟器 udid>（xcrun simctl list devices booted 查）",
  );
  process.exit(2);
}

function resolveKey() {
  const fromEnv = process.env[VAR]?.trim();
  if (fromEnv) return fromEnv;
  const envFile = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", ".env.local");
  const match = fs.existsSync(envFile)
    ? fs.readFileSync(envFile, "utf8").match(new RegExp(`^${VAR}=["']?([^"'\\s]+)`, "m"))
    : null;
  if (!match)
    throw new Error(`缺 ${VAR}（env 或 apps/bot/.env.local，模板见 apps/bot/.env.example）`);
  return match[1];
}

const result = spawnSync("xcrun", ["simctl", "pbcopy", udid], {
  input: resolveKey(),
  stdio: ["pipe", "inherit", "inherit"],
});
if (result.status !== 0) {
  console.error(`simctl pbcopy 失败（退出码 ${result.status}），核对 udid 是否已 boot`);
  process.exit(1);
}
console.log(`已放入模拟器 ${udid} 的剪贴板（${VAR}）。粘贴后等输入框掩码再截图。`);

/* eslint-enable no-console -- 与文件头 disable 成对 */
