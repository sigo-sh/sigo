import type { DeviceProof, ProofPurpose } from "../contract.js";
import { identifyDevice } from "../domain/device-proof.js";
import { AccessStore, newToken } from "../infrastructure/access-store.js";

const CHALLENGE_LIFETIME_MS = 60_000;
const MAX_PENDING_CHALLENGES = 2048;

interface Challenge {
  purpose: ProofPurpose;
  expiresAt: number;
  session: string | undefined;
}

type SessionPurpose = "directory" | "observe";

export function isSessionPurpose(
  purpose: ProofPurpose,
): purpose is SessionPurpose {
  return purpose === "directory" || purpose === "observe";
}

export class Access {
  readonly #store: AccessStore;
  readonly #pairingChallenges = new Map<string, Challenge>();
  readonly #sessionChallenges = new Map<string, Challenge>();

  constructor(directory: string) {
    this.#store = new AccessStore(directory);
  }

  createInvitation(): string {
    return this.#store.createInvitation();
  }

  issueChallenge(purpose: ProofPurpose, session?: string): string | undefined {
    if (isSessionPurpose(purpose) && (!session || !this.hasSession(session)))
      return undefined;
    const pool = this.#challengePool(purpose);
    const now = Date.now();
    for (const [token, challenge] of pool) {
      if (challenge.expiresAt > now) break;
      pool.delete(token);
    }
    if (pool.size >= MAX_PENDING_CHALLENGES) return undefined;
    const challenge = newToken();
    pool.set(challenge, {
      purpose,
      expiresAt: now + CHALLENGE_LIFETIME_MS,
      session,
    });
    return challenge;
  }

  pair(invitation: string, proof: DeviceProof): string | undefined {
    const device = this.#verify("pair", proof);
    return device && this.#store.redeem(invitation, device);
  }

  connect(proof: DeviceProof): string | undefined {
    const device = this.#verify("connect", proof);
    return device && this.#store.connect(device);
  }

  hasSession(session: string): boolean {
    return this.#store.sessionDevice(session) !== undefined;
  }

  authorizeRead(
    purpose: SessionPurpose,
    session: string,
    proof: DeviceProof,
  ): boolean {
    const device = this.#store.sessionDevice(session);
    return (
      device !== undefined && this.#verify(purpose, proof, session) === device
    );
  }

  disconnect(session: string): void {
    this.#store.disconnect(session);
  }

  close(): void {
    this.#store.close();
  }

  #challengePool(purpose: ProofPurpose): Map<string, Challenge> {
    return isSessionPurpose(purpose)
      ? this.#sessionChallenges
      : this.#pairingChallenges;
  }

  #verify(
    purpose: ProofPurpose,
    proof: DeviceProof,
    session?: string,
  ): string | undefined {
    const pool = this.#challengePool(purpose);
    const challenge = pool.get(proof.challenge);
    if (
      !challenge ||
      challenge.purpose !== purpose ||
      challenge.session !== session
    )
      return undefined;
    pool.delete(proof.challenge);
    if (challenge.expiresAt <= Date.now()) return undefined;
    return identifyDevice(purpose, proof);
  }
}
