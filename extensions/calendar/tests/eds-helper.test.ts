/* cspell:disable */
/**
 * Runs the embedded Python EDS bridge against real ICalGLib components with a
 * fake EDS client (nothing touches the user's calendars). Skipped when python3
 * or the gi typelibs are missing.
 */
import { describe, it, expect, beforeAll } from 'vitest'
import { execFileSync, spawnSync } from 'node:child_process'
import { EDS_SCRIPT } from '../utils/eds-script.ts'

function hasGi(): boolean {
  const r = spawnSync(
    'python3',
    ['-I', '-c', "import gi; gi.require_version('ECal','2.0'); from gi.repository import ECal"],
    { encoding: 'utf8' }
  )
  return r.status === 0
}

const HARNESS = String.raw`
import json, sys, types, traceback
eds = types.ModuleType('eds')
exec(compile(SCRIPT, 'eds.py', 'exec'), eds.__dict__)
ECal, EDataServer, ICalGLib = eds.load_gi()
ZONE = ICalGLib.Timezone.get_builtin_timezone('Europe/Istanbul')
UTC = ICalGLib.Timezone.get_utc_timezone()

MEETING = '\r\n'.join([
  'BEGIN:VEVENT', 'UID:abc-1', 'DTSTAMP:20261101T100000Z',
  'DTSTART;TZID=Europe/Istanbul:20261110T150000', 'DTEND;TZID=Europe/Istanbul:20261110T160000',
  'SUMMARY:Meeting', 'LOCATION:Office', 'DESCRIPTION:Discuss\\, things',
  'RRULE:FREQ=WEEKLY;COUNT=3',
  'ATTENDEE;CN=Ali:mailto:ali@example.com', 'ORGANIZER:mailto:boss@example.com',
  'BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER:-PT15M', 'DESCRIPTION:Meeting', 'END:VALARM',
  'END:VEVENT'])
BDAY = '\r\n'.join([
  'BEGIN:VEVENT', 'UID:bday', 'DTSTAMP:20261101T100000Z',
  'DTSTART;VALUE=DATE:20261112', 'DTEND;VALUE=DATE:20261113', 'SUMMARY:Ayşe', 'END:VEVENT'])

class FakeClient:
    def __init__(self, comps=(), readonly=False):
        self.store = {}
        for text in comps:
            c = ICalGLib.Component.new_from_string(text)
            self.store[(c.get_uid(), None)] = text
        self.readonly = readonly
        self.calls = []
    def is_readonly(self):
        return self.readonly
    def create_object_sync(self, comp, flags, cancellable):
        self.calls.append(['create', comp.as_ical_string()])
        return True, comp.get_uid()
    def get_object_sync(self, uid, rid, cancellable):
        if (uid, rid) not in self.store:
            raise Exception('ObjectNotFound')
        return True, ICalGLib.Component.new_from_string(self.store[(uid, rid)])
    def modify_object_sync(self, comp, mod, flags, cancellable):
        self.calls.append(['modify', int(mod), comp.as_ical_string()])
        return True
    def remove_object_sync(self, uid, rid, mod, flags, cancellable):
        self.calls.append(['remove', uid, rid, int(mod)])
        return True
    def generate_instances_sync(self, start, end, cancellable, cb):
        s = ICalGLib.Time.new_from_timet_with_zone(start, False, UTC)
        e = ICalGLib.Time.new_from_timet_with_zone(end, False, UTC)
        for text in self.store.values():
            comp = ICalGLib.Component.new_from_string(text)
            ECal.recur_generate_instances_sync(
                comp, s, e, lambda ic, a, b, *r: cb(ic, a, b, None, None), None,
                lambda tzid, *r: ICalGLib.Timezone.get_builtin_timezone(tzid), None, ZONE, None)

class FakeEnv:
    def __init__(self, clients):
        self.ECal, self.EDataServer, self.ICalGLib = ECal, EDataServer, ICalGLib
        self.default_zone = ZONE
        self.clients = clients
    def sources(self):
        return [{'uid': uid, 'name': uid.title(), 'color': '#123456', 'backend': 'local'}
                for uid in self.clients]
    def client(self, uid):
        if uid not in self.clients:
            raise eds.EdsError('not-found', uid)
        return self.clients[uid]

def run(argv, clients):
    env = FakeEnv(clients)
    return eds.run(argv, make_env=lambda: env), env

def prop(text, name):
    for line in text.replace('\r\n ', '').splitlines():
        if line.split(':', 1)[0].split(';', 1)[0] == name:
            return line
    return None

results = {}
def test(fn):
    try:
        results[fn.__name__] = {'ok': True, 'value': fn()}
    except Exception:
        results[fn.__name__] = {'ok': False, 'error': traceback.format_exc()}
    return fn

@test
def list_expands_recurrences():
    res, _ = run(['list', '--from', '2026-11-01T00:00:00Z', '--to', '2026-12-01T00:00:00Z'],
                 {'personal': FakeClient([MEETING, BDAY]), 'birthdays': FakeClient(readonly=True)})
    return res

@test
def list_filters_by_source():
    res, _ = run(['list', '--from', '2026-11-01T00:00:00Z', '--to', '2026-12-01T00:00:00Z',
                  '--source', 'birthdays'],
                 {'personal': FakeClient([MEETING]), 'birthdays': FakeClient(readonly=True)})
    return res

@test
def sources_reports_readonly():
    res, _ = run(['sources'], {'personal': FakeClient(), 'birthdays': FakeClient(readonly=True)})
    return res

@test
def create_builds_vevent():
    personal = FakeClient()
    res, _ = run(['create', json.dumps({
        'source': 'personal', 'summary': 'Dişçi; kontrol, 1', 'start': '2026-11-11T11:00:00Z',
        'end': '2026-11-11T12:00:00Z', 'allDay': False, 'location': 'Kadıköy',
        'description': 'line1\nline2', 'alarmMin': 15})], {'personal': personal})
    text = personal.calls[0][1]
    comp = ICalGLib.Component.new_from_string(text)
    return {'res': res, 'summary': comp.get_summary(), 'description': comp.get_description(),
            'dtstart': prop(text, 'DTSTART'), 'dtend': prop(text, 'DTEND'),
            'alarms': eds.alarms_of(comp, ICalGLib), 'location': comp.get_location()}

@test
def create_all_day():
    personal = FakeClient()
    run(['create', json.dumps({'source': 'personal', 'summary': 'Trip', 'start': '2026-11-12',
         'end': '2026-11-15', 'allDay': True, 'alarmMin': 0})], {'personal': personal})
    text = personal.calls[0][1]
    return [prop(text, 'DTSTART'), prop(text, 'DTEND'), 'VALARM' in text]

@test
def create_rejects_readonly():
    res, _ = run(['create', json.dumps({'source': 'birthdays', 'summary': 'x',
         'start': '2026-11-12', 'end': '2026-11-13', 'allDay': True})],
         {'birthdays': FakeClient(readonly=True)})
    return res

@test
def bad_args():
    return [eds.run(['create', '{"source":"p"}'], make_env=lambda: None)['error'],
            eds.run(['create', 'nope'], make_env=lambda: None)['error'],
            eds.run(['list', '--from', 'x'], make_env=lambda: None)['error'],
            eds.run([], make_env=lambda: None)['error'],
            eds.run(['delete', '{"source":"p"}'], make_env=lambda: None)['error']]

@test
def delete_modes():
    personal = FakeClient([MEETING])
    run(['delete', json.dumps({'source': 'personal', 'uid': 'abc-1', 'rid': '20261117T120000Z',
         'mode': 'this'})], {'personal': personal})
    run(['delete', json.dumps({'source': 'personal', 'uid': 'abc-1', 'rid': '20261117T120000Z',
         'mode': 'all'})], {'personal': personal})
    run(['delete', json.dumps({'source': 'personal', 'uid': 'abc-1', 'mode': 'this'})],
        {'personal': personal})
    return personal.calls

@test
def update_this_occurrence():
    personal = FakeClient([MEETING])
    res, _ = run(['update', json.dumps({
        'source': 'personal', 'uid': 'abc-1', 'rid': '20261117T120000Z', 'mode': 'this',
        'summary': 'Moved', 'start': '2026-11-17T13:00:00Z', 'end': '2026-11-17T14:00:00Z',
        'allDay': False, 'location': '', 'description': '', 'alarmMin': 0})], {'personal': personal})
    mod, text = personal.calls[0][1], personal.calls[0][2]
    return {'res': res, 'mod': mod, 'rid': prop(text, 'RECURRENCE-ID'), 'rrule': prop(text, 'RRULE'),
            'summary': prop(text, 'SUMMARY'), 'location': prop(text, 'LOCATION'),
            'start': prop(text, 'DTSTART'), 'valarm': 'VALARM' in text}

@test
def update_all_shifts_series():
    personal = FakeClient([MEETING])
    run(['update', json.dumps({
        'source': 'personal', 'uid': 'abc-1', 'rid': '20261117T120000Z', 'mode': 'all',
        'origStart': '2026-11-17T12:00:00Z',
        'summary': 'Later', 'start': '2026-11-17T13:30:00Z', 'end': '2026-11-17T15:30:00Z',
        'allDay': False, 'location': 'Office', 'description': '', 'alarmMin': 30})],
        {'personal': personal})
    mod, text = personal.calls[0][1], personal.calls[0][2]
    comp = ICalGLib.Component.new_from_string(text)
    return {'mod': mod, 'start': prop(text, 'DTSTART'), 'end': prop(text, 'DTEND'),
            'rrule': prop(text, 'RRULE'), 'alarms': eds.alarms_of(comp, ICalGLib)}

@test
def update_single_event():
    personal = FakeClient([BDAY])
    run(['update', json.dumps({
        'source': 'personal', 'uid': 'bday', 'mode': 'all', 'summary': 'Ayşe doğum günü',
        'start': '2026-11-13', 'end': '2026-11-14', 'allDay': True, 'location': '',
        'description': 'pasta', 'alarmMin': 0})], {'personal': personal})
    text = personal.calls[0][2]
    return [personal.calls[0][1], prop(text, 'DTSTART'), prop(text, 'DESCRIPTION')]

@test
def update_missing_event():
    res, _ = run(['update', json.dumps({
        'source': 'personal', 'uid': 'nope', 'mode': 'all', 'summary': 'x',
        'start': '2026-11-13', 'end': '2026-11-14', 'allDay': True})], {'personal': FakeClient()})
    return res

@test
def move_between_calendars():
    a, b = FakeClient([BDAY]), FakeClient()
    res, _ = run(['move', json.dumps({'source': 'a', 'uid': 'bday', 'target': 'b'})], {'a': a, 'b': b})
    return {'res': res, 'b': [c[0] for c in b.calls], 'a': a.calls}

@test
def missing_gi():
    saved = sys.modules.get('gi')
    sys.modules['gi'] = None
    try:
        return eds.run(['sources'])
    finally:
        sys.modules['gi'] = saved

print(json.dumps(results))
`

const ok = hasGi()
let results: Record<string, { ok: boolean; value?: any; error?: string }> = {}

function value(name: string): any {
  const r = results[name]
  if (!r) throw new Error(`no result for ${name}`)
  if (!r.ok) throw new Error(r.error)
  return r.value
}

describe.skipIf(!ok)('eds.py bridge (fake EDS client, real ICalGLib)', () => {
  beforeAll(() => {
    const code = `SCRIPT = ${JSON.stringify(EDS_SCRIPT)}\n${HARNESS}`
    const out = execFileSync('python3', ['-I', '-c', code], { encoding: 'utf8', timeout: 30_000 })
    results = JSON.parse(out)
  })

  it('list expands recurrences in the event time zone and serializes fields', () => {
    const res = value('list_expands_recurrences')
    expect(res.ok).toBe(true)
    const events = res.data.events
    const meetings = events.filter((e: any) => e.uid === 'abc-1')
    expect(meetings.map((e: any) => e.start)).toEqual([
      '2026-11-10T12:00:00Z',
      '2026-11-17T12:00:00Z',
      '2026-11-24T12:00:00Z',
    ])
    expect(meetings[1]).toMatchObject({
      rid: '20261117T120000Z',
      source: 'personal',
      summary: 'Meeting',
      location: 'Office',
      description: 'Discuss, things',
      end: '2026-11-17T13:00:00Z',
      allDay: false,
      recurring: true,
      rrule: 'FREQ=WEEKLY;COUNT=3',
      attendees: ['Ali <ali@example.com>'],
      organizer: 'boss@example.com',
      alarms: [15],
    })
    const bday = events.find((e: any) => e.uid === 'bday')
    expect(bday).toMatchObject({
      rid: null,
      start: '2026-11-12',
      end: '2026-11-13',
      allDay: true,
      recurring: false,
      summary: 'Ayşe',
    })
    expect(res.data.sources).toEqual([
      { uid: 'personal', name: 'Personal', color: '#123456', backend: 'local', readonly: false },
      { uid: 'birthdays', name: 'Birthdays', color: '#123456', backend: 'local', readonly: true },
    ])
  })

  it('list honours --source', () => {
    const res = value('list_filters_by_source')
    expect(res.data.sources.map((s: any) => s.uid)).toEqual(['birthdays'])
    expect(res.data.events).toEqual([])
  })

  it('sources reports read-only calendars', () => {
    expect(value('sources_reports_readonly').data.map((s: any) => [s.uid, s.readonly])).toEqual([
      ['personal', false],
      ['birthdays', true],
    ])
  })

  it('create escapes text and writes UTC times plus a VALARM', () => {
    const v = value('create_builds_vevent')
    expect(v.res.ok).toBe(true)
    expect(v.summary).toBe('Dişçi; kontrol, 1')
    expect(v.description).toBe('line1\nline2')
    expect(v.location).toBe('Kadıköy')
    expect(v.dtstart).toBe('DTSTART:20261111T110000Z')
    expect(v.dtend).toBe('DTEND:20261111T120000Z')
    expect(v.alarms).toEqual([15])
  })

  it('create writes all-day events as dates without an alarm', () => {
    expect(value('create_all_day')).toEqual([
      'DTSTART;VALUE=DATE:20261112',
      'DTEND;VALUE=DATE:20261115',
      false,
    ])
  })

  it('refuses writes to read-only calendars', () => {
    expect(value('create_rejects_readonly')).toMatchObject({ ok: false, error: 'read-only' })
  })

  it('validates arguments before touching EDS', () => {
    expect(value('bad_args')).toEqual(['bad-args', 'bad-args', 'bad-args', 'bad-args', 'bad-args'])
  })

  it('delete removes one occurrence (THIS) or the whole series (ALL)', () => {
    expect(value('delete_modes')).toEqual([
      ['remove', 'abc-1', '20261117T120000Z', 1],
      ['remove', 'abc-1', null, 7],
      ['remove', 'abc-1', null, 7],
    ])
  })

  it('update of one occurrence detaches it with a RECURRENCE-ID', () => {
    const v = value('update_this_occurrence')
    expect(v.res.ok).toBe(true)
    expect(v.mod).toBe(1)
    expect(v.rid).toBe('RECURRENCE-ID:20261117T120000Z')
    expect(v.rrule).toBeNull()
    expect(v.summary).toBe('SUMMARY:Moved')
    expect(v.location).toBeNull()
    expect(v.start).toBe('DTSTART:20261117T130000Z')
    expect(v.valarm).toBe(false)
  })

  it('update of a whole series shifts the master by the instance delta', () => {
    const v = value('update_all_shifts_series')
    expect(v.mod).toBe(7)
    expect(v.start).toBe('DTSTART;TZID=Europe/Istanbul:20261110T163000')
    expect(v.end).toBe('DTEND;TZID=Europe/Istanbul:20261110T183000')
    expect(v.rrule).toBe('RRULE:FREQ=WEEKLY;COUNT=3')
    expect(v.alarms).toEqual([30])
  })

  it('update of a single event replaces its fields', () => {
    expect(value('update_single_event')).toEqual([
      7,
      'DTSTART;VALUE=DATE:20261113',
      'DESCRIPTION:pasta',
    ])
  })

  it('reports a missing event', () => {
    expect(value('update_missing_event')).toMatchObject({ ok: false, error: 'not-found' })
  })

  it('move copies the event to the target and removes it from the source', () => {
    const v = value('move_between_calendars')
    expect(v.res.ok).toBe(true)
    expect(v.b).toEqual(['create'])
    expect(v.a).toEqual([['remove', 'bday', null, 7]])
  })

  it('reports missing gi bindings as missing-deps', () => {
    expect(value('missing_gi')).toMatchObject({ ok: false, error: 'missing-deps' })
  })
})
