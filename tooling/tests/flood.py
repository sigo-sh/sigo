"""后台刷屏负载：先写 HISTORY 行长历史，然后按 RATE 字节/秒持续输出带序号的行。

用法：python3 flood.py <history 行数> <rate 字节/秒> [实际写出字节数的记录文件]。用于 SIGO-174 预热验收的后台负载
与 SIGO-183 的 100MB/s 刷屏回显验收，不读输入。速率高（≥ 4 MB/s）时改为重复写一块预先生成的 64 KiB 行块
（逐行格式化跟不上），行号不再递增。给了记录文件时每 0.5 秒覆写一次累计写出的字节数（PTY 跟不上时
write 会阻塞，实际速率以它为准）。
"""

import os
import sys
import time

FAST_RATE = 4 * 1024 * 1024


def main():
    history = int(sys.argv[1])
    rate = int(sys.argv[2])
    stats = sys.argv[3] if len(sys.argv) > 3 else None
    line = 0
    written = 0
    reported = time.monotonic()

    def chunk(count):
        nonlocal line
        rows = []
        for _ in range(count):
            line += 1
            rows.append(f"\x1b[3{line % 7 + 1}mflood {line:08d} " + "x" * 60 + "\x1b[0m\r\n")
        return "".join(rows).encode()

    def emit(data):
        nonlocal written, reported
        view = memoryview(data)
        while view:
            sent = os.write(1, view)
            view = view[sent:]
        written += len(data)
        now = time.monotonic()
        if stats and now - reported >= 0.5:
            reported = now
            with open(stats + ".tmp", "w") as out:
                out.write(str(written))
            os.replace(stats + ".tmp", stats)

    for start in range(0, history, 500):
        emit(chunk(min(500, history - start)))
    if rate <= 0:
        while True:
            time.sleep(3600)
    if rate >= FAST_RATE:
        block = chunk(64 * 1024 // len(chunk(1)))
        started = time.monotonic()
        sent = 0
        while True:
            if sent > (time.monotonic() - started) * rate:
                time.sleep(0.001)
                continue
            emit(block)
            sent += len(block)
    per_line = len(chunk(1))
    tick = 0.05
    budget = 0.0
    while True:
        time.sleep(tick)
        budget += rate * tick
        count = int(budget // per_line)
        if count:
            budget -= count * per_line
            emit(chunk(count))


if __name__ == "__main__":
    main()
