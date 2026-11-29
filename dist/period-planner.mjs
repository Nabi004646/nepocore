import {form, linkDownload, number, result, text} from './ui.mjs';
import {dateOffset} from './advanced-core.mjs';
import {exportCSV, table, today} from './collections/shared.mjs';

export function projectPeriods({last, cycle, count, length}) {
  cycle = Number(cycle);
  count = Number(count);
  length = Number(length);
  if (!Number.isInteger(cycle) || cycle < 15 || cycle > 60 ||
      !Number.isInteger(count) || count < 1 || count > 12 ||
      !Number.isInteger(length) || length < 1 || length > Math.min(14, cycle)) {
    throw Error('Check the cycle length, number of future cycles and days per period.');
  }
  return Array.from({length:count}, (_,index) => {
    const start = dateOffset(last, cycle * (index + 1));
    return {cycle:index + 1, estimated_start:start, estimated_end:dateOffset(start, length - 1)};
  });
}

export function periodCalendarFile(periods, now = new Date()) {
  const compact = date => date.replaceAll('-', '');
  const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const lines = ['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Nepocore//Personal Calendar//EN','CALSCALE:GREGORIAN'];
  for (const {estimated_start, estimated_end} of periods) {
    const start = compact(estimated_start);
    const nextDay = compact(dateOffset(estimated_end, 1));
    lines.push('BEGIN:VEVENT', 'UID:personal-cycle-' + start + '@nepocore.com', 'DTSTAMP:' + stamp,
      'DTSTART;VALUE=DATE:' + start, 'DTEND;VALUE=DATE:' + nextDay,
      'SUMMARY:Personal reminder', 'CLASS:PRIVATE', 'TRANSP:TRANSPARENT', 'END:VEVENT');
  }
  return [...lines,'END:VCALENDAR',''].join('\r\n');
}

export function mountPeriodPlanner(mount, out) {
  const fields = [
    text('last','First day of last period',today(),'date'),
    number('cycle','Assumed cycle length (days)',28,15,60,1),
    number('length','Usual number of days per period',5,1,14,1),
    number('count','Future cycles to show',6,1,12,1),
  ];
  form(mount, fields, values => {
    const periods = projectPeriods(values);
    const calendar = periodCalendarFile(periods);
    result(out, {
      html:table(['Cycle','Estimated start','Estimated last day'], periods.map(p=>[p.cycle,p.estimated_start,p.estimated_end])),
      copy:periods.map(p=>'Cycle ' + p.cycle + ': ' + p.estimated_start + ' to ' + p.estimated_end).join('\n'),
      note:'Dates assume the cycle and period lengths you entered. Calendar events use the title “Personal reminder”. Choose a private calendar when importing. These estimates cannot confirm pregnancy or guide contraception.',
    });
    exportCSV(out, periods, 'nepocore-period-calendar.csv');
    const button = document.createElement('button');
    button.className = 'btn secondary small';
    button.textContent = 'Download calendar (.ics)';
    out.querySelector('.result-actions').append(button);
    linkDownload(button, new Blob([calendar], {type:'text/calendar;charset=utf-8'}), 'personal-reminders.ics');
  }, {label:'Project cycle dates'});
}
