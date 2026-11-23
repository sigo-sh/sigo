#!/usr/bin/env bash
# 一次性：把 Apple 后台下载的 Developer ID Application 证书（.cer）与本地私钥合成 .p12，
# 随机密码存进 login 钥匙串（service = sigla-desktop-csc），顺带写 signing.env（非密钥的 ID）。
#
# 用法：make-p12.sh <developer-id.cer> <APPLE_API_KEY_ID> <APPLE_API_ISSUER>
set -euo pipefail

DIR="${SIGLA_DESKTOP_SIGNING_DIR:-$HOME/.sigla/desktop-signing}"
CER="${1:?缺 .cer 路径}"
KEY_ID="${2:?缺 APPLE_API_KEY_ID}"
ISSUER="${3:?缺 APPLE_API_ISSUER}"
KEY="$DIR/developer-id.key"
P8="$DIR/AuthKey_$KEY_ID.p8"

[ -f "$KEY" ] || { echo "缺私钥 $KEY（CSR 必须用它生成）" >&2; exit 1; }
[ -f "$P8" ] || { echo "缺 $P8：把 App Store Connect 下载的 .p8 移到这里" >&2; exit 1; }

umask 077
PEM="$DIR/developer-id.pem"
# Apple 下发的是 DER；已是 PEM 也兼容。
openssl x509 -inform der -in "$CER" -out "$PEM" 2>/dev/null || openssl x509 -in "$CER" -out "$PEM"

SUBJECT=$(openssl x509 -in "$PEM" -noout -subject)
case "$SUBJECT" in
  *"Developer ID Application"*) ;;
  *) echo "不是 Developer ID Application 证书：$SUBJECT" >&2; exit 1 ;;
esac

# 证书公钥必须与本地私钥配对，否则是用别的 CSR 建的。
if [ "$(openssl x509 -in "$PEM" -noout -pubkey)" != "$(openssl pkey -in "$KEY" -pubout)" ]; then
  echo "证书与 $KEY 不配对：这张证书不是用本目录的 CSR 建的" >&2; exit 1
fi

PW=$(openssl rand -base64 24)
# 3DES/SHA1：macOS `security import`（electron-builder 导 CSC_LINK 走它）读不了 OpenSSL 3 默认的 AES p12。
openssl pkcs12 -export -inkey "$KEY" -in "$PEM" -out "$DIR/developer-id.p12" \
  -name "Sigla Desktop Developer ID" -passout "pass:$PW" \
  -certpbe PBE-SHA1-3DES -keypbe PBE-SHA1-3DES -macalg sha1

security add-generic-password -U -s sigla-desktop-csc -a "$USER" -w "$PW"

cat > "$DIR/signing.env" <<EOF
APPLE_API_KEY_ID=$KEY_ID
APPLE_API_ISSUER=$ISSUER
EOF
chmod 600 "$DIR"/*

echo "OK $SUBJECT"
openssl x509 -in "$PEM" -noout -enddate
echo "p12 → $DIR/developer-id.p12（密码在钥匙串 sigla-desktop-csc）"
