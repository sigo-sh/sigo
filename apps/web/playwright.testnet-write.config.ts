import { defineConfig, devices } from "@playwright/test";
import { privateKeyToAccount } from "viem/accounts";

import { testnetWriteNetworkViolation } from "./e2e/fixtures/testnetWriteSafety";

const WRITE_OPT_IN = process.env["E2E_ALLOW_TESTNET_WRITE"];
const DEDICATED_PRIVATE_KEY = process.env["E2E_TESTNET_WALLET_PRIVATE_KEY"];
const BASE_URL = process.env["E2E_TESTNET_BASE_URL"] ?? "https://testnet.sigla.pro";
const DEV_PRIVATE_KEY = process.env["DEV_WALLET_PK"];

if (WRITE_OPT_IN !== "1") {
  throw new Error(
    "TESTNET_WRITE_GUARD: 运行前必须显式设置 E2E_ALLOW_TESTNET_WRITE=1；mainnet 永不允许写入",
  );
}
if (!DEDICATED_PRIVATE_KEY) {
  throw new Error("TESTNET_WRITE_GUARD: 运行前必须设置专用测试钱包 E2E_TESTNET_WALLET_PRIVATE_KEY");
}
if (BASE_URL.startsWith("http://localhost") && process.env["DEV_AUTO_AUTH"] === "1") {
  if (!DEV_PRIVATE_KEY) {
    throw new Error("TESTNET_WRITE_GUARD: 本地 DEV_AUTO_AUTH 必须设置 DEV_WALLET_PK");
  }
  const dedicatedAddress = privateKeyToAccount(DEDICATED_PRIVATE_KEY as `0x${string}`).address;
  const devAddress = privateKeyToAccount(DEV_PRIVATE_KEY as `0x${string}`).address;
  if (dedicatedAddress.toLowerCase() !== devAddress.toLowerCase()) {
    throw new Error("TESTNET_WRITE_GUARD: DEV_WALLET_PK 必须与专用 E2E 钱包为同一地址");
  }
}

const baseUrlViolation = testnetWriteNetworkViolation(BASE_URL);
if (baseUrlViolation) {
  throw new Error(`${baseUrlViolation}；禁止把 testnet 写套件指向 ${BASE_URL}`);
}

/**
 * 真 testnet 写路径：显式 opt-in、专用钱包、单 worker、零重试、fresh context。
 *
 * 不配置 webServer，不安装任何业务网络 mock；目标默认是已部署的 testnet 环境。
 */
export default defineConfig({
  testDir: "./e2e/testnet-write",
  testMatch: /.*\.testnet-write\.ts/,
  fullyParallel: false,
  forbidOnly: true,
  retries: 0,
  workers: 1,
  timeout: 180_000,
  reporter: "list",
  use: {
    ...devices["Desktop Chrome"],
    baseURL: BASE_URL,
    locale: "en-US",
    actionTimeout: 20_000,
    navigationTimeout: 90_000,
    // Playwright trace 会保留含 signature 的 /exchange body；真写套件只留截图和脱敏日志。
    trace: "off",
    screenshot: "on",
  },
  expect: { timeout: 30_000 },
  projects: [{ name: "chromium-testnet-write" }],
});
