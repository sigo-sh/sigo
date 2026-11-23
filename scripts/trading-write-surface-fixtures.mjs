#!/usr/bin/env node
// trading-write-surface-fixtures.mjs — 交易写面 import 闸（no-restricted-imports）的红绿环。
// 样本按真实路径进程内 lint、不落盘（scripts/lib/eslint-fixture-linter.mjs）；
// ESLint 崩溃 / 样本被 ignore 直接抛，不读成「没命中」。
import { FixtureLinter } from "./lib/eslint-fixture-linter.mjs";

const FIXTURES = [
  {
    file: "apps/web/src/__trading-write-fixture__.tsx",
    source: 'import { useTradingSigner } from "@sigla/account";\nvoid useTradingSigner;\n',
    restricted: true,
  },
  {
    file: "apps/mobile/src/__trading-write-fixture__.tsx",
    source:
      'import { useTradingWriteIntent } from "@sigla/account";\nvoid useTradingWriteIntent;\n',
    restricted: true,
  },
  {
    file: "apps/web/src/__trading-write-fixture__.tsx",
    source:
      'import { useTradingSigner } from "@sigla/account/src/headless/hooks/useTradingSigner";\nvoid useTradingSigner;\n',
    restricted: true,
  },
  {
    file: "apps/mobile/src/__trading-write-fixture__.tsx",
    source: 'import * as account from "@sigla/account";\nvoid account.useTradingWriteIntent;\n',
    restricted: true,
  },
  {
    file: "apps/web/src/__trading-write-fixture__.tsx",
    source:
      'import { useTradingGateKind } from "@sigla/account";\nimport { usePlaceOrderAction } from "@sigla/perps";\nvoid useTradingGateKind;\nvoid usePlaceOrderAction;\n',
    restricted: false,
  },
  {
    file: "apps/web/src/__trading-write-fixture__.tsx",
    source: 'import { useUpdateLeverage } from "@sigla/perps";\nvoid useUpdateLeverage;\n',
    restricted: true,
  },
  {
    file: "apps/mobile/src/__trading-write-fixture__.tsx",
    source: 'import { useLendingRepay } from "@sigla/lending";\nvoid useLendingRepay;\n',
    restricted: true,
  },
  {
    file: "apps/web/src/__trading-write-fixture__.tsx",
    source:
      'import { useLendingSupplyActions } from "@sigla/lending";\nvoid useLendingSupplyActions;\n',
    restricted: false,
  },
  {
    file: "apps/web/src/__trading-write-fixture__.tsx",
    source:
      'import { usePredictionSubmitOrder } from "@sigla/prediction";\nvoid usePredictionSubmitOrder;\n',
    restricted: true,
  },
  {
    file: "apps/web/src/__trading-write-fixture__.tsx",
    source:
      'import { usePredictionOrderTicket } from "@sigla/prediction";\nvoid usePredictionOrderTicket;\n',
    restricted: false,
  },
];

const linter = new FixtureLinter();
const failures = [];
for (const fixture of FIXTURES) {
  const ruleIds = await linter.errorRuleIds([{ file: fixture.file, code: fixture.source }]);
  const restricted = ruleIds.has("no-restricted-imports");
  if (restricted !== fixture.restricted) {
    failures.push(`${fixture.file}: expected restricted=${fixture.restricted}, got ${restricted}`);
  }
}

if (failures.length > 0) {
  console.error(`Trading write surface fixtures failed:\n${failures.join("\n")}`);
  process.exit(1);
}

process.stdout.write("Trading write surface fixtures passed (7 red, 3 green).\n");
