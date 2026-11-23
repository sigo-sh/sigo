// Web / 桌面发起、手机签（SIGLA-1830）：电脑只签发 / 停用并把原文交 relay；手机核账户与网络后签、交回 DO，回执 = 交回的那条签名。
import { describe, expect, it, vi } from "vitest";

import type { Delegation } from "../../domain/entities/delegation";
import type { AttestedAgentAuthorization } from "../../domain/value-objects/agentAuthorization";
import {
  DelegationError,
  type SignedAgentApproval,
} from "../../infrastructure/client/delegationApi";
import {
  approveDelegationOnPhone,
  delegationRequestFor,
  rejectDelegationOnPhone,
  requestDelegationOnPhone,
  revokeDelegationOnPhone,
} from "./delegationOnPhone";

const MASTER = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8";

function attested(
  kind: "activate" | "rotate" | "revoke",
  requestId = "r1",
): AttestedAgentAuthorization {
  return {
    request: {
      venue: "hl",
      network: "testnet",
      master: MASTER,
      agentAddress: "0x" + "dd".repeat(20),
      kind,
      agentName: "sigla-bot valid_until 1807776000000",
      validUntil: 1_807_776_000_000,
      issuedAt: 1_800_000_000_000,
      expiresAt: 1_800_000_600_000,
      requestId,
    },
    attestation: `0x${"ab".repeat(65)}`,
    attester: "0x" + "ee".repeat(20),
  };
}

const ACTIVE = { id: "d1", status: "active" } as Delegation;
const approval = (nonce: number) => ({ nonce }) as SignedAgentApproval;

describe("电脑侧：只发起，原文交 relay", () => {
  it("激活 / 续期：签发 → relay；relay 的拒绝原样抛", async () => {
    const relay = vi.fn(() => Promise.resolve());
    await requestDelegationOnPhone(() => Promise.resolve(attested("activate")), relay);
    expect(relay).toHaveBeenCalledWith(attested("activate"));
    await expect(
      requestDelegationOnPhone(
        () => Promise.resolve(attested("rotate")),
        () => Promise.reject(new Error("rejected on phone")),
      ),
    ).rejects.toThrow("rejected on phone");
  });

  it("停用：DO 给顶替请求 ⇒ 送手机；链上本无授权（null）⇒ 不打扰手机", async () => {
    const relay = vi.fn(() => Promise.resolve());
    await revokeDelegationOnPhone(() => Promise.resolve(attested("revoke")), relay);
    await revokeDelegationOnPhone(() => Promise.resolve(null), relay);
    expect(relay).toHaveBeenCalledTimes(1);
  });
});

describe("手机侧", () => {
  it("delegationRequestFor：只认本账户、本网络的原文", () => {
    const payload = { authorization: attested("activate") };
    const signer = { walletAddress: MASTER.toUpperCase().replace("0X", "0x"), network: "testnet" };
    expect(delegationRequestFor(payload, signer as never)).toEqual(attested("activate"));
    expect(
      delegationRequestFor(payload, { walletAddress: "0x" + "11".repeat(20), network: "testnet" }),
    ).toBeNull();
    expect(delegationRequestFor(payload, { walletAddress: MASTER, network: "mainnet" })).toBeNull();
    expect(
      delegationRequestFor({ actions: [] }, { walletAddress: MASTER, network: "testnet" }),
    ).toBeNull();
  });

  it("激活：签 → 认领待签请求 → 交回 DO；地址被占用 ⇒ 照重签发的请求再签再交，不再认领", async () => {
    const log: string[] = [];
    const submit = vi.fn((requestId: string) => {
      log.push(`submit:${requestId}`);
      return log.length === 2
        ? Promise.reject(new DelegationError("agent_already_used", attested("activate", "r2")))
        : Promise.resolve(ACTIVE);
    });
    let nonce = 0;
    const sign = vi.fn(() =>
      Promise.resolve({ approval: approval(++nonce), submitBuilderFee: null }),
    );
    const claim = vi.fn((signed: SignedAgentApproval) => {
      log.push(`claim:${signed.nonce}`);
      return Promise.resolve();
    });
    await approveDelegationOnPhone({ submit, abandon: vi.fn() }, sign, attested("activate"), claim);
    expect(log).toEqual(["claim:1", "submit:r1", "submit:r2"]);
  });

  it("认领失败（待签请求已过期 / 电脑已取消）⇒ DO 一步都不交", async () => {
    const submit = vi.fn(() => Promise.resolve(ACTIVE));
    const expired = () => Promise.reject(new Error("SIGN_REQUEST_EXPIRED"));
    const sign = () => Promise.resolve({ approval: approval(1), submitBuilderFee: null });
    for (const kind of ["rotate", "revoke"] as const)
      await expect(
        approveDelegationOnPhone({ submit, abandon: vi.fn() }, sign, attested(kind), expired),
      ).rejects.toThrow("SIGN_REQUEST_EXPIRED");
    expect(submit).not.toHaveBeenCalled();
  });

  it("激活 / 续签带 builder fee：签 → 认领 → builder fee → 交回 DO（SIGLA-2117）", async () => {
    const log: string[] = [];
    const submit = vi.fn((requestId: string) => {
      log.push(`submit:${requestId}`);
      return Promise.resolve(ACTIVE);
    });
    const sign = vi.fn(() => {
      log.push("sign");
      return Promise.resolve({
        approval: approval(1),
        submitBuilderFee: () => {
          log.push("builderFee");
          return Promise.resolve();
        },
      });
    });
    const claim = vi.fn(() => {
      log.push("claim");
      return Promise.resolve();
    });
    await approveDelegationOnPhone({ submit, abandon: vi.fn() }, sign, attested("rotate"), claim);
    expect(log).toEqual(["sign", "claim", "builderFee", "submit:r1"]);
  });

  it("认领失败 ⇒ builder fee 不上链、DO 不交（不留孤儿授权，SIGLA-2117）", async () => {
    const submit = vi.fn(() => Promise.resolve(ACTIVE));
    const submitBuilderFee = vi.fn(() => Promise.resolve());
    const sign = () => Promise.resolve({ approval: approval(1), submitBuilderFee });
    for (const reason of ["SIGN_REQUEST_EXPIRED", "SIGN_REQUEST_CANCELLED", "ALREADY_SIGNED"])
      for (const kind of ["activate", "rotate"] as const)
        await expect(
          approveDelegationOnPhone({ submit, abandon: vi.fn() }, sign, attested(kind), () =>
            Promise.reject(new Error(reason)),
          ),
        ).rejects.toThrow(reason);
    expect(submitBuilderFee).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
  });

  it("撤销：Face ID 取消原样抛、不放弃（可再试）；签成 ⇒ 认领 → 交回；HL 拒绝已由 DO 收口不抛", async () => {
    const abandon = vi.fn(() => Promise.resolve(ACTIVE));
    const claim = vi.fn(() => Promise.resolve());
    await expect(
      approveDelegationOnPhone(
        { submit: vi.fn(), abandon },
        () => Promise.reject(new Error("cancelled")),
        attested("revoke"),
        claim,
      ),
    ).rejects.toThrow("cancelled");
    expect(abandon).not.toHaveBeenCalled();
    expect(claim).not.toHaveBeenCalled();
    const submit = vi.fn(() => Promise.reject(new DelegationError("rejected")));
    await approveDelegationOnPhone(
      { submit, abandon },
      () => Promise.resolve({ approval: approval(7), submitBuilderFee: null }),
      attested("revoke"),
      claim,
    );
    expect(claim).toHaveBeenCalledWith(approval(7));
    expect(submit).toHaveBeenCalledWith("r1", approval(7));
  });

  it("拒绝 ⇒ 放弃这份请求；已收口（404 / 409）不报错，其它失败照抛", async () => {
    const abandon = vi.fn(() => Promise.reject(new DelegationError("request_not_found")));
    await expect(rejectDelegationOnPhone({ abandon }, attested("rotate"))).resolves.toBeUndefined();
    expect(abandon).toHaveBeenCalledWith("r1");
    const offline = vi.fn(() => Promise.reject(new DelegationError("unknown")));
    await expect(
      rejectDelegationOnPhone({ abandon: offline }, attested("rotate")),
    ).rejects.toThrow();
  });
});
