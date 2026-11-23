// 「Add account」二级页的静态清单（SIGLA-2077 / ADR-0182 决策 3 修订）：Create · Import 两项常驻，Restore from iCloud 仅在
// 云端有本机缺的已备份账户时才由页面追加（见 `AddAccountScreen`，副标题带数量）。mobile 只有内置钱包（ADR-0182）。
// 「Create account」的目标与副标题看本机有没有助记词：有 ⇒ 进新建账户页在已有助记词下派生；没有 ⇒ 等同新建助记词（稿 `mobile-wallet-add`）。
import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import type { Href } from "expo-router";

import type { IconName } from "../../../../ui";

export type AddAccountEntryId = "createAccount" | "importWallet";

export interface AddAccountEntryConfig {
  readonly id: AddAccountEntryId;
  readonly icon: IconName;
  readonly title: MessageDescriptor;
  readonly subtitle: MessageDescriptor;
  readonly href: Href;
}

export function addAccountEntries(hasPhrase: boolean): readonly AddAccountEntryConfig[] {
  return [
    {
      id: "createAccount",
      icon: "add",
      title: msg`Create account`,
      subtitle: hasPhrase
        ? msg`Added to your recovery phrase`
        : msg`Sets up a recovery phrase for you`,
      href: hasPhrase ? "/wallet/new-account" : "/wallet/create",
    },
    {
      id: "importWallet",
      icon: "download-outline",
      title: msg`Import wallet`,
      subtitle: msg`Recovery phrase or private key`,
      href: "/wallet/import",
    },
  ];
}
