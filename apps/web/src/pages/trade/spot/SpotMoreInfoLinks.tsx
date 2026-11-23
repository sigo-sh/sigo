import { useLingui } from "@lingui/react/macro";
import { Globe, Send, Twitter } from "lucide-react";

import type { SpotTokenLinks } from "@sigla/shared-kernel";

interface SpotMoreInfoLinksProps {
  readonly links: SpotTokenLinks;
}

/**
 * 「More Info」项目方外链图标组：顺序固定 X → Telegram → Website，镜像官方前端 `jd()`。
 *
 * ⚠️ X 用 lucide 的 `Twitter`（旧鸟标分支）——lucide 0.294 未收录新版 X wordmark，
 * 仓库也无现成的 X 品牌 SVG；功能等价（跳转 x.com），视觉非最新品牌，不阻塞本票。
 */
export function SpotMoreInfoLinks({ links }: SpotMoreInfoLinksProps) {
  const { t } = useLingui();
  return (
    <span className="inline-flex items-center gap-2">
      {links.x && (
        <a
          href={links.x}
          target="_blank"
          rel="noopener noreferrer"
          className="text-muted-foreground hover:text-foreground"
          aria-label={t`X`}
        >
          <Twitter className="size-3" aria-hidden />
        </a>
      )}
      {links.telegram && (
        <a
          href={links.telegram}
          target="_blank"
          rel="noopener noreferrer"
          className="text-muted-foreground hover:text-foreground"
          aria-label={t`Telegram`}
        >
          <Send className="size-3" aria-hidden />
        </a>
      )}
      {links.website && (
        <a
          href={links.website}
          target="_blank"
          rel="noopener noreferrer"
          className="text-muted-foreground hover:text-foreground"
          aria-label={t`Website`}
        >
          <Globe className="size-3" aria-hidden />
        </a>
      )}
    </span>
  );
}
