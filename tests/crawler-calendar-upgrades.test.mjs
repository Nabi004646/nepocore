import test from 'node:test';
import assert from 'node:assert/strict';
import {makeRobotsFile} from '../dist/crawler-rules.mjs';
import {projectPeriods, periodCalendarFile} from '../dist/period-planner.mjs';

test('crawler rules retain restrictions and scoped exceptions, with absolute sitemap URLs', () => {
  const values = {agent:'bingbot',paths:'/staging/\n/staging/',permits:'/staging/public/',sitemap:'https://example.org/map.xml\nhttps://example.org/map2.xml'};
  assert.equal(makeRobotsFile(values), 'User-agent: bingbot\nDisallow: /staging/\nAllow: /staging/public/\n\nSitemap: https://example.org/map.xml\nSitemap: https://example.org/map2.xml\n');
  assert.throws(() => makeRobotsFile({...values,paths:'/foo\nUser-agent: *'}));
  assert.throws(() => makeRobotsFile({...values,sitemap:'https://user:password@example.org/'}));
  assert.equal(makeRobotsFile({agent:'*',paths:'',permits:'',sitemap:''}), 'User-agent: *\nAllow: /\n');
});

test('calendar projection, date rollover and exclusive all-day calendar end agree', () => {
  const periods = projectPeriods({last:'2024-02-01',cycle:'28',count:'2',length:'3'});
  assert.deepEqual(periods[0], {cycle:1, estimated_start:'2024-02-29', estimated_end:'2024-03-02'});
  const file = periodCalendarFile(periods, new Date('2024-02-01T18:05:00Z'));
  assert.ok(file.includes('DTSTART;VALUE=DATE:20240229\r\nDTEND;VALUE=DATE:20240303'));
  assert.equal(file.split('BEGIN:VEVENT').length - 1, 2);
  assert.ok(file.includes('SUMMARY:Personal reminder\r\nCLASS:PRIVATE'));
  assert.throws(() => projectPeriods({last:'2024-02-01',cycle:28,count:2,length:0}));
});
