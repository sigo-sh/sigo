// 网页来源卡片（SIGLA-1659）：域名加粗 + 标题 + 发布时间，点击在新标签页打开。来源取自本条回答的网页类 tool 结果
// （`webSourceModel`），不读模型复述；不加载 favicon 等任何远程图片。
import { useLingui } from "@lingui/react/macro";
import { ExternalLink, Globe } from "lucide-react";

import type { WebSource } from "@sigla/bot";
import { formatDateTime } from "@sigla/shared-kernel";

export function BotSourceCard({ source, index }: { source: WebSource; index: number }) {
  const { t, i18n } = useLingui();
  const published =
    source.publishedAt === null
      ? null
      : formatDateTime(Date.parse(source.publishedAt), i18n.locale);
  return (
    <a
      href={source.url}
      target="_blank"
      rel="noopener noreferrer nofollow"
      aria-label={source.title ?? source.domain}
      title={t`Opens in a new tab`}
      data-testid={`bot-source-${String(index)}`}
      className="bg-fill-2 hover:bg-fill rounded-container flex items-center gap-3 px-3 py-2.5 transition-colors"
    >
      <Globe className="text-muted-foreground size-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0 flex-1">
        <span className="text-label block truncate leading-4 font-semibold">{source.domain}</span>
        {source.title !== null && (
          <span className="text-body line-clamp-2 block leading-5">{source.title}</span>
        )}
        {published !== null && (
          <span className="text-muted-foreground text-label block truncate leading-4">
            {published}
          </span>
        )}
      </span>
      <ExternalLink className="text-muted-foreground size-3.5 shrink-0" aria-hidden="true" />
    </a>
  );
}
