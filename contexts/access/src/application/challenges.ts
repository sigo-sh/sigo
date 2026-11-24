import type { ProofPurpose } from "../contract.ts";
import { newToken } from "../infrastructure/access-database.ts";

// 持钥证明的一次性挑战：60 秒内有效，按用途、会话（会话用途）与设备承诺（grant 用途）绑定，用一次即删。

const CHALLENGE_LIFETIME_MS = 60_000;
const MAX_PENDING_CHALLENGES = 2048;

export interface Challenge {
  purpose: ProofPurpose;
  expiresAt: number;
  session: string | undefined;
  /** `grant` 用途：设备取挑战时交的承诺。 */
  commitment: string | undefined;
}

/** 会话用途与设备用途分池，未登录的请求挤不满会话用途的池。 */
export class Challenges {
  readonly #device = new Map<string, Challenge>();
  readonly #session = new Map<string, Challenge>();
  readonly #isSessionPurpose: (purpose: ProofPurpose) => boolean;

  constructor(isSessionPurpose: (purpose: ProofPurpose) => boolean) {
    this.#isSessionPurpose = isSessionPurpose;
  }

  /** 签发挑战；该池已满时返回 undefined（请调用方稍后重试）。 */
  issue(purpose: ProofPurpose, session?: string, commitment?: string): string | undefined {
    const pool = this.#pool(purpose);
    const now = Date.now();
    for (const [token, challenge] of pool) {
      if (challenge.expiresAt > now) break;
      pool.delete(token);
    }
    if (pool.size >= MAX_PENDING_CHALLENGES) return undefined;
    const challenge = newToken();
    pool.set(challenge, { purpose, expiresAt: now + CHALLENGE_LIFETIME_MS, session, commitment });
    return challenge;
  }

  /** 消费挑战：用途与会话都对得上时删掉它，未过期则返回记录。 */
  consume(purpose: ProofPurpose, token: string, session?: string): Challenge | undefined {
    const pool = this.#pool(purpose);
    const challenge = pool.get(token);
    if (!challenge || challenge.purpose !== purpose || challenge.session !== session)
      return undefined;
    pool.delete(token);
    return challenge.expiresAt > Date.now() ? challenge : undefined;
  }

  #pool(purpose: ProofPurpose) {
    return this.#isSessionPurpose(purpose) ? this.#session : this.#device;
  }
}
