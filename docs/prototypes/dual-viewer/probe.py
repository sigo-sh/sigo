"""测试 PTY 内的程序。按键只从 stdin 接收，旁路 socket 仅用于读取观测值。

第二个参数是画面模式：`fullscreen` 像 vim 一样进 alt screen 并开 SGR 鼠标上报，用来验收滚轮与点击；
`link` 在第二行画一个 OSC 8 链接，用来验收点链接。
"""

import json
import os
import select
import socket
import sys
import tty

MODES = {
    "fullscreen": (b"\x1b[?1049h\x1b[?1000h\x1b[?1006h", b""),
    "link": (b"", b"\r\n\x1b]8;;https://sigo.example/doc\x1b\\docs\x1b]8;;\x1b\\"),
}


def main():
    tty.setraw(0)
    keys = bytearray()
    prefix, suffix = MODES.get(sys.argv[2] if len(sys.argv) > 2 else "", (b"", b""))

    if len(sys.argv) > 3 and sys.argv[2] == "scene":
        index = int(sys.argv[3])
        rgb = (180 if index < 4 else 35, 50 + 42 * (index % 4), 60 if index < 4 else 190)
        suffix = ("\r\n\x1b[48;2;%d;%d;%dm" % rgb).encode() + b" " * 12 + b"\x1b[0m"

    def paint():
        os.write(1, prefix + b"\x1b[2J\x1b[HKEYS[" + keys.hex().encode() + b"]" + suffix)

    with socket.socket(socket.AF_UNIX) as monitor:
        monitor.bind(sys.argv[1])
        monitor.listen()
        paint()
        while True:
            ready, _, _ = select.select([0, monitor], [], [])
            if 0 in ready:
                data = os.read(0, 4096)
                if not data:
                    return
                keys.extend(data)
                paint()
            if monitor in ready:
                with monitor.accept()[0] as client:
                    state = dict(pid=os.getpid(), grid=os.get_terminal_size(0), keys=keys.hex())
                    client.sendall(json.dumps(state).encode())


if __name__ == "__main__":
    main()
