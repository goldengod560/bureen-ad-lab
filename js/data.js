// Data layer. Talks to Supabase, or to an in-browser mock when ?mock=1 (for testing without an account).
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js?v=300';

const TABLES = ['products', 'ads', 'tests', 'checkpoints', 'events', 'decisions', 'learnings', 'meta_days', 'shop_days'];
const UPSERT_KEYS = { meta_days: 'ad_name,adset,campaign,day', shop_days: 'day' };
const BUCKET = 'ad-media';
// The ads table is called "creatives" in the database: ad blockers block web addresses like /ads?id=.
const T = (t) => (t === 'ads' ? 'creatives' : t);
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : 'id-' + Math.random().toString(36).slice(2) + Date.now());

function supabaseBackend() {
  const client = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: true, autoRefreshToken: true } });
  // Signed links are kept for 5 hours (also across refreshes) so the browser can reuse images it already downloaded.
  const urlCache = (() => { try { const o = JSON.parse(localStorage.getItem('adlab-urls') || '{}'), now = Date.now(); return new Map(Object.entries(o).filter(([, v]) => v && v.exp > now + 60000)); } catch (e) { return new Map(); } })();
  let urlSaveT = null; const saveUrls = () => { clearTimeout(urlSaveT); urlSaveT = setTimeout(() => { try { localStorage.setItem('adlab-urls', JSON.stringify(Object.fromEntries(urlCache))); } catch (e) { /* full: fine */ } }, 400); };
  const check = ({ data, error }) => { if (error) throw new Error(error.message || String(error)); return data; };
  // Network hiccups ("Failed to fetch", timeouts, 5xx) get retried a few times before giving up.
  const flaky = (e) => /fetch|network|timeout|timed out|load failed|50\d|52\d|ECONN|aborted/i.test(String((e && e.message) || e));
  const retry = async (fn, tries = 4) => { for (let i = 0; ; i++) { try { return await fn(); } catch (e) { if (i >= tries - 1 || !flaky(e)) throw e; await new Promise((r) => setTimeout(r, 500 * 2 ** i)); } } };
  // Ads Manager rows are the big table. Keep them between reloads; fetch again only after a file upload changes them.
  let metaCache = null, metaDirty = true, cleaned = false;
  return {
    configured: true,
    async session() { const { data } = await client.auth.getSession(); return data.session; },
    onAuth(fn) { client.auth.onAuthStateChange((_e, s) => fn(s)); },
    async signIn(email, password) { check(await client.auth.signInWithPassword({ email, password })); },
    async signOut() { await client.auth.signOut(); },
    async loadAll() {
      const out = {};
      // Supabase returns at most 1000 rows per request, so page through big tables.
      const OPTIONAL = ['meta_days', 'shop_days'];
      const missing = [];
      // Clear out empty Meta rows in the background, once per visit; loading doesn't wait for it.
      if (!cleaned) { cleaned = true; client.from('meta_days').delete().eq('spend', 0).eq('purchases', 0).or('impressions.is.null,impressions.eq.0').then(() => {}, () => {}); }
      await Promise.all(TABLES.map(async (t) => {
        if (t === 'meta_days' && !metaDirty && metaCache) { out[t] = metaCache; return; }
        if (t === 'meta_days') {
          // Count first, then fetch pages 6 at a time instead of one after another.
          const base = () => client.from('meta_days').select('*').or('spend.gt.0,purchases.gt.0,impressions.gt.0');
          const head = await retry(() => client.from('meta_days').select('id', { count: 'exact', head: true }).or('spend.gt.0,purchases.gt.0,impressions.gt.0'));
          if (head.error) { missing.push(t); out[t] = []; return; }
          const pages = Math.ceil((head.count || 0) / 1000), got = new Array(pages); let next = 0;
          const worker = async () => { while (next < pages) { const i = next++; got[i] = check(await retry(async () => { const r = await base().order('created_at', { ascending: true }).order('id', { ascending: true }).range(i * 1000, i * 1000 + 999); if (r.error) throw new Error(r.error.message); return r; })); } };
          await Promise.all(Array.from({ length: Math.min(6, pages) }, worker));
          const seen = new Set(); out[t] = got.flat().filter((r) => r && !seen.has(r.id) && seen.add(r.id));
          metaCache = out[t]; metaDirty = false; return;
        }
        const rows = [];
        for (let from = 0; ; from += 1000) {
          if (OPTIONAL.includes(t)) {
            // Tables added later: if the database setup hasn't been re-run yet, carry on without them.
            let q = client.from(T(t)).select('*');
            // Only rows where the ad actually ran. Empty rows (old imports) are skipped and cleaned up.
            if (t === 'meta_days') q = q.or('spend.gt.0,purchases.gt.0,impressions.gt.0');
            const r = await q.order('created_at', { ascending: true }).order(t === 'shop_days' ? 'day' : 'id', { ascending: true }).range(from, from + 999);
            if (r.error) { missing.push(t); break; }
            rows.push(...r.data); if (r.data.length < 1000) break; continue;
          }
          const page = check(await retry(() => client.from(T(t)).select('*').order('created_at', { ascending: true }).order(t === 'shop_days' ? 'day' : 'id', { ascending: true }).range(from, from + 999)));
          rows.push(...page); if (page.length < 1000) break;
        }
        out[t] = rows;
      }));
      out.missingTables = missing;
      // Store-wide economics live on your account (no extra table needed).
      try { const { data } = await client.auth.getUser(); out.store = (data.user && data.user.user_metadata && data.user.user_metadata.store_econ) || null; } catch (e) { out.store = null; }
      return out;
    },
    async insert(t, row) { return check(await client.from(T(t)).insert(row).select().single()); },
    async update(t, id, patch) { return check(await client.from(T(t)).update(patch).eq('id', id).select().single()); },
    async remove(t, id) { check(await client.from(T(t)).delete().eq('id', id)); },
    async upsert(t, rows, onProgress) {
      // 1000 rows per request, 3 requests at a time.
      const chunks = []; for (let i = 0; i < rows.length; i += 1000) chunks.push(rows.slice(i, i + 1000));
      let done = 0, next = 0;
      if (t === 'meta_days') metaDirty = true;
      const worker = async () => { while (next < chunks.length) { const c = chunks[next++]; await retry(async () => check(await client.from(T(t)).upsert(c, { onConflict: UPSERT_KEYS[t] }))); done += c.length; onProgress && onProgress(done, rows.length); } };
      await Promise.all([worker(), worker(), worker()]);
    },
    // Remove saved rows where the ad didn't run (older imports kept them). Keeps loading fast.
    async cleanMetaDays() { metaDirty = true; check(await client.from('meta_days').delete().eq('spend', 0).eq('purchases', 0).or('impressions.is.null,impressions.eq.0')); },
    async saveStore(store) { check(await client.auth.updateUser({ data: { store_econ: store } })); },
    async syncShopify(days) {
      const { data, error } = await client.functions.invoke('shopify-sync', { body: days ? { days } : {} });
      if (error) {
        let msg = error.message;
        try { const b = await error.context.json(); if (b && b.error) msg = b.error; } catch (e) { /* keep message */ }
        throw new Error(/not found|404/i.test(msg) ? 'The Shopify sync function is not set up in Supabase yet.' : msg);
      }
      if (data && data.error) throw new Error(data.error);
      return data;
    },
    async upload(path, file) {
      check(await client.storage.from(BUCKET).upload(path, file, { upsert: true, contentType: file.type || undefined }));
      urlCache.delete(path); saveUrls();
      return path;
    },
    async mediaUrl(path) {
      if (!path) return null;
      const hit = urlCache.get(path);
      if (hit && hit.exp > Date.now()) return hit.url;
      const data = check(await client.storage.from(BUCKET).createSignedUrl(path, 60 * 60 * 6));
      urlCache.set(path, { url: data.signedUrl, exp: Date.now() + 1000 * 60 * 60 * 5 }); saveUrls();
      return data.signedUrl;
    },
  };
}

function mockBackend() {
  const KEY = 'adlab-mock-db';
  let db; try { db = JSON.parse(localStorage.getItem(KEY)); } catch (e) { db = null; }
  if (!db) {
    db = Object.fromEntries(TABLES.map((t) => [t, []]));
    ['Crew Neck', 'V-Neck', 'Long Sleeve', 'Thermal', 'Tank Top'].forEach((name, i) => db.products.push({ id: uid(), name, subtitle: '6-Pack', kind: ['crew', 'vneck', 'long', 'thermal', 'tank'][i], sort: i + 1, rules: {}, economics: {}, archived: false, created_at: new Date().toISOString() }));
  }
  TABLES.forEach((t) => { if (!db[t]) db[t] = []; });
  const media = new Map();
  // Keep test-mode images in IndexedDB so they survive a refresh.
  const idb = () => new Promise((res, rej) => { const r = indexedDB.open('adlab-mock-media', 1); r.onupgradeneeded = () => r.result.createObjectStore('m'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const idbDo = async (mode, fn) => { const d = await idb(); return new Promise((res, rej) => { const tx = d.transaction('m', mode); const q = fn(tx.objectStore('m')); tx.oncomplete = () => res(q && q.result); tx.onerror = () => rej(tx.error); }); };
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(db)); } catch (e) { /* quota: fine for mock */ } };
  let signedIn = sessionStorage.getItem('adlab-mock-session') === '1';
  let listener = () => {};
  return {
    configured: true, mock: true,
    async session() { return signedIn ? { user: { email: 'you@example.com' } } : null; },
    onAuth(fn) { listener = fn; },
    async signIn() { signedIn = true; sessionStorage.setItem('adlab-mock-session', '1'); listener({ user: { email: 'you@example.com' } }); },
    async signOut() { signedIn = false; sessionStorage.removeItem('adlab-mock-session'); listener(null); },
    async loadAll() { return JSON.parse(JSON.stringify(db)); },
    async insert(t, row) { const r = { id: uid(), created_at: new Date().toISOString(), ...row }; db[t].push(r); save(); return { ...r }; },
    async update(t, id, patch) { const r = db[t].find((x) => x.id === id); Object.assign(r, patch); save(); return { ...r }; },
    async remove(t, id) { db[t] = db[t].filter((x) => x.id !== id); save(); },
    async upload(path, file) { media.set(path, URL.createObjectURL(file)); try { await idbDo('readwrite', (st) => st.put(file, path)); } catch (e) {} return path; },
    async mediaUrl(path) {
      if (media.has(path)) return media.get(path);
      try { const blob = await idbDo('readonly', (st) => st.get(path)); if (blob) { const u = URL.createObjectURL(blob); media.set(path, u); return u; } } catch (e) {}
      return null;
    },
    async upsert(t, rows) {
      const keys = UPSERT_KEYS[t].split(',');
      for (const r of rows) { const hit = db[t].find((x) => keys.every((k) => String(x[k] ?? '') === String(r[k] ?? ''))); if (hit) Object.assign(hit, r); else db[t].push({ id: uid(), created_at: new Date().toISOString(), ...r }); }
      save();
    },
    async syncShopify() { throw new Error('Shopify sync is not available in test mode.'); },
    async saveStore(store) { db.store = store; save(); },
    async cleanMetaDays() { db.meta_days = db.meta_days.filter((r) => +r.spend || +r.purchases || +r.impressions); save(); },
    async reset() { localStorage.removeItem(KEY); try { await idbDo('readwrite', (st) => st.clear()); } catch (e) {} },
  };
}

export function createBackend() {
  const mock = new URLSearchParams(location.search).has('mock');
  if (mock) return mockBackend();
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) return { configured: false };
  return supabaseBackend();
}
