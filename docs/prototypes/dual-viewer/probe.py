"""测试 PTY 内的程序。按键只从 stdin 接收，旁路 socket 仅用于读取观测值。"""

import json
import os
import select
import socket
import sys
import tty


def main():
    tty.setraw(0)
    keys = bytearray()

    def paint():
        os.write(1, b"\x1b[2J\x1b[HKEYS[" + keys.hex().encode() + b"]")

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
