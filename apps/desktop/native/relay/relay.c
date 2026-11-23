// Sigla relay（规格 `docs/bot/desktop-node.md` §1，ADR-0265 §5）：Chrome Native Messaging 宿主。
//
// Chrome 扩展 `connectNative` 时由 Chrome 拉起本程序，stdin / stdout 是 Native Messaging 管道（每条消息 = 4 字节本机序
// 长度 + UTF-8 JSON）。本程序只做一件事：连上执行器在本用户专属目录里监听的 Unix socket，**两边逐字节对拷**——
// socket 上用同一种分帧，消息内容一概不解析，判定全在执行器与扩展里。
//
// socket 路径 = 启动路径所在目录下的 `relay.sock`：main 在 userData 的 `relay/` 目录（0700）里放一个指向随包本程序的
// 符号链接，Native Messaging 清单的 `path` 指向这个链接，Chrome 以清单路径作 argv[0] 拉起，于是两个网络的 App（不同
// userData）各连各的执行器，本程序不需要知道自己属于哪个网络。
//
// 任一端关闭 / 出错即退出；执行器没在跑 ⇒ 连不上 ⇒ 立即退出，扩展看到断开后稍后重试。
#include <errno.h>
#include <libgen.h>
#include <limits.h>
#include <poll.h>
#include <stdio.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/un.h>
#include <unistd.h>

static int copy_once(int from, int to) {
  char buffer[65536];
  ssize_t got = read(from, buffer, sizeof buffer);
  if (got <= 0) return -1;
  ssize_t offset = 0;
  while (offset < got) {
    ssize_t wrote = write(to, buffer + offset, (size_t)(got - offset));
    if (wrote < 0) {
      if (errno == EINTR) continue;
      return -1;
    }
    offset += wrote;
  }
  return 0;
}

int main(int argc, char **argv) {
  (void)argc;
  char launch[PATH_MAX];
  if (argv[0] == NULL || strlen(argv[0]) >= sizeof launch) return 1;
  strcpy(launch, argv[0]);
  const char *dir = dirname(launch);

  struct sockaddr_un address;
  memset(&address, 0, sizeof address);
  address.sun_family = AF_UNIX;
  int needed = snprintf(address.sun_path, sizeof address.sun_path, "%s/relay.sock", dir);
  if (needed < 0 || (size_t)needed >= sizeof address.sun_path) return 2;

  int sock = socket(AF_UNIX, SOCK_STREAM, 0);
  if (sock < 0) return 3;
  if (connect(sock, (struct sockaddr *)&address, sizeof address) != 0) return 4;

  struct pollfd fds[2] = {{.fd = STDIN_FILENO, .events = POLLIN}, {.fd = sock, .events = POLLIN}};
  for (;;) {
    if (poll(fds, 2, -1) < 0) {
      if (errno == EINTR) continue;
      return 5;
    }
    if (fds[0].revents & (POLLIN | POLLHUP | POLLERR)) {
      if (copy_once(STDIN_FILENO, sock) != 0) break;
    }
    if (fds[1].revents & (POLLIN | POLLHUP | POLLERR)) {
      if (copy_once(sock, STDOUT_FILENO) != 0) break;
    }
  }
  close(sock);
  return 0;
}
