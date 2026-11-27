// cspell:words bağlantı doktoru hız testi alanı kullanımı
import { keywordMatcher } from '../../shared/run-session.ts'
import { DISK_USAGE_ID, NETWORK_DOCTOR_ID, SPEED_TEST_ID } from './diagnose.ts'

/**
 * The hub tools list themselves under PC Health (manifest `listedUnder`), so the shell no
 * longer shows them in search: PC Health offers them for their keywords and names instead.
 */
export interface HubEntry {
  toolId: string
  /** Locale key part: `hubTools.<key>.title` / `.subtitle`. */
  key: 'networkDoctor' | 'speedTest' | 'diskUsage'
  icon: string
  matches: (text: string) => boolean
  /** The tool has a glance line (low disk space) that PC Health passes on. */
  glance: boolean
}

export const HUB_ENTRIES: readonly HubEntry[] = [
  {
    toolId: NETWORK_DOCTOR_ID,
    key: 'networkDoctor',
    icon: 'globe',
    glance: false,
    matches: keywordMatcher([
      'internet',
      'network',
      'network doctor',
      'wifi',
      'wi-fi',
      'dns',
      'connection',
      'ağ',
      'ağ doktoru',
      'bağlantı',
      'ネットワーク',
      'ネットワークドクター',
      'インターネット',
    ]),
  },
  {
    toolId: SPEED_TEST_ID,
    key: 'speedTest',
    icon: 'gauge',
    glance: false,
    matches: keywordMatcher([
      'speed',
      'speed test',
      'speedtest',
      'bandwidth',
      'mbps',
      'hız',
      'hız testi',
      'スピードテスト',
      '速度',
    ]),
  },
  {
    toolId: DISK_USAGE_ID,
    key: 'diskUsage',
    icon: 'archive',
    glance: true,
    matches: keywordMatcher([
      'disk',
      'disk usage',
      'space',
      'free space',
      'storage',
      'du',
      'disk alanı',
      'disk kullanımı',
      'yer',
      'ディスク',
      'ディスク使用量',
    ]),
  },
]
