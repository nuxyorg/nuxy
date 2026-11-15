#!/bin/bash
# Same lookup as the app (src/electron/bootstrap/socket-path.ts).
SOCKET="${NUXY_SOCKET_PATH:-${XDG_RUNTIME_DIR:-${TMPDIR:-/tmp}}/nuxy.sock}"

send_command() {
    node -e "
    const net = require('net');
    const client = net.connect('$SOCKET', () => {
        client.write('$1');
        client.end();
    });
    client.on('error', () => process.exit(1));
    " 2>/dev/null
}

# A socket file left behind by a killed Nuxy (e.g. on logout) has no listener.
# Treat it as "not running" and remove it so a fresh start can bind again.
running() {
    [ -S "$SOCKET" ] || return 1
    if send_command "ping"; then
        return 0
    fi
    rm -f "$SOCKET"
    return 1
}

start() {
    DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
    cd "$DIR"
    pnpm dev &
}

if [ "$1" == "toggle" ]; then
    if running; then
        send_command "toggle"
    else
        echo "Nuxy is not running."
    fi
elif [ "$1" == "--open" ]; then
    if [ -z "$2" ]; then
        echo "Usage: nuxy.sh --open nuxy://<extension-id>/<path>?<query>"
        exit 1
    fi
    if running; then
        send_command "open:$2"
    else
        echo "Nuxy is not running."
        exit 1
    fi
else
    if running; then
        send_command "show"
    else
        start
    fi
fi
