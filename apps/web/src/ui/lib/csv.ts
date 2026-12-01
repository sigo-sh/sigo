/**
 * CSV 浏览器下载原语。序列化由调用方完成；这里只管把内容落到本地文件。
 */

/**
 * 触发浏览器下载；仅在浏览器环境调用（按钮 onClick）。
 *
 * 两处不能省：① anchor 必须**挂进文档**——Firefox 对游离节点的程序化 `click()`
 * 不触发下载；② `revokeObjectURL` 必须**推到下一个任务**——同一 task 内撤销会掐掉
 * Firefox/Safari 里尚未开始的下载，且失败是静默的。
 */
export function downloadCsv(content: string, fileName: string): void {
  downloadFile(content, fileName, "text/csv;charset=utf-8");
}

export function downloadFile(content: string, fileName: string, type: string): void {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
