import type { ScheduleItem, Session } from '@amf/contracts';

const escapeText = (value: string) =>
  value
    .replaceAll('\\', '\\\\')
    .replaceAll('\n', '\\n')
    .replaceAll(';', '\\;')
    .replaceAll(',', '\\,')
    .replaceAll('\r', '');
function fold(line: string): string {
  const encoder = new TextEncoder();
  let result = '',
    current = '',
    length = 0;
  for (const char of line) {
    const size = encoder.encode(char).length;
    if (length + size > 75) {
      result += current + '\r\n';
      current = ' ';
      length = 1;
    }
    current += char;
    length += size;
  }
  return result + current;
}
export function calendarText(session: Session, items: ScheduleItem[] = session.items): string {
  const stamp = new Date()
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}Z$/, 'Z');
  const day = session.date.replaceAll('-', '');
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Al Mahdi Foundation//AMF Connect//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:' + escapeText(session.title),
    'X-WR-TIMEZONE:Europe/London',
    'BEGIN:VTIMEZONE',
    'TZID:Europe/London',
    'BEGIN:DAYLIGHT',
    'DTSTART:19960331T010000',
    'TZOFFSETFROM:+0000',
    'TZOFFSETTO:+0100',
    'TZNAME:BST',
    'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU',
    'END:DAYLIGHT',
    'BEGIN:STANDARD',
    'DTSTART:19961027T020000',
    'TZOFFSETFROM:+0100',
    'TZOFFSETTO:+0000',
    'TZNAME:GMT',
    'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU',
    'END:STANDARD',
    'END:VTIMEZONE',
  ];
  for (const item of items)
    lines.push(
      'BEGIN:VEVENT',
      `UID:${escapeText(session.id)}-${escapeText(item.id)}@amf-connect`,
      `DTSTAMP:${stamp}`,
      `SEQUENCE:${session.version}`,
      `DTSTART;TZID=Europe/London:${day}T${item.start.replace(':', '')}00`,
      `DTEND;TZID=Europe/London:${day}T${item.end.replace(':', '')}00`,
      `SUMMARY:${escapeText(item.title)}`,
      `LOCATION:${escapeText(item.location)}`,
      `DESCRIPTION:${escapeText(`${session.title}\n${item.instructions}\nDownloaded from AMF Connect. Re-download after programme changes.`)}`,
      `STATUS:${session.status === 'cancelled' ? 'CANCELLED' : session.status === 'draft' ? 'TENTATIVE' : 'CONFIRMED'}`,
      'END:VEVENT',
    );
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}
export function downloadCalendar(session: Session, items?: ScheduleItem[]) {
  const url = URL.createObjectURL(
    new Blob([calendarText(session, items)], { type: 'text/calendar;charset=utf-8' }),
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = `AMF-Sunday-${session.date}.ics`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
