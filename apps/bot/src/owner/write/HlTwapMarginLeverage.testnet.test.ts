import { writeFileSync } from "node:fs";

import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { describe, expect, it } from "vitest";

import type { AwaitingApprovalOutput } from "@sigla/bot/server";
import { createInfoClient, type Address } from "@sigla/shared-kernel/server";
import {
  createHlAgentApprovalGateway,
  createHlOrderGateway,
  createHyperliquidReaders,
  DelegationService,
  deriveDelegationKek,
  HlCancelPipeline,
  HlIsolatedMarginPipeline,
  HlLeveragePipeline,
  HlOrderPipeline,
  HlTwapPipeline,
  HlWriteLane,
  parseAttestationKey,
  type HlCancelResult,
  type HlIsolatedMarginResult,
  type HlLeverageResult,
  type HlOrderResult,
  type HlTwapResult,
  type HlWritePipelineDeps,
} from "@sigla/trade-execution/server";
import { signAgentApprovalForTest } from "@sigla/trade-execution/testing";

import { seedBot, setup } from "../../../tests/testing/ownerStoresHarness";
import {
  approveBuilderFee,
  TESTNET_CONFIG as config,
  fund,
  post,
  toPerp,
  userSigned,
} from "../../../tests/testing/write/hlTestnetHarness";
import {
  executionApprovals,
  executionClaims,
  withTradeExecution,
} from "../../../tests/testing/write/tradeExecutionStores";

// 签名活路径真 testnet 实测（SIGLA-1838 AC4）：一次性 master（DEV_WALLET_PK 经 Core `sendAsset` 入金 + 自己批 builder fee）→ 委托授权
// 激活 → `hl__set_leverage`（ETH 逐仓 5x，无仓位）→ 开多 → `hl__adjust_isolated_margin`（+5 / −2 / 目标 3x，按 rawUsd 核实）→ 有仓位换
// 模式建意图即拒 → `hl__place_twap`（perp $105 / 5 min、spot PURR $105 / 5 min，拿 twapId）→ 经 bot 撤两个 TWAP → 平仓 → 余额退回资金
// 钱包。全部经审批 + 委托 key 签名，链上按 activeAssetData / clearinghouseState / twapHistory 核实。默认跳过；打真网要显式开：
//
//   BOT_TESTNET_LIVE=1 DEV_WALLET_PK=<资金钱包私钥> BOT_TESTNET_EVIDENCE=<证据 JSON> \
//     pnpm -F @sigla/bot exec vitest run src/application/write/HlTwapMarginLeverage.testnet.test.ts
//
// 🔒 私钥只按变量名读，不打印；证据只有地址 / twapId / HL 原文。

const LIVE = process.env["BOT_TESTNET_LIVE"] === "1";
const FUNDER_KEY = process.env["DEV_WALLET_PK"];
/** 每分钟 action 底线是 10：分段之间等滚动窗口过去。 */
const minute = () => new Promise((resolve) => setTimeout(resolve, 61_000));

interface PositionState {
  readonly szi: string;
  readonly marginUsed: string;
  readonly liquidationPx: string | null;
  readonly leverage: { readonly type: string; readonly value: number; readonly rawUsd?: string };
}

describe.skipIf(!LIVE)(
  "HlLeveragePipeline / HlIsolatedMarginPipeline / HlTwapPipeline × HL testnet",
  () => {
    it("一次性 master：设杠杆 → 开逐仓 → 加 / 减 / 目标杠杆调保证金 → perp + spot TWAP → 撤 TWAP → 平仓", async () => {
      if (!FUNDER_KEY) throw new Error("DEV_WALLET_PK is required for the live testnet run");
      const masterKey = generatePrivateKey();
      const master = privateKeyToAccount(masterKey).address.toLowerCase() as Address;
      const evidence: Record<string, unknown> = { master };
      evidence["fund"] = await fund(FUNDER_KEY as `0x${string}`, master, "320");
      expect(evidence["fund"]).toMatchObject({ status: "ok" });
      evidence["builderFee"] = await approveBuilderFee(masterKey);
      expect(evidence["builderFee"]).toMatchObject({ status: "ok" });
      evidence["toPerp"] = await toPerp(masterKey, "150");

      const { repos } = withTradeExecution(setup(new Date().toISOString()));
      const bot = seedBot(repos);
      const kekSecret = `1:${btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))}`;
      const delegations = new DelegationService({
        repository: repos.delegations,
        ownerId: () => "live-testnet-owner",
        network: "testnet",
        keks: async () => ({ current: await deriveDelegationKek(kekSecret) }),
        attestation: async () => parseAttestationKey(generatePrivateKey()),
        gateway: createHlAgentApprovalGateway({
          fetch,
          info: async () => createInfoClient(config),
        }),
        sweeps: { arm: async () => undefined, disarm: async () => undefined },
        notifyExpiring: async () => true,
        now: () => new Date(),
        newId: () => crypto.randomUUID(),
        reportVenueError: (stage) => {
          throw new Error(`venue ${stage} failed`);
        },
        confirmAttempts: 10,
        confirmIntervalMs: 1_500,
      });
      const issued = await delegations.issue({ venue: "hl", master });
      if (!issued.ok) throw new Error(issued.error);
      const activated = await delegations.submit({
        requestId: issued.request.request.requestId,
        master,
        body: await signAgentApprovalForTest(masterKey, issued.request.request),
      });
      expect(activated).toMatchObject({ ok: true, delegation: { status: "active" } });
      evidence["delegate"] = issued.delegation.delegateAddress;

      const approvals = executionApprovals({
        repository: repos.executionApprovals,
        routineOf: (runId) => (runId === null ? null : (repos.runs.get(runId)?.routineId ?? null)),
        executors: {
          hl__place_order: (approval) => orders.execute(approval),
          hl__close_position: (approval) => orders.execute(approval),
          hl__cancel_orders: (approval) => cancels.execute(approval),
          hl__place_twap: (approval) => twaps.execute(approval),
          hl__adjust_isolated_margin: (approval) => margins.execute(approval),
          hl__set_leverage: (approval) => leverages.execute(approval),
        },
        recoverers: {
          hl__place_order: (approval) => orders.recover(approval),
          hl__close_position: (approval) => orders.recover(approval),
          hl__cancel_orders: (approval) => cancels.recover(approval),
          hl__place_twap: (approval) => twaps.recover(approval),
          hl__adjust_isolated_margin: (approval) => margins.recover(approval),
          hl__set_leverage: (approval) => leverages.recover(approval),
        },
        onResolved: () => undefined,
        now: () => new Date(),
      });
      const deps: HlWritePipelineDeps = {
        executions: repos.executions,
        audit: repos.audit,
        claims: executionClaims(repos),
        approvals: () => approvals.authority,
        readers: async () => createHyperliquidReaders(createInfoClient(config)),
        signing: delegations,
        gateway: createHlOrderGateway(),
        settings: () => repos.tradingPolicy.get(),
        deploymentNetwork: "testnet",
        lane: new HlWriteLane(() => new Date()),
        now: () => new Date(),
      };
      const orders = new HlOrderPipeline(deps);
      const cancels = new HlCancelPipeline(deps);
      const twaps = new HlTwapPipeline(deps);
      const margins = new HlIsolatedMarginPipeline(deps);
      const leverages = new HlLeveragePipeline(deps);
      let call = 0;
      const context = () => {
        call += 1;
        return {
          botId: bot.botId,
          owner: master,
          runId: null,
          source: "user" as const,
          toolCallId: `live_${String(call)}`,
          taintSources: [],
          customEndpointContext: false,
        };
      };
      const pipelines = {
        place: orders,
        cancel: cancels,
        twap: twaps,
        margin: margins,
        leverage: leverages,
      };
      const propose = async (
        label: string,
        tool: keyof typeof pipelines,
        input: Record<string, unknown>,
      ): Promise<AwaitingApprovalOutput> => {
        const requested = await pipelines[tool].request(input, context());
        if (!requested.ok) throw new Error(`${label}: ${JSON.stringify(requested.output)}`);
        return requested.output as AwaitingApprovalOutput;
      };
      const approve = async <T>(label: string, output: AwaitingApprovalOutput): Promise<T> => {
        const answered = await approvals.answer(bot.botId, output.approvalId, true, "mobile");
        if (!answered.ok) throw new Error(`${label}: ${answered.error}`);
        evidence[label] = {
          approvalId: output.approvalId,
          intent: output.intent,
          preview: output.preview,
          status: answered.approval.status,
          result: answered.approval.result,
          audit: repos.audit.listByApproval(output.approvalId).map((event) => event.stage),
        };
        return answered.approval.result as T;
      };
      const ethPosition = async (): Promise<PositionState | null> => {
        const state = (await post("info", { type: "clearinghouseState", user: master })) as {
          assetPositions: { position: PositionState & { coin: string } }[];
        };
        return (
          state.assetPositions.find((entry) => entry.position.coin === "ETH")?.position ?? null
        );
      };
      const activeEth = () => post("info", { type: "activeAssetData", user: master, coin: "ETH" });

      // —— 设杠杆：ETH 逐仓 5x（无仓位）——
      const leverage = await approve<HlLeverageResult>(
        "setLeverage",
        await propose("setLeverage", "leverage", {
          coin: "ETH",
          leverage: 5,
          marginMode: "isolated",
        }),
      );
      expect(leverage).toMatchObject({ ok: true, leverage: 5, marginMode: "isolated" });
      evidence["activeAfterLeverage"] = await activeEth();
      expect(evidence["activeAfterLeverage"]).toMatchObject({
        leverage: { type: "isolated", value: 5 },
      });

      // —— 开逐仓多 $60 ——
      const opened = await approve<HlOrderResult>(
        "open",
        await propose("open", "place", {
          coin: "ETH",
          side: "buy",
          notionalUsd: "60",
          orderType: "market",
        }),
      );
      expect(opened).toMatchObject({ ok: true, status: "filled" });
      const before = (await ethPosition())!;
      evidence["positionOpened"] = before;
      expect(before.leverage.type).toBe("isolated");

      // —— 加 $5 / 减 $2 / 目标 3x ——
      const add = await approve<HlIsolatedMarginResult>(
        "marginAdd",
        await propose("marginAdd", "margin", { coin: "ETH", amountUsd: "5" }),
      );
      expect(add).toMatchObject({ ok: true });
      const afterAdd = (await ethPosition())!;
      expect(Number(afterAdd.leverage.rawUsd) - Number(before.leverage.rawUsd)).toBeCloseTo(5, 4);
      const remove = await approve<HlIsolatedMarginResult>(
        "marginRemove",
        await propose("marginRemove", "margin", { coin: "ETH", amountUsd: "-2" }),
      );
      expect(remove).toMatchObject({ ok: true });
      const afterRemove = (await ethPosition())!;
      expect(Number(afterRemove.leverage.rawUsd) - Number(afterAdd.leverage.rawUsd)).toBeCloseTo(
        -2,
        4,
      );
      const target = await approve<HlIsolatedMarginResult>(
        "marginTarget3x",
        await propose("marginTarget3x", "margin", { coin: "ETH", targetLeverage: "3" }),
      );
      expect(target).toMatchObject({ ok: true });
      const afterTarget = (await ethPosition())!;
      evidence["positionAfterMargin"] = afterTarget;
      // 实际杠杆 ≈ 3（mark 在动，留 5% 余量）
      const effective =
        (Math.abs(Number(afterTarget.szi)) *
          Number((evidence["marginTarget3x"] as { preview: { markPx: string } }).preview.markPx)) /
        Number(afterTarget.marginUsed);
      expect(effective).toBeGreaterThan(2.85);
      expect(effective).toBeLessThan(3.15);

      // —— 有仓位换模式：建意图即拒（不建审批、不发）——
      const locked = await leverages.request(
        { coin: "ETH", leverage: 5, marginMode: "cross" },
        context(),
      );
      evidence["switchModeWithPosition"] = locked.output;
      expect(locked).toMatchObject({ ok: false, output: { error: "margin_mode_locked" } });
      await minute();

      // —— TWAP：perp ETH 买 $105 / 5 min，spot PURR 买 $105 / 5 min ——
      const perpTwap = await approve<HlTwapResult>(
        "twapPerp",
        await propose("twapPerp", "twap", {
          coin: "ETH",
          side: "buy",
          notionalUsd: "105",
          minutes: 5,
        }),
      );
      expect(perpTwap).toMatchObject({ ok: true, status: "running" });
      const spotTwap = await approve<HlTwapResult>(
        "twapSpot",
        await propose("twapSpot", "twap", {
          coin: "PURR",
          marketType: "spot",
          side: "buy",
          notionalUsd: "105",
          minutes: 5,
        }),
      );
      expect(spotTwap).toMatchObject({ ok: true, status: "running" });
      await new Promise((resolve) => setTimeout(resolve, 35_000));
      evidence["twapHistoryRunning"] = await post("info", { type: "twapHistory", user: master });

      // —— 经 bot 撤两个 TWAP ——
      const twapIds = [perpTwap, spotTwap].map((result) => (result.ok ? result.twapId : -1));
      const cancelled = await approve<HlCancelResult>(
        "cancelTwaps",
        await propose("cancelTwaps", "cancel", {
          orders: [
            { coin: "ETH", twapId: twapIds[0] },
            { coin: "PURR", twapId: twapIds[1] },
          ],
        }),
      );
      expect(cancelled).toMatchObject({ ok: true });
      evidence["twapHistoryAfterCancel"] = await post("info", {
        type: "twapHistory",
        user: master,
      });
      await minute();

      // —— 平仓 + 余额退回资金钱包 ——
      const flatten = await approve<HlOrderResult>(
        "flatten",
        (await orders.requestClose({ coin: "ETH" }, context())).output as AwaitingApprovalOutput,
      );
      expect(flatten).toMatchObject({ ok: true, status: "filled" });
      evidence["finalPosition"] = await ethPosition();
      const funder = privateKeyToAccount(FUNDER_KEY as `0x${string}`).address.toLowerCase();
      const perp = (await post("info", { type: "clearinghouseState", user: master })) as {
        withdrawable: string;
      };
      const back = Math.floor(Number(perp.withdrawable) * 100) / 100;
      if (back > 0)
        evidence["toSpot"] = await userSigned(
          masterKey,
          "HyperliquidTransaction:UsdClassTransfer",
          [
            { name: "hyperliquidChain", type: "string" },
            { name: "amount", type: "string" },
            { name: "toPerp", type: "bool" },
            { name: "nonce", type: "uint64" },
          ],
          {
            type: "usdClassTransfer",
            signatureChainId: "0x66eee",
            hyperliquidChain: "Testnet",
            amount: back.toFixed(2),
            toPerp: false,
            nonce: Date.now(),
          },
        );
      const spot = (await post("info", { type: "spotClearinghouseState", user: master })) as {
        balances: { coin: string; total: string }[];
      };
      const usdc = Number(spot.balances.find((balance) => balance.coin === "USDC")?.total ?? "0");
      if (usdc > 1)
        evidence["refund"] = await fund(masterKey, funder, (Math.floor(usdc) - 1).toFixed(0));

      const out = process.env["BOT_TESTNET_EVIDENCE"];
      if (out !== undefined) writeFileSync(out, JSON.stringify(evidence, null, 2));
    }, 600_000);
  },
);
