// cspell:words dnscrypt immich kdeconnect kdeconnectd libvirtd ollama qbittorrent supabase valkey vectorchord
/**
 * Output captured on a real GNOME / Docker machine (2026-11-24), trimmed. LAN and VPN
 * addresses are replaced by documentation ranges (192.0.2.0/24, 198.51.100.0/24), link-local
 * addresses and user names are made up.
 */

/** `ss -Htulnpe` */
export const SS_OUTPUT = [
  'udp UNCONN 0 0 0.0.0.0:51820 0.0.0.0:* ino:737931 sk:120f1 cgroup:unreachable:4852 <-> ',
  'udp UNCONN 0 0 192.0.2.10:60052 0.0.0.0:* users:(("python3",pid=52207,fd=8)) uid:1000 ino:284115 sk:1200b cgroup:/user.slice/user-1000.slice/user@1000.service/session.slice/gvfs-daemon.service <-> ',
  'udp UNCONN 0 0 127.0.0.53%lo:53 0.0.0.0:* uid:974 ino:815438 sk:e cgroup:/system.slice/systemd-resolved.service <-> ',
  'udp UNCONN 0 0 192.0.2.10:1900 0.0.0.0:* users:(("qbittorrent",pid=573799,fd=112)) uid:1000 ino:2814454 sk:9065 cgroup:/user.slice/user-1000.slice/user@1000.service/app.slice/app-gnome-org.qbittorrent.qBittorrent-573799.scope <-> ',
  'udp UNCONN 0 0 192.0.2.10:1900 0.0.0.0:* users:(("qbittorrent-nox",pid=1224,fd=29)) uid:1000 ino:43905 sk:1202a cgroup:/user.slice/user-1000.slice/user@1000.service/app.slice/qbittorrent.service <-> ',
  'udp UNCONN 0      0                                                *:1716        *:* users:(("kdeconnectd",pid=1785,fd=25)) uid:1000 ino:49405 sk:12051 cgroup:/user.slice/user-1000.slice/user@1000.service/app.slice/app-gnome-org.kde.kdeconnect.daemon-1785.scope v6only:0 <->     ',
  'tcp LISTEN 0      4096                                     127.0.0.1:11434 0.0.0.0:* users:(("ollama",pid=5600,fd=4)) uid:969 ino:46040 sk:120b1 cgroup:/system.slice/ollama.service <->                                                                                        ',
  'tcp LISTEN 0      128                                      127.0.0.1:11987 0.0.0.0:* ino:53913 sk:120b2 cgroup:/system.slice/coolercontrold.service <->',
  'tcp LISTEN 0      512                                      127.0.0.1:44591 0.0.0.0:* users:(("claude",pid=1924596,fd=24)) uid:1000 ino:9727363 sk:602d cgroup:/user.slice/user-1000.slice/user@1000.service/app.slice/app-ghostty-surface-transient-1634617.scope <->',
  'tcp LISTEN 0      30                                  198.51.100.1%wg0:47783 0.0.0.0:* users:(("qbittorrent",pid=573799,fd=46)) uid:1000 ino:2814330 sk:9060 cgroup:/user.slice/user-1000.slice/user@1000.service/app.slice/app-gnome-org.qbittorrent.qBittorrent-573799.scope <->',
  'tcp LISTEN 0      30                                    127.0.0.1%lo:47783 0.0.0.0:* users:(("qbittorrent",pid=573799,fd=29)) uid:1000 ino:2814331 sk:9061 cgroup:/user.slice/user-1000.slice/user@1000.service/app.slice/app-gnome-org.qbittorrent.qBittorrent-573799.scope <->',
  'tcp LISTEN 0      4096                                       0.0.0.0:54322 0.0.0.0:* ino:63444 sk:120b7 cgroup:/system.slice/docker.service <->',
  'tcp LISTEN 0      4096                                     127.0.0.1:2283  0.0.0.0:* ino:49026 sk:120b9 cgroup:/system.slice/docker.service <->',
  'tcp LISTEN 0      4096                                     127.0.0.1:5300  0.0.0.0:* uid:62582 ino:856820 sk:90a7 cgroup:/system.slice/dnscrypt-proxy.service <->',
  'tcp LISTEN 0      4096                                       0.0.0.0:48010 0.0.0.0:* users:(("sunshine",pid=1225,fd=70)) uid:1000 ino:50001 sk:1 cgroup:/user.slice/user-1000.slice/user@1000.service/app.slice/sunshine.service <->',
  'tcp LISTEN 0      30                                        [::1]%lo:47783    [::]:* users:(("qbittorrent",pid=573799,fd=41)) uid:1000 ino:2814332 sk:9062 cgroup:/user.slice/user-1000.slice/user@1000.service/app.slice/app-gnome-org.qbittorrent.qBittorrent-573799.scope v6only:1 <->',
  'tcp LISTEN 0      30         [fe80::1:2ff:fe03:405]%veth3b9a0e8:47783    [::]:* users:(("qbittorrent",pid=573799,fd=55)) uid:1000 ino:2814333 sk:9063 cgroup:/user.slice/user-1000.slice/user@1000.service/app.slice/app-gnome-org.qbittorrent.qBittorrent-573799.scope v6only:1 <->',
  'tcp LISTEN 0      4096                                          [::]:54322    [::]:* ino:54815 sk:120d1 cgroup:/system.slice/docker.service v6only:1 <->',
  // Synthetic: several workers on one SO_REUSEPORT socket, names with spaces and quotes.
  'tcp LISTEN 0      511                                        0.0.0.0:80  0.0.0.0:* users:(("nginx",pid=902,fd=6),("nginx",pid=901,fd=6),("nginx",pid=900,fd=6)) ino:7001 sk:2 cgroup:/system.slice/nginx.service <->',
  'tcp LISTEN 0      511                                      127.0.0.1:9229 0.0.0.0:* users:(("Web Content",pid=4400,fd=31)) uid:1000 ino:7002 sk:3 <->',
  'tcp LISTEN 0      511                                      127.0.0.1:9230 0.0.0.0:* users:(("my "odd" app",pid=4401,fd=7)) uid:1000 ino:7003 sk:4 <->',
  // A `pnpm dev` server (vite) on 5173, and a throwaway python server.
  'tcp LISTEN 0      511                                      127.0.0.1:5173 0.0.0.0:* users:(("node",pid=9120,fd=21)) uid:1000 ino:7004 sk:5 cgroup:/user.slice/user-1000.slice/user@1000.service/app.slice/app-ghostty-surface-transient-1634617.scope <->',
  'tcp LISTEN 0      5                                          0.0.0.0:8000 0.0.0.0:* users:(("python3",pid=9200,fd=3)) uid:1000 ino:7005 sk:6 cgroup:/user.slice/user-1000.slice/user@1000.service/app.slice/app-ghostty-surface-transient-1634617.scope <->',
].join('\n')

/** `ss -Htulnp` from an ss without `-e` support: no uid, inode or cgroup. */
export const SS_PLAIN = [
  'tcp LISTEN 0      4096   127.0.0.1:11434 0.0.0.0:* users:(("ollama",pid=5600,fd=4))',
  'tcp LISTEN 0      128    127.0.0.1:11987 0.0.0.0:*',
].join('\n')

/** `ps -e -o pid=,ppid=,pgid=,sid=,uid=,etimes=,pcpu=,rss=,comm=` */
export const PS_OUTPUT = [
  '      1       0       1       1     0   43262  0.0 15680 systemd',
  '      2       0       0       0     0   43262  0.0     0 kthreadd',
  '      4       2       0       0     0   43262  0.0     0 kworker/R-rcu_gp',
  '    900       1     900     900     0   43000  0.0  2400 nginx',
  '    901     900     900     900    33   43000  0.0  3100 nginx',
  '    902     900     900     900    33   43000  0.0  3100 nginx',
  '   1131       1    1131    1131  1000   43412  0.0 14380 systemd',
  '   1224    1131    1224    1224  1000   43412  1.2 210000 qbittorrent-nox',
  '   1225    1131    1225    1225  1000   43412  3.0 120000 sunshine',
  '   1374    1131    1374    1374  1000   43412  7.1 1111544 gnome-shell',
  '   1785    1131    1785    1785  1000   43400  0.1 60000 kdeconnectd',
  '   4400    1374    1374    1374  1000    3600  0.5 90000 Web Content',
  '   4401    1131    4401    4401  1000     120  0.0  9000 my "odd" app',
  '   5000  343520    5000  343520  1000     600  2.0 300000 electron',
  '   5565       1    5565    5565     0   43408  0.2 80168 dockerd',
  '   5600       1    5600    5600   969   43408  0.0 400000 ollama',
  '   7138    5565    5565    5565     0   43407  0.0  5284 docker-proxy',
  '   9100  343520    9100  343520  1000   10800  0.0 80000 node',
  '   9110    9100    9100  343520  1000   10800  0.0  3000 sh',
  '   9120    9110    9100  343520  1000   10799  1.5 150000 node',
  '   9200  343520    9200  343520  1000      42  0.0 20000 python3',
  '  52207    1131   52207   52207  1000   40000  0.0 30000 python3',
  ' 343497    1131    1770    1770  1000   31277  0.8 404856 ghostty',
  ' 343520  343497  343520  343520  1000   31270  0.0  8668 zsh',
  ' 573799    1374    1374    1374  1000   20000  4.0 500000 qbittorrent',
  '1924596 1924599 1924596 1924596  1000    5000  0.3 200000 claude',
].join('\n')

/** `/proc/<pid>/cmdline` contents: arguments separated by NUL. */
const nul = (argv: string[]): string => argv.map((a) => `${a}\0`).join('')

export const CMDLINES: Record<number, string> = {
  9100: nul(['node', '/home/user/.local/share/pnpm/pnpm.cjs', 'dev']),
  9110: nul(['sh', '-c', 'vite']),
  9120: nul(['node', '/home/user/app/node_modules/.bin/vite']),
  9200: nul(['python3', '-m', 'http.server', '8000']),
  5000: nul(['electron', '.']),
  5600: nul(['/usr/bin/ollama', 'serve']),
  1224: nul(['/usr/bin/qbittorrent-nox', '--webui-port=8080']),
  1225: nul(['sunshine']),
  52207: nul(['python3', '-m', 'app', '--api-key=abc123']),
  4400: nul(['/usr/lib/firefox/firefox', '-contentproc']),
}

/** `docker ps --format '{{json .}}'` (trimmed to the fields read). */
export const DOCKER_PS = [
  '{"ID":"d8d0db11e824","Image":"ghcr.io/immich-app/immich-server:v3","Names":"immich_server","Ports":"127.0.0.1:2283->2283/tcp","State":"running","Status":"Up 12 hours (healthy)"}',
  '{"ID":"2cd3c7cb6ca2","Image":"ghcr.io/immich-app/postgres:14-vectorchord0.4.3","Names":"immich_postgres","Ports":"5432/tcp","State":"running","Status":"Up 12 hours (healthy)"}',
  '{"ID":"e784d76cd236","Image":"ghcr.io/immich-app/immich-machine-learning:v3-cuda","Names":"immich_machine_learning","Ports":"","State":"running","Status":"Up 12 hours (healthy)"}',
  '{"ID":"d98bd032fff7","Image":"public.ecr.aws/supabase/postgres:17.6.1.166","Names":"supabase_db_demo","Ports":"0.0.0.0:54322->5432/tcp, [::]:54322->5432/tcp","State":"running","Status":"Up 12 hours (healthy)"}',
  '{"ID":"aa11bb22cc33","Image":"valkey/valkey:9","Names":"cache","Ports":"0.0.0.0:7000-7002->7000-7002/tcp, :::7000-7002->7000-7002/tcp, 0.0.0.0:5353->5353/udp","State":"running","Status":"Up 2 hours"}',
].join('\n')

/** `podman ps --format json` */
export const PODMAN_PS = JSON.stringify([
  {
    Id: 'f00dbabe1234567890',
    Image: 'docker.io/library/nginx:latest',
    Names: ['web'],
    State: 'running',
    Status: 'Up 5 minutes',
    Ports: [{ host_ip: '', container_port: 80, host_port: 8080, range: 1, protocol: 'tcp' }],
  },
  {
    Id: 'c0ffee000000',
    Image: 'docker.io/library/redis:7',
    Names: ['redis'],
    State: 'running',
    Status: 'Up 1 minute',
    Ports: null,
  },
])

/** `/etc/passwd` (trimmed). */
export const PASSWD = [
  'root:x:0:0::/root:/usr/bin/bash',
  'http:x:33:33::/srv/http:/usr/bin/nologin',
  'ollama:x:969:969::/var/lib/ollama:/usr/bin/nologin',
  'user:x:1000:1000:Some User:/home/user:/usr/bin/zsh',
  '# a comment',
  '',
].join('\n')

/** `ss -Htn state established` */
export const SS_ESTABLISHED = [
  '0      0         172.31.0.1:36114      172.31.0.2:3005',
  '0      0         127.0.0.1:5173      127.0.0.1:41234',
  '0      0         127.0.0.1:5173      127.0.0.1:41236',
  '0      0      192.0.2.10:49638   203.0.113.9:443',
  '0      0      [::1]:5173   [::1]:50000',
].join('\n')
