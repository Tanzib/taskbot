// Turns a WhatsApp message into { task, deadline } — or null if it's just chat.
//
// A message that tags someone (or uses #me) becomes a task when it has ANY of:
//   • a deadline:        "by 15 Dec", "deadline: Friday", "due tomorrow", "within 3 days", EOD, EOW
//   • "no deadline" / "deadline N/A"                         → deadline N/A
//   • #task or #me                                            → always a task
//   • a request:         please / pls / kindly / Banglish request words (diben, koren, pathan…)
//                        or it starts with an action word ("share…", "send…", "prepare…")
// It stays chat when it's thanks/praise/a statement ("@Reaz great work today", "@Reaz I will send it")
// or a plain question ("@Reaz did you send it?").
import * as chrono from 'chrono-node';

const DATE_WORDS = /\b(by|deadline|due|within|before|until|till|eod|eow|in \d+ (day|days|week|weeks))\b/i;
const NO_DEADLINE = /\b(?:no deadline|without (?:a )?deadline|deadline\s*[:\-–]?\s*n\/?a)(?![\w\/])/i;

// Polite request words (English + common Banglish)
const POLITE = /\b(please|pls|plz|pliz|kindly|need you to|make sure|diben|deben|dien|koren|korben|kore\s+din|kore\s+diben|pathan|pathaben|pathiye\s+din|janaben|dekhben|den|dao|daw|koro|pathao|lagbe)\b/i;
// Words people put before the actual request
const LEAD = /^(?:[\s,:;\-–!.]|bhai|vai|bhaiya|vaiya|bro|apu|apa|sir|madam|maam|ma'am|dear|team|all|guys|hi|hello|assalamu\s*alaikum|salam|please|pls|plz|kindly|can\s+you|could\s+you|would\s+you|will\s+you)+/i;
// Action words a request usually starts with
const ACTIONS = new Set(('share send prepare update design create make check call follow submit finalize finalise arrange collect review fix book confirm ' +
  'coordinate draft write upload post schedule order print get give do complete finish start set setup add remove change edit ' +
  'reply respond inform ask contact visit attend join handle resolve plan organise organize sort track monitor research find ' +
  'compile calculate analyse analyze present take bring deliver dispatch approve verify test brief negotiate pay process').split(' '));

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

/** The message without tags/#me/#task and without leading "bhai, please, can you…" */
function core(raw) {
  return String(raw).replace(/^#task\b/i, ' ').replace(/(^|\s)#me\b/ig, ' ').replace(/@\d{6,}/g, ' ').trim().replace(LEAD, '').trim();
}

/** Does this look like a request (not chat)? */
function isRequest(raw) {
  if (POLITE.test(raw)) return true;
  const first = (core(raw).toLowerCase().match(/^[a-z]+/) || [''])[0];
  return ACTIONS.has(first);
}

// Relative dates that clearly mean "when" even without "by" (e.g. "please send it tomorrow")
const RELATIVE_DATE = /\b(today|tonight|tomorrow|eod|eow|monday|tuesday|wednesday|thursday|friday|saturday|sunday|next week)\b/i;

function parseTask(body, mentionCount, ref = new Date()) {
  const raw = String(body || '').trim();
  if (!mentionCount) return null;
  const explicit = /^#task\b/i.test(raw) || /(^|\s)#me\b/i.test(raw);   // #task / #me = always a task
  if (NO_DEADLINE.test(raw)) return { task: cleanTask(raw.replace(NO_DEADLINE, ' ')), deadline: '' };

  const hasDeadlineWord = DATE_WORDS.test(raw);
  const request = isRequest(raw);

  // A plain question ("did you send it?") is chat; "can you share…?" or "please…?" is a request
  if (!explicit && /\?\s*$/.test(raw)) {
    const start = raw.replace(/@\d{6,}/g, ' ').trim().replace(/^(?:[\s,:;!.\-]|bhai|vai|bhaiya|vaiya|bro|apu|apa|sir|madam|dear)+/i, '');
    if (!POLITE.test(raw) && !/^(can|could|would|will)\s+you\b/i.test(start)) return null;
  }
  if (!explicit && !hasDeadlineWord && !request) return null;            // just chat

  const found = findDate(raw, ref);
  const useDate = found && (hasDeadlineWord || RELATIVE_DATE.test(found.text));
  if (!useDate) return { task: cleanTask(raw), deadline: '' };           // no deadline → N/A

  let t = found.normalised;
  const before = t.slice(0, found.index).replace(/\b(by|deadline|due|before|until|on|in)\s*[:\-–]?\s*$/i, '');
  t = before + ' ' + t.slice(found.index + found.text.length);
  return { task: cleanTask(t), deadline: found.date };
}

function cleanTask(t) {
  let s = core(String(t))
    .replace(/\b(deadline|due)\s*[:\-–]?\s*$/i, '')
    .replace(/\s+([,.!?])/g, '$1').replace(/\s{2,}/g, ' ')
    .replace(/^[\s,:;\-–&]+|[\s,:;\-–&?]+$/g, '')
    .replace(/[.,]+$/, '').trim();
  if (!s) s = '(no description)';
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export { parseTask, findDate, ymd };
