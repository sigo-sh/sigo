/**
 * 持久化本地 agent key 的 `AgentSource`（ADR-0177：「对账 / 摘除 / 轮换沿用 port 语义，只换持久层」）。
 *
 * 一个 (network, master) 一把 key；选取 / 启动对账 / HL 拒绝后摘除 / 供给与碰撞替换的状态机全在这里，
 * key 存在哪、怎么签由 `AgentKeyCustody` 注入：Web 设备 agent = WebCrypto 包裹存 IndexedDB
 * （`deviceAgentSource`），mobile 全部可持 agent 的来源 = wallet 密钥金库静默档（`vaultAgentKeyCustody`）。
 * React-free。
 */
import { normalizeAddress, type Address, type Network } from "@sigla/shared-kernel";

import type { AgentSelectionContext, AgentSource } from "../../application/agentSource";
import type { SessionWallet } from "../../application/authPorts";
import { AGENT_RENEWAL_GRACE_MS } from "../../domain/agentAuthorization";

/** 槽位键：按 network + 规范化 master 隔离（web IndexedDB 与 mobile 索引同形）。 */
export function agentKeyStorageKey(network: Network, masterAddress: Address): string {
  return `sigla.agentKey.${network}.${normalizeAddress(masterAddress)}`;
}

/** 一把已落盘的 agent key：地址 + 签名句柄（私钥不出托管方）。 */
export interface AgentKeyHandle {
  readonly address: Address;
  readonly wallet: SessionWallet;
}

/** 绑定到一个 (network, master) 槽位的 agent key 托管。 */
export interface AgentKeyCustody {
  /** 读槽位里现存的那把；没有 ⇒ `undefined`。 */
  readonly load: () => Promise<AgentKeyHandle | undefined>;
  /** 有则复用、无则新建；**落盘成功才返回**（刷新即丢的内存 key 绝不进 approveAgent）。 */
  readonly loadOrCreate: () => Promise<AgentKeyHandle>;
  /** 槽位里仍是 `previous`（或已空）⇒ 换一把新的；别处已换过 ⇒ 返回现存那把。 */
  readonly replace: (previous: Address) => Promise<AgentKeyHandle>;
  /**
   * 槽位里仍是 `expected` ⇒ 清空槽位并销毁那把 key；槽位已空 / 不存在不算错。槽位已被换成别的 key（如扫码重新关联
   * 改挂了新 agent，SIGLA-1487）⇒ 不动——摘的是本源认得的那把死 key，不是槽位里此刻的随便哪把。
   */
  readonly remove: (expected: Address) => Promise<void>;
}

export interface CreatePersistedAgentSourceOptions {
  readonly custody: AgentKeyCustody;
  readonly masterAddress: Address;
  /**
   * 续期一律换新地址（ADR-0177：重新授权永远换新 key）：本机 key 在链上已不 alive（过期 / 进入到期前
   * 7 天窗口）就不再选它，Enable Trading 走 `provisionAgent` 替换成新 key。缺省 false = 续期重批同一把。
   */
  readonly freshKeyOnRenewal?: boolean;
  /**
   * 启动对账不摘「链上还没有」的本机 key：配对电脑的设备 agent 在未入金登录时就生成了、要等第一次开启交易才上链
   *（ADR-0207 §4）。摘掉它会让开启交易换一把新 key，被当成续期。缺省 false = 链上没有即视为死 key。
   */
  readonly retainUnregistered?: boolean;
}

function aliveBeyondGrace(address: Address, context: AgentSelectionContext): boolean {
  return context.extraAgents.some(
    (agent) =>
      normalizeAddress(agent.address) === normalizeAddress(address) &&
      agent.validUntil > context.now + AGENT_RENEWAL_GRACE_MS,
  );
}

/** 初始化只读槽位（地址 + 句柄），不签名、不弹任何认证。 */
export async function createPersistedAgentSource({
  custody,
  masterAddress,
  freshKeyOnRenewal = false,
  retainUnregistered = false,
}: CreatePersistedAgentSourceOptions): Promise<AgentSource> {
  let key = await custody.load();
  let reconciliationComplete = false;
  /** 已从本源摘掉、持久层还没删成功的死 key（下次对账重试删它）。 */
  let staleRemovalPending: Address | null = null;

  const isOurMaster = (master: Address) =>
    normalizeAddress(master) === normalizeAddress(masterAddress);

  return {
    selectAgent: (context) => {
      const current = key;
      if (!current || !isOurMaster(context.masterAddress)) return null;
      // 尚未上链的新 key（刚供给、待 approve）与链上仍 alive 的 key 都选；只跳过「链上认过、但已到续期窗口」的那把。
      const registered = context.extraAgents.some(
        (agent) => normalizeAddress(agent.address) === normalizeAddress(current.address),
      );
      if (freshKeyOnRenewal && registered && !aliveBeyondGrace(current.address, context)) {
        return null;
      }
      return current.wallet;
    },
    async reconcileAgent({ masterAddress: master, extraAgents }) {
      if (reconciliationComplete || !isOurMaster(master)) return;
      if (staleRemovalPending !== null) {
        await custody.remove(staleRemovalPending);
        staleRemovalPending = null;
        reconciliationComplete = true;
        return;
      }
      if (!key) {
        reconciliationComplete = true;
        return;
      }
      const keyAddress = key.address;
      const isRegistered = extraAgents.some(
        (agent) => normalizeAddress(agent.address) === normalizeAddress(keyAddress),
      );
      if (isRegistered || retainUnregistered) {
        reconciliationComplete = true;
        return;
      }

      // 先从当前 source 摘掉死 key，再做异步删除；即使持久层失败，本会话也不能幽灵 Ready。
      key = undefined;
      staleRemovalPending = keyAddress;
      await custody.remove(keyAddress);
      staleRemovalPending = null;
      reconciliationComplete = true;
    },
    async invalidateAgent({ masterAddress: master, agentAddress }) {
      if (
        !isOurMaster(master) ||
        !key ||
        normalizeAddress(key.address) !== normalizeAddress(agentAddress)
      ) {
        return;
      }
      const deadAddress = key.address;
      key = undefined;
      reconciliationComplete = false;
      staleRemovalPending = deadAddress;
      await custody.remove(deadAddress);
      staleRemovalPending = null;
      reconciliationComplete = true;
    },
    async provisionAgent() {
      key = key ? await custody.replace(key.address) : await custody.loadOrCreate();
      return { address: key.address };
    },
  };
}
