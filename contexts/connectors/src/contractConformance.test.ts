import { describe, expect, it } from "vitest";
import type { z } from "zod";

import type { DeepReadonly } from "@sigla/contract-kit";

import * as contract from "./contract";
import type {
  AuthorizeConnectionView,
  ConnectionDraftView,
  ConnectorCatalogEntryView,
  LinkConnectionView,
} from "./domain/connections/connectionDraft";
import type {
  ConnectionView,
  GrantNeedsAuthorizationView,
} from "./domain/connections/connectionProtocol";
import type {
  CustomMcpProbeView,
  CustomMcpRefreshView,
  CustomMcpServersView,
  CustomMcpServerView,
} from "./domain/connectors/custom-mcp/customMcpProtocol";

// 契约 ⇄ 领域的双向一致（ADR-0319，SIG-228；随能力 context 拆分各守各的，SIG-51）：领域值赋得进契约的入参形（服务端出口不丢字段、
// 类型对得上），契约解析出的形赋得回领域类型（客户端拿到的就是领域类型）。改了领域类型而契约没跟上 → 这里编译不过。
function conforms<S extends z.ZodType, T>(
  ..._check: [
    [DeepReadonly<T>] extends [DeepReadonly<z.input<S>>] ? true : never,
    [z.output<S>] extends [T] ? true : never,
  ]
): void {
  // 只在编译期起作用：两个实参的类型就是断言
}

describe("connectors 契约与领域同形（编译期）", () => {
  it("视图双向可赋值", () => {
    conforms<typeof contract.connectionViewSchema, ConnectionView>(true, true);
    conforms<typeof contract.grantNeedsAuthorizationViewSchema, GrantNeedsAuthorizationView>(
      true,
      true,
    );
    conforms<typeof contract.connectorCatalogEntryViewSchema, ConnectorCatalogEntryView>(
      true,
      true,
    );
    conforms<typeof contract.linkConnectionViewSchema, LinkConnectionView>(true, true);
    conforms<typeof contract.authorizeConnectionViewSchema, AuthorizeConnectionView>(true, true);
    conforms<typeof contract.connectionDraftViewSchema, ConnectionDraftView>(true, true);
    conforms<typeof contract.customMcpServerViewSchema, CustomMcpServerView>(true, true);
    conforms<typeof contract.customMcpServersViewSchema, CustomMcpServersView>(true, true);
    conforms<typeof contract.customMcpProbeViewSchema, CustomMcpProbeView>(true, true);
    conforms<typeof contract.customMcpRefreshViewSchema, CustomMcpRefreshView>(true, true);
    expect(true).toBe(true);
  });
});
