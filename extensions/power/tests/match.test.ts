import { describe, it, expect } from 'vitest'
import { matchPowerActions } from '../utils/match.ts'

const labels = {
  suspend: 'Suspend',
  logout: 'Log Out',
  restart: 'Restart',
  shutdown: 'Shut Down',
}

describe('matchPowerActions', () => {
  it('returns nothing for empty or one-letter queries', () => {
    expect(matchPowerActions('', labels)).toEqual([])
    expect(matchPowerActions('s', labels)).toEqual([])
  })

  it('matches english keywords by prefix', () => {
    expect(matchPowerActions('shut', labels)).toEqual(['shutdown'])
    expect(matchPowerActions('reboot', labels)).toEqual(['restart'])
    expect(matchPowerActions('sleep', labels)).toEqual(['suspend'])
    expect(matchPowerActions('logout', labels)).toEqual(['logout'])
  })

  it('matches turkish keywords, ignoring case and diacritics', () => {
    expect(matchPowerActions('kapat', labels)).toEqual(['shutdown'])
    expect(matchPowerActions('Yeniden', labels)).toEqual(['restart'])
    expect(matchPowerActions('uyku', labels)).toEqual(['suspend'])
    expect(matchPowerActions('ÇIKIŞ', labels)).toEqual(['logout'])
    expect(matchPowerActions('oturum', labels)).toEqual(['logout'])
  })

  it('matches the localized label too', () => {
    expect(matchPowerActions('log o', labels)).toEqual(['logout'])
  })

  it('lists every action for generic power queries', () => {
    expect(matchPowerActions('power', labels)).toEqual(['suspend', 'logout', 'restart', 'shutdown'])
    expect(matchPowerActions('güç', labels)).toEqual(['suspend', 'logout', 'restart', 'shutdown'])
  })
})
