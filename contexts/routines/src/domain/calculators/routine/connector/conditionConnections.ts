import { isConnectorCondition, type Condition } from "../../../value-objects/routine/condition";
import type {
  ConnectorConnectionFact as Connection,
  ConnectorGrantFact as ConnectionGrant,
} from "../../../value-objects/routine/connectorFacts";
import type { Trigger } from "../../../value-objects/routine/trigger";

// connector 条件引用的连接（ADR-0297 §1 / §6）：Routine 生效式多一条「它引用的连接对所属 bot 的授予不是关」。授予被调成关、连接被所有者断开、
// connector 被发布闸关掉 → 不生效（恢复后首检只定基线）；「需重新授权」不在这里——那是检查失败（退避），不是不生效。

/** 每种 connector 条件引用的连接属于哪个 connector。 */
const CONDITION_CONNECTOR: Readonly<Record<string, string>> = {
  calendar_upcoming: "google_calendar",
  email_received: "gmail",
};

export function conditionConnectorId(condition: Condition): string | null {
  return CONDITION_CONNECTOR[condition.kind] ?? null;
}

/** 触发器里 connector 条件引用的连接 id（去重）。 */
export function conditionConnectionIds(trigger: Trigger): string[] {
  if (trigger.type !== "condition") return [];
  return [
    ...new Set(
      trigger.conditions.flatMap((condition) =>
        isConnectorCondition(condition) ? [condition.connectionId] : [],
      ),
    ),
  ];
}

export interface ConditionConnectionFacts {
  readonly connections: readonly Pick<Connection, "connectionId" | "connectorId" | "status">[];
  /** 所属 bot 的授予（没有行 = 关）。 */
  readonly grants: readonly Pick<ConnectionGrant, "connectionId" | "level">[];
  /** 发布闸 / 紧急关停关着的 connector。 */
  readonly closed: ReadonlySet<string>;
}

/**
 * 触发器引用的连接是否都可用：存在、属于条件要的 connector、没断开、connector 没关、对所属 bot 至少只读。没有 connector 条件 → true。
 */
export function conditionConnectionsUsable(
  trigger: Trigger,
  facts: ConditionConnectionFacts,
): boolean {
  if (trigger.type !== "condition") return true;
  const connections = new Map(facts.connections.map((item) => [item.connectionId, item]));
  const levels = new Map(facts.grants.map((grant) => [grant.connectionId, grant.level]));
  return trigger.conditions.every((condition) => {
    if (!isConnectorCondition(condition)) return true;
    const connection = connections.get(condition.connectionId);
    const level = levels.get(condition.connectionId) ?? "off";
    return (
      connection !== undefined &&
      connection.connectorId === conditionConnectorId(condition) &&
      connection.status !== "disconnected" &&
      !facts.closed.has(connection.connectorId) &&
      level !== "off"
    );
  });
}
