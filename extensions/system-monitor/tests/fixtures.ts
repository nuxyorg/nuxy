// cspell:disable
/**
 * Real files from the development machine (AMD desktop, AMD iGPU + NVIDIA card, GNOME,
 * Docker), trimmed. Variants for other machines are marked.
 */

export const PROC_STAT_A = `cpu  1624758 1535354 745465 126546666 11140249 196800 78178 0 0 0
cpu0 14708 32698 10818 4230674 147133 3033 22785 0 0 0
cpu1 28134 34470 13761 4255602 113470 3157 2702 0 0 0
intr 123 0 0
ctxt 99
btime 1763900000
processes 2150971
procs_running 2
procs_blocked 1
`

/** One second later: cpu0 50 % busy, cpu1 fully idle (100 jiffies per core). */
export const PROC_STAT_B = `cpu  1624808 1535354 745465 126546816 11140249 196800 78178 0 0 0
cpu0 14758 32698 10818 4230724 147133 3033 22785 0 0 0
cpu1 28134 34470 13761 4255702 113470 3157 2702 0 0 0
intr 123 0 0
`

export const MEMINFO = `MemTotal:       65018748 kB
MemFree:        34115660 kB
MemAvailable:   51708036 kB
Buffers:         3665280 kB
Cached:         13485728 kB
SwapCached:        12000 kB
SwapTotal:      65017852 kB
SwapFree:       62384280 kB
`

export const VMSTAT = `nr_free_pages 8528915
pgmajfault 315504
pswpin 231668
pswpout 1195831
`

export const DISKSTATS = `   8       0 sda 254317 656 72696128 1016845 110774 86079 36639896 1590254 0 159986 2613276 65 0 1222112 27 8258 6149
   8       1 sda1 254246 656 72692472 1016830 110774 86079 36639896 1590254 0 155459 2607112 65 0 1222112 27 0 0
 259       0 nvme0n1 5338162 2034276 448746701 1135990 1857398 1226146 194060559 5331729 0 1847968 6951882 0 0 0 0 271808 484162
 259       7 nvme0n1p7 4975526 1942317 429057546 1040098 1654825 1077621 187527168 4418143 0 1222272 5458242 0 0 0 0 0 0
 253       0 zram0 231741 0 1856192 1179 829445 0 9566656 12089 0 18967 13268 0 0 0 0 0 0
   7       0 loop0 10 0 20 0 0 0 0 0 0 1 0 0 0 0 0 0 0
 254       0 dm-0 10 0 20 0 0 0 0 0 0 1 0 0 0 0 0 0 0
 179       0 mmcblk0 10 0 20 0 0 0 0 0 0 1 0 0 0 0 0 0 0
 179       1 mmcblk0p1 10 0 20 0 0 0 0 0 0 1 0 0 0 0 0 0 0
`

export const NET_DEV = `Inter-|   Receive                                                |  Transmit
 face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed
    lo: 17257959142 2271789    0    0    0     0          0         0 17257959142 2271789    0    0    0     0       0          0
  eno1: 67706207619 48809366    0    0    0     0          0    111753 3113645662 7993330    0    0    0     0       0          0
 wlan0:       0       0    0    0    0     0          0         0        0       0    0    0    0     0       0          0
virbr0:       0       0    0    0    0     0          0         0        0       0    0  308    0     0       0          0
docker0:       0       0    0    0    0     0          0         0        0       0    0  286    0     0       0          0
br-521f1639a52a: 24373210    9260    0    0    0     0          0         0   859081    6664    0   10    0     0       0          0
veth3b9a0e8: 4574961   10231    0    0    0     0          0         0  3421565    6019    0    0    0     0       0          0
   wg0: 172356796  945100    0    0    0     0          0         0 1821416444 1491109   11   12    0     0       0          0
`

export const PSI_CPU = `some avg10=0.01 avg60=0.25 avg300=0.32 total=160772645
full avg10=0.00 avg60=0.00 avg300=0.00 total=0
`
export const PSI_MEMORY = `some avg10=0.00 avg60=0.00 avg300=0.00 total=3389239
full avg10=0.00 avg60=0.00 avg300=0.00 total=3339460
`
export const PSI_IO = `some avg10=77.79 avg60=75.81 avg300=76.52 total=31667763527
full avg10=76.71 avg60=74.10 avg300=74.87 total=30557377381
`
/** Kernels before 5.13 have no `full` line in the CPU file. */
export const PSI_CPU_OLD = `some avg10=12.50 avg60=3.00 avg300=1.00 total=1000
`

export const LOADAVG = `2.56 1.36 1.23 2/3152 2150971
`

export const STAT_SYSTEMD = `1 (systemd) S 0 1 1 0 -1 4194560 182016 548295 175 1429 359 261 1696 953 20 0 1 0 17 24268800 3888 18446744073709551615 1 1 0 0 0 0 671173123 4096 1260 0 0 0 17 28 0 0 0 0 0 0 0 0 0 0 0 0 0
`
export const STAT_KTHREADD = `2 (kthreadd) S 0 0 0 0 -1 2129984 0 0 0 0 0 5 0 0 20 0 1 0 17 0 0 18446744073709551615 0 0 0 0 0 0 0 2147483647 0 0 0 0 0 29 0 0 0 0 0 0 0 0 0 0 0 0 0
`
export const STAT_SD_PAM = `1148 ((sd-pam)) S 1131 1131 1131 0 -1 4194624 63 0 0 0 0 0 0 0 20 0 1 0 886 20578304 614 18446744073709551615 1 1 0 0 0 0 0 4096 0 0 0 0 17 16 0 0 0 0 0 0 0 0 0 0 0 0 0
`
/** Hand-made: a comm with a space and a closing parenthesis. */
export const STAT_ODD_COMM = `4242 (tmux: se) rv) R 1 4242 4242 0 -1 4194560 0 0 0 0 150 50 0 0 20 0 3 0 5000 1000 2048 18446744073709551615 0 0 0 0 0 0 0 0 0 0 0 0 17 3 0 0 0 0 0
`

export const STATUS_ZSH = `Name:	zsh
Umask:	0022
State:	S (sleeping)
Tgid:	2155797
Pid:	2155797
PPid:	1924599
Uid:	1000	1000	1000	1000
Gid:	1000	1000	1000	1000
VmRSS:	    8656 kB
Threads:	1
`

export const IO_ZSH = `rchar: 2317175
wchar: 1456
syscr: 7566
syscw: 28
read_bytes: 4096
write_bytes: 8192
cancelled_write_bytes: 0
`

export const CGROUP_GHOSTTY =
  '0::/user.slice/user-1000.slice/user@1000.service/app.slice/app-ghostty-surface-transient-1634617.scope\n'
export const CGROUP_SHELL =
  '0::/user.slice/user-1000.slice/user@1000.service/session.slice/org.gnome.Shell@user.service\n'
export const CGROUP_QBT_SCOPE =
  '0::/user.slice/user-1000.slice/user@1000.service/app.slice/app-gnome-org.qbittorrent.qBittorrent-573799.scope\n'
export const CGROUP_QBT_SERVICE =
  '0::/user.slice/user-1000.slice/user@1000.service/app.slice/qbittorrent.service\n'
export const CGROUP_DOCKER =
  '0::/system.slice/docker-d98bd032fff783237d19c35a40c656adf0e637a801c95f1cdbac0932b7c97683.scope\n'
export const CGROUP_SYSTEM_SERVICE = '0::/system.slice/smb.service\n'
export const CGROUP_SESSION = '0::/user.slice/user-1000.slice/session-2.scope\n'
export const CGROUP_KERNEL = '0::/\n'
export const CGROUP_NUXY =
  '0::/user.slice/user-1000.slice/user@1000.service/app.slice/app-nuxy-desktop-1864797.scope\n'

/** hwmon chips of this machine: `name`, then `temp*_label` / `_input` / `_crit`. */
export const HWMON = {
  k10temp: {
    name: 'k10temp',
    temps: [
      { index: 1, label: 'Tctl', input: '50250', crit: null },
      { index: 3, label: 'Tccd1', input: '46125', crit: null },
      { index: 4, label: 'Tccd2', input: '41875', crit: null },
    ],
  },
  amdgpu: { name: 'amdgpu', temps: [{ index: 1, label: 'edge', input: '46000', crit: null }] },
  nvme: {
    name: 'nvme',
    temps: [
      { index: 1, label: 'Composite', input: '38850', crit: '84850' },
      { index: 2, label: 'Sensor 1', input: '38850', crit: null },
    ],
  },
  nct: {
    name: 'nct6799',
    temps: [{ index: 2, label: 'CPUTIN', input: '35000', crit: '115000' }],
  },
  /** Variant: Intel laptop. */
  coretemp: {
    name: 'coretemp',
    temps: [
      { index: 1, label: 'Package id 0', input: '97000', crit: '100000' },
      { index: 2, label: 'Core 0', input: '95000', crit: '100000' },
    ],
  },
}

/** `nvidia-smi --query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu`. */
export const NVIDIA_SMI = `NVIDIA GeForce RTX 4070 Ti, 9, 953, 12282, 42.33
`
export const NVIDIA_SMI_TWO = `NVIDIA GeForce RTX 4070 Ti, 9, 953, 12282, 42
Tesla T4, [N/A], 100, 15360, [N/A]
`

/** Variant: a ThinkPad battery reporting energy and power. */
export const BATTERY_ENERGY = `POWER_SUPPLY_NAME=BAT0
POWER_SUPPLY_TYPE=Battery
POWER_SUPPLY_STATUS=Discharging
POWER_SUPPLY_PRESENT=1
POWER_SUPPLY_POWER_NOW=8500000
POWER_SUPPLY_ENERGY_FULL=50000000
POWER_SUPPLY_ENERGY_NOW=25500000
POWER_SUPPLY_CAPACITY=51
`
/** Variant: a battery reporting charge and current. */
export const BATTERY_CHARGE = `POWER_SUPPLY_NAME=BAT1
POWER_SUPPLY_TYPE=Battery
POWER_SUPPLY_STATUS=Charging
POWER_SUPPLY_CURRENT_NOW=2000000
POWER_SUPPLY_VOLTAGE_NOW=12000000
POWER_SUPPLY_CHARGE_FULL=4000000
POWER_SUPPLY_CHARGE_NOW=3000000
POWER_SUPPLY_CAPACITY=75
`
/** This machine: a Logitech mouse (not the system battery). */
export const BATTERY_MOUSE = `POWER_SUPPLY_NAME=hidpp_battery_0
POWER_SUPPLY_TYPE=Battery
POWER_SUPPLY_SCOPE=Device
POWER_SUPPLY_STATUS=Discharging
POWER_SUPPLY_CAPACITY=29
`
