// Turns a manager's WhatsApp message into { task, deadline }.
import * as chrono from 'chrono-node';
// A task message must contain one of these, so normal chat ("great work today") never becomes a task
const DATE_WORDS = /\b(by|deadline|due|within|before|until|till|eod|eow|in \d+ (day|days|week|weeks))\b/i;
function pad(n) { return String(n).padStart(2, '0'); }
function ymd(d) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
function normalise(text) {
  return text.replace(/\bwithin\b/gi, 'in').replace(/\btmrw?\b/gi, 'tomorrow').replace(/\beod\b/gi, 'today').replace(/\beow\b/gi, 'thursday').replace(/\btill\b/gi, 'until');
}
function findDate(text, ref = new Date()) {
  const t = normalise(text);
  const results = chrono.en.GB.parse(t, ref, { forwardDate: true });
  if (!results.length) return null;
  const r = results[results.length - 1];
  return { date: ymd(r.start.date()), text: r.text, index: r.index, normalised: t };
}
// "no deadline" / "deadline: N/A" / "deadline NA" → a task without a deadline (shown as N/A)
const NO_DEADLINE = /\b(?:no deadline|without (?:a )?deadline|deadline\s*[:\-–]?\s*n\/?a)(?![\w\/])/i;

function parseTask(body, mentionCount, ref = new Date()) {
  const raw = String(body || '').trim();
  const explicit = /^#task\b/i.test(raw) || /(^|\s)#me\b/i.test(raw);   // #task / #me = always a task (deadline N/A if none given)
  if (!mentionCount) return null;
  if (NO_DEADLINE.test(raw)) return { task: cleanTask(raw.replace(NO_DEADLINE, ' ')), deadline: '' };
  if (!explicit && !DATE_WORDS.test(raw)) return null;
  if (!explicit && /\?\s*$/.test(raw)) return null;
  const found = findDate(raw, ref);
  if (!found) return explicit ? { task: cleanTask(raw), deadline: '' } : null;   // #task with no date → deadline N/A
  let t = found.normalised;
  const before = t.slice(0, found.index).replace(/\b(by|deadline|due|before|until|on|in)\s*[:\-–]?\s*$/i, '');
  t = before + ' ' + t.slice(found.index + found.text.length);
  return { task: cleanTask(t), deadline: found.date };
}
function cleanTask(t) {
  let s = String(t).replace(/^#task\b/i, '').replace(/(^|\s)#me\b/ig, ' ').replace(/@\d{6,}/g, '').replace(/\b(deadline|due)\s*[:\-–]?\s*$/i, '')
    .replace(/\s+([,.!?])/g, '$1').replace(/\s{2,}/g, ' ').replace(/^[\s,:;\-–&]+|[\s,:;\-–&]+$/g, '').replace(/^(please|pls|plz)\s+/i, '').replace(/[.,]+$/, '').trim();
  if (!s) s = '(no description)';
  return s.charAt(0).toUpperCase() + s.slice(1);
}
export { parseTask, findDate, ymd };
