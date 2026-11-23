// composer 上传的两件纯计算（SIGLA-2211，规格 `docs/bot/computer.md` §3.5）：
// ① 文件大小的展示串（B / KB / MB，与 web 的 `Composer.tsx` 同一口径）；② 发出时附在用户消息末尾的那行
// 「Uploaded to <path>」——服务端不在正文里补，壳自己写（线程回放只读正文，SIGLA-2204 的偏差）。
import { safeBN, withThousands } from "@sigla/shared-kernel";

const KB = 1024;

/** 字节数 → 展示串。不足 1 KB 给 B，不足 1 MB 给整数 KB，再往上留一位小数。 */
export function uploadSizeLabel(bytes: number): string {
  const size = safeBN(bytes);
  if (bytes < KB) return `${withThousands(size.toFixed())} B`;
  if (bytes < KB * KB) return `${withThousands(size.div(KB).decimalPlaces(0).toFixed())} KB`;
  return `${withThousands(
    size
      .div(KB * KB)
      .decimalPlaces(1)
      .toFixed(),
  )} MB`;
}

/** 发出去的用户消息正文：有上传路径就换行追加一行；没正文时只剩那一行。 */
export function outboundWithUpload(text: string, path: string | null): string {
  if (path === null) return text;
  return text === "" ? `Uploaded to ${path}` : `${text}\n\nUploaded to ${path}`;
}
