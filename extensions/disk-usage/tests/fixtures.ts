// cspell:words immich nvme vfat exfat cdbus pipewire memfd firefox noto tmpfiles
/** Command outputs captured on a real machine (paths and names made generic). */

export const DF = `Filesystem     Type      1B-blocks          Used        Avail Mounted on
/dev/nvme0n1p6 ext4   105089261568   88697204736  11006570496 /
/dev/sda1      btrfs 1000203091968  223218868224 776129683456 /mnt/photos
/dev/sda1      btrfs 1000203091968  223218868224 776129683456 /mnt/photos-snapshots
/dev/nvme0n1p7 ext4   853412118528  797977317376  12008603648 /home
/dev/nvme0n1p4 vfat     4286570496     230895616   4055674880 /boot
/dev/sdb1      exfat 5000924233728 4957824614400  43099619328 /run/media/user/My Disk
tmpfs          tmpfs     8000000000       1000000   7999000000 /tmp
portal         fuse.portal          0            0            0 /run/user/1000/doc
`

/** `/proc/mounts`, with an escaped space and a tmpfs. */
export const PROC_MOUNTS = `/dev/nvme0n1p6 / ext4 rw,noatime 0 0
proc /proc proc rw,nosuid,nodev,noexec,relatime 0 0
tmpfs /tmp tmpfs rw,nosuid,nodev 0 0
tmpfs /dev/shm tmpfs rw,nosuid,nodev 0 0
/dev/nvme0n1p7 /home ext4 rw,noatime 0 0
/dev/sda1 /mnt/photos btrfs rw,subvol=/@photos 0 0
/dev/sdb1 /run/media/user/My\\040Disk exfat rw 0 0
/dev/sdc1 /home/user/mnt/usb vfat rw 0 0
`

const nul = (records: string[]) => records.map((r) => `${r}\0`).join('')

/** `du -0 -a -x -B1 --max-depth=4 --time --time-style=+%s /home/user/proj`. */
export const DU_FOLDER = nul([
  '4096\t1700000000\t/home/user/proj/README.md',
  '4096\t1709000001\t/home/user/proj/node_modules/a.js',
  '73728\t1710000000\t/home/user/proj/node_modules/lib/b.js',
  '77824\t1710000000\t/home/user/proj/node_modules/lib',
  '734003200\t1710000000\t/home/user/proj/node_modules',
  '12288\t1700000500\t/home/user/proj/name with spaces',
  '8192\t1700000600\t/home/user/proj/line\nbreak',
  '1048576\t1700000700\t/home/user/proj/.git',
  '734\t1700000800\t/home/user/proj/tab\tname',
  '736080000\t1710000000\t/home/user/proj',
])

/** Nested dust export (`-d 4`) with a grandchild. */
export const DUST_DEEP_JSON = JSON.stringify({
  size: '86016B',
  name: '/home/user/proj',
  children: [
    {
      size: '81920B',
      name: '/home/user/proj/node_modules',
      children: [
        { size: '77824B', name: '/home/user/proj/node_modules/lib', children: [] },
        { size: '4096B', name: '/home/user/proj/node_modules/a.js', children: [] },
      ],
    },
    { size: '4K', name: '/home/user/proj/README.md', children: [] },
  ],
})

/** `du -0 -s -B1 -- …` (no time). */
export const DU_TOTALS = nul([
  '1200000000\t/home/user/.cache/pip',
  '4096\t/home/user/.npm/_cacache',
])

/** `find … -printf '%s\\t%T@\\t%p\\0'` (largest files). */
export const FIND_FILES = nul([
  '52428800\t1690000000.5\t/home/user/Videos/a.mkv',
  '38000000000\t1660000000.25\t/home/user/Videos/screen recording.mp4',
  '104857600\t1700000000.0\t/home/user/iso/distro.iso',
])

/** gdu `-o-` export (ncdu JSON format), with nested folders. */
export const GDU_JSON = JSON.stringify([
  1,
  2,
  { progname: 'gdu', progver: 'v5.29.0', timestamp: 1730000000 },
  [
    { name: '/home/user/proj', mtime: 1710000000 },
    { name: 'README.md', asize: 3000, dsize: 4096, mtime: 1700000000 },
    [
      { name: 'node_modules', asize: 4096, dsize: 4096, mtime: 1709000000 },
      { name: 'a.js', asize: 1000, dsize: 4096, mtime: 1709000001 },
      [
        { name: 'lib', asize: 4096, dsize: 4096 },
        { name: 'b.js', asize: 70000, dsize: 73728, mtime: 1710000000 },
      ],
    ],
    [{ name: '.git', asize: 4096, dsize: 4096 }],
  ],
])

/** `dust -j -o b -d 4 -p …` (depth-1 shape still valid). */
export const DUST_JSON = JSON.stringify({
  size: '86016B',
  name: '/home/user/proj',
  children: [
    { size: '81920B', name: '/home/user/proj/node_modules', children: [] },
    { size: '4K', name: '/home/user/proj/README.md', children: [] },
  ],
})

/** `docker system df --format '{{json .}}'` */
export const DOCKER_DF = [
  '{"Active":"16","Reclaimable":"3.532GB (15%)","Size":"23.08GB","TotalCount":"23","Type":"Images"}',
  '{"Active":"16","Reclaimable":"0B (0%)","Size":"37.73MB","TotalCount":"16","Type":"Containers"}',
  '{"Active":"5","Reclaimable":"1.347GB (13%)","Size":"10.05GB","TotalCount":"12","Type":"Local Volumes"}',
  '{"Active":"0","Reclaimable":"1.234GB","Size":"5.848GB","TotalCount":"25","Type":"Build Cache"}',
].join('\n')

export const JOURNAL_USAGE = 'Archived and active journals take up 48.2M in the file system.\n'

export const PACCACHE_DRY =
  '==> candidate: /var/cache/pacman/pkg/foo-1.0-1-x86_64.pkg.tar.zst\n==> finished dry run: 1079 candidates (disk space saved: 5.68 GiB)\n'

export const FLATPAK_RUNTIMES = `org.freedesktop.Platform.GL.default/x86_64/25.08\t462,0 MB
org.freedesktop.Platform/x86_64/24.08\t650.5 MB
org.gnome.Platform/x86_64/50\t1,1 GB
org.gnome.Platform/x86_64/51\t1.2 GB
org.kde.Platform/x86_64/6.11\t900 MB
org.gnome.Sdk/x86_64/49\t2.5 GB
`

export const FLATPAK_APPS = `com.example.Extensions\torg.gnome.Platform/x86_64/51
com.example.Terminal\torg.gnome.Platform/x86_64/50
org.example.Imager\torg.kde.Platform/x86_64/6.11
`

/** `lsof -nP -w +L1 -Fpcsn` */
export const LSOF_DELETED = `p1204
cdbus-broker-lau
f12
s2097152
n/memfd:dbus-broker-log (deleted)
p2200
cjava
f45
s9000000000
n/var/log/app/huge.log (deleted)
f46
s1000
n/var/log/app/small.log (deleted)
p3300
cfirefox
f80
s5000000
n/home/user/.cache/x/tmp (deleted)
p4400
cpostgres
f9
s3000000
n/dev/shm/PostgreSQL.123 (deleted)
`

export const SNAPPER_LIST = ` # | Type   | Pre # | Date                     | User | Cleanup | Description  | Userdata
---+--------+-------+--------------------------+------+---------+--------------+---------
0  | single |       |                          | root |         | current      |
1  | pre    |       | Mon 01 Jan 2026 10:00:00 | root | number  | pacman -Syu  |
2  | post   |     1 | Mon 01 Jan 2026 10:01:00 | root | number  |              |
3  | single |       | Tue 02 Jan 2026 00:00:00 | root | timeline| timeline     |
`
