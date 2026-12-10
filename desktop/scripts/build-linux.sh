#!/usr/bin/env bash
# Build de release para Linux (no WSL Ubuntu 26.04 ou num Ubuntu 26.04): gera
# versions/linux/escutify<versão>, o executável único que vai para a loja (Appliance-Escutify/linux).
# A versão vem do Cargo.toml, como no build-release.ps1 do Windows.
#
# Duas etapas: o app (Dioxus + WebKitGTK) e o lançador (desktop/linux), que leva o app dentro,
# instala o que faltar no Ubuntu do usuário e cria o atalho com ícone.
set -euo pipefail

DESKTOP=$(cd "$(dirname "$(readlink -f "$0")")/.." && pwd)
RAIZ=$(dirname "$DESKTOP")
VERSAO=$(sed -n 's/^version *= *"\(.*\)"/\1/p' "$DESKTOP/Cargo.toml" | head -1)
[ -n "$VERSAO" ] || { echo "versão não encontrada no Cargo.toml" >&2; exit 1; }
# fora do /mnt/d: lá o cargo fica muito lento (9P), e não mistura com o target/ do Windows
export CARGO_TARGET_DIR=${CARGO_TARGET_DIR:-$HOME/.cache/escutify-linux-target}
CARGO=$(command -v cargo || echo "$HOME/.cargo/bin/cargo")

faltam=()
for p in libwebkit2gtk-4.1-dev libgtk-3-dev libxdo-dev libssl-dev pkg-config build-essential; do
  dpkg-query -W -f='${db:Status-Status}' "$p" 2>/dev/null | grep -qx installed || faltam+=("$p")
done
[ ${#faltam[@]} -eq 0 ] || { echo "faltam pacotes de build: sudo apt install ${faltam[*]}" >&2; exit 1; }

echo "==> Build release ESCUTIFY Linux v$VERSAO (app)"
(cd "$DESKTOP" && "$CARGO" build --release)
APP="$CARGO_TARGET_DIR/release/escutify"
[ -f "$APP" ] || { echo "app não encontrado: $APP" >&2; exit 1; }

echo "==> lançador (leva o app dentro)"
(cd "$DESKTOP/linux" && ESCUTIFY_APP_BIN="$APP" ESCUTIFY_VERSION="$VERSAO" \
  CARGO_TARGET_DIR="$CARGO_TARGET_DIR/launcher" "$CARGO" build --release)
SAIDA="$CARGO_TARGET_DIR/launcher/release/escutify"

DEST="$RAIZ/versions/linux"
mkdir -p "$DEST"
cp "$SAIDA" "$DEST/escutify$VERSAO"
chmod 755 "$DEST/escutify$VERSAO"
echo "==> OK: versions/linux/escutify$VERSAO ($(du -h "$DEST/escutify$VERSAO" | cut -f1))"
