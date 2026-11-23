/**
 * 测试用 Social runtime（ADR-0323 §5）：壳测试不再 `vi.mock("@sigla/social")`，而是把它绑到 `socialRuntimeSlot`，
 * 让**真 hook** 跑在假私信 / 群聊客户端上。
 *
 * 换掉的只有传输端口（`SocialDmClient` / `SocialGroupClient`）：`dm` / `groups` 里按原签名摆的方法被 hook 调用，
 * 嵌套对象（`dm.http` / `dm.inbox` / `groups.http`）逐层合并；没摆的方法永不落定（查询停在加载中、写操作不回）。
 * 不给 `dm` / `groups` = 壳未接该能力（入口隐藏、列表为空）。本地副本恒为 null（仅内存）。
 */
import {
  DmRequestBlockedError,
  DmTermsRequiredError,
  DmUnavailableError,
  type SocialDmClient,
} from "../application/ports/dmTransport";
import { GroupHttpFailure, type SocialGroupClient } from "../application/ports/groupTransport";
import { createSocialRuntime, type SocialRuntime } from "../headless/socialRuntime";

type DeepPartial<T> = {
  [K in keyof T]?: T[K] extends (...args: never[]) => unknown ? T[K] : DeepPartial<T[K]>;
};

export interface TestSocialRuntimeOptions {
  readonly dm?: DeepPartial<SocialDmClient> | null;
  readonly groups?: DeepPartial<SocialGroupClient> | null;
}

const pending = () => new Promise<never>(() => undefined);

/** 没摆的方法回永不落定的 Promise；摆了的原样给（嵌套对象继续代理）。 */
function stubbed<T extends object>(overrides: DeepPartial<T> | undefined): T {
  return new Proxy({} as T, {
    get: (_, key: string) => {
      const value = (overrides as Record<string, unknown> | undefined)?.[key];
      if (typeof value === "function") return value;
      if (typeof value === "object" && value !== null) return stubbed<object>(value);
      return key === "then" ? undefined : pending;
    },
  });
}

export function createTestSocialRuntime(options: TestSocialRuntimeOptions = {}): SocialRuntime {
  return createSocialRuntime({
    dm: options.dm == null ? null : stubbed<SocialDmClient>(options.dm),
    groups: options.groups == null ? null : stubbed<SocialGroupClient>(options.groups),
    replica: null,
  });
}

/** gE-追加：群聊 HTTP 拒绝（`groups.http.*` 里 `throw testGroupHttpFailure(409, "USERNAME_REQUIRED")`），hook 据 `code` 映射失败码。 */
export const testGroupHttpFailure = (status: number, code: string): Error =>
  new GroupHttpFailure(status, code);

/** gE-追加：私信 `http.open` 被拒（`open: () => Promise.reject(testDmOpenFailure("quota"))`）：不能私信 / 发请求门槛 / 额度 / 未同意规则。 */
export const testDmOpenFailure = (kind: "unavailable" | "gate" | "quota" | "terms"): Error =>
  kind === "unavailable"
    ? new DmUnavailableError()
    : kind === "terms"
      ? new DmTermsRequiredError()
      : new DmRequestBlockedError(kind);
