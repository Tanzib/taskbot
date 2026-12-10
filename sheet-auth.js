// Keeps the bot's WhatsApp login in your Google Drive (through the sheet's web app),
// so it survives restarts on cloud hosts that wipe their disk (e.g. Render).
//
// Data-saving: the whole login is downloaded once at start. After that, only the
// small pieces that changed are uploaded ("patches", usually a few KB), at most
// once every few minutes — instead of re-uploading the whole login.
import zlib from 'zlib';
import { initAuthCreds, BufferJSON, proto } from 'baileys';

const gz = obj => zlib.gzipSync(JSON.stringify(obj, BufferJSON.replacer)).toString('base64');

export async function useSheetAuthState(sheet, log, opts = {}) {
  let data = { creds: null, keys: {}, extra: {} };
  const r = await sheet({ action: 'authLoad' });
  let needFull = true;
  if (r.data) {
    try {
      const json = zlib.gunzipSync(Buffer.from(r.data, 'base64')).toString('utf8');
      data = JSON.parse(json, BufferJSON.reviver);
      needFull = false;
      log('🔑 WhatsApp login restored from Google Drive (' + Math.round(r.data.length / 1024) + ' KB)');
    } catch (e) { log('⚠️ Saved login unreadable, starting fresh:', e.message); }
  }
  if (!data.creds) data.creds = initAuthCreds();
  data.keys = data.keys || {};
  data.extra = data.extra || {};

  // What changed since the last upload
  let pend = { creds: false, extra: false, set: {}, del: {} };
  const hasPending = () => pend.creds || pend.extra || Object.keys(pend.set).length || Object.keys(pend.del).length;

  let timer = null, due = 0, chain = Promise.resolve(), saves = 0, bytes = 0;

  const doSave = async () => {
    if (!needFull && !hasPending()) return;
    const p = pend;
    pend = { creds: false, extra: false, set: {}, del: {} };
    try {
      let blob;
      const wasFull = needFull;
      if (needFull) {
        blob = gz(data);
        await sheet({ action: 'authSave', data: blob });
        needFull = false;
      } else {
        const patch = { set: {}, del: {} };
        if (p.creds) patch.creds = data.creds;
        if (p.extra) patch.extra = data.extra;
        for (const type in p.set) {
          patch.set[type] = {};
          for (const id in p.set[type]) if (data.keys[type] && data.keys[type][id] != null) patch.set[type][id] = data.keys[type][id];
        }
        for (const type in p.del) patch.del[type] = Object.keys(p.del[type]);
        blob = gz(patch);
        await sheet({ action: 'authPatch', data: blob });
      }
      saves++;
      bytes += blob.length;
      if (saves === 1 || saves % 50 === 0) log('💾 Login saved (' + (wasFull ? 'full' : 'changes only') + ', ' + Math.round(blob.length / 1024 * 10) / 10 + ' KB this time, ' + saves + ' saves)');
    } catch (e) {
      // put the changes back so nothing is lost, and try again later
      pend.creds = pend.creds || p.creds; pend.extra = pend.extra || p.extra;
      for (const t in p.set) for (const id in p.set[t]) ((pend.set[t] = pend.set[t] || {})[id] = true);
      for (const t in p.del) for (const id in p.del[t]) ((pend.del[t] = pend.del[t] || {})[id] = true);
      log('⚠️ Login save failed (will retry):', e.message);
      schedule(5 * 60 * 1000);
    }
  };

  // At most one upload per interval (opts.interval() lets the bot slow down in low-data mode)
  const interval = () => (opts.interval ? opts.interval() : 3 * 60 * 1000);
  const schedule = (ms = interval()) => {
    const at = Date.now() + ms;
    if (timer && due <= at) return;
    clearTimeout(timer);
    due = at;
    timer = setTimeout(() => { timer = null; chain = chain.then(doSave); }, ms);
  };

  const state = {
    creds: data.creds,
    keys: {
      get: async (type, ids) => {
        const bucket = data.keys[type] || {};
        const out = {};
        for (const id of ids) {
          let v = bucket[id];
          if (v && type === 'app-state-sync-key') v = proto.Message.AppStateSyncKeyData.fromObject(v);
          if (v !== undefined && v !== null) out[id] = v;
        }
        return out;
      },
      set: async (changes) => {
        for (const type in changes) {
          data.keys[type] = data.keys[type] || {};
          for (const id in changes[type]) {
            const v = changes[type][id];
            if (v) {
              data.keys[type][id] = v;
              (pend.set[type] = pend.set[type] || {})[id] = true;
              if (pend.del[type]) delete pend.del[type][id];
            } else {
              delete data.keys[type][id];
              (pend.del[type] = pend.del[type] || {})[id] = true;
              if (pend.set[type]) delete pend.set[type][id];
            }
          }
        }
        schedule();
      },
    },
  };

  return {
    state,
    saveCreds: async () => { data.creds = state.creds; pend.creds = true; schedule(state.creds.registered ? 30 * 1000 : 2000); },
    extra: data.extra,
    touchExtra: () => { pend.extra = true; schedule(); },
    stats: () => ({ saves, kb: Math.round(bytes / 1024) }),
    flush: async () => { clearTimeout(timer); timer = null; chain = chain.then(doSave); await chain.catch(() => {}); },
    reset: async () => {
      data = { creds: initAuthCreds(), keys: {}, extra: data.extra };
      needFull = true;
      await doSave().catch(() => {});
    },
  };
}
