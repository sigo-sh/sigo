import type { AuthSession, AuthSessionSnapshot } from "./AuthSession";

function identity(snapshot: AuthSessionSnapshot): string {
  const state = snapshot.state;
  return state.kind === "Ready"
    ? `${state.kind}:${state.masterAddress}:${state.agentAddress}`
    : state.kind;
}

/** 在接收回调中推进代次；A→B→A 也不能恢复旧意图的身份。 */
export class TradingIdentity {
  private revision = 0;
  private current: string | undefined;
  private readonly session: Pick<AuthSession, "getSnapshot" | "subscribe"> | undefined;
  constructor(session: Pick<AuthSession, "getSnapshot" | "subscribe"> | undefined) {
    this.session = session;
    this.current = session ? identity(session.getSnapshot()) : undefined;
  }

  getSnapshot = (): number => this.revision;

  subscribe = (notify: () => void): (() => void) => {
    const check = () => {
      const next = this.session ? identity(this.session.getSnapshot()) : undefined;
      if (next === this.current) return;
      this.current = next;
      this.revision += 1;
      notify();
    };
    const release = this.session?.subscribe(check) ?? (() => undefined);
    check();
    return release;
  };
}
