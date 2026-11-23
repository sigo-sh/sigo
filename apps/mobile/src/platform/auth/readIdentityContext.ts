// read-identity 契约（ADR-0013）—— 壳级「读身份」的类型 + context + 消费 hook。
// 与 provider/bridge（LocalAccountTree.tsx）分文件：消费方读这里的 context，故 provider 树之外
//（未挂账户树，如独立渲染的单测）也恒有安全默认 `unconfigured`，公共行情屏零 auth 不崩。
import { createContext, useContext } from "react";

import type { Address } from "@sigla/shared-kernel";

import type { LoginMethod } from "./loginIdentity";

export type ReadIdentity =
  | { status: "unconfigured"; address: undefined } // 不在账户 provider 树内（如独立渲染的单测）
  | { status: "loading"; address: undefined } // 身份未定（账户切换中）
  | { status: "unauthenticated"; address: undefined } // 未登录
  | {
      // 已登录。进入方式（loginMethod）供账户外壳显示名 + meta 卡用——仅此分支携带，
      // 消费方先按 status 收窄即得安全默认（其它 status 不可读）。
      status: "authenticated";
      address: Address | undefined;
      loginMethod: LoginMethod;
      /**
       * 身份的**来源**，不是阶段（ADR-0141 决策 3）：`restored` = 冷启从本地记录乐观恢复、回水尚未确认；
       * `live` = 已确认（ADR-0182 起 mobile 只有本机账户，身份即活跃账户，恒为 `live`）。刻意不新开第五个 status——那会逼每个消费点多一条分支，
       * 而对绝大多数消费点（拿地址去读净值 / 持仓 / 订单）两者等价。
       *
       * 🔒 唯一必须区分的是签名栈：wallet source 选取与 `AuthSession` 输入合成**只吃 `live`**
       * （ADR-0141 决策 4）。读路径不必过滤。
       */
      provenance: "restored" | "live";
    };

export const ReadIdentityContext = createContext<ReadIdentity>({
  status: "unconfigured",
  address: undefined,
});

export function useReadIdentity(): ReadIdentity {
  return useContext(ReadIdentityContext);
}
