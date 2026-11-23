import { defineConfig } from "@playwright/test";

import { E2E_DEV_ENV } from "./e2e/devIdentity";
import baseConfig from "./playwright.config";

const PORT = 7002;
const BASE_URL = `http://127.0.0.1:${PORT}`;

export default defineConfig({
  ...baseConfig,
  globalSetup: "./e2e/users/global-setup.ts",
  testMatch: /(?:public|profile)-users\.spec\.ts/,
  testIgnore: [],
  use: { ...baseConfig.use, baseURL: BASE_URL },
  ...(process.env["CI"] && !process.env["SIGLA_TEST_EVIDENCE_OUTPUT_DIR"]
    ? {
        reporter: [
          ["github"],
          ["list"],
          ["html", { outputFolder: "playwright-report/public-users", open: "never" }],
        ],
      }
    : {}),
  webServer: {
    command: `node ../../node_modules/vite/bin/vite.js dev --host 127.0.0.1 --port ${PORT} --strictPort`,
    env: { DEV_AUTO_AUTH: "0", SIGLA_DEV_BACKEND: E2E_DEV_ENV.SIGLA_DEV_BACKEND },
    url: BASE_URL,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
