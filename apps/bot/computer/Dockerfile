# 云电脑镜像（ADR-0254 §4，规格 docs/bot/computer.md §2.1）。清单的单一来源是 contexts/bot 的 COMPUTER_IMAGE
#（domain/tools/computer/computerImage.ts）：改这里必须同时改那里，apps/bot 的 src/computer/computerImage.test.ts 对照校验。
# 不预装下单库或 venue SDK（ADR-0260 §1）。镜像版本变即 snapshot 失效。
# - Node LTS 从官方镜像拷 /usr/local（Debian 自带 nodejs 已过 LTS）；
# - Python 库走 Debian 打包（读系统证书库，出网 CA 装进系统库即生效，SIGLA-2192 FINDINGS §4）；
# - PID 1 用 tini 收僵尸（FINDINGS §2），由 BotComputer 在 start() 时作 entrypoint 指定；
# - Dockerfile ENV 不进 exec（FINDINGS §4），运行期变量一律写 /etc/profile.d（exec 走 bash -lc）；
# - sandbox-shim：工作区 R2 备份 / 恢复（`@cloudflare/sandbox` 的 DirectoryBackup，SIGLA-2193 FINDINGS §1）在容器里跑的那一半，
#   版本必须与 apps/bot 的 npm 依赖一致（src/computer/computerImage.test.ts 守）。
FROM node:24-bookworm-slim AS node
FROM docker.io/cloudflare/sandbox:1.0.3 AS sandbox

FROM debian:bookworm-slim
LABEL sigla.computer.image-version="2026.11.16"

RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    bash \
    python3 \
    python3-pip \
    python3-venv \
    python3-pandas \
    python3-numpy \
    python3-matplotlib \
    python3-requests \
    librsvg2-bin \
    curl \
    jq \
    git \
    unzip \
    tini \
    procps \
    ca-certificates \
  && rm -rf /var/lib/apt/lists/*

COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/local/lib/node_modules /usr/local/lib/node_modules
RUN ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
  && ln -s ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx \
  && node --version && npm --version

# 运行期变量（exec 走 bash -lc，读 /etc/profile.d）：
# - sigla-ca.sh：出网 CA（SIGLA-2192 FINDINGS §4）。证书由 BotComputer 在注册 HTTPS 拦截后装进系统库；Node 不读系统库、pip / venv 里
#   的 certifi 也不读，分别指过去。
# - sigla-env.sh：容器启动参数（只由 contexts/bot 的 buildComputerStartEnv 产出，ADR-0256 §6）只在 PID 1 的环境里，exec 不继承，
#   这里按白名单键从 /proc/1/environ 转出来。
RUN printf '%s\n' \
    'export NODE_EXTRA_CA_CERTS=/etc/cloudflare/certs/cloudflare-containers-ca.crt' \
    'export REQUESTS_CA_BUNDLE=/etc/ssl/certs/ca-certificates.crt' \
    'export SSL_CERT_FILE=/etc/ssl/certs/ca-certificates.crt' \
    'export PIP_CERT=/etc/ssl/certs/ca-certificates.crt' \
    > /etc/profile.d/sigla-ca.sh \
  && printf '%s\n' \
    'for sigla_key in SIGLA_NETWORK SIGLA_ACCOUNT_ADDRESSES; do' \
    '  sigla_value="$(tr "\\0" "\\n" < /proc/1/environ 2>/dev/null | sed -n "s/^${sigla_key}=//p" | head -n 1)"' \
    '  export "${sigla_key}=${sigla_value}"' \
    'done' \
    'unset sigla_key sigla_value' \
    > /etc/profile.d/sigla-env.sh

COPY --from=sandbox /usr/local/bin/sandbox-shim /usr/local/bin/sandbox-shim

# 连接代理（ADR-0300 §2，SIGLA-2407）：`sigla connectors` CLI 与同名 Python / Node 模块，经出网拦截的内部 host
# `connectors.sigla.internal` 调所有者 DO；每次 exec 的进程环境带 `SIGLA_EXEC_ID`。Node 全局模块要 NODE_PATH 才 require 得到。
COPY sigla/python/sigla /usr/lib/python3/dist-packages/sigla
COPY sigla/node/sigla /usr/local/lib/node_modules/sigla
COPY --chmod=0755 sigla/sigla /usr/local/bin/sigla
RUN printf '%s\n' 'export NODE_PATH=/usr/local/lib/node_modules' > /etc/profile.d/sigla-connectors.sh \
  && python3 -c "import sigla" && sigla --help >/dev/null

RUN mkdir -p /workspace
WORKDIR /workspace

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["sleep", "infinity"]
