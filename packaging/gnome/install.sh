#!/usr/bin/env bash
# Installs the Nuxy Island GNOME Shell extension for the current user.
#
#   packaging/gnome/install.sh          copy into ~/.local/share/gnome-shell/extensions
#   packaging/gnome/install.sh --link   symlink instead (for development)
#
# On Wayland GNOME Shell only discovers new extensions at login, so log out and
# back in once after the first install, then it is enabled automatically.
set -euo pipefail

UUID="nuxy-island@nuxyorg"
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/$UUID"
DEST_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions"
DEST="$DEST_DIR/$UUID"

glib-compile-schemas "$SRC/schemas"

mkdir -p "$DEST_DIR"
if [ -L "$DEST" ] || [ -e "$DEST" ]; then
  rm -rf "$DEST"
fi

if [ "${1:-}" = "--link" ]; then
  ln -s "$SRC" "$DEST"
  echo "Linked $DEST -> $SRC"
else
  cp -r "$SRC" "$DEST"
  echo "Copied to $DEST"
fi

if gnome-extensions enable "$UUID" 2>/dev/null; then
  echo "Enabled $UUID."
else
  echo "GNOME Shell has not picked up $UUID yet."
fi
if [ "${XDG_SESSION_TYPE:-}" = "wayland" ]; then
  echo "Wayland: log out and back in once so GNOME Shell loads it (then: gnome-extensions enable $UUID)."
fi
