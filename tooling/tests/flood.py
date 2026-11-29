"""后台刷屏负载：先写 HISTORY 行长历史，然后按 RATE 字节/秒持续输出带序号的行。

用法：python3 flood.py <history 行数> <rate 字节/秒>。用于 SIGO-174 预热验收的后台负载，不读输入。
"""

import os
import sys
import time


def main():
    history = int(sys.argv[1])
    rate = int(sys.argv[2])
    line = 0

    def chunk(count):
        nonlocal line
        rows = []
        for _ in range(count):
            line += 1
            rows.append(f"\x1b[3{line % 7 + 1}mflood {line:08d} " + "x" * 60 + "\x1b[0m\r\n")
        return "".join(rows).encode()

    for start in range(0, history, 500):
        os.write(1, chunk(min(500, history - start)))
    if rate <= 0:
        while True:
            time.sleep(3600)
    per_line = len(chunk(1))
    tick = 0.05
    budget = 0.0
    while True:
        time.sleep(tick)
        budget += rate * tick
        count = int(budget // per_line)
        if count:
            budget -= count * per_line
            os.write(1, chunk(count))


if __name__ == "__main__":
    main()
