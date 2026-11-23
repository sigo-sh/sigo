import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

// connector 路径的日志与指标走字段白名单（ADR-0299 §7，SIGLA-2398）：这些文件里的每一处 console 调用都必须经 `connectorLogLine`
//（它只留白名单键：connector id、tool 名、结果码、耗时、字节数、HTTP 状态、出口）。新加一处手拼 JSON 的日志即红。

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const CONNECTOR_PATH_FILES = [
  "apps/bot/src/owner/ownerConnectors.ts",
  "apps/bot/src/owner/connectorRetention.ts",
  "apps/bot/src/routes/uncontracted/connect.ts",
  "apps/bot/src/routes/connections.ts",
  "apps/bot/src/platform/notionMcp.ts",
  "apps/bot/src/platform/telegram.ts",
  "apps/bot/src/routes/uncontracted/telegram.ts",
  "contexts/connectors/src/application/connections/connectionLink.ts",
  "contexts/connectors/src/infrastructure/connectors/telegram/telegramBotApi.ts",
  "apps/bot/src/platform/catalogDrift.ts",
  "contexts/connectors/src/application/connectors/serviceConnectorTools.ts",
  "contexts/connectors/src/application/connectors/externalWrites.ts",
  "contexts/connectors/src/application/connectors/connectorHttp.ts",
  "contexts/connectors/src/application/connectors/connectionCredentialStore.ts",
  "contexts/connectors/src/application/connectors/google-calendar/googleCalendarReads.ts",
  "contexts/connectors/src/application/connectors/google-calendar/googleCalendarWrites.ts",
  "contexts/connectors/src/application/connections/connectionAuthorization.ts",
  "contexts/connectors/src/application/connectors/externalWriteAdapters.ts",
  "contexts/connectors/src/application/connectors/mcp/mcpSessions.ts",
  "contexts/connectors/src/application/connectors/notion/notionReads.ts",
  "contexts/connectors/src/infrastructure/connectors/mcp/mcpOAuth.ts",
];

describe("connector 路径日志白名单", () => {
  it.each(CONNECTOR_PATH_FILES)("%s：console 调用只经 connectorLogLine", (file) => {
    const source = readFileSync(path.join(root, file), "utf8");
    const calls = [...source.matchAll(/console\.(?:log|info|warn|error|debug)\(\s*([^\s(]+)/g)];
    for (const call of calls) expect(call[1]).toMatch(/^connectorLogLine\(?$/);
  });
});
