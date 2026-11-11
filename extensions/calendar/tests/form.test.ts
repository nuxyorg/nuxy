/* cspell:disable -- Turkish/English date vocabulary and fixtures. */
import { describe, it, expect } from 'vitest'
import {
  FORM_FIELDS,
  REMINDER_OPTIONS,
  canSave,
  cycleOption,
  durationInput,
  fieldKind,
  formFromDraft,
  formFromEvent,
  isTextField,
  nextField,
  prevField,
  resolveForm,
  toEventInput,
  typeAhead,
  type FormValues,
} from '../utils/form.ts'
import type { CalendarEvent } from '../types.ts'

const NOW = new Date(2026, 10, 10, 10, 0)

function values(overrides: Partial<FormValues> = {}): FormValues {
  return {
    title: 'Dentist',
    start: '2026-11-11 14:00',
    end: '1h',
    allDay: false,
    calendar: 'system-calendar',
    location: '',
    reminder: 0,
    description: '',
    ...overrides,
  }
}

describe('fields', () => {
  it('starts with the title and lists every field once', () => {
    expect(FORM_FIELDS[0]).toBe('title')
    expect(new Set(FORM_FIELDS).size).toBe(FORM_FIELDS.length)
    for (const f of ['start', 'end', 'allDay', 'calendar', 'location', 'reminder', 'description'])
      expect(FORM_FIELDS).toContain(f)
  })

  it('classifies field kinds', () => {
    expect(isTextField('title')).toBe(true)
    expect(isTextField('start')).toBe(true)
    expect(isTextField('calendar')).toBe(false)
    expect(fieldKind('allDay')).toBe('toggle')
    expect(fieldKind('reminder')).toBe('select')
    expect(fieldKind('calendar')).toBe('select')
    expect(fieldKind('description')).toBe('text')
  })

  it('Tab / Shift+Tab wrap around', () => {
    expect(nextField(0)).toBe(1)
    expect(nextField(FORM_FIELDS.length - 1)).toBe(0)
    expect(prevField(0)).toBe(FORM_FIELDS.length - 1)
    expect(prevField(3)).toBe(2)
  })

  it('cycleOption wraps both ways and starts from the first unknown value', () => {
    expect(cycleOption(REMINDER_OPTIONS, 0, 1)).toBe(5)
    expect(cycleOption(REMINDER_OPTIONS, 60, 1)).toBe(0)
    expect(cycleOption(REMINDER_OPTIONS, 0, -1)).toBe(60)
    expect(cycleOption(['a', 'b'], 'zzz', 1)).toBe('b')
  })

  it('typeAhead picks the first option whose label matches', () => {
    const options = [
      { value: 'p', label: 'Personal' },
      { value: 'w', label: 'İş' },
    ]
    expect(typeAhead(options, 'is')).toBe('w')
    expect(typeAhead(options, 'pers')).toBe('p')
    expect(typeAhead(options, 'x')).toBeNull()
    expect(typeAhead(options, '')).toBeNull()
  })
})

describe('resolveForm', () => {
  it('resolves an absolute start and a duration end', () => {
    const r = resolveForm(values(), NOW)
    expect(r).toMatchObject({ ok: true, allDay: false })
    if (!r.ok) throw new Error()
    expect(new Date(r.start)).toEqual(new Date(2026, 10, 11, 14, 0))
    expect(r.end - r.start).toBe(3_600_000)
  })

  it('accepts natural Turkish input and an end time on the start day', () => {
    const r = resolveForm(values({ start: 'yarın 9:30', end: '11:00' }), NOW)
    if (!r.ok) throw new Error(r.error)
    expect(new Date(r.start)).toEqual(new Date(2026, 10, 11, 9, 30))
    expect(new Date(r.end)).toEqual(new Date(2026, 10, 11, 11, 0))
  })

  it('defaults a blank end to one hour (one day when all-day)', () => {
    const r = resolveForm(values({ end: '' }), NOW)
    if (!r.ok) throw new Error()
    expect(r.end - r.start).toBe(3_600_000)
    const d = resolveForm(values({ end: '', allDay: true }), NOW)
    if (!d.ok) throw new Error()
    expect(new Date(d.start)).toEqual(new Date(2026, 10, 11))
    expect(new Date(d.end)).toEqual(new Date(2026, 10, 12))
  })

  it('all-day: an end date is inclusive, a duration counts days', () => {
    const r = resolveForm(values({ allDay: true, start: '12 kasım', end: '14 kasım' }), NOW)
    if (!r.ok) throw new Error()
    expect(new Date(r.end)).toEqual(new Date(2026, 10, 15))
    const d = resolveForm(values({ allDay: true, start: '12 kasım', end: '2g' }), NOW)
    if (!d.ok) throw new Error()
    expect(new Date(d.end)).toEqual(new Date(2026, 10, 14))
  })

  it('reports errors', () => {
    expect(resolveForm(values({ title: '  ' }), NOW)).toEqual({ ok: false, error: 'title' })
    expect(resolveForm(values({ start: 'whenever' }), NOW)).toEqual({ ok: false, error: 'start' })
    expect(resolveForm(values({ end: 'banana' }), NOW)).toEqual({ ok: false, error: 'end' })
    expect(resolveForm(values({ end: '13:00' }), NOW)).toEqual({
      ok: false,
      error: 'endBeforeStart',
    })
    expect(resolveForm(values({ calendar: '' }), NOW)).toEqual({ ok: false, error: 'calendar' })
  })

  it('canSave mirrors resolveForm', () => {
    expect(canSave(values(), NOW)).toBe(true)
    expect(canSave(values({ title: '' }), NOW)).toBe(false)
  })
})

describe('form <-> data', () => {
  it('builds values from a draft', () => {
    const start = new Date(2026, 10, 11, 14, 0).getTime()
    const v = formFromDraft(
      { title: 'dişçi', start, end: start + 90 * 60_000, allDay: false },
      { calendar: 'system-calendar', reminder: 15 }
    )
    expect(v).toMatchObject({
      title: 'dişçi',
      start: '2026-11-11 14:00',
      end: '1h30m',
      allDay: false,
      calendar: 'system-calendar',
      reminder: 15,
    })
  })

  it('builds values from an all-day draft', () => {
    const start = new Date(2026, 10, 12).getTime()
    const v = formFromDraft(
      { title: 'trip', start, end: new Date(2026, 10, 15).getTime(), allDay: true },
      { calendar: 'c', reminder: 0 }
    )
    expect(v).toMatchObject({ start: '2026-11-12', end: '3d', allDay: true })
  })

  it('builds values from an event', () => {
    const e = {
      summary: 'Gym',
      location: 'Hall',
      description: 'legs',
      startMs: new Date(2026, 10, 10, 18, 0).getTime(),
      endMs: new Date(2026, 10, 10, 19, 0).getTime(),
      allDay: false,
      source: 'system-calendar',
      alarms: [30],
    } as CalendarEvent
    expect(formFromEvent(e)).toEqual({
      title: 'Gym',
      start: '2026-11-10 18:00',
      end: '1h',
      allDay: false,
      calendar: 'system-calendar',
      location: 'Hall',
      reminder: 30,
      description: 'legs',
    })
  })

  it('durationInput formats minutes, hours and days', () => {
    expect(durationInput(45 * 60_000, false)).toBe('45m')
    expect(durationInput(2 * 3_600_000, false)).toBe('2h')
    expect(durationInput(2 * 86_400_000, true)).toBe('2d')
  })

  it('toEventInput serializes UTC times or local dates', () => {
    const v = values({ location: ' Office ', reminder: 15 })
    const r = resolveForm(v, NOW)
    if (!r.ok) throw new Error()
    expect(toEventInput(v, r)).toEqual({
      source: 'system-calendar',
      summary: 'Dentist',
      start: new Date(2026, 10, 11, 14, 0).toISOString(),
      end: new Date(2026, 10, 11, 15, 0).toISOString(),
      allDay: false,
      location: 'Office',
      description: '',
      alarmMin: 15,
    })
    const d = values({ allDay: true, start: '12 kasım', end: '' })
    const rd = resolveForm(d, NOW)
    if (!rd.ok) throw new Error()
    expect(toEventInput(d, rd)).toMatchObject({
      start: '2026-11-12',
      end: '2026-11-13',
      allDay: true,
    })
  })
})
