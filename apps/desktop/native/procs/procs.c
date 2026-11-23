// sigla-procs：命令结束后的残留进程扫描 / 清理（规格 `docs/bot/desktop-node.md` §5.4，ADR-0274 §8，SIGLA-2255）。
//
//   sigla-procs scan <dev>:<ino>    → {"pids":[pid,…]}
//   sigla-procs kill <dev>:<ino>    → {"killed":n}
//
// 命令子进程多带一个继承的文件描述符（fd 3，指向本次命令专属的临时文件）：子孙进程继承它，double-fork + `setsid`
// 逃出进程组也关不掉（除非自己显式 close）。结束后按「谁还开着这个文件」扫出逃逸进程并 SIGKILL。
//
// 🔴 macOS 26 的 `KERN_PROCARGS2` 不再返回环境区（实测：同 uid、直系子进程也只回 argc + exec path + argv），
// 环境变量标记在 `ps` / sysctl 两条路都不可用；文件描述符是唯一还能跨 setsid 追踪的标记。
#include <libproc.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/proc_info.h>
#include <sys/types.h>
#include <unistd.h>

static int holds_file(pid_t pid, uint32_t dev, uint64_t ino) {
  int size = proc_pidinfo(pid, PROC_PIDLISTFDS, 0, NULL, 0);
  if (size <= 0) return 0;
  int capacity = size / (int)sizeof(struct proc_fdinfo) + 16;
  struct proc_fdinfo *fds = malloc((size_t)capacity * sizeof(struct proc_fdinfo));
  if (fds == NULL) return 0;
  size = proc_pidinfo(pid, PROC_PIDLISTFDS, 0, fds, capacity * (int)sizeof(struct proc_fdinfo));
  int found = 0;
  int count = size > 0 ? size / (int)sizeof(struct proc_fdinfo) : 0;
  for (int i = 0; i < count && !found; i += 1) {
    if (fds[i].proc_fdtype != PROX_FDTYPE_VNODE) continue;
    struct vnode_fdinfo info;
    memset(&info, 0, sizeof info);
    if (proc_pidfdinfo(pid, fds[i].proc_fd, PROC_PIDFDVNODEINFO, &info, sizeof info) <= 0)
      continue;
    if (info.pvi.vi_stat.vst_dev == dev && info.pvi.vi_stat.vst_ino == ino) found = 1;
  }
  free(fds);
  return found;
}

int main(int argc, char *argv[]) {
  if (argc != 3) {
    fprintf(stderr, "usage: sigla-procs <scan|kill> <dev>:<ino>\n");
    return 64;
  }
  int kill_mode = strcmp(argv[1], "kill") == 0;
  if (!kill_mode && strcmp(argv[1], "scan") != 0) {
    fprintf(stderr, "sigla-procs: unknown mode\n");
    return 64;
  }
  char *end = NULL;
  unsigned long dev = strtoul(argv[2], &end, 10);
  if (end == NULL || *end != ':') {
    fprintf(stderr, "sigla-procs: bad marker\n");
    return 64;
  }
  unsigned long long ino = strtoull(end + 1, NULL, 10);
  int capacity = proc_listallpids(NULL, 0);
  if (capacity <= 0) {
    fprintf(stderr, "sigla-procs: proc_listallpids failed\n");
    return 1;
  }
  pid_t *pids = calloc((size_t)capacity, sizeof(pid_t));
  if (pids == NULL) return 1;
  int count = proc_listallpids(pids, capacity * (int)sizeof(pid_t));
  pid_t self = getpid();
  int hits = 0;
  printf("{");
  printf("\"%s\":", kill_mode ? "killed" : "pids");
  if (!kill_mode) printf("[");
  for (int i = 0; i < count; i += 1) {
    pid_t pid = pids[i];
    if (pid <= 0 || pid == self) continue;
    if (!holds_file(pid, (uint32_t)dev, (uint64_t)ino)) continue;
    if (kill_mode) {
      if (kill(pid, SIGKILL) == 0) hits += 1;
    } else {
      printf("%s%d", hits == 0 ? "" : ",", pid);
      hits += 1;
    }
  }
  if (!kill_mode) printf("]");
  else printf("%d", hits);
  printf("}\n");
  free(pids);
  return 0;
}
