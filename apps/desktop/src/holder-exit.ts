/** 进程是否还在；EPERM 表示存在但属于别的用户。 */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error: unknown) {
    return error instanceof Error && "code" in error && error.code === "EPERM";
  }
}

/**
 * 盯住单实例锁持有者（例如命令行的 Companion）：进程退出后回调一次。
 * 锁随持有者进程退出由操作系统释放，所以进程不在了就可以去接手托管。返回取消函数。
 */
export function watchHolderExit(pid: number, onExit: () => void, intervalMs = 500): () => void {
  const timer = setInterval(() => {
    if (alive(pid)) return;
    clearInterval(timer);
    onExit();
  }, intervalMs);
  return () => clearInterval(timer);
}
