/* cspell:disable */
/**
 * Python bridge to Evolution Data Server, run as `python3 -I -c EDS_SCRIPT <cmd> [args]`.
 *
 * Embedded as a string (instead of shipping a .py file) so the backend never
 * needs to know where its extension folder was extracted to. Commands and the
 * JSON contract are documented in the docstring below; `tests/eds-helper.test.ts`
 * runs it against real ICalGLib components with a fake EDS client.
 */
export const EDS_SCRIPT = String.raw`"""Nuxy calendar bridge to Evolution Data Server (JSON in, JSON out).

Usage:
  eds sources
  eds list --from ISO --to ISO [--source UID]
  eds create JSON   {source, summary, start, end, allDay, location, description, alarmMin}
  eds update JSON   {...create fields, uid, rid?, mode: this|all, origStart?}
  eds delete JSON   {source, uid, rid?, mode: this|all}
  eds move JSON     {source, uid, target}

Prints one JSON object: {"ok": true, "data": ...} or {"ok": false, "error": code, "message": str}.
Times: timed events are UTC ISO ("2026-11-10T12:00:00Z"), all-day ones dates
("2026-11-10", exclusive end).
"""
import argparse
import json
import sys
import uuid
from datetime import datetime, timezone


class EdsError(Exception):
    def __init__(self, code, message=''):
        super().__init__(message or code)
        self.code = code
        self.message = message or code


def load_gi():
    try:
        import gi
        gi.require_version('ECal', '2.0')
        gi.require_version('EDataServer', '1.2')
        from gi.repository import ECal, EDataServer, ICalGLib
    except (ImportError, ValueError) as err:
        raise EdsError('missing-deps', str(err))
    return ECal, EDataServer, ICalGLib


# ---------------------------------------------------------------- pure helpers

def ics_escape(text):
    return (
        str(text)
        .replace('\\', '\\\\')
        .replace(';', '\\;')
        .replace(',', '\\,')
        .replace('\r\n', '\\n')
        .replace('\n', '\\n')
        .replace('\r', '')
    )


def parse_iso(value):
    """ISO string -> aware UTC datetime."""
    dt = datetime.fromisoformat(str(value).replace('Z', '+00:00'))
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def ical_value(value, all_day):
    """('VALUE=DATE' | '', iCal value) for an input time."""
    if all_day:
        d = datetime.strptime(str(value)[:10], '%Y-%m-%d')
        return ';VALUE=DATE', d.strftime('%Y%m%d')
    return '', parse_iso(value).strftime('%Y%m%dT%H%M%SZ')


def utc_iso(ts):
    return datetime.fromtimestamp(ts, timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')


def parse_input(payload, need_event=True):
    if not isinstance(payload, dict):
        raise EdsError('bad-args', 'payload must be an object')
    if not payload.get('source'):
        raise EdsError('bad-args', 'source is required')
    if not need_event:
        return payload
    summary = str(payload.get('summary') or '').strip()
    if not summary:
        raise EdsError('bad-args', 'summary is required')
    all_day = bool(payload.get('allDay'))
    try:
        ical_value(payload['start'], all_day)
        ical_value(payload['end'], all_day)
    except (KeyError, ValueError, TypeError):
        raise EdsError('bad-args', 'start/end are invalid')
    try:
        alarm = int(payload.get('alarmMin') or 0)
    except (TypeError, ValueError):
        raise EdsError('bad-args', 'alarmMin must be a number')
    return {
        'source': str(payload['source']),
        'summary': summary,
        'start': payload['start'],
        'end': payload['end'],
        'allDay': all_day,
        'location': str(payload.get('location') or '').strip(),
        'description': str(payload.get('description') or '').strip(),
        'alarmMin': max(0, alarm),
    }


def valarm_text(minutes, summary):
    return '\r\n'.join([
        'BEGIN:VALARM',
        'ACTION:DISPLAY',
        'DESCRIPTION:' + ics_escape(summary),
        'TRIGGER;RELATED=START:-PT%dM' % minutes,
        'END:VALARM',
    ])


def build_vevent(p, uid, now):
    """VEVENT text for a validated create payload."""
    sp, sv = ical_value(p['start'], p['allDay'])
    ep, ev = ical_value(p['end'], p['allDay'])
    lines = [
        'BEGIN:VEVENT',
        'UID:' + uid,
        'DTSTAMP:' + now.strftime('%Y%m%dT%H%M%SZ'),
        'CREATED:' + now.strftime('%Y%m%dT%H%M%SZ'),
        'DTSTART%s:%s' % (sp, sv),
        'DTEND%s:%s' % (ep, ev),
        'SUMMARY:' + ics_escape(p['summary']),
    ]
    if p['location']:
        lines.append('LOCATION:' + ics_escape(p['location']))
    if p['description']:
        lines.append('DESCRIPTION:' + ics_escape(p['description']))
    if p['alarmMin'] > 0:
        lines.append(valarm_text(p['alarmMin'], p['summary']))
    lines.append('END:VEVENT')
    return '\r\n'.join(lines)


# ------------------------------------------------------- component helpers

def props(icomp, kind):
    p = icomp.get_first_property(kind)
    while p is not None:
        yield p
        p = icomp.get_next_property(kind)


def subcomps(icomp, kind):
    c = icomp.get_first_component(kind)
    while c is not None:
        yield c
        c = icomp.get_next_component(kind)


def remove_props(icomp, kind):
    for p in list(props(icomp, kind)):
        icomp.remove_property(p)


def time_iso(t, ICalGLib, default_zone):
    if t.is_date():
        return '%04d-%02d-%02d' % (t.get_year(), t.get_month(), t.get_day())
    zone = t.get_timezone()
    if zone is None:
        zone = ICalGLib.Timezone.get_utc_timezone() if t.is_utc() else default_zone
    return utc_iso(t.as_timet_with_zone(zone))


def time_rid(t, ICalGLib, default_zone):
    if t.is_date():
        return '%04d%02d%02d' % (t.get_year(), t.get_month(), t.get_day())
    return time_iso(t, ICalGLib, default_zone).replace('-', '').replace(':', '')


def is_recurring(icomp, ICalGLib):
    K = ICalGLib.PropertyKind
    for kind in (K.RRULE_PROPERTY, K.RDATE_PROPERTY, K.RECURRENCEID_PROPERTY):
        if icomp.get_first_property(kind) is not None:
            return True
    return False


def clean_address(value):
    value = str(value or '')
    return value[7:] if value.lower().startswith('mailto:') else value


def person(p, ICalGLib, getter):
    cn = p.get_first_parameter(ICalGLib.ParameterKind.CN_PARAMETER)
    address = clean_address(getattr(p, getter)())
    name = cn.get_cn() if cn is not None else ''
    if name and address:
        return '%s <%s>' % (name, address)
    return name or address


def alarms_of(icomp, ICalGLib):
    out = []
    for alarm in subcomps(icomp, ICalGLib.ComponentKind.VALARM_COMPONENT):
        trig = alarm.get_first_property(ICalGLib.PropertyKind.TRIGGER_PROPERTY)
        if trig is None:
            continue
        duration = trig.get_trigger().get_duration()
        if duration is None or duration.is_null_duration():
            continue
        # libical 4 renamed as_int() to as_seconds().
        to_seconds = getattr(duration, 'as_seconds', None) or getattr(duration, 'as_int')
        secs = to_seconds()
        out.append(max(0, -secs // 60))
    return sorted(set(out))


def serialize(icomp, istart, iend, source, ICalGLib, default_zone):
    K = ICalGLib.PropertyKind
    recurring = is_recurring(icomp, ICalGLib)
    rid = None
    recur_id = icomp.get_recurrenceid()
    if recur_id is not None and not recur_id.is_null_time():
        rid = time_rid(recur_id, ICalGLib, default_zone)
    elif recurring:
        rid = time_rid(istart, ICalGLib, default_zone)
    rrule = icomp.get_first_property(K.RRULE_PROPERTY)
    organizer = icomp.get_first_property(K.ORGANIZER_PROPERTY)
    end = iend if iend is not None and not iend.is_null_time() else istart
    return {
        'uid': icomp.get_uid() or '',
        'rid': rid,
        'source': source,
        'summary': icomp.get_summary() or '',
        'location': icomp.get_location() or '',
        'description': icomp.get_description() or '',
        'start': time_iso(istart, ICalGLib, default_zone),
        'end': time_iso(end, ICalGLib, default_zone),
        'allDay': bool(istart.is_date()),
        'recurring': recurring,
        'rrule': rrule.get_value_as_string() if rrule is not None else None,
        'attendees': [person(p, ICalGLib, 'get_attendee') for p in props(icomp, K.ATTENDEE_PROPERTY)],
        'organizer': person(organizer, ICalGLib, 'get_organizer') if organizer is not None else None,
        'alarms': alarms_of(icomp, ICalGLib),
    }


def make_time(value, all_day, ICalGLib):
    _, v = ical_value(value, all_day)
    return ICalGLib.Time.new_from_string(v)


def set_text(icomp, kind, setter, value):
    if value:
        setter(value)
    else:
        remove_props(icomp, kind)


def apply_fields(icomp, p, ICalGLib, set_times=True):
    K = ICalGLib.PropertyKind
    icomp.set_summary(p['summary'])
    set_text(icomp, K.LOCATION_PROPERTY, icomp.set_location, p['location'])
    set_text(icomp, K.DESCRIPTION_PROPERTY, icomp.set_description, p['description'])
    if set_times:
        remove_props(icomp, K.DURATION_PROPERTY)
        icomp.set_dtstart(make_time(p['start'], p['allDay'], ICalGLib))
        icomp.set_dtend(make_time(p['end'], p['allDay'], ICalGLib))
    for alarm in list(subcomps(icomp, ICalGLib.ComponentKind.VALARM_COMPONENT)):
        icomp.remove_component(alarm)
    if p['alarmMin'] > 0:
        icomp.add_component(ICalGLib.Component.new_from_string(valarm_text(p['alarmMin'], p['summary'])))


def shift_time(t, seconds, days):
    t2 = t.clone()
    if t2.is_date():
        t2.adjust(days, 0, 0, 0)
    else:
        t2.adjust(0, 0, 0, seconds)
    return t2


def tzid_of(icomp, kind, ICalGLib):
    prop = icomp.get_first_property(kind)
    param = prop.get_first_parameter(ICalGLib.ParameterKind.TZID_PARAMETER) if prop else None
    return param.get_tzid() if param is not None else None


def restore_tzid(icomp, kind, tzid, ICalGLib):
    """Keeps the calendar's own TZID spelling (builtin zones add a long prefix)."""
    prop = icomp.get_first_property(kind)
    if prop is None or not tzid:
        return
    prop.remove_parameter_by_kind(ICalGLib.ParameterKind.TZID_PARAMETER)
    prop.add_parameter(ICalGLib.Parameter.new_tzid(tzid))


def shift_series(master, p, orig_start, ICalGLib):
    """Moves a series' master by the instance's start delta and applies the new length."""
    K = ICalGLib.PropertyKind
    if p['allDay']:
        new_start = datetime.strptime(str(p['start'])[:10], '%Y-%m-%d')
        old_start = datetime.strptime(str(orig_start)[:10], '%Y-%m-%d')
        days = (new_start - old_start).days
        seconds = days * 86400
        length = (datetime.strptime(str(p['end'])[:10], '%Y-%m-%d') - new_start).days
    else:
        seconds = int((parse_iso(p['start']) - parse_iso(orig_start)).total_seconds())
        days = round(seconds / 86400)
        length = int((parse_iso(p['end']) - parse_iso(p['start'])).total_seconds())
    tzid = tzid_of(master, K.DTSTART_PROPERTY, ICalGLib)
    start = shift_time(master.get_dtstart(), seconds, days)
    end = start.clone()
    if start.is_date():
        end.adjust(max(1, length), 0, 0, 0)
    else:
        end.adjust(0, 0, 0, max(0, length))
    remove_props(master, K.DURATION_PROPERTY)
    master.set_dtstart(start)
    master.set_dtend(end)
    restore_tzid(master, K.DTSTART_PROPERTY, tzid, ICalGLib)
    restore_tzid(master, K.DTEND_PROPERTY, tzid, ICalGLib)


# ------------------------------------------------------------- environment

class GiEnv:
    """Talks to the real EDS through gi."""

    def __init__(self, ECal, EDataServer, ICalGLib):
        self.ECal = ECal
        self.EDataServer = EDataServer
        self.ICalGLib = ICalGLib
        self.default_zone = ECal.util_get_system_timezone() or ICalGLib.Timezone.get_utc_timezone()
        self.registry = EDataServer.SourceRegistry.new_sync(None)
        self._clients = {}

    def sources(self):
        out = []
        for s in self.registry.list_sources(self.EDataServer.SOURCE_EXTENSION_CALENDAR):
            if not s.get_enabled():
                continue
            ext = s.get_extension(self.EDataServer.SOURCE_EXTENSION_CALENDAR)
            out.append({
                'uid': s.get_uid(),
                'name': s.get_display_name(),
                'color': ext.get_color() or None,
                'backend': ext.get_backend_name() or '',
            })
        return out

    def client(self, uid):
        if uid not in self._clients:
            source = self.registry.ref_source(uid)
            if source is None:
                raise EdsError('not-found', 'calendar %s not found' % uid)
            self._clients[uid] = self.ECal.Client.connect_sync(
                source, self.ECal.ClientSourceType.EVENTS, 10, None)
        return self._clients[uid]


# ---------------------------------------------------------------- commands

def cmd_sources(env, args):
    out = []
    for s in env.sources():
        try:
            readonly = bool(env.client(s['uid']).is_readonly())
        except Exception:
            readonly = True
        out.append(dict(s, readonly=readonly))
    return out


def cmd_list(env, args):
    ICalGLib = env.ICalGLib
    start = int(parse_iso(args.from_).timestamp())
    end = int(parse_iso(args.to).timestamp())
    if end <= start:
        raise EdsError('bad-args', '--to must be after --from')
    sources = []
    events = []
    for s in env.sources():
        if args.source and s['uid'] not in args.source:
            continue
        try:
            client = env.client(s['uid'])
        except Exception:
            continue
        sources.append(dict(s, readonly=bool(client.is_readonly())))

        def on_instance(icomp, istart, iend, *rest, _uid=s['uid']):
            events.append(serialize(icomp, istart, iend, _uid, ICalGLib, env.default_zone))
            return True

        try:
            client.generate_instances_sync(start, end, None, on_instance)
        except Exception:
            continue
    return {'sources': sources, 'events': events}


def writable_client(env, uid):
    client = env.client(uid)
    if client.is_readonly():
        raise EdsError('read-only', 'calendar %s is read-only' % uid)
    return client


def cmd_create(env, payload):
    p = parse_input(payload)
    client = writable_client(env, p['source'])
    uid = str(uuid.uuid4())
    comp = env.ICalGLib.Component.new_from_string(
        build_vevent(p, uid, datetime.now(timezone.utc)))
    result = client.create_object_sync(comp, env.ECal.OperationFlags.NONE, None)
    new_uid = result[1] if isinstance(result, tuple) and len(result) > 1 and result[1] else uid
    return {'uid': new_uid}


def get_object(client, uid, rid=None):
    try:
        ok, comp = client.get_object_sync(uid, rid, None)
    except Exception:
        return None
    return comp if ok else None


def cmd_update(env, payload):
    ICalGLib = env.ICalGLib
    ECal = env.ECal
    p = parse_input(payload)
    uid = payload.get('uid')
    if not uid:
        raise EdsError('bad-args', 'uid is required')
    rid = payload.get('rid') or None
    mode = payload.get('mode') or 'all'
    client = writable_client(env, p['source'])
    master = get_object(client, uid)
    if master is None:
        raise EdsError('not-found', 'event %s not found' % uid)
    flags = ECal.OperationFlags.NONE
    if rid and mode == 'this':
        comp = get_object(client, uid, rid)
        if comp is None or comp.get_recurrenceid() is None or comp.get_recurrenceid().is_null_time():
            comp = ICalGLib.Component.new_from_string(master.as_ical_string())
            K = ICalGLib.PropertyKind
            for kind in (K.RRULE_PROPERTY, K.RDATE_PROPERTY, K.EXRULE_PROPERTY, K.EXDATE_PROPERTY):
                remove_props(comp, kind)
            comp.set_recurrenceid(ICalGLib.Time.new_from_string(rid))
        apply_fields(comp, p, ICalGLib)
        client.modify_object_sync(comp, ECal.ObjModType.THIS, flags, None)
        return {'uid': uid}
    if is_recurring(master, ICalGLib) and payload.get('origStart'):
        apply_fields(master, p, ICalGLib, set_times=False)
        shift_series(master, p, payload['origStart'], ICalGLib)
    else:
        apply_fields(master, p, ICalGLib)
    client.modify_object_sync(master, ECal.ObjModType.ALL, flags, None)
    return {'uid': uid}


def cmd_delete(env, payload):
    parse_input(payload, need_event=False)
    uid = payload.get('uid')
    if not uid:
        raise EdsError('bad-args', 'uid is required')
    rid = payload.get('rid') or None
    only_this = bool(rid) and payload.get('mode') == 'this'
    client = writable_client(env, payload['source'])
    mod = env.ECal.ObjModType.THIS if only_this else env.ECal.ObjModType.ALL
    client.remove_object_sync(uid, rid if only_this else None, mod,
                              env.ECal.OperationFlags.NONE, None)
    return {'uid': uid}


def cmd_move(env, payload):
    parse_input(payload, need_event=False)
    uid = payload.get('uid')
    target = payload.get('target')
    if not uid or not target:
        raise EdsError('bad-args', 'uid and target are required')
    if target == payload['source']:
        return {'uid': uid}
    src = writable_client(env, payload['source'])
    dst = writable_client(env, target)
    master = get_object(src, uid)
    if master is None:
        raise EdsError('not-found', 'event %s not found' % uid)
    flags = env.ECal.OperationFlags.NONE
    copy = env.ICalGLib.Component.new_from_string(master.as_ical_string())
    dst.create_object_sync(copy, flags, None)
    src.remove_object_sync(uid, None, env.ECal.ObjModType.ALL, flags, None)
    return {'uid': uid}


WRITE_COMMANDS = {
    'create': cmd_create,
    'update': cmd_update,
    'delete': cmd_delete,
    'move': cmd_move,
}


def build_parser():
    parser = argparse.ArgumentParser(prog='eds', add_help=False)
    sub = parser.add_subparsers(dest='cmd')
    sub.add_parser('sources', add_help=False)
    ls = sub.add_parser('list', add_help=False)
    ls.add_argument('--from', dest='from_', required=True)
    ls.add_argument('--to', required=True)
    ls.add_argument('--source', action='append')
    for name in WRITE_COMMANDS:
        sub.add_parser(name, add_help=False).add_argument('payload')
    return parser


class _ArgError(Exception):
    pass


def parse_args(argv):
    parser = build_parser()

    def fail(message):
        raise _ArgError(message)

    parser.error = fail
    for action in parser._subparsers._group_actions:
        for p in action.choices.values():
            p.error = fail
    try:
        args = parser.parse_args(argv)
    except _ArgError as err:
        raise EdsError('bad-args', str(err))
    if not args.cmd:
        raise EdsError('bad-args', 'missing command')
    return args


def run(argv, make_env=None):
    """Returns the result envelope (never raises)."""
    try:
        args = parse_args(argv)
        payload = None
        if args.cmd in WRITE_COMMANDS:
            try:
                payload = json.loads(args.payload)
            except ValueError:
                raise EdsError('bad-args', 'payload is not JSON')
            if args.cmd in ('create', 'update'):
                parse_input(payload)
            else:
                parse_input(payload, need_event=False)
        env = make_env() if make_env else GiEnv(*load_gi())
        if args.cmd == 'sources':
            data = cmd_sources(env, args)
        elif args.cmd == 'list':
            data = cmd_list(env, args)
        else:
            data = WRITE_COMMANDS[args.cmd](env, payload)
        return {'ok': True, 'data': data}
    except EdsError as err:
        return {'ok': False, 'error': err.code, 'message': err.message}
    except Exception as err:  # GLib.Error and friends
        return {'ok': False, 'error': 'eds', 'message': str(err)}


def main(argv=None):
    sys.stdout.write(json.dumps(run(sys.argv[1:] if argv is None else argv)))
    sys.stdout.write('\n')
    return 0


if __name__ == '__main__':
    sys.exit(main())
`
