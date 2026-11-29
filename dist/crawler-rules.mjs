import {area, form, linkDownload, outputText, select} from './ui.mjs';

const groups = [
  ['*', 'All crawlers'],
  ['Googlebot', 'Googlebot'],
  ['bingbot', 'Bingbot'],
  ['OAI-SearchBot', 'OpenAI search crawler'],
];

function lines(value) {
  return [...new Set(value.split(/\r?\n/).map(line => line.trim()).filter(Boolean))];
}

export function makeRobotsFile({agent, paths, permits, sitemap}) {
  if (!groups.some(([id]) => id === agent)) throw Error('Select a crawler from the list.');
  const rules = ['User-agent: ' + agent];
  for (const [directive, input] of [['Disallow', paths], ['Allow', permits]]) {
    for (const path of lines(input)) {
      if (!path.startsWith('/') || /[\s#\u0000-\u001f]/u.test(path)) {
        throw Error('Start each path with / and encode spaces or # characters in the URL.');
      }
      rules.push(directive + ': ' + path);
    }
  }
  if (rules.length === 1) rules.push('Allow: /');
  const sitemaps = lines(sitemap).map(line => {
    let url;
    try { url = new URL(line); } catch { throw Error('Enter one complete HTTP or HTTPS sitemap URL per line.'); }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.hash || /[\s\u0000-\u001f]/u.test(line)) {
      throw Error('Use complete HTTP or HTTPS sitemap URLs without credentials, fragments or spaces.');
    }
    return url.href;
  });
  if (sitemaps.length) rules.push('', ...[...new Set(sitemaps)].map(url => 'Sitemap: ' + url));
  return rules.join('\n') + '\n';
}

export function mountCrawlerRules(mount, out) {
  const fields = [
    select('agent', 'Apply these path rules to', groups, '*'),
    {...area('paths', 'Paths to disallow (one per line)', '/admin/\n/staging/'), required:false},
    {...area('permits', 'Allowed exceptions (one per line)', '', '/staging/public/'), required:false},
    {...area('sitemap', 'Sitemap URLs (one per line)', 'https://nepocore.com/sitemap.xml'), required:false},
  ];
  form(mount, fields, values => {
    const rules = makeRobotsFile(values);
    outputText(out, rules);
    const button = document.createElement('button');
    button.className = 'btn primary small';
    button.textContent = 'Download robots.txt';
    out.querySelector('.result-actions').append(button);
    linkDownload(button, new Blob([rules], {type:'text/plain;charset=utf-8'}), 'robots.txt');
  }, {label:'Generate crawler rules', note:'Choose a specific crawler to scope the path rules. Sitemap declarations apply across crawlers. Review the file before publishing it.'});
}
