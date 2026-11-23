// sigla-sandbox-spawn：沙箱启动器的原生一跳（规格 `docs/bot/desktop-node.md` §1 / §5.2，ADR-0275 §6，SIGLA-2254）。
//
//   sigla-sandbox-spawn <program> [args...]
//
// 以 `posix_spawn` + `responsibility_spawnattrs_setdisclaim` 起 <program>（实际是 `/usr/bin/sandbox-exec -p <profile> …`）：
// 子进程自成 TCC 责任主体，不继承 Sigla 的辅助功能 / 屏幕录制 / 完全磁盘访问 / 文件夹授权。Node 的 child_process 设不了
// disclaim，所以多这一跳；本程序不解析参数、不碰文件，只做 spawn + 等待 + 转发信号 + 透传退出码。
//
// - 只继承 0 / 1 / 2 与（打开时的）3（`POSIX_SPAWN_CLOEXEC_DEFAULT`）；fd 3 是命令的残留进程标记文件（SIGLA-2255），
//   子孙进程继承它，`setsid` 逃出进程组也关不掉；信号掩码与处置复位；环境由调用方给净化过的一份，原样传下；
// - 子进程正常退出 → 同一退出码；被信号杀 → 128 + 信号；spawn 本身失败 → 112（stderr 写 errno），调用方据此判「沙箱起不来」。
#include <errno.h>
#include <fcntl.h>
#include <signal.h>
#include <spawn.h>
#include <stdio.h>
#include <string.h>
#include <sys/wait.h>
#include <unistd.h>

// 私有 SPI（libsystem，macOS 10.14+），Chromium / Qt Creator 同样这样声明。
int responsibility_spawnattrs_setdisclaim(posix_spawnattr_t *attrs, int disclaim);

extern char **environ;

#define EXIT_SPAWN_FAILED 112

static volatile sig_atomic_t child = 0;

static void forward(int signo) {
  if (child > 0) kill(child, signo);
}

int main(int argc, char *argv[]) {
  if (argc < 2) {
    fprintf(stderr, "usage: sigla-sandbox-spawn <program> [args...]\n");
    return 64;
  }
  posix_spawnattr_t attrs;
  posix_spawn_file_actions_t actions;
  if (posix_spawnattr_init(&attrs) != 0 || posix_spawn_file_actions_init(&actions) != 0) {
    fprintf(stderr, "sigla-sandbox-spawn: init failed\n");
    return EXIT_SPAWN_FAILED;
  }
  sigset_t none, all;
  sigemptyset(&none);
  sigfillset(&all);
  posix_spawnattr_setsigmask(&attrs, &none);
  posix_spawnattr_setsigdefault(&attrs, &all);
  posix_spawnattr_setflags(&attrs, POSIX_SPAWN_SETSIGMASK | POSIX_SPAWN_SETSIGDEF |
                                       POSIX_SPAWN_CLOEXEC_DEFAULT);
  for (int fd = 0; fd <= 2; fd += 1) posix_spawn_file_actions_addinherit_np(&actions, fd);
  // fd 3（命令的残留进程标记文件）只在调用方确实打开时继承：对已关闭的 fd 调 addinherit_np 会让 spawn 失败。
  if (fcntl(3, F_GETFD) != -1) posix_spawn_file_actions_addinherit_np(&actions, 3);
  int disclaimed = responsibility_spawnattrs_setdisclaim(&attrs, 1);
  if (disclaimed != 0) {
    fprintf(stderr, "sigla-sandbox-spawn: disclaim failed: %d\n", disclaimed);
    return EXIT_SPAWN_FAILED;
  }

  // spawn 前先挡住 TERM / INT / HUP：子进程起来、`child` 记好之后再放开，免得这段空档里来的信号把本进程杀掉、留下孤儿。
  sigset_t forwarded, previous;
  sigemptyset(&forwarded);
  sigaddset(&forwarded, SIGTERM);
  sigaddset(&forwarded, SIGINT);
  sigaddset(&forwarded, SIGHUP);
  sigprocmask(SIG_BLOCK, &forwarded, &previous);
  struct sigaction sa;
  memset(&sa, 0, sizeof sa);
  sa.sa_handler = forward;
  sigaction(SIGTERM, &sa, NULL);
  sigaction(SIGINT, &sa, NULL);
  sigaction(SIGHUP, &sa, NULL);

  pid_t pid = 0;
  int spawned = posix_spawn(&pid, argv[1], &actions, &attrs, &argv[1], environ);
  posix_spawn_file_actions_destroy(&actions);
  posix_spawnattr_destroy(&attrs);
  if (spawned != 0) {
    fprintf(stderr, "sigla-sandbox-spawn: spawn failed: %s\n", strerror(spawned));
    return EXIT_SPAWN_FAILED;
  }
  child = pid;
  sigprocmask(SIG_SETMASK, &previous, NULL);

  int status = 0;
  for (;;) {
    pid_t done = waitpid(pid, &status, 0);
    if (done == pid) break;
    if (done < 0 && errno != EINTR) return EXIT_SPAWN_FAILED;
  }
  if (WIFEXITED(status)) return WEXITSTATUS(status);
  if (WIFSIGNALED(status)) return 128 + WTERMSIG(status);
  return EXIT_SPAWN_FAILED;
}
