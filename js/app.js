import { h, render } from 'preact';
import { useState, useEffect, useMemo, useRef } from 'preact/hooks';
import htm from 'htm';
import { createBackend } from './data.js?v=316';
import * as R from './rules.js?v=316';
import { importHistory } from './importer.js?v=316';
import { readMetaFile, rowsForAd, sumRows, normName, readTable, namesOf, looseName } from './metafile.js?v=316';

const html = htm.bind(h);
const be = createBackend();
const be_ = be; // same backend, for code where "be" means break-even

// ---------- small helpers ----------
const byCreated = (a, b) => String(a.created_at).localeCompare(String(b.created_at));
const displayName = (ad) => ad.base_name + (ad.launched_on ? ' | ' + R.shortDate(ad.launched_on) : '');
const toneOf = (result) => (R.RESULTS[result] || {}).tone || 'muted';
const extOf = (file) => (file.name.split('.').pop() || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '');
let toastTimer;
// Look: 'classic' (default) or 'stocks'. Same pages and data; Stocks changes names, colours and some layouts.
const STOCKS_READY = true; // More → Look switches between Classic and Stocks
let LOOK = (() => { try { return STOCKS_READY ? (localStorage.getItem('adlab-look') || 'classic') : 'classic'; } catch (e) { return 'classic'; } })();
const NAMES = { stocks: { today: 'Overview', board: 'Portfolio', plan: 'Plan', archive: 'History', goal: 'Goals', stats: 'Stats', angles: 'Angles', rules: 'Rules', learn: 'Journal', more: 'More' } };
// The tab icon and bar colour follow the look. The home-screen icon is always the Stocks one.
function applyLook(l) { try { document.documentElement.dataset.look = l; const f = document.getElementById('favicon'); if (f) f.href = l === 'stocks' ? 'icons/ba-192.png' : 'icons/icon-192.png'; const t = document.querySelector('meta[name=theme-color]'); if (t) t.content = l === 'stocks' ? '#000000' : '#060A12'; } catch (e) {} }
applyLook(LOOK);
const navName = (k, l) => (NAMES[LOOK] && NAMES[LOOK][k]) || l;
const posterTried = new Set();

function Toast({ msg }) { return msg ? html`<div class="toast" role="status">${msg}</div>` : null; }

// Product growth & seasonal transition: each product's share of ad spend, Meta ROAS and buys over the last 28 days in your
// files, against the 28 days before. Winter products (Long Sleeve, Thermal) vs year-round, so the spring change is visible.
function ProductGrowth({ data }) {
  const [rng, setRng] = useState(() => { try { return localStorage.getItem('adlab-pg-rng') || '28'; } catch (e) { return '28'; } });
  const pick = (v) => { setRng(v); try { localStorage.setItem('adlab-pg-rng', v); } catch (e) {} };
  const last = lastMetaDay(data); if (!last) return null;
  // The dates: last 7 or 28 days in your files, this month so far, or last month, each against the same length just before
  // (last month against the month before it).
  let a, b = last;
  if (rng === 'mtd') a = last.slice(0, 8) + '01';
  else if (rng === 'lm') { b = R.addDays(last.slice(0, 8) + '01', -1); a = b.slice(0, 8) + '01'; }
  else a = R.addDays(last, -(+rng - 1));
  const pb = R.addDays(a, -1), pa = rng === 'lm' ? pb.slice(0, 8) + '01' : R.addDays(pb, -R.daysBetween(a, b));
  const byProd = (from, to) => { const m = new Map(); for (const r of data.meta_days) { if (r.day < from || r.day > to) continue; const ad = adForName(data, r.ad_name); if (!ad || ad.stage === 'seasonal') continue; const o = m.get(ad.product_id) || { spend: 0, revenue: 0, purchases: 0 }; o.spend += +r.spend || 0; o.revenue += +r.revenue || 0; o.purchases += +r.purchases || 0; m.set(ad.product_id, o); } return m; };
  const cur = byProd(a, b), prev = byProd(pa, pb), tot = [...cur.values()].reduce((t, o) => t + o.spend, 0), ptot = [...prev.values()].reduce((t, o) => t + o.spend, 0);
  const empty = !tot;
  const rows = data.products.filter((p) => !p.archived).map((p) => { const c = cur.get(p.id), q = prev.get(p.id), be = R.econOf(p).opBE;
    return { p, be, winter: WINTER_KINDS.includes(p.kind), share: c ? c.spend / tot : 0, pshare: q && ptot ? q.spend / ptot : 0, roas: c && c.spend ? c.revenue / c.spend : null, proas: q && q.spend ? q.revenue / q.spend : null, buys: c ? c.purchases : 0, spend: c ? c.spend : 0 }; })
    .sort((x, y) => y.spend - x.spend || x.p.name.localeCompare(y.p.name));
  const w = rows.filter((r) => r.winter).reduce((t, r) => t + r.share, 0), pw = rows.filter((r) => r.winter).reduce((t, r) => t + r.pshare, 0);
  const pts = (x, y) => { const d = Math.round((x - y) * 100); return d === 0 ? html`<span class="tiny muted">same</span>` : html`<span class="tiny muted">${d > 0 ? '▲' : '▼'} ${Math.abs(d)} pts</span>`; };
  return html`<section class="panel pgrow"><div class="row"><h2 style="margin:0">Product growth & seasonal transition</h2><span class="spacer"></span><div class="objseg">${[['7', '7 days'], ['28', '28 days'], ['mtd', 'This month'], ['lm', 'Last month']].map(([k, l]) => html`<button class=${rng === k ? 'on o-todo' : ''} onClick=${() => pick(k)}>${l}</button>`)}</div></div>
    <div class="tiny muted">${mdLabel(a)}–${mdLabel(b)} vs ${mdLabel(pa)}–${mdLabel(pb)} · from your Ads Manager files</div>
    ${empty ? html`<div class="empty">No ad spend in your files for these dates.</div>` : html`
    <div class="tscroll"><table class="t"><thead><tr><th>Product</th><th>Share of spend</th><th>ROAS</th><th>Buys</th></tr></thead><tbody>
      ${rows.map((r) => html`<tr class=${r.spend ? '' : 'dim'}><td><i class=${'tdot k-' + r.p.kind}></i>${r.p.name}${r.winter ? html` <span class="tiny muted">winter</span>` : ''}</td>
        <td>${r.spend ? html`<div class="pgbar"><i style=${`width:${Math.max(2, r.share * 100).toFixed(0)}%`}></i></div><span class="mono">${Math.round(r.share * 100)}%</span> ${ptot ? pts(r.share, r.pshare) : ''}` : html`<span class="muted small">not running</span>`}</td>
        <td class="mono">${r.roas == null ? '—' : html`<span class=${r.be ? (r.roas >= r.be ? 'pos' : 'neg') : ''}>${R.xroas(r.roas)}</span>${r.proas != null ? html` <span class="tiny muted">${r.roas >= r.proas ? '▲' : '▼'}</span>` : ''}`}</td>
        <td class="mono">${r.spend ? r.buys : '—'}</td></tr>`)}
    </tbody></table></div>
    <div class="pgsplit"><div class="pgw" style=${`width:${(w * 100).toFixed(0)}%`}></div></div>
    <div class="row small"><span><b>Winter ${Math.round(w * 100)}%</b> ${ptot ? pts(w, pw) : ''}</span><span class="spacer"></span><span><b>Year-round ${Math.round((1 - w) * 100)}%</b></span></div>
    <div class="tiny muted">Share of spend: each product's part of all ad spend in these dates (▲▼ = change in points vs the dates before). Transition check: winter under half of ad spend ${w < 0.5 ? '✓' : `(now ${Math.round(w * 100)}%)`}. ROAS is Meta-reported, green above that product's break-even. Sale ads are left out. For watching the mix, not a budget rule.</div>`}
  </section>`;
}
// A small JPEG copy of an image for thumbnails, so lists don't download full-size originals.
async function imagePoster(src) {
  const url = typeof src === 'string' ? src : URL.createObjectURL(src);
  try {
    const im = new Image(); if (typeof src === 'string') im.crossOrigin = 'anonymous';
    await new Promise((res, rej) => { im.onload = res; im.onerror = () => rej(new Error('Could not read the image')); im.src = url; setTimeout(() => rej(new Error('Timed out')), 20000); });
    const w = Math.min(640, im.naturalWidth || 640), h = Math.round(w * (im.naturalHeight || 1) / (im.naturalWidth || 1));
    const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(im, 0, 0, w, h);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.8));
    if (!blob) throw new Error('No thumbnail');
    return blob;
  } finally { if (typeof src !== 'string') URL.revokeObjectURL(url); }
}
const thumbOf = (file) => (/^video/.test(file.type || '') ? videoPoster(file) : /^image\/(png|jpe?g|webp|gif|avif)/.test(file.type || '') ? imagePoster(file) : Promise.reject(new Error('no thumb')));
// A still frame from a video, used as its thumbnail (videos otherwise show as black squares).
async function videoPoster(src) {
  const url = typeof src === 'string' ? src : URL.createObjectURL(src);
  const v = document.createElement('video'); v.muted = true; v.playsInline = true; v.preload = 'auto';
  if (typeof src === 'string') v.crossOrigin = 'anonymous';
  v.src = url;
  try {
    await new Promise((res, rej) => { v.onloadeddata = res; v.onerror = () => rej(new Error('Could not read the video')); setTimeout(() => rej(new Error('Timed out')), 20000); });
    await new Promise((res) => { v.onseeked = res; v.currentTime = Math.min(1, (v.duration || 3) / 3); setTimeout(res, 6000); });
    const w = 480, h = Math.round(w * (v.videoHeight || 480) / (v.videoWidth || 480));
    const c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d').drawImage(v, 0, 0, w, h);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.82));
    if (!blob) throw new Error('No frame');
    return blob;
  } finally { if (typeof src !== 'string') URL.revokeObjectURL(url); }
}
const safeName = (s) => String(s || 'ad').replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 120);
async function downloadMedia(path, name) {
  const url = await be.mediaUrl(path); if (!url) throw new Error('File not found');
  const blob = await (await fetch(url)).blob();
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = safeName(name) + '.' + (path.split('.').pop() || 'bin');
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

function Media({ path, type, cls, onOpen, big, poster }) {
  const [url, setUrl] = useState(null);
  const isVid = /^video\//.test(type || '');
  const usePoster = !big && !!poster;
  const src = usePoster ? poster : path;
  useEffect(() => { let on = true; if (src) be.mediaUrl(src).then((u) => on && setUrl(u)).catch(() => {}); else setUrl(null); return () => { on = false; }; }, [src]);
  if (usePoster) return html`<span class=${'thumb ' + (cls || '')}>${url ? html`<img src=${url} alt="" loading="lazy" decoding="async" />` : html`<span>…</span>`}${isVid && html`<span class="play"><svg width="8" height="8" viewBox="0 0 10 10"><path d="M2 1l7 4-7 4z" fill="#fff"/></svg></span>`}</span>`;
  const inner = !path ? html`<span>No image</span>` : !url ? html`<span>…</span>`
    : isVid ? html`<video src=${url + '#t=0.1'} muted playsinline preload="metadata" controls=${!!big}></video>${!big && html`<span class="play"><svg width="8" height="8" viewBox="0 0 10 10"><path d="M2 1l7 4-7 4z" fill="#fff"/></svg></span>`}`
    : html`<img src=${url} alt="" loading="lazy" />`;
  if (big) return html`<button type="button" class="bigmedia" onClick=${() => url && onOpen && onOpen(url, isVid)} aria-label="Enlarge">${inner}</button>`;
  return html`<span class=${'thumb ' + (cls || '')}>${inner}</span>`;
}

function Lightbox({ item, onClose }) {
  if (!item) return null;
  return html`<div class="lightbox" onClick=${onClose}>${item.video ? html`<video src=${item.url} controls autoplay playsinline onClick=${(e) => e.stopPropagation()}></video>` : html`<img src=${item.url} alt="" />`}</div>`;
}

function Modal({ title, sub, wide, onClose, children }) {
  useEffect(() => { const k = (e) => e.key === 'Escape' && onClose(); window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, []);
  return html`<div class="scrim" onClick=${(e) => e.target === e.currentTarget && onClose()}>
    <div class=${'modal' + (wide ? ' wide' : '')} role="dialog" aria-modal="true">
      <div class="mhead"><div class="stack" style="gap:2px"><h1>${title}</h1>${sub && html`<span class="muted small">${sub}</span>`}</div>
        <button class="btn ghost sm x" onClick=${onClose} aria-label="Close">Close</button></div>
      ${children}
    </div></div>`;
}

function Field({ label, full, children }) { return html`<label class=${'f' + (full ? ' full' : '')}><span>${label}</span>${children}</label>`; }

// ---------- app ----------
function App() {
  const [session, setSession] = useState(undefined);
  const [data, setData] = useState(null);
  const [pid, setPid] = useState(() => { try { return localStorage.getItem('adlab-pid'); } catch (e) { return null; } });
  // Remember the page, so a refresh stays where you were.
  const [view, setViewRaw] = useState(() => { const v = lsGet('adlab-view', 'board'); return ['today', 'board', 'plan', 'archive', 'goal', 'records', 'stats', 'angles', 'rules', 'learn', 'more'].includes(v) ? v : 'board'; });
  const setView = (v) => { setViewRaw(v); lsSet('adlab-view', v); try { window.scrollTo(0, 0); } catch (e) {} };
  const phoneW = useNarrow(700);
  const [look, setLookRaw] = useState(LOOK);
  const setLook = (v) => { LOOK = v; setLookRaw(v); lsSet('adlab-look', v); };
  useEffect(() => { applyLook(look); }, [look]);
  const [stage, setStageRaw] = useState(() => lsGet('adlab-stage', 'next'));
  const setStage = (k) => { setStageRaw(k); lsSet('adlab-stage', k); };
  const [modal, setModal] = useState(null);
  const [lightbox, setLightbox] = useState(null);
  const [toast, setToast] = useState('');
  const [busy, setBusy] = useState(false);

  const say = (m) => { setToast(m); clearTimeout(toastTimer); toastTimer = setTimeout(() => setToast(''), 2800); };
  const [loadErr, setLoadErr] = useState(null);
  const reload = async () => { try { const d = keepBudgets(await be.loadAll()); d.ads = d.ads.map(R.normalizeAd); R.setStoreEcon(d.store); await closeOrphanTests(d); setData(d); setLoadErr(null); } catch (e) { setLoadErr(e.message); say('Could not load: ' + e.message); } };

  useEffect(() => {
    if (!be.configured) { setSession(null); return; }
    be.session().then(setSession);
    be.onAuth((s) => setSession(s));
  }, []);
  useEffect(() => { if (session) reload(); }, [session]);
  // Pull Shopify orders on its own when the last sync is over 2 hours old.
  useEffect(() => {
    if (!data || be.mock) return;
    const last = data.shop_days.reduce((m, r) => (String(r.synced_at) > m ? String(r.synced_at) : m), '');
    let skip = false; try { skip = localStorage.getItem('adlab-shop-off') === '1' && !last; } catch (e) {}
    if (skip || (last && Date.now() - new Date(last).getTime() < 2 * 3600e3)) return;
    be.syncShopify().then(reload).catch(() => { try { if (!last) localStorage.setItem('adlab-shop-off', '1'); } catch (e) {} });
  }, [data && data.shop_days.length, session]);
  useEffect(() => {
    // Any failed save shows a message instead of failing silently.
    const h = (e) => { const m = (e.reason && (e.reason.message || e.reason)) || 'unknown error'; say('Could not save: ' + m); reload(); };
    window.addEventListener('unhandledrejection', h);
    return () => window.removeEventListener('unhandledrejection', h);
  }, []);
  useEffect(() => { try { if (pid) localStorage.setItem('adlab-pid', pid); } catch (e) {} }, [pid]);
  // Make thumbnails for videos that don't have one yet, quietly in the background.
  useEffect(() => {
    if (!data) return;
    const todo = data.ads.filter((a) => a.media_path && /^(video|image\/(png|jpe?g|webp|gif|avif))/.test(a.media_type || '') && !(a.tags && a.tags.poster) && !posterTried.has(a.id));
    if (!todo.length) return;
    let stop = false;
    (async () => {
      let made = 0;
      for (const ad of todo.slice(0, 40)) {
        if (stop) break; posterTried.add(ad.id);
        try {
          const url = await be.mediaUrl(ad.media_path); const blob = /^video/.test(ad.media_type) ? await videoPoster(url) : await imagePoster(url);
          const poster = await be.upload(ad.media_path.replace(/\.[^.]+$/, '') + '.poster.jpg', new File([blob], 'poster.jpg', { type: 'image/jpeg' }));
          await be.update('ads', ad.id, { tags: { ...(ad.tags || {}), poster } }); made++;
        } catch (e) { /* some browsers can't read some videos; skip */ }
      }
      if (made && !stop) reload();
    })();
    return () => { stop = true; };
  }, [data && data.ads.length]);

  if (!be.configured) return html`<div class="login"><div class="panel"><div class="brand"><i></i>BUREEN<b>AD LAB</b></div>
    <p>The app isn't connected to its database yet. Add the Supabase URL and anon key to <code>js/config.js</code>.</p>
    <p class="muted small">To try it without a database, open this page with <code>?mock=1</code> at the end of the address.</p></div></div>`;
  if (session === undefined) return html`<div class="login muted">Loading…</div>`;
  if (!session) return html`<${Login} />`;
  if (loadErr && !data) return html`<div class="login"><div class="panel"><div class="brand"><i></i>BUREEN<b>AD LAB</b></div>
    <div class="status bad">Couldn't load your ads: ${loadErr}</div>
    <p class="small muted">${/creatives|ads|relation|schema cache/i.test(loadErr) ? 'Your database needs the latest setup file. In Supabase, open SQL Editor, paste schema.sql from the repo and press Run, then refresh this page.' : 'Refresh the page. If it keeps happening, send Claude a screenshot of this message.'}</p>
    <div class="row"><button class="btn primary" onClick=${() => location.reload()}>Refresh</button><button class="btn ghost" onClick=${() => be.signOut()}>Sign out</button></div></div></div>`;
  if (!data) return html`<div class="login muted">Loading your ads…</div>`;

  const products = data.products.filter((p) => !p.archived).sort((a, b) => a.sort - b.sort);
  const product = products.find((p) => p.id === pid) || products[0];
  LOOK = look;
  const ctx = { data, product, products, reload, say, setModal, setLightbox, busy, setBusy, setView, look, setLook };
  const isPhoneNow = phoneW;
  const saleTabOn = pid === 'sale' && look === 'stocks' && !!saleTabSale(data);

  const activeStage1 = { length: testingCount(data) };
  const rules0 = R.rulesOf(product);
  const phone = look === 'stocks' && isPhoneNow;
  const NAV = [['today', 'Overview'], ['board', 'Board'], ['plan', 'Plan'], ['archive', 'Archive'], ['goal', 'Goal'], ['stats', 'Stats'], ['angles', 'Angles'], ['rules', 'Rules'], ['learn', 'Learnings'], ['more', 'More']];

  return html`
    <header class="top">
      <div class="brand">${look === 'stocks' ? html`<img class="skmark" src="icons/ba-192.png" alt="" width="28" height="28" />Bureen` : html`<i></i>BUREEN<b>AD LAB</b>`}</div>
      ${look === 'stocks' && html`<${TopSearch} data=${data} setModal=${setModal} />`}
      <nav class="nav" aria-label="Sections">${NAV.filter(([k]) => !(look === 'stocks' && k === 'angles')).map(([k, l]) => html`<button class=${view === k ? 'on' : ''} onClick=${() => setView(k)}>${navName(k, l)}</button>`)}</nav>
      <div class="right">
        ${be.mock && html`<span class="chip t-mid">Test mode</span>`}
        <span class="slots" title="Stage 1 tests live across all products"><span class="lbl">TEST SLOTS</span>
          ${Array.from({ length: Math.max(rules0.slots, activeStage1.length) }, (_, i) => html`<i class=${i < activeStage1.length ? 'on' : ''}></i>`)}
          <span class=${'mono' + (activeStage1.length > rules0.slots ? ' over' : '')} title=${activeStage1.length > rules0.slots ? `${activeStage1.length - rules0.slots} over your ${rules0.slots} slots` : ''}>${activeStage1.length}/${rules0.slots}</span></span>
      </div>
    </header>
    ${look === 'stocks' && !phone && html`<${Ticker} data=${data} />`}
    ${look === 'stocks' && html`<${TrophyWatcher} data=${data} setView=${setView} />`}
    <${RecordWatcher} data=${data} setView=${setView} />
    <${TierWatcher} data=${data} setView=${setView} />
    <main class="wrap">
      ${data.missingTables && data.missingTables.length > 0 && html`<div class="banner"><b>One setup step left.</b> Stats needs two new database tables. In Supabase, open SQL Editor, paste <code>schema.sql</code> from the repo and press Run.</div>`}
      ${R.isWeekendLock() && html`<div class="banner"><b>Weekend lock.</b> Your rule: no new ads, reactivations or budget changes Friday night through Sunday.</div>`}
      ${['board', 'archive', 'angles', 'rules', 'learn'].includes(view) && !(phone && view === 'board') && html`<${ProductTabs} ...${ctx} setPid=${setPid} onSale=${view === 'board' && look === 'stocks'} saleTab=${saleTabOn} />`}
      ${view === 'board' && (phone ? html`<${PhoneAds} ...${ctx} />` : saleTabOn ? html`<${SalePage} ...${ctx} sale=${saleTabSale(data)} />` : html`<${Board} key=${product.id} ...${ctx} stage=${stage} setStage=${setStage} />`)}
      ${view === 'archive' && html`<${Archive} key=${product.id} ...${ctx} />`}
      ${view === 'today' && !phone && html`<${TodoCheckins} data=${data} reload=${reload} say=${say} compact=${true} />`}
      ${view === 'today' && !phone && look === 'stocks' && saleOn(data) && html`<${SaleAds} data=${data} sale=${saleOn(data)} setModal=${setModal} canHide=${true} />`}
      ${view === 'today' && !phone && html`<${PlanStrip} data=${data} setView=${setView} />`}
      ${view === 'today' && !phone && html`<${CloseCalls} data=${data} setView=${setView} />`}
      ${view === 'today' && html`<${Today} ...${ctx} setPid=${setPid} />`}
      ${view === 'plan' && html`<${PlanPage} ...${ctx} />`}
      ${view === 'stats' && html`<${Stats} ...${ctx} />`}
      ${view === 'angles' && html`<${Angles} key=${product.id} ...${ctx} />`}
      ${view === 'rules' && html`<${Rules} key=${product.id} ...${ctx} />`}
      ${view === 'learn' && html`<${Learn} ...${ctx} />`}
      ${view === 'goal' && html`<${Goal} ...${ctx} setPid=${setPid} />`}
      ${view === 'records' && html`<${RecordsPage} data=${data} setModal=${setModal} />`}
      ${view === 'more' && (phone ? html`<${PhoneMore} ...${ctx} />` : html`<${More} ...${ctx} />`)}
    </main>
    ${phone && ['today', 'board', 'goal'].includes(view) && html`<${PhoneFab} data=${data} setModal=${setModal} setView=${setView} />`}
    ${phone ? html`<nav class="bnav phnav" aria-label="Main">${[['today', 'Home', PH_ICON.home], ['board', 'Ads', PH_ICON.ads], ['goal', 'Goals', PH_ICON.goals], ['plan', 'Plan', PH_ICON.plan], ['more', 'More', PH_ICON.more]].map(([k, l, ic]) => html`<button class=${(k === 'goal' ? ['goal', 'records'].includes(view) : k === 'more' ? ['more', 'stats', 'archive', 'learn', 'rules', 'angles'].includes(view) : view === k) ? 'on' : ''} onClick=${() => setView(k)}><span>${ic}</span>${l}</button>`)}</nav>`
    : html`<nav class="bnav" aria-label="Main">${[['today', 'Overview'], ['board', 'Board'], ['archive', 'Archive'], ['goal', 'Goal'], ['stats', 'Stats'], ['more', 'More']].map(([k, l]) => html`<button class=${view === k || (k === 'more' && (view === 'learn' || view === 'rules' || view === 'angles' || view === 'plan')) ? 'on' : ''} onClick=${() => setView(k)}>${navName(k, l)}</button>`)}</nav>`}
    ${modal && html`<${modal.type} ...${ctx} ...${modal.props} close=${() => setModal(null)} />`}
    <${Lightbox} item=${lightbox} onClose=${() => setLightbox(null)} />
    <${Toast} msg=${toast} />`;
}

function Login() {
  const [email, setEmail] = useState(''); const [pw, setPw] = useState(''); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const go = async (e) => { e.preventDefault(); setBusy(true); setErr(''); try { await be.signIn(email.trim(), pw); } catch (x) { const m = String((x && x.message) || x); setErr(/invalid login/i.test(m) ? 'Wrong email or password, or this user does not exist yet in Supabase (Authentication → Users).' : /not confirmed/i.test(m) ? 'This user is not confirmed yet. In Supabase, open Authentication → Users and confirm it.' : 'Sign-in failed: ' + m); } setBusy(false); };
  return html`<div class="login"><form class="panel" onSubmit=${go}>
    <div class="brand"><i></i>BUREEN<b>AD LAB</b></div>
    <${Field} label="Email"><input type="email" autocomplete="username" value=${email} onInput=${(e) => setEmail(e.target.value)} required /><//>
    <${Field} label="Password"><input type="password" autocomplete="current-password" value=${pw} onInput=${(e) => setPw(e.target.value)} required=${!be.mock} /><//>
    ${err && html`<div class="status bad">${err}</div>`}
    <button class="btn primary" disabled=${busy}>${busy ? 'Signing in…' : 'Sign in'}</button>
    ${be.mock && html`<span class="muted small">Test mode: any email works. Nothing is saved to your real database.</span>`}
  </form></div>`;
}

function ProductTabs({ data, products, product, setPid, setModal, saleTab, onSale }) {
  const sl = onSale ? saleTabSale(data) : null, slLast = sl && R.today() > saleLastDay(sl);
  const sTab = sl && html`<button role="tab" aria-selected=${!!saleTab} class=${'ptab saletab' + (saleTab ? ' on' : '') + (slLast ? ' over' : '')} onClick=${() => setPid('sale')}><span class="salechip">SALE</span>${sl.name || 'Sale'}${slLast ? html`<span class="n">ended</span>` : ''}</button>`;
  return html`<div class="ptabs" role="tablist" aria-label="Products">
    ${!slLast && sTab}
    ${(LOOK === 'stocks' ? runningOrder(data, products) : products).map((p) => { const n = data.ads.filter((a) => a.product_id === p.id && a.stage !== 'retired' && a.stage !== 'seasonal').length;
      if (LOOK === 'stocks') { const mp = mainPlan(data, p), r = mp && mp.cur.spend ? mp.cur.roas : null;
        return html`<button role="tab" aria-selected=${!saleTab && p.id === product.id} class=${'ptab' + (!saleTab && p.id === product.id ? ' on' : '')} onClick=${() => setPid(p.id)}><i class=${'tdot k-' + p.kind}></i>${p.name}${r != null && html`<span class="n">${r.toFixed(2)}x</span>`}</button>`; }
      return html`<button role="tab" aria-selected=${p.id === product.id} class=${'ptab' + (p.id === product.id ? ' on' : '')} onClick=${() => setPid(p.id)}>${p.name}<span class="n">${n}</span></button>`; })}
    ${slLast && sTab}
    <button class="ptab" style="border-style:dashed" onClick=${() => setModal({ type: ProductForm, props: {} })}>+ Add product</button>
  </div>`;
}

// ---------- board ----------
const PIPELINE = ['next', 'testing', 'bench', 'main'];
const FOLDERS = ['ideas', 'retest', 'exhausted', 'mid', 'failed', 'seasonal', 'retired'];
const lsGet = (k, d) => { try { return localStorage.getItem(k) || d; } catch (e) { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} };
const shortMoney = (n) => (n == null ? '—' : n >= 1000 ? '$' + (n / 1000).toFixed(1) + 'k' : '$' + Math.round(n));

// File rows grouped by ad name, built once per data load.
const fileIndex = new WeakMap();
const adByName = new WeakMap();
function adForName(data, name) {
  let m = adByName.get(data);
  if (!m) { m = new Map(); for (const a of data.ads) for (const k of namesOf(a)) if (!m.has(k)) m.set(k, a); adByName.set(data, m); }
  return m.get(normName(name)) || null;
}
function fileTotals(ad, data) {
  let idx = fileIndex.get(data);
  if (!idx) { idx = new Map(); for (const r of data.meta_days || []) { const k = normName(r.ad_name); if (!idx.has(k)) idx.set(k, []); idx.get(k).push(r); } fileIndex.set(data, idx); }
  const rows = namesOf(ad).flatMap((k) => idx.get(k) || []);
  return rows.length ? sumRows(rows) : null;
}
// One set of numbers per ad: your Ads Manager files when they cover at least as much spend as the
// imported history and typed check-ins; otherwise the history.
function quickStats(ad, data) {
  const n = adNumbers(ad, data), f = fileTotals(ad, data);
  if (f && f.spend && f.spend >= n.spend - 1) return { spend: f.spend, buys: f.purchases, roas: f.roas, cpa: f.cpa, src: 'files' };
  if (!n.spend) return null;
  return { spend: n.spend, buys: n.buys, roas: n.rev / n.spend, cpa: n.buys ? n.spend / n.buys : null, src: 'history' };
}

// Running totals for a live test from the Ads Manager files, from the day it went live.
// The test's own days: from launch to day 7. Days after day 7 aren't part of the test result.
function testEnd(t, data) { const p = data.products.find((x) => x.id === t.product_id); return R.addDays(t.start_date, (t.planned_days || R.rulesOf(p).plannedDays || 7) - 1); }
function liveFor(t, ad, data) {
  if (!ad || !t || !t.start_date || t.status !== 'active') return null;
  const from = (t.conditions || {}).spendFrom || t.start_date;
  // Through yesterday only (today isn't finished), and never past day 7.
  const y = [R.addDays(R.today(), -1), testEnd(t, data)].sort()[0], rows = rowsForAd(ad, data.meta_days || []).filter((r) => r.day >= from && r.day <= y);
  if (!rows.length) return null;
  const s = sumRows(rows), through = rows.reduce((a, r) => (r.day > a ? r.day : a), '');
  return { m: R.metrics({ spend: s.spend, purchases: s.purchases, revenue: s.revenue, impressions: s.impressions || null, link_clicks: s.link_clicks || null, adds_to_cart: s.adds_to_cart || null, hook_plays: s.hook_plays || null, frequency: s.frequency }), day: R.daysBetween(t.start_date, through) + 1, through };
}

// ---------- Day-7 result vs. full run ----------
const mOf = (t) => R.metrics({ spend: t.spend, purchases: t.purchases, revenue: t.revenue, impressions: t.impressions || null, link_clicks: t.link_clicks || null, adds_to_cart: t.adds_to_cart || null, hook_plays: t.hook_plays || null, frequency: t.frequency });
// From your Ads Manager files: the standard window (partial launch day + days 1–7) and the full run
// (everything reported until the day you turned it off, same ad set). offOn overrides the saved off date.
function runsFor(test, ad, data, offOn) {
  if (!test || !ad || !test.start_date || test.stage !== 1) return null;
  const c = test.conditions || {}, p = data.products.find((x) => x.id === test.product_id), rules = R.rulesOf(p);
  const from = c.spendFrom || test.start_date, planned = test.planned_days || rules.plannedDays;
  const end = R.addDays(test.start_date, planned - 1), off = offOn || c.stoppedOn || null;
  let rows = rowsForAd(ad, data.meta_days || []).filter((r) => r.day >= from && (!off || r.day <= off));
  // Stick to the test's own ad set: the one with the most spend inside the window.
  const sets = new Map(); rows.filter((r) => r.day <= end).forEach((r) => { const k = r.campaign + '|' + r.adset; sets.set(k, (sets.get(k) || 0) + (+r.spend || 0)); });
  const key = [...sets.entries()].sort((a, b) => b[1] - a[1]).map((x) => x[0])[0];
  if (key) rows = rows.filter((r) => r.campaign + '|' + r.adset === key);
  if (!rows.length) return null;
  const win = rows.filter((r) => r.day <= end), after = rows.filter((r) => r.day > end);
  const spent = rows.filter((r) => +r.spend > 0).map((r) => r.day).sort();
  const lastN = (rules.collapseDays || 3);
  const last3 = sumRows(win.filter((r) => r.day > R.addDays(end, -lastN))).purchases;
  const d7 = win.length ? mOf(sumRows(win)) : null;
  const cls = d7 ? R.classify(d7, rules, R.today() > end ? { last3_purchases: last3 } : null) : null;
  return { from, end, off, d7, rule: cls && cls.result, evidence: cls && cls.evidence, full: mOf(sumRows(rows)), after: after.length ? mOf(sumRows(after)) : null,
    lastDay: spent[spent.length - 1] || null, windowDone: R.today() > end, rules };
}
function trendAfter(r) {
  if (!r || !r.after || !r.after.spend || !r.d7 || r.d7.roas == null || r.full.roas == null) return null;
  const ch = r.full.roas / r.d7.roas - 1;
  return ch >= 0.05 ? 'Improved after day 7' : ch <= -0.05 ? 'Slipped after day 7' : 'Held steady after day 7';
}
const isPassRes = (x) => x === 'pass' || x === 'strong_pass';
// Passed on day 7, but the full run fell under the fail line.
const slipped = (test, r) => r && isPassRes(test.result) && r.full.roas != null && r.after && r.after.spend > 0 && r.full.roas < r.rules.failRoas;
// Newer files (late Meta sales) or a rule change since you finalized changed what the rules say about the test.
// Only worth a look while the result is fresh: not once the ad is in Main (judge it on how it runs there),
// and not more than 14 days after the test ended (Meta stops adding sales after 7 days).
function lateChange(test, r, ad) {
  const c = test.conditions || {};
  if (!r || !c.d7 || !c.d7.rule || !r.rule || test.status === 'active') return null;
  if (ad && ad.stage === 'main') return null;
  if (test.start_date && R.addDays(test.start_date, (test.planned_days || 7) - 1 + 14) < R.today()) return null;
  if (r.rule === c.d7.rule || c.lateAck === r.rule) return null;
  return { was: c.d7.rule, now: r.rule };
}
// Tests closed only because they were a double-click copy or replaced by a new launch: not real tests.
const isDupTest = (t) => t.status === 'stopped' && !t.result && /^(Duplicate of another live test|Replaced by a new launch)/.test(t.result_reason || '');
function lastStage1(ad, data) { return data.tests.filter((t) => t.ad_id === ad.id && t.stage === 1 && t.status !== 'active' && !isDupTest(t)).sort((a, b) => String(b.start_date).localeCompare(String(a.start_date)))[0] || null; }

// One stat line and at most one tag per card.
function cardInfo(ad, ctx) {
  const { data } = ctx;
  const product = data.products.find((p) => p.id === ad.product_id) || ctx.product;
  const tags = ad.tags || {};
  const q = quickStats(ad, data);
  const stats = q ? `${R.xroas(q.roas)} · ${R.money(q.cpa)} CPA · ${shortMoney(q.spend)}` : null;
  if (ad.stage === 'testing') {
    const t = data.tests.filter((x) => x.ad_id === ad.id && x.status === 'active')[0];
    if (!t) return { line: 'Open it to add the start date', chip: 'Needs start date', tone: 'mid', glow: 'live' };
    const st = R.testStatus(t, data.checkpoints.filter((c) => c.test_id === t.id), R.rulesOf(product), R.econOf(product).aov, liveFor(t, ad, data));
    const dl = st.day < 1 ? 'Partial day · Day 1 tomorrow' : `Day ${Math.min(st.day, st.planned)}/${st.planned}`;
    const line = st.m ? `${dl} · ${R.xroas(st.m.roas)} · ${st.m.purchases} buys` : st.day < 1 ? dl : `Day ${Math.min(st.day, st.planned)} of ${st.planned}`;
    const rr = st.day > st.planned ? runsFor(t, ad, data) : null;
    const line2 = rr && rr.after && rr.after.spend ? `Full run so far ${R.xroas(rr.full.roas)} · ${rr.full.purchases} buys` : null;
    if (st.early) return { line, line2, chip: 'Pause?', tone: 'fail', glow: 'live' };
    if (st.final) return { line, line2, chip: 'Finalize', tone: 'live', glow: 'live' };
    if (st.due.length) return { line, line2, chip: 'Results due', tone: 'mid', glow: 'live' };
    if (st.onTrack) return { line, line2, chip: 'On track', tone: 'pass', glow: 'live' };
    return { line, line2, chip: null, glow: 'live' };
  }
  // Finished tests: show the Day-7 result and the full run.
  if (['bench', 'mid', 'retest', 'failed'].includes(ad.stage)) {
    const lt = lastStage1(ad, data), rr = lt && runsFor(lt, ad, data);
    if (rr && rr.d7) {
      const base = ad.stage === 'bench' ? { tone: 'pass', glow: 'pass', chip: ad.result === 'strong_pass' ? 'Strong' : null } : { chip: null };
      const lc = lateChange(lt, rr, ad), sl = slipped(lt, rr);
      return { ...base, line: `Day 7 ${R.xroas(rr.d7.roas)} · ${rr.d7.purchases} buys`, line2: rr.after && rr.after.spend ? `Full run ${R.xroas(rr.full.roas)} · ${rr.full.purchases} buys` : null,
        ...(lc ? { chip: 'Check result', tone: 'mid' } : sl ? { chip: 'Slipped', tone: 'fail' } : {}) };
    }
  }
  if (ad.stage === 'main') {
    const trial = data.tests.some((x) => x.ad_id === ad.id && x.stage === 2 && x.status === 'active');
    const h = mainHealth(ad, data, product);
    const chip = trial ? ['On trial', 'live'] : tags.fatiguing ? ['Fatiguing', 'mid'] : h && h.money === 'below' ? ['Below break-even', 'fail'] : h && h.creative === 'fatigue' ? ['Possible fatigue', 'mid'] : null;
    // Two lines: the last 7 days (what the tag is about) and all time.
    const mf = mainFrom(ad, data), lastD = lastMetaDay(data), fresh = mf && (!lastD || mf > lastD);
    if (fresh) return { line: `In Main since ${mdLabel(mf)}`, line2: 'First Main numbers come with the next Ads Manager file.', chip: trial ? 'On trial' : null, tone: 'live', glow: 'pass' };
    const sinceTxt = mf && lastD && R.daysBetween(mf, lastD) < 6 ? `Since ${mdLabel(mf)}` : 'Last 7 days';
    const wk = h && h.cur.spend > 0 ? `${sinceTxt} ${R.xroas(h.cur.roas)} · ${h.cur.purchases} buys · ${shortMoney(h.cur.spend)}` : h ? `${sinceTxt}: no spend` : null;
    const tm = mf ? sumRows(rowsForAd(ad, data.meta_days).filter((r) => r.day >= mf)) : null;
    const at = tm ? (tm.spend ? `In Main since ${mdLabel(mf)}: ${R.xroas(tm.roas)} · ${shortMoney(tm.spend)}` : null) : q ? `All time ${R.xroas(q.roas)} · ${shortMoney(q.spend)}` : null;
    return { line: wk || stats || 'In Main', line2: wk ? at : null, chip: chip && chip[0], tone: chip && chip[1], glow: tags.fatiguing ? 'mid' : 'pass' };
  }
  if (ad.stage === 'next') {
    const q = data.ads.filter((a) => a.stage === 'next' && a.product_id === ad.product_id).sort((a, b) => R.queueOf(a) - R.queueOf(b));
    return { line: stats || ad.angle || 'Ready to launch', chip: '#' + (q.findIndex((a) => a.id === ad.id) + 1), tone: 'live', glow: 'live' };
  }
  if (ad.stage === 'ideas') return { line: ad.angle || 'Idea', chip: tags.review ? `Check ${tags.review.score}` : null, tone: tags.review ? (tags.review.score >= 80 ? 'pass' : tags.review.score >= 60 ? 'mid' : 'fail') : 'muted' };
  if (ad.stage === 'retest') return { line: stats || ad.angle || '', chip: null };
  if (ad.stage === 'bench') return { line: stats || 'Passed', chip: ad.result === 'strong_pass' ? 'Strong' : null, tone: 'pass', glow: 'pass' };
  if (ad.stage === 'seasonal') return { line: tags.off ? `Turned off ${mdLabel(tags.off)}${tags.offReason ? ` (${tags.offReason})` : ''}${stats ? ' · ' + stats : ''}` : stats || '', chip: tags.off ? 'OFF' : tags.season || null, tone: tags.off ? 'muted' : 'ins' };
  return { line: stats || '', chip: null };
}

// One signal per ad (shown in the Stocks look). Suggestions only: nothing is sent to Meta.
const SIG = { buy: ['OUTPERFORM', 'Beating break-even by a lot. Keep it running and make new versions of it.'], hold: ['HOLD', 'Running fine. Nothing to do.'],
  sell: ['SELL', 'Losing money. Turn it off in Meta, or swap in a Bench ad.'], dec: ['DECIDE TODAY', 'Its test or trial ends. Keep it or cut it.'], wait: ['WAIT', 'Test still running. No decision until its last day.'] };
// Main stints: every time an ad went into Main and (if it left) the day it came out.
function mainStints(ad) {
  const t = ad.tags || {};
  if (Array.isArray(t.mainStints) && t.mainStints.length) return t.mainStints;
  return t.mainSince ? [{ from: t.mainSince, to: ad.stage === 'main' ? null : t.offOn || null }] : [];
}
function enterMain(tags, date) {
  const st = mainStints({ tags, stage: 'x' }).map((x) => ({ ...x, to: x.to || date }));
  return { ...tags, mainSince: date, mainStints: [...st.filter((x) => x.from !== date), { from: date, to: null }] };
}
function leaveMain(tags, date, since) {
  const st = mainStints({ tags, stage: 'main' });
  if (!st.length) return since ? { ...tags, mainStints: [{ from: since, to: date }] } : tags;
  return { ...tags, mainStints: st.map((x, i) => (i === st.length - 1 && !x.to ? { ...x, to: date } : x)) };
}
// Testing and Main periods for the ad detail: test start → the day it ended or was stopped, then every Main run.
// Main runs come from the dates saved when you moved it (newer ads) and, for older ads, from your Ads Manager files:
// days it spent outside a test campaign, split into a new run whenever it went 4+ days without spend.
function adTimeline(ad, data) {
  const out = [], tg = ad.tags || {}, last = lastMetaDay(data);
  const tests = data.tests.filter((x) => x.ad_id === ad.id && x.stage === 1 && x.start_date && !isDupTest(x)).sort((a, b) => a.start_date.localeCompare(b.start_date));
  const tPer = tests.map((t) => { const c = t.conditions || {}, stop = c.stoppedOn || null, end = stop || (t.status === 'active' && R.today() <= testEnd(t, data) ? null : testEnd(t, data));
    return { label: 'Testing', tone: 'live', from: t.start_date, to: end, days: R.daysBetween(t.start_date, end || R.today()) + 1, note: stop ? 'stopped early' : t.result ? (R.RESULTS[t.result] || {}).label || t.result : t.status === 'active' ? (end ? 'finished · needs a result' : 'running') : '' }; });
  const rows = rowsForAd(ad, data.meta_days).filter((r) => (r.spend || 0) > 0);
  const inTest = (d) => tPer.some((x) => d >= x.from && d <= (x.to || R.today()));
  const campOf = (a, b) => [...new Set(rows.filter((x) => x.day >= a && x.day <= b).map((x) => x.campaign).filter(Boolean))];
  const cTxt = (a, b) => { const c = campOf(a, b); return c.length ? ` · ${c.length === 1 ? 'campaign' : 'campaigns'} ${c.slice(0, 2).map((x) => '"' + x + '"').join(', ')}` : ''; };
  const runsOf = (days) => { const u = [...new Set(days)].sort(), res = []; for (const d of u) { const r = res[res.length - 1]; if (r && R.daysBetween(r.to, d) <= 4) r.to = d; else res.push({ from: d, to: d }); } return res; };
  // Testing from the files when the app has no test for it (older ads): days in a test campaign.
  // A test lasts about a week, so a run in a test campaign much longer than that was really it running for sales: shown as Main.
  const longRuns = [];
  // Before 2026 (Era 1) there was no test system: every ad just ran, so those runs count as Main whatever the campaign was called.
  const oldRuns = [];
  if (!tPer.length) for (const r of runsOf(rows.filter((x) => /test/i.test(x.campaign || '')).map((x) => x.day))) { const dd = R.daysBetween(r.from, r.to) + 1; if (R.eraOf(r.from) === 'era1') { oldRuns.push(r); continue; } if (dd > 12) { const e7 = R.addDays(r.from, 6); tPer.push({ label: 'Testing', tone: 'live', from: r.from, to: e7, days: 7, note: 'first week · from your files' + cTxt(r.from, e7) }); longRuns.push({ from: R.addDays(r.from, 7), to: r.to }); } else tPer.push({ label: 'Testing', tone: 'live', from: r.from, to: r.to, days: dd, note: 'from your files' + cTxt(r.from, r.to) }); }
  out.push(...tPer);
  const isSale = ad.stage === 'seasonal', lbl = isSale ? 'Sale' : 'Main';
  const saved = mainStints(ad).length ? mainStints(ad) : ad.stage === 'main' && mainSinceOf(ad, data) ? [{ from: mainSinceOf(ad, data), to: null }] : [];
  const firstSaved = saved.length ? saved[0].from : null;
  // Older Main runs from the files (before the first saved date, outside any test).
  // After the first week it was left on in the test campaign: its own line, not counted as Main.
  for (const r of longRuns) { const live = (ad.stage === 'main' || ad.stage === 'testing') && last && R.daysBetween(r.to, last) <= 2; out.push({ label: 'Kept on', tone: 'mid', from: r.from, to: live ? null : r.to, days: R.daysBetween(r.from, live ? R.today() : r.to) + 1, note: 'left running in the test campaign' + (live ? '' : ', then off') }); }
  const inOld = (d) => oldRuns.some((r) => d >= r.from && d <= r.to);
  const fileRuns = runsOf(rows.filter((x) => (!/test/i.test(x.campaign || '') || inOld(x.day)) && !inTest(x.day) && (!firstSaved || x.day < firstSaved)).map((x) => x.day));
  fileRuns.forEach((r, i) => { const live = !saved.length && i === fileRuns.length - 1 && (ad.stage === 'main' || ad.stage === 'seasonal') && !tg.off && last && R.daysBetween(r.to, last) <= 2;
    out.push({ label: lbl, tone: 'pass', from: r.from, to: live ? null : r.to, days: R.daysBetween(r.from, live ? R.today() : r.to) + 1, note: (live ? 'running' : 'turned off') + ' · from your files' + cTxt(r.from, r.to), src: 'file' }); });
  for (const m of saved) out.push({ label: lbl, tone: 'pass', from: m.from, to: m.to, days: R.daysBetween(m.from, m.to || R.today()) + 1, note: m.to ? 'turned off' : 'running', editable: !m.to });
  (tg.pastRuns || []).forEach((m, i) => out.push({ label: m.kind || 'Main', tone: m.kind === 'Testing' ? 'live' : m.kind === 'Off' ? 'muted' : 'pass', from: m.from, to: m.to || null, past: true, idx: i, approx: !!m.approx, days: m.to ? R.daysBetween(m.from, m.to) + 1 : null, note: m.approx ? 'rough dates, added by you' : 'added by you' }));
  const off = tg.offOn || tg.off; const lastEnd = out.reduce((m, x) => (x.to && (!m || x.to > m) ? x.to : m), null);
  if (off && !out.some((x) => x.to === off) && !out.some((x) => !x.to) && (!lastEnd || off >= lastEnd) && ['exhausted', 'seasonal', 'retired'].includes(ad.stage)) out.push({ label: 'Off', tone: 'muted', from: off, to: off, days: 1, note: tg.offReason || '' });
  return out.sort((a, b) => a.from.localeCompare(b.from));
}
function AdTimeline({ ad, data, reload, say }) {
  const tags = ad.tags || {}, tl = adTimeline(ad, data);
  const [add, setAdd] = useState(false); const [f, setF] = useState({ kind: 'Main', from: '', to: '', approx: false });
  const save = async (runs, msg) => { await be.update('ads', ad.id, { tags: { ...tags, pastRuns: runs } }); await reload(); say(msg); };
  const addRun = async () => { if (!f.from) { say('Pick at least a start date.'); return; } if (f.to && f.to < f.from) { say('The end is before the start.'); return; } await save([...(tags.pastRuns || []), { kind: f.kind, from: f.from, to: f.kind === 'Off' ? f.from : f.to || null, approx: f.approx }], 'Added to the timeline'); setAdd(false); setF({ kind: 'Main', from: '', to: '', approx: false }); };
  const fixFrom = async (v) => { if (!v) return; const st = mainStints(ad).length ? mainStints(ad) : [{ from: v, to: null }]; await be.update('ads', ad.id, { tags: { ...tags, mainSince: v, mainStints: st.map((x, i) => (i === st.length - 1 ? { ...x, from: v } : x)) } }); await reload(); say('Main start set to ' + mdLabel(v)); };
  const mo = (d) => MON_LONG[+d.slice(5, 7) - 1].slice(0, 3) + ' ' + d.slice(0, 4);
  // The year shows whenever it isn't this year, and on both ends when a run crosses New Year.
  const cy = R.today().slice(0, 4), yr = (d) => d.slice(0, 4), wy = (d) => mdLabel(d) + (yr(d) !== cy ? ', ' + yr(d) : '');
  const range = (a, b) => (!b ? wy(a) : yr(a) === yr(b) ? `${mdLabel(a)} → ${mdLabel(b)}${yr(a) !== cy ? ', ' + yr(a) : ''}` : `${mdLabel(a)}, ${yr(a)} → ${mdLabel(b)}, ${yr(b)}`);
  const when = (x) => (x.label === 'Off' ? (x.approx ? 'around ' + mo(x.from) : wy(x.from)) : x.approx ? `around ${mo(x.from)}${x.to ? ' → ' + mo(x.to) : ''}` : x.to ? range(x.from, x.to) : wy(x.from) + (x.past ? '' : ' → now'));
  // Total days it ran: every run added up, counting a day once even if it ran in two campaigns that day.
  const ranDays = new Set(); tl.filter((x) => x.label !== 'Off' && (x.to || !x.past)).forEach((x) => { for (let d = x.from, end = x.to || R.today(), k = 0; d <= end && k < 2000; d = R.addDays(d, 1), k++) ranDays.add(d); });
  const nMain = tl.filter((x) => x.label === 'Main' || x.label === 'Sale').length;
    return html`<section class="panel"><div class="row"><b>Timeline</b><span class="spacer"></span>${!add && html`<button class="link small" onClick=${() => setAdd(true)}>+ Add an earlier run</button>`}</div>
    ${ranDays.size > 0 && html`<div class="small">Ran <b>${ranDays.size} day${ranDays.size === 1 ? '' : 's'}</b> in total${nMain ? ` · in Main ${nMain === 1 ? 'once' : nMain + ' times'}` : ''} · first ${wy(tl[0].from)}${tl.some((x) => x.approx) ? ' · rough dates included' : ''}</div>`}
    ${tl.length ? html`<div class="adtl">${tl.map((x) => html`<div><span class=${'chip t-' + x.tone}>${x.label}</span><b>${when(x)}</b><span class="tiny muted">${x.label === 'Off' ? 'turned off' : x.days ? `${x.approx ? 'about ' : ''}${x.days} day${x.days === 1 ? '' : 's'}` : ''}${x.note ? (x.label === 'Off' || x.days ? ' · ' : '') + x.note : ''}${x.editable ? html` · <label class="link tiny" style="position:relative;cursor:pointer">change date<input type="date" value=${x.from} max=${R.today()} onChange=${(e) => fixFrom(e.target.value)} style="position:absolute;inset:0;opacity:0;cursor:pointer" /></label>` : ''}${x.past ? html` · <button class="link tiny" onClick=${() => save((tags.pastRuns || []).filter((_, j) => j !== x.idx), 'Removed')}>remove</button>` : ''}</span></div>`)}</div>` : html`<div class="small muted">No runs yet.</div>`}
    ${add && html`<div class="adtladd"><div class="row" style="gap:8px;flex-wrap:wrap;align-items:flex-end">
        <label class="f"><span>What</span><select class="inp" value=${f.kind} onChange=${(e) => setF({ ...f, kind: e.target.value })}><option>Main</option><option>Testing</option><option>Off</option></select></label>
        <label class="f"><span>${f.kind === 'Off' ? 'Turned off' : 'From'}</span><input class="inp" type="date" max=${R.today()} value=${f.from} onInput=${(e) => setF({ ...f, from: e.target.value })} /></label>
        ${f.kind !== 'Off' && html`<label class="f"><span>To (blank if unsure)</span><input class="inp" type="date" max=${R.today()} value=${f.to} onInput=${(e) => setF({ ...f, to: e.target.value })} /></label>`}</div>
      <label class="chk small"><input type="checkbox" checked=${f.approx} onChange=${(e) => setF({ ...f, approx: e.target.checked })} /> I don't remember the exact days (shows as "around Jan 2026")</label>
      <div class="row" style="gap:8px"><button class="btn sm primary" onClick=${addRun}>Add</button><button class="btn sm ghost" onClick=${() => setAdd(false)}>Cancel</button></div>
      <div class="tiny muted">For runs from before your Ads Manager files. It's only a note on the timeline: it doesn't change any numbers.</div></div>`}
  </section>`;
}
// Rows from the day it went into Main (the current stint), so Main numbers never include its test.
const localDay = (ts) => { const d = new Date(ts); return isNaN(d) ? null : d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
// When it last went into Main: saved date, or (older moves) the move you logged.
function mainSinceOf(ad, data) {
  if (ad.stage !== 'main') return null;
  const t = ad.tags || {}; if (t.mainSince) return t.mainSince;
  const d = (data && data.decisions || []).filter((x) => x.ad_id === ad.id && /Main/.test(x.choice || '') && /^(Moved to (In )?Main|Put in Main|Straight to Main)/.test(x.choice || '')).map((x) => x.day || localDay(x.created_at)).filter(Boolean).sort().pop();
  return d || null;
}
const mainFrom = (ad, data) => mainSinceOf(ad, data);
// How many days an ad has been in Main (from when you moved it there).
function mainDay(ad, data) {
  if (ad.stage !== 'main') return null;
  const t2 = data.tests.filter((t) => t.ad_id === ad.id && t.stage === 2).sort((a, b) => String(b.start_date).localeCompare(String(a.start_date)))[0];
  // Fallback: the first day it ran outside a test campaign in your Ads Manager files.
  const firstMain = () => rowsForAd(ad, data.meta_days).filter((r) => !/test/i.test(r.campaign || '')).reduce((m, r) => (!m || r.day < m ? r.day : m), null);
  const since = mainSinceOf(ad, data) || (t2 && t2.start_date) || firstMain() || ad.launched_on;
  return since ? { since, day: Math.max(1, R.daysBetween(since, R.today()) + 1) } : null;
}
// The early check during a test: from your early-stop day on, did it hit the stop rule? (status only, you decide)
function earlyCheck(ad, data) {
  const t = data.tests.find((x) => x.ad_id === ad.id && x.status === 'active' && x.stage === 1); if (!t || ad.stage !== 'testing') return null;
  const p = data.products.find((x) => x.id === ad.product_id); const rules = R.rulesOf(p);
  const st = R.testStatus(t, data.checkpoints.filter((c) => c.test_id === t.id), rules, R.econOf(p).aov, liveFor(t, ad, data));
  const day = R.testDay(t), planned = t.planned_days || rules.plannedDays, ed = rules.earlyDay + 1; // check day = the morning after that many full days
  const state = st.final ? 'done' : st.early ? 'flag' : st.kept ? 'kept' : day >= ed ? 'passed' : 'pending';
  return { t, st, day, planned, ed, state, rules };
}
function adSignal(ad, data) {
  const p = data.products.find((x) => x.id === ad.product_id); if (!p) return null;
  const rules = R.rulesOf(p), t = data.tests.find((x) => x.ad_id === ad.id && x.status === 'active');
  if (ad.stage === 'testing' && t) {
    const st = R.testStatus(t, data.checkpoints.filter((c) => c.test_id === t.id), rules, R.econOf(p).aov, liveFor(t, ad, data));
    if (st.early) return { k: 'sell', why: 'Hit your early-stop rule.' };
    if (st.final) return { k: 'dec', why: 'The test is done. Record the result.' };
    // You decide on the day after the last test day, once that day's numbers are in (day 8 of a 7-day test).
    return { k: 'wait', date: R.addDays(t.start_date, t.planned_days || rules.plannedDays) };
  }
  if (ad.stage === 'main') {
    if (t && t.stage === 2) { const end = R.addDays(t.start_date, rules.stage2Min); return end <= R.today() ? { k: 'dec', why: 'The trial in Main is done. Keep it or send it back.' } : { k: 'wait', date: end }; }
    const last = lastMetaDay(data); if (!last) return { k: 'hold' };
    const rows = rowsForAd(ad, data.meta_days), sum = (a, b) => sumRows(rows.filter((r) => r.day > a && r.day <= b));
    const cur = sum(R.addDays(last, -7), last), prev = sum(R.addDays(last, -14), R.addDays(last, -7)), be = R.econOf(p).opBE || 2.85;
    const roas = (x) => (x.spend ? x.revenue / x.spend : null);
    if (cur.spend >= 20 && (roas(cur) || 0) < be && prev.spend >= 20 && (roas(prev) || 0) < be) return { k: 'sell', why: 'Under break-even two weeks in a row.' };
    if (cur.spend >= 20 && (roas(cur) || 0) >= be * 1.5 && !(ad.tags || {}).fatiguing) return { k: 'buy', why: 'Well over break-even. Make new versions of it.' };
    if (cur.spend >= 20 && (roas(cur) || 0) < be) return { k: 'hold', why: `Under break-even this week (${R.xroas(roas(cur))} vs ${R.xroas(be)}). One bad week: watch it. Two in a row = Sell.` };
    return { k: 'hold', why: cur.spend >= 20 ? `Above break-even this week (${R.xroas(roas(cur))}). Nothing to do.` : undefined };
  }
  if (ad.stage === 'bench') return { k: 'hold', why: 'Backup ready for Main.' };
  if (ad.stage === 'next') return { k: 'wait', why: 'Launches when a test slot opens.' };
  return null;
}
function SigChip({ s, inline }) {
  if (!s) return null;
  const d = s.date ? R.parseDay(s.date) : null, dl = d ? `${d.toLocaleDateString('en-US', { weekday: 'short' })} ${mdLabel(s.date)}` : '';
  // A wait with a date just says when to decide ("Wait" is implied).
  if (inline) return html`<span class=${'sig sig-' + s.k} title=${s.why || SIG[s.k][1]}>${d && s.k === 'wait' ? 'DECIDE ' + mdLabel(s.date).toUpperCase() : SIG[s.k][0] + (d ? ' · DECIDE ' + mdLabel(s.date).toUpperCase() : '')}</span>`;
  if (d && s.k === 'wait') return html`<span class=${'sig sig-' + s.k} title=${s.why || SIG[s.k][1]}>DECIDE ${dl.toUpperCase()}</span>`;
  return html`<span class=${'sig sig-' + s.k} title=${s.why || SIG[s.k][1]}>${SIG[s.k][0]}</span>${d ? html`<span class="sigd">decide ${dl}</span>` : ''}`;
}

function Card(props) {
  if (LOOK === 'stocks' && props.data) return html`<${StockCard} ...${props} />`;
  const { ad, setModal, select, selected, onToggle, showStage } = props;
  const ci = cardInfo(ad, props);
  const t = ad.tags || {};
  const click = () => (select ? onToggle(ad.id) : setModal({ type: AdDetail, props: { adId: ad.id } }));
  const drag = (e) => { e.dataTransfer.setData('text/adlab', ad.id); e.dataTransfer.effectAllowed = 'move'; props.onDragState && props.onDragState(true); };
  const reorder = ad.stage === 'next' && props.onReorder;
  return html`<button type="button" class=${'tcard' + (ci.glow ? ' glow-' + ci.glow : '') + (selected ? ' sel' : '')} onClick=${click}
      draggable=${!select} onDragStart=${drag} onDragEnd=${() => props.onDragState && props.onDragState(false)}
      onDragOver=${reorder ? (e) => { if ([...e.dataTransfer.types].includes('text/adlab')) { e.preventDefault(); e.stopPropagation(); } } : null}
      onDrop=${reorder ? (e) => { e.preventDefault(); e.stopPropagation(); props.onReorder(e.dataTransfer.getData('text/adlab'), ad); } : null}>
    <span class="ti"><${Media} path=${ad.media_path} type=${ad.media_type} poster=${t.poster} />
      ${(showStage || ci.chip) && html`<span class=${'chip t-' + (showStage ? 'muted' : ci.tone || 'muted')}>${showStage ? R.stageLabel(ad.stage) : ci.chip}</span>`}
      ${select && html`<span class=${'check' + (selected ? ' on' : '')}>${selected ? '✓' : ''}</span>`}
      ${!select && ['main', 'bench', 'exhausted', 'mid', 'failed', 'retired', 'retest', 'seasonal'].includes(ad.stage) && props.data && (() => { const gr = adGrade(ad, props.data, props.data.products.find((x) => x.id === ad.product_id)); return gr && gr.g && html`<span class=${'gbadge t-' + gradeTone(gr.g)} title=${'Grade ' + gr.g + (gr.kind === 'testres' ? ' · test result (not running)' : gr.kind === 'final' ? ' · final numbers (not running)' : gr.kind === 'test' ? ' · test so far' : ` · last 7 days ${R.xroas(gr.recent)}`)}>${gr.g}</span>`; })()}</span>
    <span class="tn">${displayName(ad)}</span>
    ${ci.line && html`<span class="tl">${ci.line}</span>`}
    ${ci.line2 && html`<span class="tl">${ci.line2}</span>`}
  </button>`;
}

// Sub-groups inside a folder. null = no grouping.
const GROUPS = {
  retest: [['Era 2 and later', (a) => a.setup_era !== 'era1'], ['Era 1 · old setup', () => true]],
  main: [['On trial', (a, c) => c.data.tests.some((t) => t.ad_id === a.id && t.stage === 2 && t.status === 'active')], ['Running', () => true]],
  mid: [['Era 2 and later', (a) => a.setup_era !== 'era1'], ['Era 1 · weak evidence', () => true]],
  failed: [['Era 2 and later', (a) => a.setup_era !== 'era1'], ['Era 1 · never a fair shot', () => true]],
};
function benchHealth(data, product) {
  const rules = R.rulesOf(product);
  const ads = data.ads.filter((a) => a.product_id === product.id);
  const bench = ads.filter((a) => a.stage === 'bench').length;
  const main = ads.filter((a) => a.stage === 'main');
  const fatiguing = main.filter((a) => a.tags && a.tags.fatiguing);
  return { bench, target: rules.benchTarget, main: main.length, fatiguing, low: bench < rules.benchTarget, urgent: fatiguing.length > 0 && bench < Math.max(1, rules.benchTarget) };
}

function SummaryStrip({ data, product }) {
  const econ = R.econOf(product), rules = R.rulesOf(product);
  const live = testingCount(data, product.id);
  const bh = benchHealth(data, product);
  return html`<div class="strip">
    <span>${econ.opBE ? html`Break-even <b>${R.xroas(econ.opBE)}</b> (est.)` : html`Break-even <em class="warn">costs not set</em>`}</span>
    <span>Up Next <b>${data.ads.filter((a) => a.product_id === product.id && a.stage === 'next').length}</b></span>
    <span>Testing <b>${live}</b> here · slots <b>${testingCount(data)}/${rules.slots}</b> used</span>
    <span>In Main <b>${bh.main}</b>${bh.fatiguing.length ? html` <em class="warn">${bh.fatiguing.length} fatiguing</em>` : ''}</span>
    <span class=${bh.urgent ? 'warn' : ''}>Bench <b>${bh.bench}/${bh.target}</b>${bh.urgent ? ' · low' : ''}</span>
  </div>`;
}

// Search, sort, filter. Shared by Board and Archive.
const SORTS = [['new', 'Newest'], ['roas', 'Best ROAS'], ['spend', 'Most spend'], ['name', 'Name']];
function useBrowse(key) {
  const [q, setQ] = useState('');
  const [sort, setSort] = useState(() => lsGet('adlab-sort-' + key, 'new'));
  const [fmt, setFmt] = useState('all');
  const [angle, setAngle] = useState('');
  useEffect(() => lsSet('adlab-sort-' + key, sort), [sort]);
  const apply = (list, data) => {
    let out = list;
    if (fmt !== 'all') out = out.filter((a) => (fmt === 'video' ? a.format === 'video' || /^video/.test(a.media_type || '') : a.format !== 'video' && !/^video/.test(a.media_type || '')));
    if (angle) out = out.filter((a) => (a.angle || '') === angle);
    const qs = (a) => quickStats(a, data) || {};
    const by = { new: (a, b) => String(b.launched_on || b.created_at || '').localeCompare(String(a.launched_on || a.created_at || '')),
      roas: (a, b) => (qs(b).roas ?? -1) - (qs(a).roas ?? -1), spend: (a, b) => (qs(b).spend ?? 0) - (qs(a).spend ?? 0), name: (a, b) => a.base_name.localeCompare(b.base_name) };
    return [...out].sort(by[sort]);
  };
  const match = (a) => { const s = q.trim().toLowerCase(); return !s || [a.base_name, a.angle, a.concept, a.notes].some((x) => String(x || '').toLowerCase().includes(s)); };
  return { q, setQ, sort, setSort, fmt, setFmt, angle, setAngle, apply, match };
}
function Toolbar({ b, data, product, sel, setSel, extra }) {
  const [open, setOpen] = useState(false);
  const active = b.sort !== 'new' || b.fmt !== 'all' || b.angle;
  return html`<div class=${'toolbar' + (open ? ' open' : '')}>
    <input class="inp search" type="search" placeholder="Search ads" value=${b.q} onInput=${(e) => b.setQ(e.target.value)} aria-label="Search ads" />
    <button class=${'btn sm phone-only' + (active ? ' on' : '')} onClick=${() => setOpen(!open)}>Filter${active ? ' •' : ''}</button>
    <select class="inp" value=${b.sort} onChange=${(e) => b.setSort(e.target.value)} aria-label="Sort">${SORTS.map(([k, l]) => html`<option value=${k}>${l}</option>`)}</select>
    <select class="inp" value=${b.fmt} onChange=${(e) => b.setFmt(e.target.value)} aria-label="Format"><option value="all">Images + videos</option><option value="image">Images</option><option value="video">Videos</option></select>
    <select class="inp" value=${b.angle} onChange=${(e) => b.setAngle(e.target.value)} aria-label="Angle"><option value="">All angles</option>${allAngles(data, product).map((a) => html`<option value=${a}>${a}</option>`)}</select>
    <button class=${'btn sm' + (sel ? ' on' : '')} onClick=${() => setSel(sel ? null : [])}>${sel ? 'Cancel select' : 'Select'}</button>
    ${extra}
  </div>`;
}

// A Stage 1 test only stays open while its ad is in Testing. Ads moved out by hand close their test.
async function closeTestFor(ad, to, data) {
  if (!ad || to === 'testing') return;
  for (const t of data.tests.filter((x) => x.ad_id === ad.id && x.stage === 1 && x.status === 'active')) {
    await be.update('tests', t.id, { status: 'stopped', result_reason: `Moved to ${R.stageLabel(to)} by hand on ${R.today()}.` });
  }
}
async function closeOrphanTests(d) {
  const orphans = d.tests.filter((t) => t.stage === 1 && t.status === 'active' && (d.ads.find((a) => a.id === t.ad_id) || {}).stage !== 'testing');
  // Two open tests for one ad (double click): keep the one with check-ins, else the newest.
  const byAd = new Map();
  for (const t of d.tests.filter((x) => x.stage === 1 && x.status === 'active' && !orphans.includes(x))) { if (!byAd.has(t.ad_id)) byAd.set(t.ad_id, []); byAd.get(t.ad_id).push(t); }
  for (const list of byAd.values()) {
    if (list.length < 2) continue;
    const score = (t) => (d.checkpoints.some((c) => c.test_id === t.id) ? 1e15 : 0) + Date.parse(t.created_at || 0);
    const keep = list.reduce((a, b) => (score(b) > score(a) ? b : a));
    for (const t of list) if (t !== keep) { const patch = { status: 'stopped', result_reason: 'Duplicate of another live test.' }; try { await be.update('tests', t.id, patch); Object.assign(t, patch); } catch (e) {} }
  }
  for (const t of orphans) {
    const ad = d.ads.find((a) => a.id === t.ad_id);
    const patch = { status: 'stopped', result_reason: ad ? `Moved to ${R.stageLabel(ad.stage)} by hand.` : 'Ad deleted.' };
    try { await be.update('tests', t.id, patch); Object.assign(t, patch); } catch (e) { /* try again next load */ }
  }
}
const testingCount = (data, pid) => data.ads.filter((a) => a.stage === 'testing' && (!pid || a.product_id === pid)).length;

async function moveAds(ids, to, data, note) {
  for (const id of ids) {
    const ad = data.ads.find((a) => a.id === id); if (!ad || ad.stage === to) continue;
    await closeTestFor(ad, to, data);
    const tg = to === 'main' ? enterMain(ad.tags || {}, R.today()) : ad.stage === 'main' ? leaveMain(ad.tags || {}, R.today(), mainSinceOf(ad, data)) : null;
    await be.update('ads', id, to === 'next' ? { stage: to, tags: { ...(tg || ad.tags || {}), queue: Date.now() } } : { stage: to, ...(tg ? { tags: tg } : {}) });
    try { await be.insert('decisions', { product_id: ad.product_id, ad_id: id, kind: 'move', choice: `Moved to ${R.stageLabel(to)}`, reason: note || '' }); } catch (e) { /* log only */ }
  }
}
function SelectBar({ sel, setSel, ctx }) {
  const { data, reload, say } = ctx;
  const [to, setTo] = useState('');
  if (!sel) return null;
  const go = async () => { if (!to || !sel.length) return;
    const un = to === 'ideas' || to === 'retired' ? [] : sel.filter((id) => isUnnamed(data.ads.find((a) => a.id === id))), ok = sel.filter((id) => !un.includes(id));
    if (ok.length) await moveAds(ok, to, data, 'Moved several at once'); await reload();
    say(un.length ? `Moved ${ok.length}. ${un.length} unnamed idea${un.length === 1 ? '' : 's'} stayed in Ideas: open each to name it first.` : `Moved ${sel.length} to ${R.stageLabel(to)}`); setSel(null); };
  return html`<div class="selbar"><b>${sel.length} selected</b>
    <select class="inp" value=${to} onChange=${(e) => setTo(e.target.value)}><option value="">Move to…</option>${[...R.STAGES, ...R.SHELVES].map((s) => html`<option value=${s.key}>${s.label}</option>`)}</select>
    <button class="btn primary sm" disabled=${!to || !sel.length} onClick=${go}>Move</button><button class="btn ghost sm" onClick=${() => setSel(null)}>Cancel</button></div>`;
}

function useDropFiles(onFiles) {
  const [over, setOver] = useState(false);
  useEffect(() => {
    let depth = 0;
    const hasFiles = (e) => [...(e.dataTransfer && e.dataTransfer.types || [])].includes('Files');
    const enter = (e) => { if (!hasFiles(e)) return; depth++; setOver(true); };
    const leave = (e) => { if (!hasFiles(e)) return; depth = Math.max(0, depth - 1); if (!depth) setOver(false); };
    const overH = (e) => { if (hasFiles(e)) e.preventDefault(); };
    const drop = (e) => { if (!hasFiles(e)) return; e.preventDefault(); depth = 0; setOver(false); const fs = [...e.dataTransfer.files].filter((f) => /^(image|video)\//.test(f.type)); if (fs.length) onFiles(fs); };
    window.addEventListener('dragenter', enter); window.addEventListener('dragleave', leave); window.addEventListener('dragover', overH); window.addEventListener('drop', drop);
    return () => { window.removeEventListener('dragenter', enter); window.removeEventListener('dragleave', leave); window.removeEventListener('dragover', overH); window.removeEventListener('drop', drop); };
  }, []);
  return over;
}

function Board(ctx) {
  const budgetLine = (k) => html`<${BudgetLine} k=${k} data=${ctx.data} product=${ctx.product} setModal=${ctx.setModal} />`;
  const { data, product, stage, setStage, setModal, reload, say } = ctx;
  const b = useBrowse('board');
  const [sel, setSel] = useState(null);
  const [dragging, setDragging] = useState(false);
  const [dropCol, setDropCol] = useState(null);
  const over = useDropFiles((files) => setModal({ type: BulkForm, props: { files } }));
  const ads = data.ads.filter((a) => a.product_id === product.id);
  const by = (k) => { const l = b.apply(ads.filter((a) => a.stage === k), data); return k === 'next' ? [...l].sort((x, y) => R.queueOf(x) - R.queueOf(y)) : l; };
  const cur = PIPELINE.includes(stage) ? stage : 'next';
  const toggle = (id) => setSel(sel.includes(id) ? sel.filter((x) => x !== id) : [...sel, id]);
  // Drop a card on an Up Next card: it goes just before that one.
  const onReorder = async (id, target) => {
    setDragging(false); if (!id || id === target.id) return;
    const src = data.ads.find((a) => a.id === id); if (!src) return;
    const q = by('next'); const i = q.findIndex((a) => a.id === target.id);
    const before = i > 0 ? R.queueOf(q[i - 1]) : R.queueOf(target) - 2000;
    const tq = R.queueOf(target);
    const pos = (Math.min(before, tq - 1) + tq) / 2;
    await be.update('ads', id, { stage: 'next', tags: { ...(src.tags || {}), queue: pos } });
    if (src.stage !== 'next') { try { await be.insert('decisions', { product_id: src.product_id, ad_id: id, kind: 'move', choice: 'Moved to Up Next', reason: 'Dragged' }); } catch (e) {} }
    await reload(); say('Up Next reordered');
  };
  const cctx = { ...ctx, select: !!sel, selected: false, onToggle: toggle, onDragState: setDragging, onReorder };
  const cardCtx = (ad) => ({ ...cctx, selected: !!sel && sel.includes(ad.id) });
  const dropTo = async (e, to) => { e.preventDefault(); setDropCol(null); setDragging(false); const id = e.dataTransfer.getData('text/adlab'); if (!id) return; const da = data.ads.find((a) => a.id === id); if (to === 'main' && da && da.stage !== 'main') { setModal({ type: MainForm, props: { adId: id, mode: 'start' } }); return; } await moveAds([id], to, data, 'Dragged'); await reload(); say('Moved to ' + R.stageLabel(to)); };
  const dz = (to) => ({ onDragOver: (e) => { if ([...e.dataTransfer.types].includes('text/adlab')) { e.preventDefault(); setDropCol(to); } }, onDragLeave: () => setDropCol(null), onDrop: (e) => dropTo(e, to) });
  const newAd = () => setModal({ type: AdForm, props: { mode: 'new' } });
  const upload = html`<button class="btn sm" onClick=${() => setModal({ type: MetaFileModal, props: {} })}>Add Ads Manager file</button><label class="btn sm"><input type="file" multiple accept="image/*,video/*" hidden onChange=${(e) => { const fs = [...e.target.files]; e.target.value = ''; if (fs.length) setModal({ type: BulkForm, props: { files: fs } }); }} />Upload many</label><button class="btn primary sm" onClick=${newAd}>+ New ad</button>`;
  const searching = b.q.trim().length > 0;
  const results = searching ? b.apply(ads.filter(b.match), data) : [];
  if (LOOK === 'stocks') {
    const rules = R.rulesOf(product), others = data.ads.filter((a) => a.stage === 'testing' && a.product_id !== product.id);
    const onTrial = by('main').filter((a) => data.tests.some((t) => t.ad_id === a.id && t.stage === 2 && t.status === 'active')).length;
    const mb = R.num((product.rules || {}).mainBudget), usedBy = [...new Set(others.map((a) => (data.products.find((x) => x.id === a.product_id) || {}).name))].filter(Boolean);
    const meta = { main: `${mb ? R.money0(mb) + '/day · ' : ''}${onTrial ? onTrial + ' on trial · ' : ''}${by('main').length - onTrial} running`,
      testing: `${by('testing').length} ${product.name} here · ${testingCount(data)} of ${rules.slots} slots used${testingCount(data) > rules.slots ? ` (${testingCount(data) - rules.slots} over)` : ''}${usedBy.length ? ' · also ' + usedBy.join(', ') : ''}`,
      bench: `${by('bench').length} of ${rules.benchTarget}`, next: `${by('next').length} queued, in order` };
    const empty = { main: 'Nothing in Main. Put your best Reserve ad in.', testing: others.length ? `No ${product.name} IPOs. Every slot is in use by ${usedBy.join(', ')}.` : 'No IPOs live. Launch one from the Watchlist.', bench: 'Empty reserve slot. An IPO that passes lands here.', next: 'Nothing queued. Add a new ad.' };
    // Best first, worst last: Main by its last 7 days, a test by the test so far, Bench by its test result.
    const wr = (a) => { const w = adWin(a, data); return w && w.t.spend > 0 ? w.t.roas || 0 : -1; };
    const inner = (k) => { const l = ['main', 'testing', 'bench'].includes(k) ? by(k).slice().sort((a, b) => wr(b) - wr(a)) : by(k);
      // Testing shows every live test: this product's first, then the other products' (greyed, they share the slots).
      if (k === 'testing' && others.length) { const ps = (a) => (data.products.find((x) => x.id === a.product_id) || {}).sort || 0, oth = others.slice().sort((a, b) => ps(a) - ps(b));
        return html`<div class="skgrid">${l.map((ad) => html`<${Card} key=${ad.id} ad=${ad} ...${cardCtx(ad)} />`)}${oth.map((ad) => html`<${Card} key=${ad.id} ad=${ad} ...${cardCtx(ad)} />`)}</div>`; }
      if (!l.length) return html`<div class="skgrid"><div class="skempty">${empty[k]}</div></div>`;
      if (k === 'main') return html`<div class="skgrid">${l.map((ad) => html`<${Card} key=${ad.id} ad=${ad} ...${cardCtx(ad)} />`)}</div>`;
      if (k === 'bench') return html`<div class="skgrid">${l.map((ad) => html`<${Card} key=${ad.id} ad=${ad} ...${cardCtx(ad)} />`)}${Array.from({ length: Math.max(0, rules.benchTarget - l.length) }, () => html`<div class="skempty">${empty.bench}</div>`)}</div>`;
      return html`<${CardGroupsSel} stageKey=${k} list=${l} ctx=${cctx} cardCtx=${cardCtx} limit=${6} grid="skgrid" />`; };
    const box = (k) => html`<section class=${'skbox sk-' + k + (dropCol === k ? ' dropping' : '')} aria-label=${skName(k)} ...${dz(k)}>
      <div class="row skboxh"><h2>${skName(k)}</h2><span class="spacer"></span><span class="small muted">${meta[k]}</span></div>${budgetLine(k)}${inner(k)}</section>`;
    const ORDER = ['main', 'testing', 'bench', 'next'], cur2 = ORDER.includes(stage) ? stage : 'main';
    return html`
      <${SignalLegend} />
      <${MainPlan} data=${data} product=${product} setModal=${ctx.setModal} reload=${ctx.reload} say=${ctx.say} />
      <${ProductDaily} data=${data} product=${product} />
      <${Toolbar} b=${b} data=${data} product=${product} sel=${sel} setSel=${setSel} extra=${upload} />
      ${dragging && html`<div class="droprow"><span class="small muted">Drop on a folder:</span>${FOLDERS.map((f) => html`<span class=${'dropchip' + (dropCol === f ? ' on' : '')} ...${dz(f)}>${skName(f)}</span>`)}</div>`}
      ${searching ? html`<section class="panel"><div class="row"><h2>Search: ${results.length} ad${results.length === 1 ? '' : 's'}</h2><span class="muted small">across every folder</span></div>
          ${results.length ? html`<div class="skgrid">${results.map((ad) => html`<${Card} key=${ad.id} ad=${ad} ...${cardCtx(ad)} showStage />`)}</div>` : html`<div class="empty">No ads match "${b.q}"</div>`}</section>`
      : html`<div class="skboard">${ORDER.map(box)}</div>
        <div class="skseg skphone" role="tablist" aria-label="Stages">${ORDER.map((k) => html`<button role="tab" aria-selected=${k === cur2} class=${k === cur2 ? 'on' : ''} onClick=${() => setStage(k)}>${skName(k).split(' · ')[1]} <span class="muted">${by(k).length}</span></button>`)}</div>
        <div class="skphone skphonebox">${box(cur2)}</div>`}
      <${SelectBar} sel=${sel} setSel=${setSel} ctx=${ctx} />
      ${over && html`<div class="dropover"><div>Drop to add as new ads</div></div>`}`;
  }
  return html`
    <${SummaryStrip} data=${data} product=${product} />
    <${MainPlan} data=${data} product=${product} setModal=${ctx.setModal} reload=${ctx.reload} say=${ctx.say} />
    <${ProductDaily} data=${data} product=${product} />
    <${Toolbar} b=${b} data=${data} product=${product} sel=${sel} setSel=${setSel} extra=${upload} />
    ${dragging && html`<div class="droprow"><span class="small muted">Drop on a folder:</span>${FOLDERS.map((f) => html`<span class=${'dropchip' + (dropCol === f ? ' on' : '')} ...${dz(f)}>${R.stageLabel(f)}</span>`)}</div>`}
    ${searching ? html`<section class="panel"><div class="row"><h2>Search: ${results.length} ad${results.length === 1 ? '' : 's'}</h2><span class="muted small">across every folder</span></div>
        ${results.length ? html`<div class="agrid">${results.map((ad) => html`<${Card} key=${ad.id} ad=${ad} ...${cardCtx(ad)} showStage />`)}</div>` : html`<div class="empty">No ads match "${b.q}"</div>`}</section>`
    : html`
    <div class="board">
      ${PIPELINE.map((k) => { const s = R.STAGES.find((x) => x.key === k);
        return html`<section class=${'col ' + k + (dropCol === k ? ' dropping' : '')} aria-label=${s.label} ...${dz(k)}><h2>${s.label}<span>${by(k).length}</span></h2><div class="hint">${s.hint}</div>${budgetLine(k)}
          <${CardGroupsSel} stageKey=${k} list=${by(k)} ctx=${cctx} cardCtx=${cardCtx} limit=${4} /></section>`; })}
    </div>
    <div class="stagepick" role="tablist" aria-label="Stages">
      ${PIPELINE.map((k) => html`<button role="tab" aria-selected=${k === cur} class=${k === cur ? 'on' : ''} onClick=${() => setStage(k)}><b>${R.stageLabel(k)}</b><span>${by(k).length}</span></button>`)}
    </div>
    <div class="phonebudget">${budgetLine(cur)}</div>
    <div class="phonelist"><${CardGroupsSel} stageKey=${cur} list=${by(cur)} ctx=${cctx} cardCtx=${cardCtx} limit=${4} /></div>`}
    <${SelectBar} sel=${sel} setSel=${setSel} ctx=${ctx} />
    ${over && html`<div class="dropover"><div>Drop to add as new ads</div></div>`}`;
}
// Budgets at the top of the Testing and In Main columns. Main's is the whole Main campaign, set by you; changes are logged.
function BudgetLine({ k, data, product, setModal }) {
  if (k === 'testing') {
    const live = data.tests.filter((t) => t.stage === 1 && t.status === 'active');
    const here = live.filter((t) => t.product_id === product.id), sum = (l) => l.reduce((t, x) => t + (+x.budget || 0), 0);
    if (!live.length) return null;
    return html`<div class="budgetline"><b>${R.money0(sum(here))}/day</b> testing here (${here.length} live)${live.length > here.length ? html` · <span class="muted">${R.money0(sum(live))}/day all products</span>` : ''}</div>`;
  }
  if (k === 'main') {
    const b = R.num((product.rules || {}).mainBudget), since = (product.rules || {}).mainBudgetSince;
    return html`<div class="budgetline">${b ? html`<b>${R.money0(b)}/day</b> Main campaign${since ? html` <span class="muted">since ${R.shortDate(since)}</span>` : ''}` : html`<span class="muted">Main budget not set</span>`} <button class="link small" onClick=${(e) => { e.stopPropagation(); setModal({ type: BudgetForm, props: { productId: product.id } }); }}>${b ? 'Change' : 'Set'}</button></div>`;
  }
  return null;
}
// If a product's Main budget went missing (an older Rules save dropped it), use the last budget change you logged.
// Only fills in what's missing; it never overrides a budget that's set.
function keepBudgets(d) {
  for (const p of d.products || []) {
    if (R.num((p.rules || {}).mainBudget)) continue;
    const last = (d.decisions || []).filter((x) => x.product_id === p.id && x.kind === 'budget').sort((a, b) => String(b.day || b.created_at).localeCompare(String(a.day || a.created_at)))[0];
    const m = last && [...String(last.choice || '').matchAll(/\$([\d,.]+)\/day/g)].pop();
    const v = m && R.num(m[1]);
    if (v) p.rules = { ...(p.rules || {}), mainBudget: v, mainBudgetSince: (p.rules || {}).mainBudgetSince || String(last.day || last.created_at).slice(0, 10) };
  }
  return d;
}
function BudgetForm(ctx) {
  const { data, productId, suggest, close, reload, say } = ctx;
  const product = data.products.find((p) => p.id === productId);
  const old = R.num((product.rules || {}).mainBudget);
  const [f, setF] = useState({ amount: suggest ? String(Math.round(suggest)) : old ? String(old) : '', day: R.today(), note: '' });
  const [busy, setBusy] = useState(false);
  const hist = data.decisions.filter((d) => d.product_id === product.id && d.kind === 'budget').sort((a, b) => String(b.day || b.created_at).localeCompare(String(a.day || a.created_at))).slice(0, 6);
  const nv = R.num(f.amount), pct = old && nv ? Math.round((nv / old - 1) * 100) : null;
  const save = async () => {
    if (!nv) { say('Add the daily budget.'); return; }
    setBusy(true);
    await be.update('products', product.id, { rules: { ...(product.rules || {}), mainBudget: nv, mainBudgetSince: f.day } });
    if (old !== nv) await be.insert('decisions', { product_id: product.id, kind: 'budget', day: f.day, choice: old ? `Main budget ${R.money0(old)} → ${R.money0(nv)}/day (${pct > 0 ? '+' : ''}${pct}%)` : `Main budget set to ${R.money0(nv)}/day`, reason: f.note || '' });
    await reload(); close(); say('Budget saved');
  };
  return html`<${Modal} title="Main campaign budget" sub=${product.name} onClose=${close}>
    <div class="form">
      <${Field} label="Daily budget for the whole Main campaign"><input inputmode="decimal" value=${f.amount} onInput=${(e) => setF({ ...f, amount: e.target.value })} placeholder="$/day" /><//>
      <${Field} label="Changed on"><input type="date" value=${f.day} onInput=${(e) => setF({ ...f, day: e.target.value })} /><//>
      ${old && nv && old !== nv && html`<div class=${'status small full ' + (Math.abs(pct) > 20 ? 'warn' : 'live')}>${R.money0(old)} → ${R.money0(nv)}/day (${pct > 0 ? '+' : ''}${pct}%).${pct > 20 ? ' More than your 20% step: Meta may restart learning.' : ''}</div>`}
      <${Field} full label="Why (optional)"><input value=${f.note} onInput=${(e) => setF({ ...f, note: e.target.value })} placeholder="Two good weeks, scale planner said yes" /><//>
    </div>
    ${hist.length > 0 && html`<div class="small"><b>Recent changes</b>${hist.map((d) => html`<div class="tiny muted">${R.shortDate(String(d.day || d.created_at).slice(0, 10))} · ${d.choice}${d.reason ? ' · ' + d.reason : ''}</div>`)}</div>`}
    <div class="row"><button class="btn primary" disabled=${busy} onClick=${save}>Save</button><button class="btn ghost" onClick=${close}>Cancel</button></div><//>`;
}
function CardGroupsSel({ stageKey, list, ctx, cardCtx, limit, grid }) {
  const [open, setOpen] = useState({});
  if (!list.length) return html`<div class="empty">Nothing here</div>`;
  const groups = GROUPS[stageKey] || [['', () => true]];
  const left = [...list];
  return groups.map(([label, fn]) => {
    const g = left.filter((a) => fn(a, ctx)); g.forEach((a) => left.splice(left.indexOf(a), 1));
    if (!g.length) return null;
    const shown = open[label] ? g : g.slice(0, limit);
    return html`${label && groups.length > 1 && html`<div class="grp"><span>${label}</span><span>${g.length}</span></div>`}
      <div class=${grid || 'cgrid'}>${shown.map((ad) => html`<${Card} key=${ad.id} ad=${ad} ...${cardCtx(ad)} />`)}</div>
      ${g.length > limit && html`<button class="link small" style="align-self:flex-start" onClick=${() => setOpen({ ...open, [label]: !open[label] })}>${open[label] ? 'Show less' : `Show all ${g.length}`}</button>`}`;
  });
}

function Archive(ctx) {
  const { data, product } = ctx;
  const b = useBrowse('archive');
  const [folder, setFolder] = useState(() => lsGet('adlab-folder', 'ideas'));
  const [sel, setSel] = useState(null);
  useEffect(() => lsSet('adlab-folder', folder), [folder]);
  const ads = data.ads.filter((a) => (a.stage === 'seasonal' ? saleAdDone(data, a) : a.product_id === product.id));
  const count = (k) => ads.filter((a) => a.stage === k).length;
  const toggle = (id) => setSel(sel.includes(id) ? sel.filter((x) => x !== id) : [...sel, id]);
  const cctx = { ...ctx, select: !!sel, onToggle: toggle };
  const cardCtx = (ad) => ({ ...cctx, selected: !!sel && sel.includes(ad.id) });
  const searching = b.q.trim().length > 0;
  const list = searching ? b.apply(ads.filter((a) => FOLDERS.includes(a.stage) && b.match(a)), data) : b.apply(ads.filter((a) => a.stage === folder), data);
  const hint = { ideas: 'Ideas and drafts. Tap one and choose "Ready: put in Up Next" when it is ready; unnamed ones get a name then.', retest: 'Ads that never got a fair shot. Queue one for a retest when you want to run it again.', exhausted: 'Worked, then fatigued. Revive one to the Bench after a long rest.', mid: 'Close but not a pass. Best ones to recycle with a fix.', failed: 'Did not work.', seasonal: 'Sale and holiday ads.', retired: 'Hidden from everything else.' };
  return html`
    <div class="row"><h1 style="font-size:30px">${LOOK === 'stocks' ? 'History' : 'Archive'}</h1></div>
    <div class="folders">${FOLDERS.map((f) => html`<button class=${'folder' + (folder === f && !searching ? ' on' : '')} onClick=${() => { setFolder(f); b.setQ(''); }}><b>${LOOK === 'stocks' ? skName(f) : R.stageLabel(f)}</b><span>${count(f)}</span></button>`)}</div>
    ${LOOK === 'stocks' && html`<${StockArchiveTop} data=${data} product=${product} />`}
    <${Toolbar} b=${b} data=${data} product=${product} sel=${sel} setSel=${setSel} />
    ${!searching && folder === 'ideas' && html`<${IdeaDrop} product=${product} reload=${ctx.reload} say=${ctx.say} />`}
    ${!searching && folder === 'seasonal' && html`<${PastSales} data=${data} setModal=${ctx.setModal} />`}
    ${searching ? html`<div class="small muted">${list.length} match${list.length === 1 ? '' : 'es'} across the archive</div>` : html`<div class="small muted">${hint[folder]}</div>`}
    ${searching ? html`<div class=${LOOK === 'stocks' ? 'skgrid' : 'agrid'}>${list.map((ad) => html`<${Card} key=${ad.id} ad=${ad} ...${cardCtx(ad)} showStage />`)}</div>`
      : html`<div class="stack skrows"><${CardGroupsSel} key=${folder} stageKey=${folder} list=${list} ctx=${cctx} cardCtx=${cardCtx} limit=${12} grid=${LOOK === 'stocks' ? 'skgrid' : 'agrid'} /></div>`}
    <${SelectBar} sel=${sel} setSel=${setSel} ctx=${ctx} />`;
}

// ---------- quick ideas ----------
// Drop as many files as you like into Ideas: no names, no form. They're saved as "Idea" right away.
// A name is only asked for when one moves on (Up Next, a test, or Main).
const isUnnamed = (ad) => !!(ad && ad.tags && ad.tags.unnamed);
function IdeaDrop({ product, reload, say }) {
  const [prog, setProg] = useState(null);
  const add = async (files) => {
    files = files.filter((f) => /^(image|video)\//.test(f.type)); if (!files.length) return;
    const n = files.length, day = mdLabel(R.today()); let done = 0, failed = 0; setProg({ done, n });
    const one = async (f, k) => {
      const fmt = /^video/.test(f.type) ? 'video' : 'image', stamp = `${product.id}/${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const media_path = await be.upload(`${stamp}.${extOf(f)}`, f);
      const tags = { unnamed: true, file: f.name };
      { try { const pb = await thumbOf(f); tags.poster = await be.upload(`${stamp}.poster.jpg`, new File([pb], 'poster.jpg', { type: 'image/jpeg' })); } catch (e) { /* optional */ } }
      await be.insert('ads', { product_id: product.id, base_name: `Idea · ${day} · ${k + 1}`, format: fmt, media_path, media_type: f.type, stage: 'ideas', version: 1, tags, history: {} });
    };
    const q = files.map((f, k) => [f, k]);
    await Promise.all([0, 1, 2].map(async () => { while (q.length) { const [f, k] = q.shift(); try { await one(f, k); } catch (e) { failed++; } done++; setProg({ done, n }); } }));
    await reload(); setProg(null); say(`Added ${n - failed} idea${n - failed === 1 ? '' : 's'}${failed ? ` · ${failed} didn’t upload` : ''}`);
  };
  const over = useDropFiles(add);
  return html`<label class=${'ideadrop' + (over ? ' over' : '') + (prog ? ' busy' : '')}>
    <input type="file" multiple accept="image/*,video/*" hidden disabled=${!!prog} onChange=${(e) => { const fs = [...e.target.files]; e.target.value = ''; add(fs); }} />
    ${prog ? html`<b>Uploading ${prog.done} of ${prog.n}…</b><span class="ideabar"><i style=${`width:${prog.done / prog.n * 100}%`}></i></span><span class="tiny muted">Keep this page open until it finishes.</span>`
      : html`<b>Drop images or videos here, or tap to pick</b><span class="small muted">As many as you want. No names needed: they’re saved straight to ${product.name} Ideas. You name one when you move it to Up Next.</span>`}
  </label>`;
}
// Name an idea when it moves on. Suggests a name from its file name.
function NameIdea({ data, adId, to, close, reload, say }) {
  const ad = data.ads.find((a) => a.id === adId); const product = data.products.find((p) => p.id === ad.product_id);
  const fmt = ad.format || (/^video/.test(ad.media_type || '') ? 'video' : 'image');
  // Suggest a name from the file name, unless it's a generic one (ChatGPT Image…, IMG_1234, Screenshot…).
  const pre = fmt === 'video' ? 'VID' : 'IMG', fileName = ad.tags && ad.tags.file ? cleanName({ name: ad.tags.file }, fmt) : '';
  const guess = fileName && !/chatgpt|image \w{3} \d|img_?\d|screenshot|photo|dsc_?\d|untitled|^\w{3} \| \d/i.test(fileName) ? fileName : `${pre} |  | V1`;
  const [name, setName0] = useState(guess); const [touched, setTouched] = useState(false); const [angle, setAngle] = useState(ad.angle || ''); const [concept, setConcept0] = useState(ad.concept || ''); const [busy, setBusy] = useState(false);
  const setName = (v) => { setTouched(true); setName0(v); };
  // Picking a concept fills the name in, until you type your own.
  const setConcept = (c) => { setConcept0(c); if (!touched && c) setName0(`${pre} | ${c} | V1`); };
  const go = async () => {
    if (!name.trim()) return; setBusy(true);
    const tags = { ...(ad.tags || {}) }; delete tags.unnamed;
    if (to === 'next') tags.queue = Date.now();
    await be.update('ads', ad.id, { base_name: name.trim(), angle: angle || null, concept: concept || null, tags, ...(to ? { stage: to } : {}) });
    await reload(); close(); say(to === 'next' ? 'Named and put in Up Next' : 'Named');
  };
  return html`<${Modal} title="Name this ad" sub=${to === 'next' ? 'It needs a name before it goes to Up Next' : product.name} onClose=${close}>
    <div class="row" style="gap:14px;align-items:flex-start"><span style="width:110px;flex-shrink:0"><${Media} path=${ad.media_path} type=${ad.media_type} poster=${ad.tags && ad.tags.poster} cls="" /></span>
      <div class="form" style="flex:1"><${Field} label="Name (same as in Meta)" full><input value=${name} onInput=${(e) => setName(e.target.value)} autofocus />${/\|\s+\|/.test(name) ? html`<span class="tiny muted">Pick a concept or type the middle part of the name.</span>` : ''}<//>
      <div class="full"><div class="tiny muted" style="margin-bottom:6px">Concept</div><${ConceptPicker} value=${concept} onPick=${setConcept} product=${product} data=${data} reload=${reload} say=${say} /></div>
      <div class="full"><div class="tiny muted" style="margin-bottom:6px">Angle</div><${AnglePicker} value=${angle} onPick=${setAngle} product=${product} reload=${reload} say=${say} /></div></div></div>
    <div class="row"><button class="btn primary" disabled=${busy || !name.trim() || /\|\s+\|/.test(name)} onClick=${go}>${to === 'next' ? 'Save and put in Up Next' : 'Save name'}</button><button class="btn ghost" onClick=${close}>Cancel</button></div>
  <//>`;
}

// ---------- bulk upload ----------
const cleanName = (file, fmt) => {
  const base = file.name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();
  return /\|/.test(base) ? base : `${fmt === 'video' ? 'VID' : 'IMG'} | ${base} | V1`;
};
// 9:16 files pair with the 1:1 file of the same name (e.g. "olive stack" + "olive stack 9x16").
const VERT_TOKENS = /[\s._-]*(9[x_-]?16|916|stories|story|reels?|vertical|vert)\b/gi;
const VERT_TEST = /(9[x_-]?16|916|stories|story|reels?|vertical)/i;
const SQUARE_TOKENS = /[\s._-]*(1[x_-]?1|square|feed)\b/gi;
const pairKey = (name) => name.toLowerCase().replace(/\.[^.]+$/, '').replace(VERT_TOKENS, '').replace(SQUARE_TOKENS, '').replace(/[\s._-]+/g, ' ').trim();
async function aspectOf(file) {
  try {
    if (/^image/.test(file.type)) { const bm = await createImageBitmap(file); const r = bm.width / bm.height; bm.close && bm.close(); return r; }
    const url = URL.createObjectURL(file); const v = document.createElement('video'); v.preload = 'metadata'; v.src = url;
    const r = await new Promise((res) => { v.onloadedmetadata = () => res(v.videoWidth / v.videoHeight); v.onerror = () => res(null); setTimeout(() => res(null), 8000); });
    URL.revokeObjectURL(url); return r;
  } catch (e) { return null; }
}
function BulkForm(ctx) {
  const { files, data, product, close, reload, say } = ctx;
  const mk = (f) => { const fmt = /^video/.test(f.type) ? 'video' : 'image'; return { file: f, fmt, name: cleanName(f, fmt).replace(VERT_TOKENS, '').replace(/\s+\|/g, ' |'), url: URL.createObjectURL(f), story: null }; };
  const [items, setItems] = useState(() => files.map(mk));
  const [paired, setPaired] = useState(0);
  const [angle, setAngle] = useState(''); const [concept, setConcept] = useState(''); const [ready, setReady] = useState(false);
  const [prog, setProg] = useState(null);
  // Find 9:16 files and attach each to its 1:1 partner.
  useEffect(() => { (async () => {
    const withR = await Promise.all(files.map(async (f) => { const r = await aspectOf(f); return { f, r, vert: VERT_TEST.test(f.name) || (r != null && r < 0.75) }; }));
    const mains = withR.filter((x) => !x.vert), verts = withR.filter((x) => x.vert);
    const used = new Set(); const out = [];
    for (const m of mains) {
      const k = pairKey(m.f.name);
      const partner = verts.find((v) => !used.has(v) && pairKey(v.f.name) === k) || (mains.length === 1 && verts.length === 1 && !used.has(verts[0]) ? verts[0] : null);
      const it = mk(m.f); if (partner) { used.add(partner); it.story = partner.f; it.storyUrl = URL.createObjectURL(partner.f); }
      out.push(it);
    }
    verts.filter((v) => !used.has(v)).forEach((v) => out.push(mk(v.f)));
    if (used.size) { setItems(out); setPaired(used.size); }
  })(); }, []);
  const setStory = (i, fl) => setItems(items.map((x, j) => (j === i ? { ...x, story: fl, storyUrl: fl ? URL.createObjectURL(fl) : null } : x)));
  const go = async () => {
    for (let i = 0; i < items.length; i++) {
      const it = items[i]; setProg(`Uploading ${i + 1} of ${items.length}…`);
      const stamp = `${product.id}/${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const media_path = await be.upload(`${stamp}.${extOf(it.file)}`, it.file);
      const tags = { ...(ready ? { queue: Date.now() + i } : {}) };
      { try { const pb = await thumbOf(it.file); tags.poster = await be.upload(`${stamp}.poster.jpg`, new File([pb], 'poster.jpg', { type: 'image/jpeg' })); } catch (e) { /* thumbnail is optional */ } }
      if (it.story) tags.files = [{ path: await be.upload(`${stamp}-916.${extOf(it.story)}`, it.story), type: it.story.type, label: '9:16' }];
      await be.insert('ads', { product_id: product.id, base_name: it.name.trim() || it.file.name, format: it.fmt, angle: angle || null, concept: concept || null, offer: '$6 per shirt · 6 for $36 · Free shipping', media_path, media_type: it.file.type, stage: ready ? 'next' : 'ideas', version: 1, tags, history: {} });
    }
    await reload(); close(); say(`Added ${items.length} ad${items.length === 1 ? '' : 's'} to ${ready ? 'Up Next' : 'Ideas'}`);
  };
  const Thumb = ({ url, fmt }) => html`<span class="thumb">${fmt === 'video' ? html`<video src=${url + '#t=0.5'} muted playsinline preload="metadata"></video>` : html`<img src=${url} alt="" />`}</span>`;
  return html`<${Modal} wide title=${`Add ${items.length} ad${items.length === 1 ? '' : 's'}`} sub=${product.name + ' · they go to Ideas unless you tick Up Next'} onClose=${close}>
    ${paired > 0 && html`<div class="status good small">Matched ${paired} 9:16 file${paired > 1 ? 's' : ''} to ${paired > 1 ? 'their' : 'its'} 1:1 version.</div>`}
    <div class="bulk">${items.map((it, i) => html`<div class="bitem">
      <${Thumb} url=${it.url} fmt=${it.fmt} />
      <input class="inp" value=${it.name} onInput=${(e) => setItems(items.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} aria-label="Ad name" />
      ${it.story ? html`<span class="story"><${Thumb} url=${it.storyUrl} fmt=${/^video/.test(it.story.type) ? 'video' : 'image'} /><button class="link tiny" onClick=${() => setStory(i, null)}>9:16 ✕</button></span>`
        : html`<label class="btn sm ghost">+ 9:16<input type="file" accept="image/*,video/*" hidden onChange=${(e) => setStory(i, e.target.files[0] || null)} /></label>`}
      <button class="link small" style="color:var(--fail)" onClick=${() => setItems(items.filter((_, j) => j !== i))} aria-label="Remove">✕</button></div>`)}</div>
    <div><div class="tiny muted" style="margin-bottom:6px">Angle for all</div><${AnglePicker} value=${angle} onPick=${setAngle} product=${product} reload=${reload} say=${say} /></div>
    <div><div class="tiny muted" style="margin-bottom:6px">Concept for all (optional)</div><${ConceptPicker} value=${concept} onPick=${setConcept} product=${product} data=${data} reload=${reload} say=${say} /></div>
    <div class="form"><label class="chk"><input type="checkbox" checked=${ready} onChange=${(e) => setReady(e.target.checked)} /> Ready to launch: put them all in Up Next</label></div>
    ${prog && html`<div class="status live">${prog}</div>`}
    <div class="row"><button class="btn primary" disabled=${!!prog || !items.length} onClick=${go}>Add ${items.length} ad${items.length === 1 ? '' : 's'}</button><button class="btn ghost" onClick=${close}>Cancel</button></div>
  <//>`;
}

// ---------- ad detail ----------
// How every ad sharing this concept has done. Era 1 results are shown but not counted.
// Stats for a group of ads: how many, and how many worked (Era 2 and later, finished only).
function famStats(fam) {
  const counted = fam.filter((a) => a.setup_era !== 'era1' && !['ideas', 'next', 'retest', 'testing'].includes(a.stage));
  const won = counted.filter((a) => ['pass', 'strong_pass', 'held'].includes(a.result) || ['bench', 'main', 'exhausted'].includes(a.stage));
  return { fam, counted: counted.length, won: won.length, era1: fam.filter((a) => a.setup_era === 'era1').length };
}
const same = (x, y) => !!x && !!y && x.trim().toLowerCase() === y.trim().toLowerCase();
// Other ads with the same angle, the same concept, or both. Angle first: the message usually matters most.
function SimilarAds({ ad, data, setModal }) {
  const [by, setBy] = useState(() => { try { return localStorage.getItem('adlab-similar') || 'angle'; } catch (e) { return 'angle'; } });
  const [all, setAll] = useState(false);
  const pick = (k) => { setBy(k); setAll(false); try { localStorage.setItem('adlab-similar', k); } catch (e) {} };
  const others = data.ads.filter((a) => a.id !== ad.id);
  const groups = {
    angle: ad.angle ? others.filter((a) => same(a.angle, ad.angle)) : null,
    concept: ad.concept ? others.filter((a) => same(a.concept, ad.concept)) : null,
    both: ad.angle && ad.concept ? others.filter((a) => same(a.angle, ad.angle) && same(a.concept, ad.concept)) : null,
  };
  const label = { angle: 'Same angle', concept: 'Same concept', both: 'Both' };
  const fam = groups[by];
  if (!ad.angle && !ad.concept) return html`<div class="small muted">Pick an angle and a concept to see similar ads and how they did.</div>`;
  // Worked first, then the rest; newest first inside each.
  const rank = (a) => (['bench', 'main', 'exhausted'].includes(a.stage) || ['pass', 'strong_pass', 'held'].includes(a.result) ? 0 : a.stage === 'testing' ? 1 : 2);
  const list = fam ? fam.slice().sort((a, b) => rank(a) - rank(b) || String(b.launched_on || b.created_at || '').localeCompare(String(a.launched_on || a.created_at || ''))) : [];
  const st = fam ? famStats([ad, ...fam]) : null;
  const what = by === 'angle' ? ad.angle : by === 'concept' ? ad.concept : `${ad.angle} + ${ad.concept}`;
  return html`<div class="stack" style="gap:8px">
    <div class="row" style="gap:8px;flex-wrap:wrap"><h2 style="margin:0">Similar ads</h2><span class="spacer"></span>
      <div class="seg sm" role="group" aria-label="Similar by">${['angle', 'concept', 'both'].map((k) => html`<button class=${by === k ? 'on' : ''} disabled=${!groups[k]} onClick=${() => pick(k)}>${label[k]}${groups[k] ? ` (${groups[k].length})` : ''}</button>`)}</div></div>
    ${!fam ? html`<div class="small muted">Set the ${by === 'angle' ? 'angle' : by === 'concept' ? 'concept' : 'angle and concept'} first.</div>`
      : !fam.length ? html`<div class="small muted">No other ads with ${what} yet.</div>`
      : html`<div class="small"><b>${what}</b>: ${st.fam.length} ads including this one${st.counted ? ` · Era 2 and later: ${st.won} of ${st.counted} worked` : ' · none finished since Era 1'}${st.era1 ? ` · ${st.era1} from Era 1 (not counted)` : ''}</div>
      <div class="fam">${(all ? list : list.slice(0, 6)).map((f) => html`<button class="famitem" onClick=${() => setModal({ type: AdDetail, props: { adId: f.id } })}><${Media} path=${f.media_path} type=${f.media_type} poster=${f.tags && f.tags.poster} /><span class="small">${f.base_name}</span><span class=${'chip t-' + (f.result ? toneOf(f.result) : 'muted')}>${R.stageLabel(f.stage)}${f.setup_era === 'era1' ? ' · Era 1' : ''}</span></button>`)}</div>
      ${list.length > 6 && html`<button class="link small" style="align-self:flex-start" onClick=${() => setAll(!all)}>${all ? 'Show fewer' : `Show all ${list.length}`}</button>`}`}
  </div>`;
}
function conceptStats(data, concept) {
  if (!concept) return null;
  const fam = data.ads.filter((a) => a.concept && a.concept.trim().toLowerCase() === concept.trim().toLowerCase());
  const counted = fam.filter((a) => a.setup_era !== 'era1' && !['ideas', 'next', 'retest', 'testing'].includes(a.stage));
  const won = counted.filter((a) => ['pass', 'strong_pass', 'held'].includes(a.result) || ['bench', 'main', 'exhausted'].includes(a.stage));
  const lastRun = fam.map((a) => a.launched_on || '').filter(Boolean).sort().pop() || null;
  return { fam, counted: counted.length, won: won.length, era1: fam.filter((a) => a.setup_era === 'era1').length, lastRun };
}
const allAngles = (data, product) => R.anglesFor(product || data.products[0]);
async function addAngle(product, reload, say) {
  const name = (prompt('New angle name (keep the list short: only add a truly new message):', '') || '').trim();
  if (!name) return null;
  if (R.anglesFor(product).some((a) => a.toLowerCase() === name.toLowerCase())) { say('That angle already exists'); return null; }
  await be.update('products', product.id, { rules: { ...(product.rules || {}), extraAngles: [...((product.rules || {}).extraAngles || []), name] } });
  await reload(); say('Angle added'); return name;
}
function AngleExplain({ name }) {
  const hint = R.angleHint(name), ex = R.angleExamples(name);
  if (!hint) return null;
  return html`<div class="angx"><b>${name}:</b> ${hint}${ex.length ? html`<br/><span class="muted">Examples: ${ex.join(' · ')}</span>` : ''}</div>`;
}
function AngleGuide() {
  return html`<div class="angguide">${R.ANGLES.map((a) => html`<${AngleExplain} name=${a.name} />`)}</div>`;
}
// A dropdown whose options show a short explanation. Closed, it shows just the choice.
function RowSelect({ value, placeholder, options, onPick, onAdd, addLabel }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return;
    const h = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', h); document.addEventListener('touchstart', h);
    return () => { document.removeEventListener('mousedown', h); document.removeEventListener('touchstart', h); };
  }, [open]);
  const cur = options.find((o) => o.name === value);
  return html`<div class="rsel" ref=${ref}>
    <button type="button" class=${'rsel-btn' + (value ? '' : ' empty')} onClick=${() => setOpen(!open)}>
      <span>${value || placeholder}</span><span class="caret">▾</span></button>
    ${cur && cur.desc && !open && html`<div class="rsel-desc">${cur.desc}</div>`}
    ${open && html`<div class="rsel-list">
      ${options.map((o) => html`<button type="button" class=${'rsel-opt' + (o.name === value ? ' on' : '')} onClick=${() => { onPick(o.name === value ? '' : o.name); setOpen(false); }}>
        <span class="t"><b>${o.name}</b><span>${o.desc}</span></span>${o.extra || ''}</button>`)}
      ${onAdd && html`<button type="button" class="rsel-opt add" onClick=${async () => { setOpen(false); const n = await onAdd(); if (n) onPick(n); }}><span class="t"><b>${addLabel}</b></span></button>`}
    </div>`}
  </div>`;
}
function AnglePicker({ value, onPick, product, reload, say }) {
  const options = allAngles(null, product).map((c) => { const ex = R.angleExamples(c); return { name: c, desc: ex.length ? ex.slice(0, 2).join(' · ') : (R.angleHint(c) || 'Added by you') }; });
  return html`<${RowSelect} value=${value} placeholder="Choose the angle…" options=${options} onPick=${onPick} onAdd=${() => addAngle(product, reload, say)} addLabel="+ Add angle" />`;
}
const allConcepts = (data, product) => R.conceptsFor(product || (data && data.products[0]));
async function addConcept(product, reload, say) {
  const name = (prompt('New concept (a new kind of picture or video, not a new ad):', '') || '').trim();
  if (!name) return null;
  if (R.conceptsFor(product).some((a) => a.toLowerCase() === name.toLowerCase())) { say('That concept already exists'); return null; }
  await be.update('products', product.id, { rules: { ...(product.rules || {}), extraConcepts: [...((product.rules || {}).extraConcepts || []), name] } });
  await reload(); say('Concept added'); return name;
}
function ConceptPicker({ value, onPick, product, data, reload, say }) {
  const options = allConcepts(data, product).map((c) => { const info = R.conceptInfo(c); const mine = data.ads.filter((a) => a.concept === c && a.media_path).slice(0, 3);
    return { name: c, desc: info ? info.hint : 'Added by you', extra: html`<span class="minis">${mine.map((a) => html`<${Media} path=${a.media_path} type=${a.media_type} poster=${a.tags && a.tags.poster} />`)}</span>` }; });
  return html`<${RowSelect} value=${value} placeholder="Choose the concept…" options=${options} onPick=${onPick} onAdd=${() => addConcept(product, reload, say)} addLabel="+ Add concept" />`;
}

function ConceptPanel({ ad, data, reload, say, setModal }) {
  const [val, setVal] = useState(ad.concept || '');
  const [ang, setAng] = useState(ad.angle || '');
  const saveAng = async () => { if ((ang || '') === (ad.angle || '')) return; await be.update('ads', ad.id, { angle: ang.trim() || null }); await reload(); say('Angle saved'); };
  const prod = data.products.find((p) => p.id === ad.product_id);
  const angles = allAngles(data, prod);
  const save = async () => { if ((val || '') === (ad.concept || '')) return; await be.update('ads', ad.id, { concept: val.trim() || null }); await reload(); say('Concept saved'); };
  return html`<div class="panel"><div class="row"><h2>Angle</h2><span class="spacer"></span>
      <select class="inp" style="max-width:240px;min-height:34px" value=${ang} onChange=${async (e) => { const v = e.target.value; setAng(v); await be.update('ads', ad.id, { angle: v || null }); await reload(); say('Angle saved'); }} aria-label="Angle">
        <option value="">Not set</option>${[...angles, ...(ad.angle && !angles.includes(ad.angle) ? [ad.angle] : [])].map((c) => html`<option value=${c}>${c}</option>`)}</select></div>
    ${ang && html`<${AngleExplain} name=${ang} />`}
    <div class="row"><h2>Concept</h2><span class="spacer"></span>
      <select class="inp" style="max-width:240px;min-height:34px" value=${val} onChange=${async (e) => { const v = e.target.value; setVal(v); await be.update('ads', ad.id, { concept: v || null }); await reload(); say('Concept saved'); }} aria-label="Concept">
        <option value="">Not set</option>${[...allConcepts(data, prod), ...(ad.concept && !allConcepts(data, prod).includes(ad.concept) ? [ad.concept] : [])].map((c) => html`<option value=${c}>${c}</option>`)}</select></div>
    ${val && R.conceptInfo(val) && html`<div class="angx"><b>${val}:</b> ${R.conceptInfo(val).hint}</div>`}
    <${SimilarAds} ad=${ad} data=${data} setModal=${setModal} />
  </div>`;
}

function MediaGallery({ ad, setLightbox, reload, say }) {
  const tags = ad.tags || {};
  const files = [{ path: ad.media_path, type: ad.media_type, label: tags.ratio || '1:1', main: true }, ...((tags.files || []).map((x) => ({ ...x })))].filter((x) => x.path);
  const [i, setI] = useState(0);
  const cur = files[Math.min(i, files.length - 1)];
  const [busy, setBusy] = useState(false);
  const add = async (fl) => {
    if (!fl) return; setBusy(true);
    try {
      const nCards = 1 + (tags.files || []).filter((x) => /^card\b/i.test(x.label || '')).length;
      const label = prompt('Label for this file (for example 9:16 or Story):', (ad.format === 'carousel' || nCards > 1) ? 'Card ' + (nCards + 1) : '') || '';
      const path = await be.upload(`${ad.product_id}/${Date.now()}-${Math.random().toString(36).slice(2, 7)}.${extOf(fl)}`, fl);
      await be.update('ads', ad.id, { tags: { ...tags, files: [...(tags.files || []), { path, type: fl.type, label }] } }); await reload(); say('File added'); setI(files.length);
    } catch (e) { say('Could not add: ' + e.message); }
    setBusy(false);
  };
  const removeCur = async () => { if (cur.main) return; let n = 1; const left = (tags.files || []).filter((x) => x.path !== cur.path).map((x) => (/^card\b/i.test(x.label || '') ? { ...x, label: 'Card ' + (++n) } : x));
    await be.update('ads', ad.id, { tags: { ...tags, files: left } }); setI(0); await reload(); say('File removed'); };
  const makeMain = async () => {
    if (cur.main) return;
    const rest = (tags.files || []).filter((x) => x.path !== cur.path);
    const old = ad.media_path ? [{ path: ad.media_path, type: ad.media_type, label: 'Old main' }] : [];
    const t = { ...tags, files: [...old, ...rest] }; delete t.poster;
    await be.update('ads', ad.id, { media_path: cur.path, media_type: cur.type, tags: t }); setI(0); await reload(); say('Set as main');
  };
  const copyName = async () => { try { await navigator.clipboard.writeText(ad.launched_on ? displayName(ad) : ad.base_name); say('Name copied'); } catch (e) { say('Could not copy'); } };
  // Carousel: the main picture is card 1, then the files labelled "Card …". Moving one re-saves the order and the labels.
  const isCar = ad.format === 'carousel' || (tags.files || []).some((x) => /^card\b/i.test(x.label || ''));
  const deck = files.filter((x) => x.main || /^card\b/i.test(x.label || ''));
  const di = cur ? deck.findIndex((x) => x.path === cur.path) : -1;
  const moveCard = async (dir) => {
    const k = di + dir; if (di < 0 || k < 0 || k >= deck.length) return;
    const arr = deck.slice(); [arr[di], arr[k]] = [arr[k], arr[di]];
    const others = (tags.files || []).filter((x) => !/^card\b/i.test(x.label || ''));
    const t = { ...tags, files: [...arr.slice(1).map((x, j) => ({ path: x.path, type: x.type, label: 'Card ' + (j + 2) })), ...others] };
    if (arr[0].path !== ad.media_path) delete t.poster;
    await be.update('ads', ad.id, { media_path: arr[0].path, media_type: arr[0].type, tags: t });
    await reload(); setI(files.findIndex((x) => x.path === arr[k].path) >= 0 ? (k === 0 ? 0 : k) : 0); say(`Moved to card ${k + 1}`);
  };
  return html`<div class="stack" style="gap:8px">
    ${cur ? html`<${Media} big path=${cur.path} type=${cur.type} onOpen=${(url, video) => setLightbox({ url, video })} />` : html`<div class="bigmedia empty">No image yet</div>`}
    ${files.length > 1 && html`<div class="gallery">${files.map((x, j) => html`<button class=${'gthumb' + (j === i ? ' on' : '')} onClick=${() => setI(j)} title=${x.label}><${Media} path=${x.path} type=${x.type} poster=${x.main ? tags.poster : null} /><span>${isCar && (x.main || /^card\b/i.test(x.label || '')) ? 'Card ' + (deck.indexOf(x) + 1) : x.label || 'File ' + (j + 1)}</span></button>`)}</div>`}
    <div class="row">
      ${cur && html`<button class="btn sm" onClick=${() => downloadMedia(cur.path, ad.base_name + (cur.main ? '' : ' - ' + (cur.label || 'extra'))).catch((e) => say('Download failed: ' + e.message))}>Download</button>`}
      <button class="btn sm" onClick=${copyName}>Copy name</button>
      <label class="btn sm ghost">${busy ? 'Adding…' : '+ Add file'}<input type="file" accept="image/*,video/*" hidden onChange=${(e) => { add(e.target.files[0]); e.target.value = ''; }} /></label>
      ${isCar && di >= 0 && deck.length > 1 && html`<span class="carmove"><button class="btn sm" disabled=${di === 0} onClick=${() => moveCard(-1)} aria-label="Move card earlier">◀</button><span class="small">Card ${di + 1} of ${deck.length}</span><button class="btn sm" disabled=${di === deck.length - 1} onClick=${() => moveCard(1)} aria-label="Move card later">▶</button></span>`}
      ${cur && !cur.main && !(isCar && di >= 0) && html`<button class="btn sm ghost" onClick=${makeMain}>Make main</button>`}${cur && !cur.main && html`<button class="btn sm ghost danger" onClick=${removeCur}>Remove</button>`}
    </div></div>`;
}

function AdDetail(ctx) {
  const { data, adId, close, setModal, setLightbox, reload, say } = ctx;
  const ad = data.ads.find((a) => a.id === adId);
  const [confirmDel, setConfirmDel] = useState(false);
  if (!ad) return null;
  const product = data.products.find((p) => p.id === ad.product_id) || ctx.product;
  const rules = R.rulesOf(product), econ = R.econOf(product);
  const tests = data.tests.filter((t) => t.ad_id === ad.id && !isDupTest(t)).sort(byCreated);
  const active = tests.find((t) => t.status === 'active');
  const hist = ad.history || {};
  const tags = ad.tags || {};
  const family = data.ads.filter((a) => a.id !== ad.id && (a.parent_id === ad.id || a.id === ad.parent_id || (ad.parent_id && a.parent_id === ad.parent_id)));
  const decisions = data.decisions.filter((d) => d.ad_id === ad.id).sort((a, b) => String(b.day).localeCompare(String(a.day)));
  const open = (type, props) => setModal({ type, props: { adId: ad.id, ...props } });
  const log = (kind, choice, reason) => be.insert('decisions', { product_id: ad.product_id, ad_id: ad.id, kind, choice, reason: reason || '' });
  const move = async (to, note, patch) => {
    const p2 = { stage: to, ...(patch || {}) };
    if (to === 'main' && ad.stage !== 'main') p2.tags = enterMain((patch && patch.tags) || tags, R.today());
    else if (ad.stage === 'main' && to !== 'main') p2.tags = leaveMain((patch && patch.tags) || tags, R.today(), mainSinceOf(ad, data));
    if (to === 'next' && ad.stage !== 'next') p2.tags = { ...((patch && patch.tags) || tags), queue: Date.now() };
    try { await be.update('ads', ad.id, p2); }
    catch (e) { say('Could not move: ' + e.message); await reload(); return; }
    try { await closeTestFor(ad, to, data); } catch (e) { console.warn('could not close test', e); }
    try { await log('move', `Moved to ${R.stageLabel(to)}`, note); } catch (e) { console.warn('decision log failed', e); }
    await reload(); say('Moved to ' + R.stageLabel(to));
  };
  const setTag = async (k, v, msg) => { await be.update('ads', ad.id, { tags: { ...tags, [k]: v } }); await reload(); say(msg); };
  const del = async () => { await be.remove('ads', ad.id); await reload(); close(); say('Deleted'); };

  const A = (label, fn, cls) => html`<button class=${'btn ' + (cls || '')} onClick=${fn}>${label}</button>`;
  const actions = [];
  switch (ad.stage) {
    case 'next': {
      const q = data.ads.filter((a) => a.stage === 'next' && a.product_id === ad.product_id).sort((a, b) => R.queueOf(a) - R.queueOf(b));
      const pos = q.findIndex((a) => a.id === ad.id);
      actions.push(A('It went live in Meta', () => open(LaunchForm), 'primary'));
      actions.push(A(tags.review ? `Check: ${tags.review.score}/100` : 'Pre-launch check', () => open(ReviewForm)));
      if (pos > 0) actions.push(A('Move to #1', async () => { await be.update('ads', ad.id, { tags: { ...tags, queue: R.queueOf(q[0]) - 1000 } }); await reload(); say('Now #1 in Up Next'); }));
      actions.push(A('Back to Ideas', () => move('ideas', 'Not ready yet'), 'ghost'));
      actions.push(A('Straight to Main (no test)', () => open(MainForm, { mode: 'start', emergency: true }), 'ghost'));
      break;
    }
    case 'ideas':
      if (isUnnamed(ad)) { actions.push(A('Ready: name it and put in Up Next', () => setModal({ type: NameIdea, props: { adId: ad.id, to: 'next' } }), 'primary')); actions.push(A('Name it', () => setModal({ type: NameIdea, props: { adId: ad.id } }))); break; }
      actions.push(A('Ready: put in Up Next', () => move('next', 'Ready to launch'), 'primary'));
      actions.push(A(tags.review ? `Check: ${tags.review.score}/100` : 'Pre-launch check', () => open(ReviewForm)));
      actions.push(A('It went live in Meta', () => open(LaunchForm)));
      actions.push(A('Straight to Main (no test)', () => open(MainForm, { mode: 'start', emergency: true }), 'ghost'));
      break;
    case 'retest':
      actions.push(A('Queue for retest: Up Next', () => move('next', 'Queued for retest'), 'primary'));
      actions.push(A('Recycle with a fix', () => setModal({ type: AdForm, props: { mode: 'version', adId: ad.id, recycle: true } })));
      actions.push(A('It went live in Meta', () => open(LaunchForm)));
      break;
    case 'testing':
      if (!active) actions.push(A('Set start date and budget', () => open(LaunchForm), 'primary'));
      if (active && active.stage === 1 && R.today() > testEnd(active, data)) {
        // Decide day: pick the result. The one your rules say is highlighted.
        const rs = ruleFor(active, data), pk = (k) => (rs === k ? 'primary' : '');
        actions.push(A('✓ Pass → Bench', () => quickResult(active, data, 'pass', reload, say), pk('pass') || 'good'), A('~ Mid-Tier', () => quickResult(active, data, 'mid', reload, say), pk('mid')), A('✕ Fail → Failed', () => quickResult(active, data, 'fail', reload, say), pk('fail') || 'danger'));
        actions.push(A('More options (not a fair test, other date…)', () => open(FinalizeForm, { testId: active.id }), 'ghost'));
        break;
      }
      if (active) actions.push(A('Add Ads Manager file', () => setModal({ type: MetaFileModal, props: { back: ad.id } }), 'primary'));
      if (active) actions.push(A('Type results', () => open(CheckinForm, { testId: active.id })), A('Finalize', () => open(FinalizeForm, { testId: active.id })), A('Stop early', () => open(StopForm, { testId: active.id }), 'danger'));
      break;
    case 'bench':
      actions.push(A('Put in Main', () => open(MainForm, { mode: 'start' }), 'primary'));
      break;
    case 'main':
      if (active && active.stage === 2) actions.push(A('Record Main result', () => open(MainForm, { mode: 'record', testId: active.id }), 'primary'));
      actions.push(A(tags.fatiguing ? 'Not fatiguing' : 'Mark fatiguing', () => setTag('fatiguing', !tags.fatiguing, tags.fatiguing ? 'Marked running' : 'Marked fatiguing')));
      actions.push(A('Turned off: Exhausted', () => open(ExhaustForm), 'ghost'));
      break;
    case 'exhausted':
      actions.push(A('Revive to Bench', () => move('bench', 'Revived after rest', { tags: { ...tags, revivedOn: R.today(), fatiguing: false } }), 'primary'));
      break;
    case 'mid':
      actions.push(A('Recycle with a fix', () => setModal({ type: AdForm, props: { mode: 'version', adId: ad.id, recycle: true } }), 'primary'));
      actions.push(A('Retest as is: Up Next', () => move('next', 'Retest as is')));
      break;
    case 'failed':
      actions.push(A('Recycle with a fix', () => setModal({ type: AdForm, props: { mode: 'version', adId: ad.id, recycle: true } })));
      if (ad.setup_era === 'era1') actions.push(A('Move to Retest (Era 1 result)', () => move('retest', 'Era 1 result was not a fair test')));
      break;
    case 'seasonal': {
      const tg = ad.tags || {};
      if (tg.sale) {
        // You turn it off in Meta; this only logs it so the app shows it as off.
        const backOn = async () => { const t = { ...tg }; delete t.off; delete t.offReason; await be.update('ads', ad.id, { tags: t }); await be.insert('decisions', { product_id: ad.product_id, ad_id: ad.id, kind: 'move', day: R.today(), choice: 'Sale ad turned back on', reason: '' }); await reload(); say('Marked as running again'); };
        actions.push(tg.off ? A('Turned back on', backOn) : A('I turned it off in Meta', () => open(SaleOffForm), 'primary'));
      } else actions.push(A('Queue it: Up Next', () => move('next', 'Pulled from Seasonal')));
      break; }
  }
  const era = R.ERAS[ad.setup_era];
  if (LOOK === 'stocks') return html`<${StockQuote} ...${ctx} ad=${ad} product=${product} actions=${actions} tests=${tests} decisions=${decisions} family=${family} active=${active} move=${move} confirmDel=${confirmDel} setConfirmDel=${setConfirmDel} del=${del} rules=${rules} econ=${econ} />`;

  return html`<${Modal} wide title=${displayName(ad)} sub=${product.name + ' · ' + (ad.format || 'image')} onClose=${close}>
    <div class="detail">
      <div class="stack">
        <${MediaGallery} ad=${ad} ...${ctx} />
        <div class="row"><button class="btn sm" onClick=${() => setModal({ type: AdForm, props: { mode: 'edit', adId: ad.id } })}>Edit</button>
          <button class="btn sm" onClick=${() => setModal({ type: AdForm, props: { mode: 'version', adId: ad.id } })}>New version</button>
          <span class="spacer"></span>
          ${confirmDel ? html`<span class="small">Delete for good?</span><button class="btn sm danger" onClick=${del}>Delete</button><button class="btn sm ghost" onClick=${() => setConfirmDel(false)}>Keep</button>` : html`<button class="btn sm ghost danger" onClick=${() => setConfirmDel(true)}>Delete</button>`}</div>
        <${AdTimeline} ad=${ad} data=${data} reload=${reload} say=${say} />
        ${family.length > 0 && html`<div class="panel"><h2>Versions</h2>${family.map((f) => html`<button class="card" onClick=${() => setModal({ type: AdDetail, props: { adId: f.id } })}><${Media} path=${f.media_path} type=${f.media_type} /><span class="t"><span class="nm">${displayName(f)}</span><span class="ln">${R.stageLabel(f.stage)}</span></span></button>`)}</div>`}
      </div>
      <div class="stack">
        <div class="row">
          <span class="chip t-live">${R.stageLabel(ad.stage)}</span>
          ${ad.stage === 'main' && html`<span class=${'chip t-' + (tags.fatiguing ? 'mid' : 'pass')}>${tags.fatiguing ? 'Fatiguing' : 'Running'}</span>`}
          ${ad.stage === 'exhausted' && tags.offReason && html`<span class="chip t-muted">Off · ${tags.offReason}</span>`}
          ${ad.result && ['next', 'ideas', 'retest', 'mid', 'failed', 'bench'].includes(ad.stage) && !R.RESULTS[ad.result].main && html`<span class=${'chip t-' + toneOf(ad.result)}>${(R.RESULTS[ad.result] || {}).label || ad.result}</span>`}
          ${era && ad.setup_era !== 'era1' && html`<span class="chip t-muted" title=${era.note}>${era.short}</span>`}
          ${hist.oldPage && ad.setup_era !== 'era1' && html`<span class="chip t-mid">Old landing page</span>`}
          ${ad.launched_on && html`<span class="chip t-muted">Live ${ad.launched_on}</span>`}
        </div>
        ${ad.setup_era === 'era1' && html`<div class="status warn small">${R.ERAS.era1.note}</div>`}
        ${ad.stage !== 'testing' && html`<${VerdictPanel} ad=${ad} data=${data} product=${product} />`}
        ${ad.stage === 'main' && html`<${HealthPanel} ad=${ad} data=${data} product=${product} />`}
        ${(() => { const rows = rowsForAd(ad, data.meta_days); if (!rows.length) return null; const hw = healthWindow(data); const t = sumRows(rows.filter((r) => hw && r.day >= hw.a && r.day <= hw.end)), all = sumRows(rows);
          return html`<div class="panel"><h2>From your Ads Manager files</h2><div class="metrics">
            <div class="metric"><small>Last 7 days${hw ? ' · ' + R.shortDate(hw.a) + '–' + R.shortDate(hw.end) : ''}</small><b>${R.money0(t.spend)}</b></div><div class="metric"><small>7d ROAS</small><b>${R.xroas(t.roas)}</b></div><div class="metric"><small>7d CPA</small><b>${R.money(t.cpa)}</b></div>
            <div class="metric"><small>All files</small><b>${R.money0(all.spend)}</b></div><div class="metric"><small>ROAS</small><b>${R.xroas(all.roas)}</b></div><div class="metric"><small>Buys</small><b>${Math.round(all.purchases)}</b></div></div>
            ${ad.stage !== 'testing' && html`<${ProfitLine} econ=${R.econOf(product)} m=${{ purchases: all.purchases, roas: all.roas, cpa: all.cpa, aov: all.purchases ? all.revenue / all.purchases : null }} product=${product} />`}</div>`; })()}
        <${PhaseCompare} ad=${ad} data=${data} product=${product} />
        <${TrendPanel} ad=${ad} data=${data} product=${product} testFrom=${active && active.stage === 1 ? ((active.conditions || {}).spendFrom || active.start_date) : null} />
        ${actions.length > 0 && html`<div class="row">${actions}</div>`}
        <div class="row"><label class="f" style="flex-direction:row;align-items:center;gap:8px">Move to
          <select class="inp" style="width:auto;min-height:36px" value=${ad.stage} onChange=${(e) => (e.target.value === 'testing' && !active ? open(LaunchForm) : e.target.value === 'main' && ad.stage !== 'main' ? open(MainForm, { mode: 'start' }) : move(e.target.value, 'Moved by hand'))}>
            ${[...R.STAGES, ...R.SHELVES].map((s) => html`<option value=${s.key}>${s.label}</option>`)}</select></label></div>
        ${(ad.headline || ad.primary_text || ad.offer || ad.notes) && html`<div class="panel">
          ${ad.offer && html`<div class="small"><span class="muted">Offer:</span> ${offerOf(ad)}</div>`}
          ${((ad.tags || {}).aliases || []).length > 0 && html`<div class="small"><span class="muted">Old names:</span> ${ad.tags.aliases.join(' · ')}</div>`}
          <div class="small"><span class="muted">Hook:</span> ${hookOf(ad)}${(ad.tags || {}).hook ? '' : html` <span class="tiny muted">(from the name)</span>`}</div>
          ${ad.headline && html`<div class="small"><span class="muted">Headline:</span> ${ad.headline}</div>`}
          ${ad.primary_text && html`<div class="small" style="white-space:pre-wrap"><span class="muted">Primary text:</span> ${ad.primary_text}</div>`}
          ${ad.notes && html`<div class="small" style="white-space:pre-wrap"><span class="muted">Notes:</span> ${ad.notes}</div>`}</div>`}
        <${ConceptPanel} key=${ad.id + (ad.concept || '')} ad=${ad} ...${ctx} />
        ${hist.spend != null && html`<div class="panel"><h2>History</h2>
          <div class="metrics"><div class="metric"><small>Spend</small><b>${R.money0(hist.spend)}</b></div><div class="metric"><small>Buys</small><b>${hist.purchases}</b></div>
          <div class="metric"><small>CPA</small><b>${R.money(hist.cpa)}</b></div><div class="metric"><small>ROAS</small><b>${R.xroas(hist.roas)}</b></div>${hist.ran && html`<div class="metric"><small>Ran</small><b style="font-size:12.5px">${hist.ran}</b></div>`}</div>
          ${hist.ruleLabel && html`<div class="small muted">Rules on lifetime numbers: ${hist.ruleLabel}</div>`}
          ${hist.yourNote && html`<div class="status live">Your note: ${hist.yourNote}</div>`}
          ${hist.context && html`<div class="small muted">${hist.context}</div>`}</div>`}
        ${tests.map((t) => html`<${TestPanel} key=${t.id} ...${ctx} test=${t} rules=${rules} econ=${econ} />`)}
        ${decisions.length > 0 && html`<div class="panel"><h2>Decisions</h2><div class="list">${decisions.map((d) => html`<${DecisionRow} key=${d.id} d=${d} reload=${reload} say=${say} />`)}</div></div>`}
      </div>
    </div>
  <//>`;
}

// One decision in the log. The note can be fixed or the entry removed.
function DecisionRow({ d, reload, say }) {
  const [edit, setEdit] = useState(false); const [txt, setTxt] = useState(d.reason || ''); const [busy, setBusy] = useState(false);
  const save = async () => { setBusy(true); try { await be.update('decisions', d.id, { reason: txt.trim() }); await reload(); setEdit(false); say('Note updated'); } catch (e) { say('Could not save: ' + e.message); } setBusy(false); };
  const del = async () => { if (!confirm('Delete this entry from the log?')) return; try { await be.remove('decisions', d.id); await reload(); say('Entry deleted'); } catch (e) { say('Could not delete: ' + e.message); } };
  return html`<div class="li" style="align-items:flex-start"><span class="mono small muted">${R.shortDate(d.day)}</span>
    <span class="grow small"><b>${d.choice}</b>${!edit && d.reason ? ' · ' + d.reason : ''}
      ${edit && html`<textarea class="inp" style="width:100%;min-height:80px;margin-top:6px" value=${txt} onInput=${(e) => setTxt(e.target.value)} placeholder="Note"></textarea>
        <div class="row" style="margin-top:6px"><button class="btn sm primary" disabled=${busy} onClick=${save}>Save note</button><button class="btn sm ghost" onClick=${() => { setTxt(d.reason || ''); setEdit(false); }}>Cancel</button><span class="spacer"></span><button class="link small" style="color:var(--fail)" onClick=${del}>Delete entry</button></div>`}</span>
    ${!edit && html`<button class="link small" onClick=${() => setEdit(true)}>Edit</button>`}</div>`;
}

// Profit view: real numbers vs. break-even at this ad's own average order. Separate from the test rule.
function ProfitLine({ econ, m, product }) {
  if (!m || !m.purchases) return null;
  if (!econ.opBE) return html`<div class="status small">Break-even: costs not set for ${product ? product.name : 'this product'}. Add them in Rules.</div>`;
  const v = R.vsBreakEven(econ, m); if (!v || v.missing) return null;
  return html`<div class=${'status small ' + (v.band === 'above' ? 'good' : v.band === 'below' ? 'bad' : 'warn')}>
    <b>${v.label}</b> (${v.diff >= 0 ? '+' : ''}${v.diff.toFixed(1)}%) · ${R.money(v.perOrder >= 0 ? v.perOrder : -v.perOrder)} ${v.perOrder >= 0 ? 'profit' : 'loss'} per order after ads<br/>
    <span class="tiny">It's at ${R.xroas(m.roas)} vs your ${product ? product.name + ' ' : ''}break-even of ${R.xroas(v.be.roas)} (estimate). Orders average ${R.money(v.V)}, so break-even CPA is about ${R.money(v.be.cpa)}; it's at ${R.money(m.cpa)}.</span></div>`;
}

// Prediction scoreboard: your pass/mid/fail guess before the numbers come in, scored against the 7-day result.
// A guess only counts if it was made by day 2, before the results could sway it.
const GUESSES = [['pass', 'Pass'], ['mid', 'Mid'], ['fail', 'Fail']];
const actualOf = (r) => (r === 'pass' || r === 'strong_pass' ? 'pass' : r === 'mid' ? 'mid' : r === 'fail' ? 'fail' : null);
const guessCounts = (t) => { const c = t.conditions || {}; return c.guess && (!c.guessDay || !t.start_date || c.guessDay <= R.addDays(t.start_date, 1)); };
function GuessPicker({ value, onPick }) {
  return html`<div class="seg sm" role="group" aria-label="Your guess">${GUESSES.map(([k, l]) => html`<button type="button" class=${value === k ? 'on' : ''} onClick=${() => onPick(value === k ? '' : k)}>${l}</button>`)}</div>`;
}
function Scoreboard({ data }) {
  const done = data.tests.filter((t) => t.stage === 1 && t.status !== 'active' && guessCounts(t) && actualOf(t.result) && !isDupTest(t));
  const open = data.tests.filter((t) => t.stage === 1 && t.status === 'active' && (t.conditions || {}).guess).length;
  if (!done.length) return html`<section class="panel"><h2>Prediction scoreboard</h2><div class="small muted">When you launch a test, guess Pass, Mid or Fail. Once results are in, this shows how often your gut is right and which ads fool you.${open ? ` ${open} guess${open === 1 ? '' : 'es'} waiting on results.` : ''}</div></section>`;
  const right = done.filter((t) => t.conditions.guess === actualOf(t.result));
  const by = GUESSES.map(([k, l]) => { const g = done.filter((t) => t.conditions.guess === k); return { k, l, n: g.length, ok: g.filter((t) => actualOf(t.result) === k).length }; }).filter((x) => x.n);
  const wrongBy = {}; for (const t of done.filter((t) => t.conditions.guess !== actualOf(t.result))) { const ad = data.ads.find((a) => a.id === t.ad_id); const k = (ad && ad.angle) || 'No angle'; wrongBy[k] = (wrongBy[k] || 0) + 1; }
  const fool = Object.entries(wrongBy).sort((a, b) => b[1] - a[1])[0];
  const recent = done.slice().sort((a, b) => String(b.start_date).localeCompare(String(a.start_date))).slice(0, 6);
  return html`<section class="panel"><h2>Prediction scoreboard</h2>
    <div class="mp-tiles">
      <div class="mp-tile"><small>Your gut</small><b class=${right.length / done.length >= 0.5 ? 'good' : ''}>${Math.round(right.length / done.length * 100)}%</b><span>${right.length} of ${done.length} right${open ? ` · ${open} waiting` : ''}</span><span>Guessing at random gets about 33%.</span></div>
      ${by.map((x) => html`<div class="mp-tile"><small>When you said ${x.l}</small><b>${x.ok} of ${x.n}</b><span>were ${x.l}</span></div>`)}
      ${fool && fool[1] >= 2 && html`<div class="mp-tile"><small>Fools you most</small><b style="font-size:16px">${fool[0]}</b><span>${fool[1]} wrong guesses</span></div>`}
    </div>
    <div class="list">${recent.map((t) => { const ad = data.ads.find((a) => a.id === t.ad_id), ok = t.conditions.guess === actualOf(t.result); return html`<div class="li small"><span class=${ok ? 'good' : 'bad'}>${ok ? '✓' : '✗'}</span><span class="grow">${ad ? displayName(ad) : 'Ad'}</span><span class="muted">guessed ${t.conditions.guess}, was ${actualOf(t.result)}</span></div>`; })}</div>
    <div class="tiny muted">Only guesses made by day 2 count. Insufficient and not-fair results are left out.</div>
  </section>`;
}
function TestPanel({ data, test, rules, econ, setModal, reload, say }) {
  const cps = data.checkpoints.filter((c) => c.test_id === test.id).sort((a, b) => a.day - b.day);
  const ad = data.ads.find((a) => a.id === test.ad_id);
  const st = R.testStatus(test, cps, rules, econ.aov, test.stage === 1 ? liveFor(test, ad, data) : null);
  const m = st.m, dg = R.diagnose(m);
  const vb = m ? R.vsBreakEven(econ, m) : null;
  const hideOld = test.status !== 'active' && test.stage === 1 && !!(runsFor(test, ad, data) || {}).d7; // the Day-7 / full-run blocks replace it
  const c = test.conditions || {};
  // Your guess shows instantly; it saves in the background (a full reload made clicks feel ignored).
  const [guess, setGuess] = useState(c.guess || '');
  const pickGuess = (g) => { setGuess(g); const n = { ...c, guess: g || undefined, guessDay: g ? (c.guess && c.guessDay ? c.guessDay : R.today()) : undefined }; be.update('tests', test.id, { conditions: n }).then(() => reload()).catch(() => { setGuess(c.guess || ''); say('Could not save your guess'); }); };
  return html`<div class=${'panel' + (test.status === 'active' ? ' accent' : '')}>
    <div class="row"><h2>${test.stage === 2 ? 'Stage 2 · Main' : 'Stage 1 test'}</h2><span class="spacer"></span>
      <span class="muted small">${test.start_date ? 'Day 1: ' + test.start_date : ''}${(test.conditions || {}).spendFrom ? ' (live from ' + test.conditions.spendFrom + ')' : ''}${test.budget ? ' · $' + test.budget + '/day' : ''}</span>
      <button class="link small" onClick=${() => setModal({ type: EditTestForm, props: { testId: test.id, adId: test.ad_id } })}>Edit</button></div>
    ${test.stage === 1 && test.status === 'active' && html`<div class="row small" style="gap:8px;flex-wrap:wrap"><span class="muted">Your guess:</span><${GuessPicker} value=${guess} onPick=${pickGuess} />${guess && c.guess && !guessCounts(test) ? html`<span class="tiny muted">Made after day 2, so it won't count on the scoreboard.</span>` : !guess ? html`<span class="tiny muted">${R.testDay(test) > 2 ? "Past day 2, so a guess now won't count." : 'Guess by day 2 for it to count.'}</span>` : ''}</div>`}
    ${test.stage === 1 && test.status !== 'active' && c.guess && actualOf(test.result) && html`<div class="small">${c.guess === actualOf(test.result) ? html`<span class="good">✓</span>` : html`<span class="bad">✗</span>`} You guessed ${c.guess}; it was ${actualOf(test.result)}.</div>`}
    ${test.status === 'active' && test.stage === 1 && html`<div class=${'status ' + (st.final || st.onTrack ? 'good' : st.early ? 'bad' : st.behind || st.kept ? 'warn' : 'live')}>${st.text}
      ${st.early && html`<div class="row" style="margin-top:8px"><button class="btn sm" onClick=${async () => { await be.update('tests', test.id, { conditions: { ...(test.conditions || {}), keepRunning: R.today() } }); await be.insert('decisions', { product_id: test.product_id, ad_id: test.ad_id, test_id: test.id, kind: 'keep', day: R.today(), choice: 'Kept running after Pause? alert', reason: '' }); await reload(); say('Keeping it running'); }}>Keep running</button><button class="btn sm ghost" style="color:var(--fail)" onClick=${() => setModal({ type: StopForm, props: { testId: test.id } })}>Stop early</button></div>`}
      ${st.kept && html`<button class="link small" style="display:block;margin-top:6px" onClick=${async () => { const c = { ...(test.conditions || {}) }; delete c.keepRunning; await be.update('tests', test.id, { conditions: c }); await reload(); say('Alert back on'); }}>Undo: show the Pause? alert again</button>`}</div>`}
    ${test.status !== 'active' && test.result && html`<div class=${'status ' + (toneOf(test.result) === 'pass' ? 'good' : toneOf(test.result) === 'fail' ? 'bad' : 'warn')}><b>${(R.RESULTS[test.result] || {}).label || test.result}</b>${test.result_reason ? ' · ' + test.result_reason : ''}${test.override_reason ? html`<br/><span class="small">Your call: ${test.override_reason}</span>` : ''}</div>`}
    ${test.stage === 1 && (() => {
      const rr = runsFor(test, ad, data); if (!rr) return null;
      const done = test.status !== 'active';
      if (!done && !(rr.windowDone && rr.after && rr.after.spend)) return null;
      const lc = done && lateChange(test, rr, ad), tr = trendAfter(rr);
      const ack = async () => { await be.update('tests', test.id, { conditions: { ...(test.conditions || {}), lateAck: lc.now } }); await reload(); say('Kept as filed'); };
      return html`<div class="stack" style="gap:8px">
        <${RunBlock} title="Day-7 result" sub=${`${R.shortDate(rr.from)} to ${R.shortDate(rr.end)}${rr.from < test.start_date ? ' (incl. partial launch day)' : ''}`} m=${rr.d7} />
        <${RunBlock} title=${done ? 'Full run' : 'Full run so far'} sub=${`${R.shortDate(rr.from)} to ${rr.lastDay ? R.shortDate(rr.lastDay) : '—'}${rr.off ? ' · turned off ' + R.shortDate(rr.off) : ''}`} m=${rr.full} />
        ${rr.after && rr.after.spend > 0 && html`<div class="small muted">After day 7: ${R.money(rr.after.spend)} spent, ${rr.after.purchases} buys, ${R.xroas(rr.after.roas)} ROAS.${tr ? ' ' + tr + '.' : ''}</div>`}
        ${done && slipped(test, rr) && html`<div class="status bad small"><b>${SLIP_TEXT}</b></div>`}
        ${lc && html`<div class="status warn small"><b>Newer files changed the Day-7 result.</b> When you finalized, your rules said ${R.RESULTS[lc.was].label}. With the latest numbers they say ${R.RESULTS[lc.now].label}. Your saved result hasn't been changed.
          <div class="row" style="margin-top:6px"><button class="btn sm" onClick=${() => setModal({ type: FinalizeForm, props: { testId: test.id } })}>Review and re-file</button><button class="btn sm ghost" onClick=${ack}>Keep as filed</button></div></div>`}
      </div>`; })()}
    ${test.stage === 1 && test.status === 'stopped' && !test.result && html`<div class="row"><span class="small muted grow">This test was closed without a result.</span><button class="btn sm" onClick=${() => setModal({ type: FinalizeForm, props: { testId: test.id } })}>Record result</button></div>`}
    ${m && !hideOld && html`<div class="metrics">
      <div class="metric"><small>Spend</small><b>${R.money(m.spend)}</b></div><div class="metric"><small>Buys</small><b>${m.purchases}</b></div>
      <div class=${'metric ' + (m.cpa != null ? (m.cpa <= rules.passACpa ? 'good' : 'bad') : '')}><small>CPA</small><b>${R.money(m.cpa)}</b></div>
      <div class=${'metric ' + (m.roas != null ? (vb && vb.band === 'above' ? 'good' : vb && vb.band === 'below' ? 'bad' : '') : '')}><small>ROAS${m.revenueEstimated ? '*' : ''}</small><b>${R.xroas(m.roas)}</b></div>
      <div class="metric"><small>Avg order</small><b>${R.money(m.aov)}</b></div><div class="metric"><small>CTR</small><b>${R.pct(m.ctr)}</b></div>
      ${m.hookRate != null && html`<div class="metric"><small>Hook rate</small><b>${R.pct(m.hookRate)}</b></div>`}</div>`}
    ${test.stage === 1 && html`<${ProfitLine} econ=${econ} m=${hideOld ? runsFor(test, ad, data).full : m} product=${data.products.find((p) => p.id === test.product_id)} />`}
    ${m && m.aov != null && m.aov < econ.aov * 0.9 && html`<div class="status warn">Orders on this ad average ${R.money(m.aov)}, under your ${R.money(econ.aov)} average. The offer may be pulling order size down.</div>`}
    ${dg && dg.steps.length > 0 && html`<div class="stack" style="gap:6px">${dg.steps.map((s) => html`<div class="meter"><span>${s.label}</span><span class="trk"><i style=${`width:${Math.min(100, s.value * (s.key === 'stop' ? 30 : s.key === 'cart' ? 3 : 1.6))}%;background:${s.ok ? 'var(--pass)' : 'var(--mid)'}`}></i></span><span class="mono" style="text-align:right">${s.value.toFixed(1)}%</span></div>`)}
      ${dg.advice && html`<span class="small" style="color:var(--mid)">${dg.advice}</span>`}</div>`}
    ${cps.length > 0 && html`<div class="tscroll"><table class="t"><thead><tr><th>Check-in</th><th>Spend</th><th>Buys</th><th>CPA</th><th>ROAS</th><th>CTR</th><th></th></tr></thead><tbody>
      ${cps.map((cp) => { const mm = R.metrics(cp, econ.aov); return html`<tr><td>Day ${cp.day}</td><td>${R.money(mm.spend)}</td><td>${mm.purchases}</td><td>${R.money(mm.cpa)}</td><td>${R.xroas(mm.roas)}</td><td>${R.pct(mm.ctr)}</td><td>${test.status === 'active' && html`<button class="link small" onClick=${() => setModal({ type: CheckinForm, props: { adId: test.ad_id, testId: test.id, day: cp.day } })}>Edit</button>`}</td></tr>`; })}
    </tbody></table></div>`}
    ${(c.landingPage || c.enhancements != null || c.method) && html`<div class="tiny muted">Conditions: ${[c.method, c.landingPage, c.enhancements ? 'creative enhancements ON' : c.enhancements === false ? 'enhancements off' : null, c.shopAds ? 'Shop ads ON' : null, c.productMismatch ? 'product in ad ≠ page' : null, c.emergency ? 'emergency, no test' : null].filter(Boolean).join(' · ')}</div>`}
  </div>`;
}

// ---------- forms ----------
const FMT_PREFIX = { image: 'IMG', video: 'VID', carousel: 'CAR' };
const buildName = (f) => [FMT_PREFIX[f.format] || 'IMG', f.short.trim() || '…', f.variant.trim(), 'V' + (f.v || 1)].filter(Boolean).join(' | ');
function AdForm(ctx) {
  const { data, product, mode, adId, recycle, close, reload, say, setModal, saleId } = ctx;
  const src = adId ? data.ads.find((a) => a.id === adId) : null;
  const sale = saleId ? planOf(data).steps.find((x) => x.id === saleId) : null;
  const [cards, setCards] = useState([]);
  const bumpV = (n) => /V\d+\s*$/i.test(n) ? n.replace(/V(\d+)\s*$/i, (_, d) => 'V' + (+d + 1)) : n + ' | V2';
  const init = mode === 'new'
    ? { base_name: '', short: '', variant: '', v: 1, format: 'image', angle: '', offer: OFFERS[0], headline: '', primary_text: '', notes: '', concept: '', hook: '', ratio: '1:1' }
    : { ...src, offer: offerOf(src), hook: (src.tags || {}).hook || '', ratio: (src.tags || {}).ratio || '1:1', aliasText: (((src.tags || {}).aliases) || []).join('\n'), short: '', variant: '', base_name: mode === 'version' ? bumpV(src.base_name) : src.base_name, notes: mode === 'version' ? (recycle ? 'Recycled. The fix: ' : 'What changed: ') : src.notes };
  const [f, setF] = useState({ ...init, product_id: src ? src.product_id : saleId ? ((data.products.find((p) => p.kind === 'crew') || data.products[0]) || product).id : product.id }); const [file, setFile] = useState(null); const [story, setStory] = useState(null); const [busy, setBusy] = useState(false); const [upNext, setUpNext] = useState(false);
  const hasStory = src && ((src.tags || {}).files || []).some((x) => x.label === '9:16');
  const [custom, setCustom] = useState(mode !== 'new' || !!sale);
  const [more, setMore] = useState(mode === 'edit' && !!(src.headline || src.primary_text || src.notes || src.concept));
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const name = custom ? f.base_name : buildName(f);
  const cs = conceptStats(data, f.concept);
  const pickFile = (fl) => { setFile(fl); if (fl) { const fmt = /^video/.test(fl.type) ? 'video' : 'image'; setF((o) => ({ ...o, format: o.format === 'carousel' ? 'carousel' : fmt, short: o.short || fl.name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim() })); } };
  // Several files picked at once = a carousel: the first is the main picture, the rest are its cards.
  const pickFiles = (list) => { const fs = [...(list || [])]; pickFile(fs[0] || null); setCards(fs.slice(1)); if (fs.length > 1) setF((o) => ({ ...o, format: 'carousel' })); };
  // Ad names in your Meta files that aren't in the app yet (newest first), so a sale ad can be picked instead of typed.
  const unknownNames = useMemo(() => { const known = new Set(data.ads.flatMap((a) => namesOf(a))), saleLoose = new Set(data.ads.filter((a) => a.stage === 'seasonal').flatMap((a) => namesOf(a).map(looseName))), seen = new Map();
    for (const r of data.meta_days || []) { const k = normName(r.ad_name); if (!known.has(k) && !saleLoose.has(looseName(k)) && (!seen.has(k) || seen.get(k).day < r.day)) seen.set(k, r); }
    return [...seen.values()].sort((a, b) => b.day.localeCompare(a.day)).slice(0, 40).map((r) => r.ad_name); }, [data]);
  const save = async () => {
    if (!name.trim() || name.includes('…')) { say('Give the ad a short name.'); return; }
    setBusy(true);
    try {
      const pidUse = src ? src.product_id : (sale ? f.product_id : product.id);
      let media_path = mode === 'new' ? null : src.media_path, media_type = mode === 'new' ? null : src.media_type;
      const tags = mode === 'edit' ? { ...(src.tags || {}) } : {};
      if (file) {
        const stamp = `${pidUse}/${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        media_path = await be.upload(`${stamp}.${extOf(file)}`, file); media_type = file.type; delete tags.poster;
        { try { const pb = await thumbOf(file); tags.poster = await be.upload(`${stamp}.poster.jpg`, new File([pb], 'poster.jpg', { type: 'image/jpeg' })); } catch (e) { /* optional */ } }
      } else if (mode === 'version' && src.tags && src.tags.poster) tags.poster = src.tags.poster;
      if (mode === 'version' && !file && src.tags && src.tags.files) tags.files = src.tags.files;
      for (let k = 0; k < cards.length; k++) { const c = cards[k]; const cp = await be.upload(`${pidUse}/${Date.now()}-${Math.random().toString(36).slice(2, 7)}-c${k + 2}.${extOf(c)}`, c); tags.files = [...(tags.files || []), { path: cp, type: c.type, label: 'Card ' + (k + 2) }]; }
      if (story) {
        const sp = await be.upload(`${pidUse}/${Date.now()}-${Math.random().toString(36).slice(2, 7)}-916.${extOf(story)}`, story);
        tags.files = [...(tags.files || []).filter((x) => x.label !== '9:16'), { path: sp, type: story.type, label: '9:16' }];
      }
      if ((f.hook || '').trim()) tags.hook = f.hook.trim(); else delete tags.hook;
      if (f.ratio === '4:5') tags.ratio = '4:5'; else delete tags.ratio; // main (feed) file: 1:1 or 4:5
      if (mode === 'edit') { // renamed: remember the old name so Ads Manager files under it still count
        let al = String(f.aliasText || '').split('\n').map((x) => x.trim()).filter(Boolean);
        if (name.trim() !== src.base_name) al.push(src.base_name);
        al = [...new Set(al)].filter((x) => normName(x) !== normName(name.trim()));
        if (al.length) tags.aliases = al; else delete tags.aliases;
      }
      const row = { base_name: name.trim(), format: f.format, angle: f.angle || null, offer: f.offer, headline: f.headline, primary_text: f.primary_text, notes: f.notes, concept: f.concept || null, media_path, media_type, tags };
      if (mode === 'edit') { await be.update('ads', src.id, { ...row, product_id: f.product_id }); await reload(); close(); say(f.product_id !== src.product_id ? 'Moved to ' + ((data.products.find((p) => p.id === f.product_id) || {}).name || 'other product') : 'Saved'); return; }
      if (sale) { const ins = await be.insert('ads', { ...row, tags: { ...(row.tags || {}), season: sale.name || 'Sale', sale: sale.id }, product_id: pidUse, stage: 'seasonal', version: 1, parent_id: null, history: {} });
        await reload(); say(`Added to ${sale.name || 'the sale'}`); setModal({ type: AdDetail, props: { adId: ins.id } }); return; }
      if (upNext) row.tags = { ...(row.tags || {}), queue: Date.now() };
      const ins = await be.insert('ads', { ...row, product_id: pidUse, stage: upNext ? 'next' : 'ideas', version: mode === 'version' ? (src.version || 1) + 1 : 1, parent_id: mode === 'version' ? src.id : null, history: {} });
      await reload(); say(upNext ? 'Added to Up Next' : mode === 'version' ? 'New version added to Ideas' : 'Added to Ideas');
      setModal({ type: AdDetail, props: { adId: ins.id } });
    } catch (e) { say('Could not save: ' + e.message); }
    setBusy(false);
  };
  return html`<${Modal} title=${sale ? `${sale.name || 'Sale'} ad` : mode === 'new' ? 'New ad' : mode === 'edit' ? 'Edit ad' : recycle ? 'Recycle with a fix' : 'New version'} sub=${sale ? 'Tracked on its own: not a test, and not counted in Main' : mode === 'new' ? product.name : src.base_name} onClose=${close}>
    <div class="form">
      ${mode === 'edit' && !(src && src.stage === 'seasonal') && html`<${Field} full label="Product (which product the ad shows)"><select value=${f.product_id} onChange=${set('product_id')}>${data.products.filter((p) => !p.archived).map((p) => html`<option value=${p.id}>${p.name}</option>`)}</select><//>`}
      <div class="f fdiv"><div class="row" style="gap:8px;align-items:center;justify-content:space-between"><span>${mode === 'edit' ? `Replace ${f.ratio} (feed, optional)` : `${f.ratio} (feed) · main`}</span>
        <div class="seg sm" role="group" aria-label="Feed size">${['1:1', '4:5'].map((r) => html`<button type="button" class=${f.ratio === r ? 'on' : ''} onClick=${() => setF({ ...f, ratio: r })}>${r}</button>`)}</div></div>
        <input type="file" multiple accept="image/*,video/*" onChange=${(e) => pickFiles(e.target.files)} />
        <span class="tiny muted">${cards.length ? `Carousel: ${cards.length + 1} cards` : 'Carousel? Pick all its pictures at once (in order).'}</span></div>
      <${Field} label=${hasStory ? 'Replace 9:16 (Stories / Reels)' : '9:16 (Stories / Reels) · optional'}><input type="file" accept="image/*,video/*" onChange=${(e) => setStory(e.target.files[0] || null)} /><//>
      ${!custom ? html`
        <${Field} label="Format"><select value=${f.format} onChange=${set('format')}><option value="image">Image</option><option value="video">Video</option><option value="carousel">Carousel</option></select><//>
        <${Field} label="What it says (short)"><input value=${f.short} onInput=${set('short')} placeholder="$6 Each" /><//>
        <${Field} label="Variant (optional)"><input value=${f.variant} onInput=${set('variant')} placeholder="Olive" /><//>
        <div class="namepreview full"><span class="tiny muted">Name in Ads Manager</span><b class="mono">${name}</b><button class="link small" onClick=${() => { setF({ ...f, base_name: name.replace('…', '') }); setCustom(true); }}>Edit name</button></div>`
      : html`<${Field} full label=${sale ? 'Name, exactly as in Ads Manager' : 'Name, exactly as in Ads Manager (the launch date is added when it goes live)'}><input list="adl-unknown" value=${f.base_name} onInput=${set('base_name')} placeholder=${unknownNames.length ? 'Type or pick a name from your Meta files' : ''} /><datalist id="adl-unknown">${unknownNames.map((n) => html`<option value=${n} />`)}</datalist><//>
        ${sale && html`<${Field} label="Format"><select value=${f.format} onChange=${set('format')}><option value="image">Image</option><option value="video">Video</option><option value="carousel">Carousel</option></select><//>`}`}
      <div class="full pickpair"><div><div class="tiny muted" style="margin-bottom:6px">Angle: what it says</div><${AnglePicker} value=${f.angle} onPick=${(v) => setF({ ...f, angle: v })} product=${data.products.find((p) => p.id === f.product_id) || product} reload=${reload} say=${say} /></div>
      <div><div class="tiny muted" style="margin-bottom:6px">Concept: what it shows</div><${ConceptPicker} value=${f.concept || ''} onPick=${(v) => setF({ ...f, concept: v })} product=${data.products.find((p) => p.id === f.product_id) || product} data=${data} reload=${reload} say=${say} />
        ${cs && cs.counted > 0 && html`<div class="tiny muted" style="margin-top:6px">${f.concept}: ${cs.won} of ${cs.counted} worked since Era 1.</div>`}</div></div>
      <button type="button" class="link small full" style="text-align:left" onClick=${() => setMore(!more)}>${more ? '− Fewer details' : '+ More details (offer, hook, headline, text, notes)'}</button>
      ${more && html`
        <${Field} label="Offer"><select value=${f.offer || OFFERS[0]} onChange=${set('offer')}>${OFFERS.map((o) => html`<option value=${o}>${o}</option>`)}</select><//>
        <${Field} label="Hook (the words people see first)"><input value=${f.hook || ''} onInput=${set('hook')} placeholder=${hookOf({ base_name: name, tags: {} })} /><//>
        <${Field} full label="Headline"><input value=${f.headline || ''} onInput=${set('headline')} /><//>
        <${Field} full label="Primary text"><textarea value=${f.primary_text || ''} onInput=${set('primary_text')}></textarea><//>
        <${Field} full label="Notes"><textarea value=${f.notes || ''} onInput=${set('notes')}></textarea><//>
        ${mode === 'edit' && html`<${Field} full label="Old names, one per line (files under these still count for this ad)"><textarea value=${f.aliasText || ''} onInput=${set('aliasText')} placeholder="Renaming the ad adds its old name here automatically"></textarea><//>`}`}
    </div>
    ${mode !== 'edit' && !sale && html`<label class="chk"><input type="checkbox" checked=${upNext} onChange=${(e) => setUpNext(e.target.checked)} /> Ready to launch: put it in Up Next (otherwise it goes to Ideas)</label>`}
    <div class="row"><button class="btn primary" disabled=${busy} onClick=${save}>${busy ? 'Saving…' : sale ? `Add to ${sale.name || 'sale'}` : upNext ? 'Save to Up Next' : 'Save to Ideas'}</button><button class="btn ghost" onClick=${close}>Cancel</button></div>
  <//>`;
}

function LaunchForm(ctx) {
  const { data, adId, close, reload, say } = ctx;
  const ad = data.ads.find((a) => a.id === adId); const product = data.products.find((p) => p.id === ad.product_id);
  const rules = R.rulesOf(product);
  const live = data.tests.filter((t) => t.status === 'active' && t.stage === 1);
  const spendLive = live.reduce((s, t) => s + (+t.budget || 0), 0);
  const [f, setF] = useState({ date: R.today(), partial: false, budget: rules.stage1Budget, days: rules.plannedDays, method: R.TEST_METHODS[0], landingPage: 'Current page (Mar 2026+)', enhancements: false, shopAds: false, guess: '' });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const warns = [];
  if (live.length >= rules.slots) warns.push(`This will be test ${live.length + 1} with ${rules.slots} slots. That’s allowed: it shows as ${live.length + 1}/${rules.slots} until one finishes.`);
  if (spendLive + (+f.budget || 0) > rules.testingCap) warns.push(`Testing spend would be $${spendLive + (+f.budget || 0)}/day, over your $${rules.testingCap} cap.`);
  if (rules.weekendLock && R.isWeekendLock()) warns.push('Weekend lock is on (Friday night to Sunday).');
  if (f.enhancements) warns.push('Creative enhancements ON: Meta will change your ad, so the result says less about your creative.');
  // Day 1 is the first full day. A partial day before it still counts toward spend and purchases.
  const spendFrom = f.partial ? R.addDays(f.date, -1) : f.date;
  const dayNow = Math.max(0, R.daysBetween(f.date, R.today()) + 1);
  const [saving, setSaving] = useState(false);
  const go = async () => {
    if (saving) return; setSaving(true);
    // One live test per ad: a new launch replaces any open one (also stops double-clicks making two).
    for (const t of data.tests.filter((x) => x.ad_id === ad.id && x.stage === 1 && x.status === 'active')) await be.update('tests', t.id, { status: 'stopped', result_reason: 'Replaced by a new launch.' });
    await be.insert('tests', { ad_id: ad.id, product_id: ad.product_id, stage: 1, start_date: f.date, planned_days: +f.days || rules.plannedDays, budget: +f.budget || null, status: 'active', conditions: { method: f.method, landingPage: f.landingPage, enhancements: f.enhancements, shopAds: f.shopAds, productMismatch: !!f.mismatch, ...(f.partial ? { spendFrom } : {}), ...(f.guess ? { guess: f.guess, guessDay: R.today() } : {}) } });
    await be.update('ads', ad.id, { stage: 'testing', launched_on: spendFrom, setup_era: R.eraOf(spendFrom), tags: { ...(ad.tags || {}), ready: false } });
    await be.insert('decisions', { product_id: ad.product_id, ad_id: ad.id, kind: 'launch', choice: `Launched at $${f.budget}/day`, day: spendFrom });
    await reload(); close(); say(dayNow > 1 ? `Test tracked. Today is day ${Math.min(dayNow, +f.days || rules.plannedDays)}.` : 'Test started. Name now shows the launch date.');
  };
  return html`<${Modal} title="It went live in Meta" sub=${ad.base_name} onClose=${close}>
    ${warns.length > 0 && html`<div class="banner"><ul style="margin:0;padding-left:18px">${warns.map((w) => html`<li>${w}</li>`)}</ul></div>`}
    <div class="form">
      <${Field} label="First full day of spend (day 1)"><input type="date" value=${f.date} onInput=${set('date')} /><//>
      <label class="chk full"><input type="checkbox" checked=${f.partial} onChange=${set('partial')} /> It went live partway through ${R.shortDate(R.addDays(f.date, -1))}. That day isn't one of the ${+f.days || rules.plannedDays} days, but its spend and sales are added to the totals.</label>
      <div class="status small full">Day 1 is ${R.shortDate(f.date)}. Day ${+f.days || rules.plannedDays} is ${R.shortDate(R.addDays(f.date, (+f.days || rules.plannedDays) - 1))}.${f.partial ? ` Plus the partial day ${R.shortDate(R.addDays(f.date, -1))}.` : ''}</div>
      ${dayNow > 1 && html`<div class="status live small full">Today is day ${dayNow} of this test.${f.partial ? ` Name date will be ${R.shortDate(spendFrom)}.` : ''}</div>`}
      <${Field} label="Budget ($/day)"><input inputmode="decimal" value=${f.budget} onInput=${set('budget')} /><//>
      <${Field} label="Test window (days)"><input inputmode="numeric" value=${f.days} onInput=${set('days')} /><//>
      <${Field} label="How you're testing it"><select value=${f.method} onChange=${set('method')}>${R.TEST_METHODS.filter((m) => !m.startsWith('Straight')).map((m) => html`<option>${m}</option>`)}</select><//>
      <${Field} full label="Landing page"><input value=${f.landingPage} onInput=${set('landingPage')} /><//>
      <label class="chk full"><input type="checkbox" checked=${f.enhancements} onChange=${set('enhancements')} /> Advantage+ creative enhancements on</label>
      <label class="chk full"><input type="checkbox" checked=${f.shopAds} onChange=${set('shopAds')} /> Shop ads on</label>
      <label class="chk full"><input type="checkbox" checked=${f.mismatch} onChange=${set('mismatch')} /> The ad shows a different product than the page it links to</label>
      <div class="full row small" style="gap:8px;flex-wrap:wrap"><span>Your guess (optional):</span><${GuessPicker} value=${f.guess} onPick=${(g) => setF({ ...f, guess: g })} /><span class="tiny muted">Scored on the Learnings page.</span></div>
    </div>
    <div class="row"><button class="btn primary" disabled=${saving} onClick=${go}>Start test</button><button class="btn ghost" onClick=${close}>Cancel</button></div>
  <//>`;
}

function EditTestForm(ctx) {
  const { data, testId, close, reload, say } = ctx;
  const test = data.tests.find((t) => t.id === testId); const ad = data.ads.find((a) => a.id === test.ad_id);
  const c = test.conditions || {};
  const [f, setF] = useState({ mismatch: !!c.productMismatch, date: test.start_date || R.today(), partial: !!c.spendFrom, budget: test.budget ?? '', days: test.planned_days || 7, method: c.method || R.TEST_METHODS[0], landingPage: c.landingPage || '', enhancements: !!c.enhancements, shopAds: !!c.shopAds });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const spendFrom = f.partial ? R.addDays(f.date, -1) : f.date;
  const typed = data.checkpoints.filter((x) => x.test_id === test.id && x.source !== 'file');
  const save = async () => {
    const cond = { ...c, method: f.method, landingPage: f.landingPage, enhancements: f.enhancements, shopAds: f.shopAds, productMismatch: !!f.mismatch }; delete cond.spendFrom; if (f.partial) cond.spendFrom = spendFrom;
    await be.update('tests', test.id, { start_date: f.date, planned_days: +f.days || 7, budget: R.num(f.budget), conditions: cond });
    if (test.stage === 1 && ad) await be.update('ads', ad.id, { launched_on: spendFrom, setup_era: R.eraOf(spendFrom) });
    // Day numbers moved, so redo the check-ins that came from files.
    for (const cp of data.checkpoints.filter((x) => x.test_id === test.id && x.source === 'file')) await be.remove('checkpoints', cp.id);
    const fresh = await be.loadAll(); fresh.ads = fresh.ads.map(R.normalizeAd);
    const filled = await autoCheckins(fresh);
    await reload(); close(); say('Test updated' + (filled.length ? ' · check-ins refilled from your files' : ''));
  };
  return html`<${Modal} title="Edit test" sub=${ad ? ad.base_name : ''} onClose=${close}>
    <div class="form">
      <${Field} label="First full day of spend (day 1)"><input type="date" value=${f.date} onInput=${set('date')} /><//>
      <label class="chk full"><input type="checkbox" checked=${f.partial} onChange=${set('partial')} /> It went live partway through ${R.shortDate(R.addDays(f.date, -1))}. That day isn't one of the test days, but its spend and sales are added to the totals.</label>
      <${Field} label="Budget ($/day)"><input inputmode="decimal" value=${f.budget} onInput=${set('budget')} /><//>
      <${Field} label="Test window (days)"><input inputmode="numeric" value=${f.days} onInput=${set('days')} /><//>
      <${Field} label="How you're testing it"><select value=${f.method} onChange=${set('method')}>${R.TEST_METHODS.map((m) => html`<option>${m}</option>`)}</select><//>
      <${Field} full label="Landing page"><input value=${f.landingPage} onInput=${set('landingPage')} /><//>
      <label class="chk full"><input type="checkbox" checked=${f.enhancements} onChange=${set('enhancements')} /> Advantage+ creative enhancements on</label>
      <label class="chk full"><input type="checkbox" checked=${f.shopAds} onChange=${set('shopAds')} /> Shop ads on</label>
      <label class="chk full"><input type="checkbox" checked=${f.mismatch} onChange=${set('mismatch')} /> The ad shows a different product than the page it links to</label>
    </div>
    ${typed.length > 0 && html`<div class="banner small">You typed ${typed.length} check-in${typed.length > 1 ? 's' : ''} by hand. ${typed.length > 1 ? 'They stay' : 'It stays'} as is; edit ${typed.length > 1 ? 'them' : 'it'} if the day numbers changed.</div>`}
    <div class="row"><button class="btn primary" onClick=${save}>Save</button><button class="btn ghost" onClick=${close}>Cancel</button></div>
  <//>`;
}

function CheckinForm(ctx) {
  const { data, testId, day: editDay, close, reload, say } = ctx;
  const test = data.tests.find((t) => t.id === testId); const product = data.products.find((p) => p.id === test.product_id);
  const rules = R.rulesOf(product);
  const cps = data.checkpoints.filter((c) => c.test_id === test.id);
  const st = R.testStatus(test, cps, rules, R.econOf(product).aov);
  const existing = editDay != null ? cps.find((c) => c.day === editDay) : null;
  const d0 = existing ? existing.day : (st.due.length ? st.due[st.due.length - 1] : Math.max(1, Math.min(st.day, test.planned_days)));
  const fields = [['spend', 'Amount spent ($)'], ['purchases', 'Purchases'], ['revenue', 'Purchase value ($)'], ['impressions', 'Impressions'], ['link_clicks', 'Link clicks'], ['adds_to_cart', 'Adds to cart'], ['checkouts', 'Checkouts started'], ['frequency', 'Frequency'], ['hook_plays', '3-second video plays']];
  const [f, setF] = useState(() => { const o = { day: d0, notes: '', last3_purchases: '' }; fields.forEach(([k]) => { o[k] = existing && existing[k] != null ? existing[k] : ''; }); if (existing) { o.notes = existing.notes || ''; o.last3_purchases = existing.last3_purchases ?? ''; } return o; });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const isFinal = +f.day >= (test.planned_days || rules.plannedDays);
  const save = async () => {
    if (f.spend === '' || f.purchases === '') { say('Spend and purchases are needed.'); return; }
    const row = { test_id: test.id, day: +f.day, notes: f.notes, source: 'manual' };
    fields.forEach(([k]) => { row[k] = R.num(f[k]); });
    row.last3_purchases = isFinal ? R.num(f.last3_purchases) : null;
    const hit = cps.find((c) => c.day === +f.day);
    if (hit) await be.update('checkpoints', hit.id, row); else await be.insert('checkpoints', row);
    await reload(); close(); say(isFinal ? 'Saved. The test window is done: finalize it next.' : 'Saved. This is a status update, not a verdict.');
  };
  return html`<${Modal} title="Add results" sub="Numbers since the test started, straight from Ads Manager" onClose=${close}>
    ${data.missingTables && data.missingTables.includes('meta_days') ? html`<div class="banner small">To fill these from a file instead of typing, first run the setup file in Supabase (the banner on the main screen).</div>`
      : html`<div class="stack" style="gap:6px"><div class="small"><b>Skip the typing:</b> drop your Ads Manager export (Ads tab, Breakdown → Day, from the test's first day to yesterday). Day 3 and day 7 fill in on their own.</div><${MetaDrop} ...${ctx} compact /></div>
        <div class="tiny muted">Or type the numbers:</div>`}
    <div class="form">
      <${Field} label="Day"><input inputmode="numeric" value=${f.day} onInput=${set('day')} disabled=${!!existing} /><//>
      ${fields.map(([k, l]) => html`<${Field} label=${l}><input inputmode="decimal" value=${f[k]} onInput=${set(k)} /><//>`)}
      ${isFinal && html`<${Field} label=${`Purchases in the last ${rules.collapseDays} days`}><input inputmode="numeric" value=${f.last3_purchases} onInput=${set('last3_purchases')} /><//>`}
      <${Field} full label="Notes"><input value=${f.notes} onInput=${set('notes')} /><//>
    </div>
    <div class="row"><button class="btn primary" onClick=${save}>Save results</button><button class="btn ghost" onClick=${close}>Cancel</button></div>
  <//>`;
}

// Two numbers side by side: the standard window and the full run.
function RunBlock({ title, sub, m }) {
  if (!m) return null;
  return html`<div class="stack" style="gap:6px"><div class="small"><b>${title}</b> <span class="muted">${sub}</span></div>
    <div class="metrics"><div class="metric"><small>Spend</small><b>${R.money(m.spend)}</b></div><div class="metric"><small>Buys</small><b>${m.purchases}</b></div>
      <div class="metric"><small>Value</small><b>${R.money(m.revenue)}</b></div><div class="metric"><small>CPA</small><b>${R.money(m.cpa)}</b></div><div class="metric"><small>ROAS</small><b>${R.xroas(m.roas)}</b></div></div></div>`;
}
const SLIP_TEXT = 'Passed Stage 1, but performance slipped after Day 7. Review before advancing.';

// One tap on decide day: Pass → Bench, Mid-Tier → Mid-Tier, Fail → Failed. Uses the same numbers as Finalize.
async function quickResult(test, data, pick, reload, say) {
  const ad = data.ads.find((a) => a.id === test.ad_id) || {}, product = data.products.find((p) => p.id === test.product_id), rules = R.rulesOf(product);
  const off = R.today(), runs = runsFor(test, ad, data, off), m = runs && runs.d7, rule = runs ? runs.rule : null;
  const snap = (x) => (x ? { spend: round2(x.spend), purchases: x.purchases, revenue: round2(x.revenue) } : null);
  const end = runs ? runs.end : testEnd(test, data);
  const conditions = { ...(test.conditions || {}), stoppedOn: off, d7: m ? { ...snap(m), end, rule } : null, full: runs ? { ...snap(runs.full), lastDay: runs.lastDay } : null };
  delete conditions.lateAck;
  await be.update('tests', test.id, { status: 'complete', result: pick, strong: pick === 'strong_pass', result_reason: runs ? (runs.evidence || []).join(' ') : '', override_reason: rule && pick !== rule ? 'Your call on decide day' : null, conditions });
  const move = ad.stage === 'testing';
  await be.update('ads', test.ad_id, { ...(move ? { stage: R.stageForResult(pick) } : {}), result: pick, tags: { ...(ad.tags || {}), retest: R.isRetestResult(pick), ready: false } });
  await be.insert('decisions', { product_id: test.product_id, ad_id: test.ad_id, test_id: test.id, kind: 'result', day: off, choice: `Filed as ${R.RESULTS[pick].label}`, reason: rule && pick !== rule ? `Rules said ${R.RESULTS[rule].label}` : '' });
  await reload(); say(`${R.RESULTS[pick].label} · moved to ${skName(R.stageForResult(pick))}`);
}
// What your rules say for a finished test (to highlight that button).
const ruleFor = (test, data) => { const ad = data.ads.find((a) => a.id === test.ad_id); const r = ad && runsFor(test, ad, data); return r && r.windowDone ? (r.rule === 'strong_pass' ? 'pass' : r.rule) : null; };
function FinalizeForm(ctx) {
  const { data, testId, close, reload, say } = ctx;
  const test = data.tests.find((t) => t.id === testId); const product = data.products.find((p) => p.id === test.product_id);
  const ad = data.ads.find((a) => a.id === test.ad_id) || {};
  const rules = R.rulesOf(product), econ = R.econOf(product);
  const c0 = test.conditions || {};
  const [off, setOff] = useState(c0.stoppedOn || R.today());
  const cps = data.checkpoints.filter((c) => c.test_id === test.id).sort((a, b) => a.day - b.day);
  const last = cps[cps.length - 1];
  const runs = runsFor(test, ad, data, off);
  // The Day-7 result comes from your files when they cover the test (newest numbers, late sales included);
  // otherwise from the typed check-ins.
  const m = runs && runs.d7 ? runs.d7 : last ? R.metrics(last, econ.aov) : null;
  const c = runs && runs.d7 ? { result: runs.rule, evidence: runs.evidence } : R.classify(m, rules, last);
  const end = runs ? runs.end : test.start_date ? R.addDays(test.start_date, (test.planned_days || rules.plannedDays) - 1) : null;
  const early = end && off < end;
  const [pick, setPick] = useState(c.result || 'insufficient'); const [why, setWhy] = useState('');
  const tAd = data.ads.find((a) => a.id === test.ad_id);
  const events = data.events.filter((e) => (!e.product_id || e.product_id === test.product_id) && evInfo(e).part !== 'main' && (!tAd || evHits(e, tAd)) && test.start_date && e.day >= test.start_date && e.day <= R.addDays(test.start_date, test.planned_days || 7));
  const trend = trendAfter(runs);
  const slip = runs && isPassRes(pick) && runs.after && runs.after.spend > 0 && runs.full.roas != null && runs.full.roas < rules.failRoas;
  const go = async () => {
    if (!c.result) { say('No numbers yet. Add your Ads Manager file first.'); return; }
    if (pick !== c.result && !why.trim()) { say('Add a reason when you change the result.'); return; }
    const strong = pick === 'strong_pass';
    const snap = (x) => (x ? { spend: round2(x.spend), purchases: x.purchases, revenue: round2(x.revenue) } : null);
    const conditions = { ...c0, stoppedOn: off, d7: { ...snap(m), end, rule: c.result }, full: runs ? { ...snap(runs.full), lastDay: runs.lastDay } : null };
    delete conditions.lateAck;
    await be.update('tests', test.id, { status: 'complete', result: pick, strong, result_reason: (c.evidence || []).join(' '), override_reason: pick !== c.result ? why : null, conditions });
    // Test result and lifecycle stay separate: an ad you already moved out of Testing stays where you put it.
    const move = ad.stage === 'testing';
    await be.update('ads', test.ad_id, { ...(move ? { stage: R.stageForResult(pick) } : {}), result: pick, tags: { ...(ad.tags || {}), retest: R.isRetestResult(pick), ready: false } });
    await be.insert('decisions', { product_id: test.product_id, ad_id: test.ad_id, test_id: test.id, kind: 'result', day: off, choice: `Filed as ${R.RESULTS[pick].label}`, reason: why });
    await reload(); close(); say(move ? 'Filed in ' + R.stageLabel(R.stageForResult(pick)) : 'Result saved');
  };
  return html`<${Modal} title="Finalize the test" sub=${ad.base_name} onClose=${close}>
    <div class="form">
      <${Field} label="Date you turned the ad off"><input type="date" value=${off} onInput=${(e) => setOff(e.target.value || R.today())} /><//>
    </div>
    ${early && html`<div class="banner">The 7 days aren't finished (day 7 is ${end}). Finalizing now is your call.</div>`}
    ${!m && html`<div class="banner">No numbers yet. Add your Ads Manager file first.</div>`}
    ${m && html`<div class="status ${toneOf(c.result) === 'pass' ? 'good' : toneOf(c.result) === 'fail' ? 'bad' : 'warn'}"><b>Day-7 result, your rules say: ${R.RESULTS[c.result].label}</b><ul style="margin:6px 0 0;padding-left:18px">${(c.evidence || []).map((x) => html`<li>${x}</li>`)}</ul><div class="small" style="margin-top:6px">${ad.stage === 'testing' ? html`Files into: <b>${R.stageLabel(R.stageForResult(pick))}</b>` : html`The ad stays in <b>${R.stageLabel(ad.stage)}</b>.`}</div></div>`}
    <${RunBlock} title="Day-7 result" sub=${runs ? `${R.shortDate(runs.from)} to ${R.shortDate(runs.end)}${runs.from < test.start_date ? ' (incl. partial launch day)' : ''}` : 'from your check-ins'} m=${m} />
    ${runs && html`<${RunBlock} title="Full run" sub=${`${R.shortDate(runs.from)} to ${runs.lastDay ? R.shortDate(runs.lastDay) + ' (last day with spend)' : '—'} · turned off ${R.shortDate(off)}`} m=${runs.full} />`}
    ${runs && runs.after && runs.after.spend > 0 && html`<div class="small muted">After day 7: ${R.money(runs.after.spend)} spent, ${runs.after.purchases} buys, ${R.xroas(runs.after.roas)} ROAS. ${trend || ''}.</div>`}
    ${slip && html`<div class="status bad small"><b>${SLIP_TEXT}</b></div>`}
    ${!runs && m && html`<div class="tiny muted">No Ads Manager file rows for this ad yet, so there's no full run. Add your file to see it.</div>`}
    <${ProfitLine} econ=${econ} m=${runs ? runs.full : m} product=${product} />
    ${events.length > 0 && html`<div class="banner">Changes logged during this test: ${events.map((e) => `${e.day} ${evText(e, data)}`).join('; ')}. If they distorted it, file it as "Not a fair test".</div>`}
    <div class="form">
      <${Field} label="File it as"><select value=${pick} onChange=${(e) => setPick(e.target.value)}>${Object.entries(R.RESULTS).filter(([, v]) => !v.main).map(([k, v]) => html`<option value=${k}>${v.label}${k === c.result ? ' (your rules)' : ''}</option>`)}</select><//>
      <${Field} full label="Reason, if you change it"><input value=${why} onInput=${(e) => setWhy(e.target.value)} /><//>
    </div>
    <div class="row"><button class="btn primary" onClick=${go}>Save result</button><button class="btn ghost" onClick=${close}>Not yet</button></div>
  <//>`;
}

function StopForm(ctx) {
  const { data, testId, close, reload, say } = ctx;
  const test = data.tests.find((t) => t.id === testId);
  const ad = data.ads.find((a) => a.id === test.ad_id) || {};
  const [why, setWhy] = useState('early'); const [note, setNote] = useState(''); const [day, setDay] = useState(R.today());
  const dayN = test.start_date ? R.daysBetween(test.start_date, day) + 1 : null;
  const from = (test.conditions || {}).spendFrom || test.start_date;
  const rows = ad.id ? rowsForAd(ad, data.meta_days).filter((r) => r.day >= from && r.day <= day) : [];
  const t = rows.length ? sumRows(rows) : null;
  const go = async () => {
    const result = why === 'early' ? 'fail' : 'unfair';
    // Save the numbers up to the stop day as the last check-in, when your files cover it.
    if (t && dayN > 0) {
      const row = { test_id: test.id, day: dayN, spend: round2(t.spend), purchases: t.purchases, revenue: round2(t.revenue), impressions: t.impressions, link_clicks: t.link_clicks, adds_to_cart: t.adds_to_cart, checkouts: t.checkouts, frequency: round2(t.frequency), notes: 'Final numbers at stop', source: 'file' };
      const hit = data.checkpoints.find((c) => c.test_id === test.id && c.day === dayN);
      if (hit) await be.update('checkpoints', hit.id, row); else await be.insert('checkpoints', row);
    }
    const when = `on day ${dayN} (${day})`;
    await be.update('tests', test.id, { status: 'stopped', result, conditions: { ...(test.conditions || {}), stoppedOn: day }, result_reason: why === 'early' ? `Stopped by the early-stop rule ${when}.` : `Stopped ${when}: ` + (note || 'outside problem'), override_reason: note || null });
    await be.update('ads', test.ad_id, { stage: R.stageForResult(result), result, tags: { ...(ad.tags || {}), retest: R.isRetestResult(result), ready: false } });
    await be.insert('decisions', { product_id: test.product_id, ad_id: test.ad_id, test_id: test.id, kind: 'kill', day, choice: `Stopped early ${when}`, reason: note });
    await reload(); close(); say('Stopped and filed in ' + R.stageLabel(R.stageForResult(result)));
  };
  return html`<${Modal} title="Stop early" sub=${ad.base_name} onClose=${close}>
    <div class="form">
      <${Field} label="Date you turned it off"><input type="date" value=${day} onInput=${(e) => setDay(e.target.value)} /><//>
      <div class="status live small">${dayN ? `That's day ${dayN} of the test.` : ''}${t ? ` Up to then: ${R.money(t.spend)} spent, ${Math.round(t.purchases)} buys, ${R.xroas(t.roas)} ROAS.` : ' Add your Ads Manager file first to save the final numbers.'}</div>
      <${Field} full label="Why"><select value=${why} onChange=${(e) => setWhy(e.target.value)}><option value="early">Bad numbers (files as Fail)</option><option value="outside">Stock, site, tracking or Meta problem (files as Not a fair test)</option></select><//>
      <${Field} full label="Note"><input value=${note} onInput=${(e) => setNote(e.target.value)} /><//>
    </div>
    <div class="row"><button class="btn primary" onClick=${go}>Stop and file</button><button class="btn ghost" onClick=${close}>Cancel</button></div>
  <//>`;
}

function MainForm(ctx) {
  const { data, adId, mode, testId, emergency, close, reload, say } = ctx;
  const ad = data.ads.find((a) => a.id === adId); const product = data.products.find((p) => p.id === ad.product_id); const rules = R.rulesOf(product);
  const test = testId ? data.tests.find((t) => t.id === testId) : null;
  const [f, setF] = useState({ date: R.today(), base: '', after: '', verdict: 'held', dest: 'bench', note: '' });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const start = async () => {
    if (emergency && !f.note.trim()) { say('Add a short reason for skipping the test.'); return; }
    await be.insert('tests', { ad_id: ad.id, product_id: ad.product_id, stage: 2, start_date: f.date, planned_days: rules.stage2Max, status: 'active', conditions: { baseRoas: R.num(f.base), method: emergency ? 'Straight to Main (no test)' : undefined, emergency: !!emergency } });
    const patch = { stage: 'main', tags: { ...enterMain(ad.tags || {}, f.date), ready: false, fatiguing: false } };
    if (emergency || !ad.launched_on) { patch.launched_on = f.date; patch.setup_era = R.eraOf(f.date); }
    await be.update('ads', ad.id, patch);
    await be.insert('decisions', { product_id: ad.product_id, ad_id: ad.id, kind: 'move', day: f.date, choice: emergency ? 'Straight to Main without a test' : 'Put in Main (Stage 2)', reason: f.note || 'Budget unchanged' });
    await reload(); close(); say('In Main. Check back in ' + rules.stage2Min + ' to ' + rules.stage2Max + ' days.');
  };
  // Main numbers come straight from your Ads Manager files: the other Main ads in the 7 days before it went in,
  // then all of Main (with it) from that day through yesterday. Today is left out because it isn't finished.
  const cmp = useMemo(() => {
    if (!test || !test.start_date) return null;
    const y = R.addDays(R.today(), -1), from = test.start_date;
    const others = data.ads.filter((a) => a.product_id === ad.product_id && a.stage === 'main' && a.id !== ad.id);
    const rows = (list, a, b) => list.flatMap((x) => rowsForAd(x, data.meta_days)).filter((r) => r.day >= a && r.day <= b);
    const before = sumRows(rows(others, R.addDays(from, -7), R.addDays(from, -1))), after = sumRows(rows([...others, ad], from, y)), self = sumRows(rows([ad], from, y));
    const be0 = R.econOf(product).opBE || 2.85, rr = (x) => (x.spend ? x.revenue / x.spend : null);
    const b = rr(before) != null ? rr(before) : R.num((test.conditions || {}).baseRoas), a = rr(after), me = rr(self);
    const keep = a != null && a >= be0 && (b == null || a >= b * 0.9);
    const why = a == null ? 'No Main numbers since it went in yet. Add an Ads Manager file first.'
      : keep ? `Main is at ${R.xroas(a)} since it went in${b != null ? `, ${a >= b ? 'up' : 'about level'} from ${R.xroas(b)} before` : ''}, and above break-even ${R.xroas(be0)}.`
      : a < be0 ? `Main dropped to ${R.xroas(a)} since it went in, under break-even ${R.xroas(be0)}.` : `Main fell from ${R.xroas(b)} to ${R.xroas(a)} since it went in.`;
    const why2 = why + (a != null && me != null && me < be0 ? ` On its own this ad is at ${R.xroas(me)}, under break-even, so keep an eye on it.` : '');
    return { before, after, self, b, a, me, keep, why: why2, from, y, be0 };
  }, [data, test]);
  const record = async (held, dest) => {
    const base = cmp && cmp.b != null ? cmp.b.toFixed(2) : f.base || (test.conditions || {}).baseRoas || '?', aft = cmp && cmp.a != null ? cmp.a.toFixed(2) : f.after || '?';
    await be.update('tests', test.id, { status: 'complete', result: held ? 'held' : 'not_held', result_reason: `Main ROAS ${base}x before, ${aft}x after.${cmp && cmp.me != null ? ` This ad ${cmp.me.toFixed(2)}x.` : ''}`, override_reason: f.note || null });
    if (!held) await be.update('ads', ad.id, { stage: dest, tags: { ...leaveMain(ad.tags || {}, R.today(), mainSinceOf(ad, data)), notHeld: true } });
    await be.insert('decisions', { product_id: ad.product_id, ad_id: ad.id, test_id: test.id, kind: 'result', choice: held ? 'Held in Main' : `Didn't hold in Main, moved to ${R.stageLabel(dest)}`, reason: f.note || (cmp ? cmp.why : '') });
    await reload(); close(); say(held ? 'Kept in Main' : 'Moved to ' + R.stageLabel(dest));
  };
  const days = test && test.start_date ? R.daysBetween(test.start_date, R.today()) : 0;
  const benchLeft = data.ads.filter((a) => a.product_id === ad.product_id && a.stage === 'bench' && a.id !== ad.id).length;
  return html`<${Modal} title=${mode === 'start' ? (emergency ? 'Straight to Main' : 'Put in Main') : 'Record the Main result'} sub=${ad.base_name} onClose=${close}>
    ${mode === 'start' ? html`
      ${emergency ? html`<div class="banner">This skips the test. It's logged as an emergency move, like Try-On in July, so you can see later how often it works.</div>`
        : html`<p class="small muted" style="margin:0">Add one new ad at a time and keep the Main budget the same. Judge it after ${rules.stage2Min} to ${rules.stage2Max} days. ${benchLeft < rules.benchTarget ? `After this, your Bench has ${benchLeft} (target ${rules.benchTarget}).` : ''}</p>`}
      <div class="form"><${Field} label="Date added to Main"><input type="date" value=${f.date} onInput=${set('date')} /><//><${Field} label="Main ROAS before (optional)"><input inputmode="decimal" value=${f.base} onInput=${set('base')} /><//>
      <${Field} full label=${emergency ? 'Why skip the test' : 'Note'}><input value=${f.note} onInput=${set('note')} /><//></div>
      <div class="row"><button class="btn primary" onClick=${start}>Put in Main</button><button class="btn ghost" onClick=${close}>Cancel</button></div>`
    : html`${days < rules.stage2Min && html`<div class="banner">Only ${days} days in Main. Your rule is ${rules.stage2Min} to ${rules.stage2Max}.</div>`}
      ${cmp && html`<div class="mcmp">${[[`Main before · ${mdLabel(R.addDays(cmp.from, -7))} to ${mdLabel(R.addDays(cmp.from, -1))}`, cmp.b, cmp.before], [`Main since it went in · ${mdLabel(cmp.from)} to ${mdLabel(cmp.y)}`, cmp.a, cmp.after], ['This ad in Main', cmp.me, cmp.self]].map(([l, r, t]) => html`<div><small>${l}</small><b class=${r == null ? '' : r >= cmp.be0 ? 'pos' : 'neg'}>${r == null ? '—' : R.xroas(r)}</b><span class="tiny muted">${t.spend ? `${R.money0(t.spend)} spent · ${Math.round(t.purchases)} buys` : 'no numbers'}</span></div>`)}</div>
        <div class=${'status ' + (cmp.a == null ? 'warn' : cmp.keep ? 'good' : 'bad')}><b>${cmp.a == null ? 'Not enough numbers yet' : cmp.keep ? 'Suggestion: keep it' : 'Suggestion: take it out'}</b> · ${cmp.why}</div>`}
      <div class="tiny muted">From your Ads Manager files, through yesterday (today isn't finished). Pick one, then make the same change in Meta.</div>
      <${Field} full label="Note (optional)"><input value=${f.note} onInput=${set('note')} /><//>
      <div class="row" style="flex-wrap:wrap;gap:8px"><button class=${'btn ' + (!cmp || cmp.keep ? 'primary' : '')} onClick=${() => record(true)}>Keep in Main</button>
        <button class=${'btn ' + (cmp && !cmp.keep && cmp.a != null ? 'primary' : '')} onClick=${() => record(false, 'bench')}>Back to Bench</button>
        <button class="btn" onClick=${() => record(false, 'mid')}>Mid-Tier</button><button class="btn danger" onClick=${() => record(false, 'failed')}>Failed</button><button class="btn ghost" onClick=${close}>Cancel</button></div>`}
  <//>`;
}

// A sale ad turned off in Meta: when and why. It stays with the sale (its numbers still count) and shows as OFF.
function SaleOffForm(ctx) {
  const { data, adId, close, reload, say } = ctx;
  const ad = data.ads.find((a) => a.id === adId);
  const [f, setF] = useState({ date: R.today(), reason: 'not converting', note: '' });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const t = sumRows(rowsForAd(ad, data.meta_days));
  const go = async () => {
    await be.update('ads', ad.id, { tags: { ...(ad.tags || {}), off: f.date, offReason: f.reason } });
    await be.insert('decisions', { product_id: ad.product_id, ad_id: ad.id, kind: 'kill', day: f.date, choice: `Sale ad turned off: ${f.reason}`, reason: f.note });
    await reload(); close(); say('Marked as turned off');
  };
  return html`<${Modal} title="Turned off" sub=${ad.base_name} onClose=${close}>
    <div class="form">
      <${Field} label="Date turned off"><input type="date" value=${f.date} max=${R.today()} onInput=${set('date')} /><//>
      <${Field} label="Why"><select value=${f.reason} onChange=${set('reason')}><option value="not converting">Not converting (failed)</option><option value="too expensive">Cost per buy too high</option><option value="replaced">Moved budget to a better ad</option><option value="sale over">Sale is over</option><option value="other">Other</option></select><//>
      <${Field} full label="Note"><input value=${f.note} onInput=${set('note')} placeholder="optional" /><//>
    </div>
    ${t.spend > 0 && html`<div class="status live">So far: ${R.money0(t.spend)} spent · ${Math.round(t.purchases)} buy${Math.round(t.purchases) === 1 ? '' : 's'} · ${t.spend ? R.xroas(t.revenue / t.spend) : '—'} ROAS. These still count in the sale totals.</div>`}
    <div class="row"><button class="btn primary" onClick=${go}>Mark as turned off</button><button class="btn ghost" onClick=${close}>Cancel</button></div>
  <//>`;
}

function ExhaustForm(ctx) {
  const { data, adId, close, reload, say } = ctx;
  const ad = data.ads.find((a) => a.id === adId);
  const [f, setF] = useState({ date: R.today(), reason: 'fatigued', note: '' });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const go = async () => {
    const s2 = data.tests.find((t) => t.ad_id === ad.id && t.status === 'active');
    if (s2) await be.update('tests', s2.id, { status: 'stopped', result_reason: 'Turned off: ' + f.reason });
    await be.update('ads', ad.id, { stage: 'exhausted', tags: { ...(ad.stage === 'main' ? leaveMain(ad.tags || {}, f.date, mainSinceOf(ad, data)) : ad.tags || {}), fatiguing: false, offReason: f.reason, offOn: f.date } });
    await be.insert('decisions', { product_id: ad.product_id, ad_id: ad.id, kind: 'kill', day: f.date, choice: 'Turned off in Main: ' + f.reason, reason: f.note });
    await reload(); close(); say('Moved to Exhausted');
  };
  const bench = data.ads.filter((a) => a.product_id === ad.product_id && a.stage === 'bench');
  return html`<${Modal} title="Turned off in Main" sub=${ad.base_name} onClose=${close}>
    <div class="form">
      <${Field} label="Date turned off"><input type="date" value=${f.date} onInput=${set('date')} /><//>
      <${Field} label="Why"><select value=${f.reason} onChange=${set('reason')}><option value="fatigued">Fatigued</option><option value="stopped converting">Stopped converting</option><option value="replaced">Replaced by a better ad</option><option value="other">Other</option></select><//>
      <${Field} full label="Note"><input value=${f.note} onInput=${set('note')} /><//>
    </div>
    <div class=${'status ' + (bench.length ? 'live' : 'warn')}>${bench.length ? `Bench has ${bench.length} ready: ${bench.slice(0, 3).map((a) => a.base_name).join(', ')}.` : 'Your Bench is empty. Nothing tested is ready to replace it.'}</div>
    <div class="row"><button class="btn primary" onClick=${go}>Move to Exhausted</button><button class="btn ghost" onClick=${close}>Cancel</button></div>
  <//>`;
}

function ProductForm({ data, close, reload, say }) {
  const [name, setName] = useState(''); const [kind, setKind] = useState('other');
  const crew = data.products.find((p) => p.kind === 'crew');
  const go = async () => { if (!name.trim()) return; await be.insert('products', { name: name.trim(), kind, sort: data.products.length + 1, rules: crew ? crew.rules || {} : {}, economics: {} }); await reload(); close(); say('Product added. Set its costs in Rules.'); };
  return html`<${Modal} title="Add product" onClose=${close}><div class="form">
    <${Field} label="Name"><input value=${name} onInput=${(e) => setName(e.target.value)} placeholder="Hoodie" /><//>
    <${Field} label="Style"><select value=${kind} onChange=${(e) => setKind(e.target.value)}><option value="crew">Crew neck</option><option value="vneck">V-neck</option><option value="long">Long sleeve</option><option value="thermal">Thermal</option><option value="tank">Tank top</option><option value="other">Other</option></select><//></div>
    <p class="small muted" style="margin:0">It starts with Crew Neck's rules. Change them in Rules.</p>
    <div class="row"><button class="btn primary" onClick=${go}>Add</button><button class="btn ghost" onClick=${close}>Cancel</button></div><//>`;
}

// ---------- today ----------
// Spend alarm: checks the last day your files cover for $0 spend, overspending and days with spend but no sales.
function spendAlarms(data) {
  const out = [], last = data.meta_days.reduce((m, r) => (r.day > m ? r.day : m), '');
  if (!last || last < R.addDays(R.today(), -3)) return out;
  const on = (d) => data.meta_days.filter((r) => r.day === d), dayT = sumRows(on(last)), prevT = sumRows(on(R.addDays(last, -1)));
  const adOn = (ad, d) => sumRows(rowsForAd(ad, data.meta_days).filter((r) => r.day === d));
  const when = R.shortDate(last);
  for (const t of data.tests.filter((x) => x.status === 'active' && x.stage === 1 && x.start_date && x.start_date < last)) {
    const ad = data.ads.find((a) => a.id === t.ad_id); if (!ad) continue;
    const d = adOn(ad, last);
    if (!d.spend && dayT.spend > 0) out.push({ kind: 'todo', tone: 'red', title: `${displayName(ad)} spent $0 on ${when}`, sub: 'Check Ads Manager: rejected, paused, or stuck in review? Or the name in Ads Manager changed.', tag: 'SPEND', adId: ad.id });
    else if (t.budget && d.spend > t.budget * 1.75) out.push({ kind: 'heads', tone: 'amber', title: `${displayName(ad)} spent ${R.money0(d.spend)} on ${when}`, sub: `Budget is ${R.money0(t.budget)}/day. Meta can go up to 75% over on one day; more than that, check the budget wasn't changed.`, tag: 'SPEND', adId: ad.id });
  }
  for (const p of data.products) {
    const main = data.ads.filter((a) => a.product_id === p.id && a.stage === 'main'); if (!main.length) continue;
    const mOn = (d) => main.reduce((t, ad) => t + adOn(ad, d).spend, 0);
    const today = mOn(last), avg = [1, 2, 3, 4, 5, 6, 7].reduce((t, k) => t + mOn(R.addDays(last, -k)), 0) / 7;
    if (!today && avg >= 10 && dayT.spend > 0) out.push({ kind: 'todo', tone: 'red', title: `${p.name} Main spent $0 on ${when}`, sub: `It usually spends about ${R.money0(avg)}/day. Check it's still on and nothing got rejected.`, tag: 'SPEND', pid: p.id });
    else if (R.num((p.rules || {}).mainBudget) && today > R.num(p.rules.mainBudget) * 1.75) out.push({ kind: 'heads', tone: 'amber', title: `${p.name} Main spent ${R.money0(today)} on ${when}`, sub: `Budget is ${R.money0(p.rules.mainBudget)}/day. Meta can go up to 75% over on one day; more than that, check the budget in Ads Manager.`, tag: 'SPEND', pid: p.id });
    else if (!R.num((p.rules || {}).mainBudget) && avg >= 20 && today > avg * 1.6) out.push({ kind: 'heads', tone: 'amber', title: `${p.name} Main spent ${R.money0(today)} on ${when}`, sub: `${Math.round((today / avg - 1) * 100)}% above its usual ${R.money0(avg)}/day. Make sure no budget was raised by mistake.`, tag: 'SPEND', pid: p.id });
  }
  if (dayT.spend >= 40 && !dayT.purchases) {
    const two = prevT.spend >= 40 && !prevT.purchases;
    out.push({ kind: two ? 'todo' : 'heads', tone: two ? 'red' : 'amber', title: two ? `No sales two days in a row (${R.shortDate(R.addDays(last, -1))} and ${when})` : `${R.money0(dayT.spend)} spent on ${when}, no sales in your files`, sub: two ? 'Place a test order: check the site, checkout and payments work. Sales can also show up late in Meta.' : 'One day like this happens. If tomorrow is the same, check the site and checkout.', tag: 'SPEND' });
  }
  return out;
}
function Today(ctx) {
  const { data, products, setModal, setPid, setView, reload, say } = ctx;
  const items = [];
  for (const t of data.tests.filter((x) => x.status === 'active')) {
    const ad = data.ads.find((a) => a.id === t.ad_id); const p = products.find((x) => x.id === t.product_id); if (!ad || !p) continue;
    const rules = R.rulesOf(p);
    if (t.stage === 2) { const d = R.daysBetween(t.start_date, R.today()); if (d >= rules.stage2Min) items.push({ ad, kind: 'todo', tone: 'blue', title: `Judge in Main: ${ad.base_name}`, sub: `${d} days in Main · ${p.name}`, tag: 'RECORD', go: () => setModal({ type: MainForm, props: { adId: ad.id, mode: 'record', testId: t.id } }) }); continue; }
    const st = R.testStatus(t, data.checkpoints.filter((c) => c.test_id === t.id), rules, R.econOf(p).aov, liveFor(t, ad, data));
    if (st.early) items.push({ ad, kind: 'todo', tone: 'red', title: `Pause or keep running? ${displayName(ad)}`, sub: st.text, tag: 'DECIDE', go: () => setModal({ type: AdDetail, props: { adId: ad.id } }) });
    if (st.final) items.push({ ad, kind: 'todo', tone: 'blue', title: `Finalize: ${displayName(ad)}`, sub: `${p.name} · the 7 days are done. Record the result when you turn it off.`, tag: 'FINALIZE', go: () => setModal({ type: FinalizeForm, props: { testId: t.id } }) });
    else if (st.due.length) items.push({ ad, kind: 'todo', tone: 'amber', title: `Day ${st.due[st.due.length - 1]} results: ${displayName(ad)}`, sub: `${p.name} · add an Ads Manager file that covers day ${st.due[st.due.length - 1]}, or type the numbers.`, tag: 'RESULTS', go: () => setModal({ type: CheckinForm, props: { testId: t.id } }) });
  }
  // Main ads running but no Main budget logged: ask for it.
  for (const p of products) if (!R.num((p.rules || {}).mainBudget) && data.ads.some((a) => a.product_id === p.id && a.stage === 'main'))
    items.push({ kind: 'todo', tone: 'amber', title: `Set the Main budget for ${p.name}`, sub: `${p.name} has ads in Main, but the app doesn't know the campaign's daily budget. Put in what it's set to in Meta so raise and lower suggestions are right.`, tag: 'BUDGET', go: () => setModal({ type: BudgetForm, props: { productId: p.id } }) });
  // Month close: from the 1st, ask for last month's numbers as one whole-month entry; then for the final Sada bill once it's paid.
  { const ym = monthKey(R.addDays(R.today().slice(0, 8) + '01', -1)), a = ym + '-01', b = monthEnd(ym), mn = MON_LONG[+ym.slice(5) - 1];
    const whole = goalPeriods(data).find((x) => x.revType === 'net' && x.exact == null && x.from <= a && x.to >= b && x.from >= R.addDays(a, -31));
    if (!whole) items.push({ kind: 'todo', tone: 'blue', title: `Add ${mn}'s numbers for the whole month`, sub: `${mn} is over. Put in its full-month numbers from Shopify (Analytics → Reports → Finance summary, ${mdLabel(a)} to ${mdLabel(b)}) so shipping, fees and returns are exact. Product cost stays an estimate until you pay the Sada bill.`, tag: 'NUMBERS', go: () => setModal({ type: PeriodForm, props: { from: a, to: b } }) });
    else if (!whole.costFinal) items.push({ kind: 'todo', tone: 'amber', title: `${mn}: put in the final Sada bill when you pay it`, sub: `${mn}'s profit still uses Shopify's estimated product cost. When you pay Sada for ${mn}, open that entry, put the bill in Product cost and tick "final Sada bill".`, tag: 'SADA', go: () => setModal({ type: PeriodForm, props: { id: whole.id } }) }); }
  for (const g of rebuildGaps(data)) { const nm = g.M.from.slice(5, 7) === g.M.to.slice(5, 7) || g.days.length >= 28 ? MON_LONG[+g.M.from.slice(5, 7) - 1] : `${mdLabel(g.M.from)} to ${mdLabel(g.M.to)}`;
    items.unshift({ kind: 'todo', tone: 'red', title: `Rebuild ${nm}'s days`, sub: `${g.missing.length} days in ${nm} only have the whole-month entry, so day records, the calendar and best/worst day can't see them. Tap to rebuild each day from Shopify's daily orders and Meta's spend, with the month's costs shared out. The month total doesn't change.`, tag: 'FIX',
      go: async () => { if (!confirm(`Rebuild ${g.missing.length} days in ${nm} from Shopify and Meta? The month total stays the same.`)) return; const n = await rebuildDays(data, g); await reload(); say(`Rebuilt ${n} days`); } }); }
  for (const t of data.tests.filter((x) => x.stage === 1 && x.status === 'complete')) {
    const ad = data.ads.find((a) => a.id === t.ad_id); if (!ad) continue;
    const rr = runsFor(t, ad, data), lc = lateChange(t, rr, ad);
    if (lc) items.push({ ad, kind: 'todo', tone: 'amber', title: `Check result: ${displayName(ad)}`, sub: `Newer files or a rule change: your rules now say ${R.RESULTS[lc.now].label} (filed as ${R.RESULTS[t.result] ? R.RESULTS[t.result].label : t.result}).`, tag: 'REVIEW', go: () => setModal({ type: AdDetail, props: { adId: ad.id } }) });
  }
  for (const p of products) {
    const bh = benchHealth(data, p);
    if (bh.urgent) items.unshift({ kind: 'heads', tone: 'red', title: `${p.name}: Bench is ${bh.bench ? 'low' : 'empty'} and Main is fatiguing`, sub: `${bh.fatiguing.map((a) => a.base_name).join(', ')} fatiguing. ${bh.bench} of ${bh.target} tested backups ready. Test now so September doesn't repeat.`, tag: 'ACT', go: () => { setPid(p.id); setView('board'); } });
    else if (bh.low && bh.main) items.push({ kind: 'heads', tone: 'amber', title: `${p.name}: Bench under target`, sub: `${bh.bench} of ${bh.target} tested backups ready.`, tag: 'PLAN', go: () => { setPid(p.id); setView('board'); } });
  }
  // Main: one line per product from the Main plan (same advice as the Board), not one alarm per ad.
  for (const p of products) {
    if (!data.ads.some((x) => x.product_id === p.id && x.stage === 'main')) continue;
    const mp = mainPlan(data, p); if (!mp) continue;
    const toBoard = () => { setPid(p.id); setView('board'); };
    if (mp.swapNow && mp.best) items.unshift({ kind: 'todo', tone: 'red', title: `${p.name} Main: swap in ${displayName(mp.best.a)}`, sub: mp.head, tag: 'ACT', go: toBoard });
    else if (mp.budget.tone !== 'good') items.push({ kind: 'heads', tone: mp.budget.tone === 'bad' ? 'red' : 'amber', title: `${p.name} Main: ${mp.budget.call}`, sub: mp.head, tag: 'MAIN', go: toBoard });
    else if (mp.scale && mp.scale.ok) items.push({ kind: 'heads', tone: 'blue', title: `${p.name} Main: you can raise ${mp.scale.step}% today`, sub: `About ${R.money0(mp.scale.perDay)}/day → ${R.money0(mp.scale.to)}/day. ${mp.scale.half ? 'One good week and holding, so a smaller step.' : 'Two good weeks and holding.'} Log it on the Board once you do.`, tag: 'SCALE', go: toBoard });
    for (const ad of data.ads.filter((x) => x.product_id === p.id && x.stage === 'main')) {
      const h = mainHealth(ad, data, p);
      const fc = fatigueForecast(ad, data, p);
      if (fc && fc.state === 'at') items.push({ ad, kind: 'heads', tone: 'amber', title: `${displayName(ad)}: at break-even and falling`, sub: fc.text, tag: 'FORECAST', go: () => setModal({ type: AdDetail, props: { adId: ad.id } }) });
      if (fc && fc.state === 'soon') { const bench = data.ads.filter((x) => x.product_id === p.id && x.stage === 'bench').length; items.push({ ad, kind: 'heads', tone: 'amber', title: `${displayName(ad)}: about ${fc.lo}–${fc.hi} days until it drops under break-even`, sub: `${bench ? `${bench} backup${bench === 1 ? '' : 's'} on the Bench.` : 'No backup on the Bench: test a replacement now.'} Forecast from its falling 7-day ROAS; a guide, not a promise.`, tag: 'FORECAST', go: () => setModal({ type: AdDetail, props: { adId: ad.id } }) }); }
      if (h && h.creative === 'fatigue' && !(ad.tags || {}).fatiguing) items.push({ ad, kind: 'heads', tone: 'amber', title: `${displayName(ad)}: possible fatigue`, sub: healthText(h).c, tag: 'CHECK', go: () => setModal({ type: AdDetail, props: { adId: ad.id } }) });
    }
  }

  { const td = R.today(), pm = monthKey(R.addDays(td.slice(0, 8) + '01', -1)); if (+td.slice(8) <= 5 && (data.meta_days.some((r) => r.day.startsWith(pm)) || goalPeriods(data).some((x) => x.to >= pm + '-01' && x.from <= monthEnd(pm)))) items.push({ kind: 'heads', tone: 'blue', title: `${MON_LONG[+pm.slice(5) - 1]}'s report card is ready`, sub: 'Profit, best and worst ad, what changed and one lesson. On the Goal page.', tag: 'REPORT', go: () => setView('goal') }); }
  { const td = R.today(); const up = SALE_CAL.filter((c) => c.big && c.from > td && R.daysBetween(td, c.from) <= 7).sort((a, b) => a.from.localeCompare(b.from))[0];
    if (up) { const n = R.daysBetween(td, up.from); items.push({ kind: 'heads', tone: 'blue', title: `${up.name} ${n === 1 ? 'tomorrow' : `in ${n} days`} (${R.shortDate(up.from)})`, sub: 'Costs on Meta often rise around big shopping days. Judge ads that week a little more gently.', tag: 'CALENDAR', go: () => setView('stats') }); } }
  for (const a of spendAlarms(data)) items.push({ ...a, go: a.adId ? () => setModal({ type: AdDetail, props: { adId: a.adId } }) : a.pid ? () => { setPid(a.pid); setView('board'); } : () => setView('stats') });
  const lastMeta = data.meta_days.reduce((m, r) => (r.day > m ? r.day : m), '');
  if (!lastMeta || lastMeta < R.addDays(R.today(), -1)) items.push({ kind: 'todo', tone: 'blue', title: lastMeta ? `Add yesterday's Ads Manager file (last one: ${lastMeta})` : 'Add your first Ads Manager file', sub: 'Keeps check-ins, fatigue warnings and Stats up to date.', tag: 'DAILY', go: () => setView('stats') });
  const ready = data.ads.filter((a) => a.stage === 'next').sort((a, b) => R.queueOf(a) - R.queueOf(b));
  const live = testingCount(data);
  const rules0 = R.rulesOf(products[0]);
  const running = data.tests.filter((t) => t.status === 'active');
  const todo = items.filter((x) => x.kind !== 'heads'), heads = items.filter((x) => x.kind === 'heads');
  const narrow = useNarrow();
  const [headsOpen, setHeadsOpen] = useState(() => lsGet('adlab-ov-heads', '0') === '1');
  const [weekOpen, setWeekOpen] = useState(() => lsGet('adlab-ov-week', '0') === '1');
  const flip = (k, v, set) => { set(v); lsSet(k, v ? '1' : '0'); };
  const VERB = { FIX: 'Rebuild', BUDGET: 'Set budget', NUMBERS: 'Add numbers', SADA: 'Update', DECIDE: 'Open ad', RESULTS: 'Add results', FINALIZE: 'Finalize', DAILY: 'Add file', RECORD: 'Record', REVIEW: 'Review', ACT: 'Open', SPEND: 'Check' };
  const row = (list, btn) => html`<div class="list">${list.map((it) => html`<button class="li ovli" onClick=${it.go}><span class=${'bar ' + it.tone}></span>${it.ad && html`<${Media} path=${it.ad.media_path} type=${it.ad.media_type} poster=${it.ad.tags && it.ad.tags.poster} cls="sm" />`}<span class="grow"><b>${it.title}</b><br/><span class="small muted">${it.sub}</span></span>${btn ? html`<span class="btn sm">${VERB[it.tag] || 'Open'}</span>` : html`<span class="mono tiny" style="color:var(--accent2)">${it.tag}</span>`}</button>`)}</div>`;
  // ---- numbers: the last full day with Shopify + Meta (normally yesterday) ----
  const crewP = products.find((p) => p.kind === 'crew') || products[0];
  const econ = R.econOf(crewP), bev = R.storeBE(econ);
  const td = R.today(), yd = R.addDays(td, -1);
  const day = lastMeta && lastMeta < yd && lastMeta >= R.addDays(yd, -6) ? lastMeta : yd;
  const dayLbl = day === yd ? 'yesterday' : R.shortDate(day);
  const cur0 = periodTotals(data, day, day, econ), cur = { ...cur0, profit: dayProfit(data, day, econ) }, prv = { profit: dayProfit(data, R.addDays(day, -1), econ) };
  const days7 = Array.from({ length: 7 }, (_, i) => R.addDays(day, i - 6));
  const p7 = days7.map((d) => dayProfit(data, d, econ));
  const known = p7.filter((v) => v != null), green = known.filter((v) => v >= 0).length, sum7 = known.reduce((a, v) => a + v, 0);
  const budget = products.reduce((s, p) => s + (R.num((p.rules || {}).mainBudget) || 0), 0) + data.tests.filter((t) => t.status === 'active' && t.stage === 1).reduce((s, t) => s + (+t.budget || 0), 0);
  const mStart = day.slice(0, 8) + '01', mt = { ...periodTotals(data, mStart, day, econ), profit: rangeProfit(data, mStart, day, econ) };
  const dim = R.daysBetween(mStart, monthEnd(monthKey(mStart))) + 1, elapsed = R.daysBetween(mStart, day) + 1;
  const gStage = stageFor(mStart), [gLo, gHi] = monthTarget(mStart.slice(0, 7));
  const pace = mt.profit != null ? mt.profit / elapsed * dim : null;
  const spark = known.length > 1 ? (() => { const lo = Math.min(...known), hi = Math.max(...known), w = 120, h = 26; const pts = p7.map((v, i) => (v == null ? null : `${(i / 6 * w).toFixed(1)},${(h - 3 - (v - lo) / ((hi - lo) || 1) * (h - 6)).toFixed(1)}`)).filter(Boolean).join(' '); return html`<svg class="spark" width=${w} height=${h} viewBox=${`0 0 ${w} ${h}`} aria-hidden="true"><polyline points=${pts} fill="none" stroke="var(--pass)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" /></svg>`; })() : null;
  const meter = (pct, col, mark) => html`<div class="ovmeter"><i style=${`width:${Math.max(0, Math.min(100, pct)).toFixed(0)}%;background:${col}`}></i>${mark != null && html`<b style=${`left:${Math.max(0, Math.min(100, mark)).toFixed(0)}%`}></b>`}</div>`;
  const merScale = Math.max((bev.roas || 3) * 2, cur.mer || 0);
  const tiles = html`<section class="tiles k4 o-tiles">
    <div class="tile"><div class="k">Profit · ${dayLbl}</div><div class=${'v ' + (cur.profit == null ? '' : cur.profit >= 0 ? 'pos' : 'neg')}>${signMoney(cur.profit)}</div>
      <div class="s">${cur.profit == null ? (!lastMeta || lastMeta < day ? 'Add the Ads Manager file for this day' : 'Needs Shopify numbers for this day') : prv.profit != null ? html`<span class=${cur.profit >= prv.profit ? 'pos' : 'neg'}>${cur.profit >= prv.profit ? '▲' : '▼'} ${R.money0(Math.abs(cur.profit - prv.profit))}</span> vs ${WKD[R.parseDay(R.addDays(day, -1)).getDay()]}` : 'Estimate'}</div>${spark}</div>
    <div class="tile"><div class="k">MER (blended ROAS)</div><div class=${'v ' + (cur.mer == null || !bev.roas ? '' : cur.mer >= bev.roas ? 'pos' : 'neg')}>${R.xroas(cur.mer)}</div><div class="s">Store break-even ${R.xroas(bev.roas)}${bev.estimated ? ' (est.)' : ''}</div>${cur.mer != null && meter(cur.mer / merScale * 100, cur.mer >= (bev.roas || 0) ? 'var(--pass)' : 'var(--fail)', bev.roas ? bev.roas / merScale * 100 : null)}</div>
    <div class="tile"><div class="k">Sales (no tax)</div><div class="v">${cur.hasShop ? R.money0(cur.revenue) : '—'}</div><div class="s">${cur.hasShop ? `${cur.orders} order${cur.orders === 1 ? '' : 's'} · avg ${R.money(cur.aov)}` : 'No Shopify numbers for this day'}</div></div>
    <div class="tile"><div class="k">Ad spend</div><div class="v">${cur.hasMeta ? R.money0(cur.spend) : '—'}</div><div class="s">${budget ? `of ${R.money0(budget)}/day budget` : 'Meta'}</div>${budget > 0 && cur.hasMeta && meter(cur.spend / budget * 100, 'var(--accent)')}</div>
  </section>`;
  const month = html`<section class="panel o-month" title="Estimate from Shopify and your Ads Manager files, like Stats. The Goal page uses the numbers you enter there.">
    <div class="row small"><span class="muted">${MON_LONG[+mStart.slice(5, 7) - 1]}</span><span class="spacer"></span><span class="mono"><b>${signMoney(mt.profit)}</b> <span class="muted">of ${R.money0(gLo)} goal</span></span></div>
    ${meter(mt.profit != null ? mt.profit / gLo * 100 : 0, mt.profit != null && mt.profit >= gLo ? 'var(--pass)' : 'var(--pass)')}
    <div class="row tiny muted"><span>${mt.profit != null ? Math.round(mt.profit / gLo * 100) + '% · ' : ''}${elapsed} of ${dim} days</span><span class="spacer"></span><span>${pace != null ? `On pace for about ${signMoney(pace)} · ` : ''}stretch ${R.money0(gHi)}</span></div>
  </section>`;
  const chart = html`<section class="panel o-chart"><div class="row"><h2>Profit · last 7 days</h2><span class="spacer"></span>${known.length > 0 && html`<span class="small muted">${green} of ${known.length} days green · <b class=${sum7 >= 0 ? 'pos' : 'neg'}>${signMoney(sum7)}</b></span>`}</div><${ProfitBars} days=${days7} vals=${p7} /></section>`;
  const todoP = html`<section class="panel o-todo"><div class="row"><h2>To do</h2><span class="spacer"></span>${todo.length > 0 && html`<span class="chip t-fail">${todo.length}</span>`}</div>${todo.length ? row(todo, true) : html`<div class="empty">Nothing to do today.</div>`}</section>`;
  // ---- live now: Main ads (7-day ROAS) and running tests ----
  const tone7 = (p, t) => { if (!t || !t.spend) return ''; if (!t.purchases) return 'neg'; const v = R.vsBreakEven(R.econOf(p), { purchases: t.purchases, roas: t.roas, cpa: t.cpa, aov: t.purchases && t.revenue != null ? t.revenue / t.purchases : null }); return !v || v.missing ? '' : v.band === 'above' ? 'pos' : v.band === 'below' ? 'neg' : 'midc'; };
  const bar = (d, n) => html`<span class="daybar"><i style=${`width:${Math.min(100, d / n * 100).toFixed(0)}%`}></i></span>`;
  const liveRows = [];
  for (const p of products) for (const ad of data.ads.filter((a) => a.product_id === p.id && a.stage === 'main')) {
    if (running.some((t) => t.ad_id === ad.id && t.stage === 2)) continue;
    const t = sumRows(rowsForAd(ad, data.meta_days).filter((r) => r.day > R.addDays(day, -7) && r.day <= day));
    liveRows.push({ ad, kind: 'MAIN', chip: 't-pass', roas: t.spend ? t.roas : null, tone: tone7(p, t), sub: t.spend ? `${R.money0(t.spend)} spent · last 7 days` : 'No spend in the last 7 days' });
  }
  for (const t of running) {
    const ad = data.ads.find((a) => a.id === t.ad_id), p = products.find((x) => x.id === t.product_id); if (!ad || !p) continue;
    const rules = R.rulesOf(p);
    if (t.stage === 2) { const d = Math.max(1, R.daysBetween(t.start_date, td) + 1), n = rules.stage2Min; const s = sumRows(rowsForAd(ad, data.meta_days).filter((r) => r.day >= t.start_date && r.day <= day));
      liveRows.push({ ad, kind: 'TRIAL', chip: 't-live', roas: s.spend ? s.roas : null, tone: tone7(p, s), sub: html`<span class="nw">Trial in Main · day ${Math.min(d, n)}/${n}</span>${bar(d, n)}<span class="nw">${Math.round(s.purchases)} buys</span>` }); continue; }
    const st = R.testStatus(t, data.checkpoints.filter((c) => c.test_id === t.id), rules, R.econOf(p).aov, liveFor(t, ad, data)), m = st.m;
    const n = t.planned_days || rules.plannedDays || 7, d = R.testDay(t);
    liveRows.push({ ad, kind: 'TEST', chip: 't-live', roas: m ? m.roas : null, tone: m ? tone7(p, m) : '', sub: html`<span class="nw">${d < 1 ? 'Partial day' : `Day ${Math.min(d, n)}/${n}`}</span>${bar(Math.max(0, d), n)}<span class="nw">${m ? `${m.purchases} buy${m.purchases === 1 ? '' : 's'}` : 'no numbers yet'}</span>` });
  }
  const nMain = liveRows.filter((r) => r.kind === 'MAIN').length, nTest = liveRows.filter((r) => r.kind === 'TEST').length, nTrial = liveRows.filter((r) => r.kind === 'TRIAL').length;
  const free = rules0.slots - live;
  const liveP = html`<section class="panel o-live"><div class="row"><h2>Live now</h2><span class="spacer"></span><span class="small muted">${[nMain && `${nMain} in Main`, nTest && `${nTest} test${nTest === 1 ? '' : 's'}`, nTrial && `${nTrial} trial`].filter(Boolean).join(' · ') || 'Nothing running'}${ready.length ? ` · up next: ${ready[0].base_name}` : ''}</span></div>
    ${free > 0 && ready.length > 0 && html`<button class="status live small ovslot" onClick=${() => setModal({ type: AdDetail, props: { adId: ready[0].id } })}>${free} test slot${free > 1 ? 's' : ''} free. Launch next: <b>${ready[0].base_name}</b> →</button>`}
    ${liveRows.length ? html`<div class="lvgrid">${liveRows.map((r) => html`<button class="li ovli" onClick=${() => setModal({ type: AdDetail, props: { adId: r.ad.id } })}><${Media} path=${r.ad.media_path} type=${r.ad.media_type} poster=${r.ad.tags && r.ad.tags.poster} cls="" />
      <span class="grow"><span class="row" style="gap:6px;flex-wrap:nowrap"><b class="ell">${r.ad.base_name}</b><span class=${'chip ' + r.chip}>${r.kind}</span></span><span class="row small muted lvsub">${r.sub}</span></span><span class=${'mono lvroas ' + r.tone}>${R.xroas(r.roas)}</span></button>`)}</div>` : html`<div class="empty">No live ads</div>`}</section>`;
  // ---- this week ----
  const wk = weekEvents(data, products, todo, running);
  const evp = (e) => html`<button class=${'ev ' + e.tone + (e.solid ? ' solid' : '')} onClick=${e.go || null} title=${e.detail || ''}>${e.text}</button>`;
  const wkrow = (d, i) => { const list = wk.byDay.get(d) || []; const x = R.parseDay(d);
    return html`<div class=${'wkrow' + (i === 0 ? ' today' : '')}><div class="wkd">${i === 0 ? 'TODAY' : WKD[x.getDay()].toUpperCase()}<small>${MON[x.getMonth()]} ${x.getDate()}</small></div><div class="grow evs">${list.length ? list.map(evp) : html`<span class="tiny" style="color:var(--dim)">nothing due</span>`}</div></div>`; };
  const later = wk.days.slice(1).reduce((n, d) => n + (wk.byDay.get(d) || []).length, 0);
  const weekP = html`<section class="panel o-week"><div class="row"><h2>This week</h2><span class="spacer"></span>${!narrow && html`<button class="link small" onClick=${() => setModal({ type: WeekModal, props: { wk } })}>Full view →</button>`}</div>
    <div class="wklist">${(narrow && !weekOpen ? wk.days.slice(0, 1) : wk.days).map(wkrow)}</div>
    ${narrow && html`<button class="btn sm ghost" style="align-self:stretch" onClick=${() => flip('adlab-ov-week', !weekOpen, setWeekOpen)}>${weekOpen ? 'Show today only ▴' : `Open this week ▾${later ? ` · ${later} coming up` : ''}`}</button>`}</section>`;
  const headsShown = narrow || headsOpen ? heads : heads.slice(0, 1);
  const headsP = heads.length > 0 && html`<section class="panel o-heads"><div class="row"><h2>Heads up</h2><span class="spacer"></span><span class="chip t-live">${heads.length}</span></div>${row(headsShown)}
    ${!narrow && heads.length > 1 && html`<button class="link small" style="align-self:flex-start" onClick=${() => flip('adlab-ov-heads', !headsOpen, setHeadsOpen)}>${headsOpen ? 'Show less' : `+${heads.length - 1} more`}</button>`}</section>`;
  const drop = html`<div class="o-drop"><${MetaDrop} ...${ctx} compact=${true} /></div>`;
  if (LOOK === 'stocks') return html`<${StocksOverview} ...${ctx} cur=${cur} day=${day} dayLbl=${dayLbl} mt=${mt} gLo=${gLo} gHi=${gHi} dim=${dim} elapsed=${elapsed} todo=${todo} heads=${heads} liveRows=${liveRows} wk=${wk} ready=${ready} drop=${drop} green=${green} known=${known} prv=${prv} budget=${budget} bev=${bev} VERB=${VERB} />`;
  return html`
    <div class="row ovhead"><div class="stack" style="gap:0"><span class="small" style="color:var(--accent2);letter-spacing:.16em;font-weight:600">${new Date().toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }).toUpperCase()}</span><h1 style="font-size:34px">Overview</h1></div><span class="spacer"></span>${!narrow && drop}</div>
    <div class="ov">
      <div class="ov-col">${tiles}<div class="ov-pair">${chart}${todoP}</div>${narrow && drop}${liveP}</div>
      <div class="ov-col ov-rail">${month}${weekP}${headsP}</div>
    </div>`;
}

// ---------- Stocks look: Overview ----------
function PortfolioChart({ pts, onSel }) {
  const [box, W] = useWidth(); const [sel, setSel] = useState(null); const H = 210, L = 52, T = 10, B = 22;
  if (pts.length < 2) return html`<div class="empty">The chart fills in once Shopify and your Ads Manager files cover a few days.</div>`;
  const vals = pts.map((p) => p.cum), lo = Math.min(0, ...vals), hi = Math.max(1, ...vals);
  const x = (i) => L + i * (W - L - 8) / (pts.length - 1), y = (v) => T + (H - T - B) * (hi - v) / ((hi - lo) || 1);
  const line = pts.map((p, i) => `${x(i).toFixed(1)},${y(p.cum).toFixed(1)}`).join(' ');
  const area = `M${x(0)},${y(lo)} L` + pts.map((p, i) => `${x(i).toFixed(1)},${y(p.cum).toFixed(1)}`).join(' L') + ` L${x(pts.length - 1)},${y(lo)} Z`;
  const i = sel == null ? pts.length - 1 : sel, p = pts[i];
  const pick = (e) => { const r = e.currentTarget.getBoundingClientRect(); const k = Math.max(0, Math.min(pts.length - 1, Math.round((e.clientX - r.left - L) / ((W - L - 8) / (pts.length - 1))))); setSel(k); onSel && onSel(k); };
  const leave = (e) => { if (e.pointerType === 'mouse') { setSel(null); onSel && onSel(null); } };
  const unit = p.unit || 'day', lb = (q) => q.label || mdLabel(q.day);
  const step = Math.max(1, Math.ceil(pts.length / (W < 500 ? 4 : 6)));
  return html`<div ref=${box}>
    <div class="small skread"><b>${unit === 'month' ? p.long : mdLabel(p.day)}</b> · total ${signMoney(p.cum)} · that ${unit}${p.partial ? ' so far' : ''} <b class=${p.v >= 0 ? 'pos' : 'neg'}>${signMoney(p.v)}</b>${p.sales != null ? ` · sales ${R.money0(p.sales)}${p.spend != null ? ` · ad spend ${R.money0(p.spend)}` : ''}${p.mer ? ' · MER ' + R.xroas(p.mer) : ''}` : ''}${unit === 'month' && p.days ? ` · ${p.days} days with numbers` : ''}${sel == null ? html` <span class="muted">· hover or tap the chart</span>` : ''}</div>
    <svg width=${W} height=${H} style=${`height:${H}px;display:block`} onPointerDown=${pick} onPointerMove=${pick} onPointerLeave=${leave} role="img" aria-label="Profit over time">
      <defs><linearGradient id="skg" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="var(--pass)" stop-opacity=".25" /><stop offset="1" stop-color="var(--pass)" stop-opacity="0" /></linearGradient></defs>
      ${[lo, (lo + hi) / 2, hi].map((t) => html`<line x1=${L} x2=${W} y1=${y(t)} y2=${y(t)} stroke="var(--line)" /><text x=${L - 6} y=${y(t) + 4} text-anchor="end" class="skax">${signMoney(t)}</text>`)}
      <path d=${area} fill="url(#skg)" /><polyline points=${line} fill="none" stroke="var(--pass)" stroke-width="2.5" stroke-linejoin="round" />
      <line x1=${x(i)} x2=${x(i)} y1=${T} y2=${H - B} stroke="var(--line2)" /><circle cx=${x(i)} cy=${y(p.cum)} r="5" fill="var(--pass)" stroke="#000" stroke-width="2" />
      ${pts.map((q, k) => (k % step === 0 || k === pts.length - 1) && !(k !== pts.length - 1 && k > pts.length - 1 - step) && html`<text x=${x(k)} y=${H - 5} text-anchor=${k === pts.length - 1 && k > 0 ? 'end' : k === 0 ? 'start' : 'middle'} class="skax">${lb(q)}</text>`)}
    </svg></div>`;
}
function Spark({ vals, be }) {
  const v = vals.filter((a) => a != null); if (v.length < 2) return html`<span style="width:64px"></span>`;
  const lo = Math.min(...v), hi = Math.max(...v), w = 64, h = 24;
  const pts = vals.map((a, i) => (a == null ? null : `${(i / (vals.length - 1) * w).toFixed(1)},${(h - 2 - (a - lo) / ((hi - lo) || 1) * (h - 4)).toFixed(1)}`)).filter(Boolean).join(' ');
  const up = v[v.length - 1] >= (be || v[0]);
  return html`<svg width=${w} height=${h} aria-hidden="true"><polyline points=${pts} fill="none" stroke=${up ? 'var(--pass)' : 'var(--fail)'} stroke-width="2" /></svg>`;
}
const roasPill = (v) => html`<span class=${'skpill ' + (v == null ? 'q' : v >= 2.85 ? 'g' : v >= 2 ? 'a' : 'r')}>${v == null ? 'queued' : v ? R.xroas(v) : '0 buys'}</span>`;
// This month against the goal and tiers, from the days you've entered in Goals (same numbers as the Goals page).
function monthGoalNow(data, day, gLo, gHi, products) {
  const crewP = products.find((x) => x.kind === 'crew') || products[0];
  const mStart = day.slice(0, 8) + '01', econ = R.econOf(crewP), ym = mStart.slice(0, 7), mEnd = monthEnd(ym), dimM = R.daysBetween(mStart, mEnd) + 1, yd2 = R.addDays(R.today(), -1);
  if (!goalCE && crewP) goalCE = R.econOf(crewP);
  const dmG = dayMap(goalPeriods(data), R.storeEcon());
  const days = Array.from({ length: dimM }, (_, i) => { const d = R.addDays(mStart, i), v = d <= yd2 ? dmG.get(d) : null; return { d, v: v ? v.profit : null, o: v ? v.orders : null }; });
  const T = goalTiers(gLo, gHi, days); if (T.actual == null) return null;
  const oDays = days.filter((x) => x.o != null), ordD = oDays.length ? oDays.reduce((t, x) => t + x.o, 0) / oDays.length : null;
  const goal = T.on ? T.cur.amt : gHi, gotDays = days.filter((x) => x.v != null).length, passed = Math.min(dimM, R.daysBetween(mStart, yd2) + 1), leftD = Math.max(1, dimM - passed);
  const needD = Math.max(0, (goal - T.actual) / leftD), avgD = T.actual / Math.max(1, gotDays), onTr = goal * passed / dimM, ahead2 = T.actual - onTr;
  const missing = days.filter((x) => x.d <= yd2 && x.v == null).map((x) => x.d), est = missing.reduce((t, d) => t + (dayProfit(data, d, econ) || 0), 0);
  const cleared = T.tiers.filter((t) => t.i != null && t.amt < goal);
  return { T, ym, days, goal, passed, dimM, needD, avgD, ahead2, missing, est, cleared, gLo, gHi, ordD };
}

// The phone's Goals chart: your total, the goal you're chasing as a flat line, ✓ where you cleared each goal, and where this pace ends.
// Drag or tap on it to see any day.
function MiniGoalChart({ ms, h }) {
  const [box, W] = useWidth(); const [hv, setHv] = useState(null);
  const H = h || 170, L = 40, Rt = 8, T = 18, B = 20;
  let c = 0; const cum = ms.days.map((d) => (d.v == null ? null : (c += d.v)));
  const lastI = cum.reduce((m, v, i) => (v != null ? i : m), -1); if (lastI < 0) return null;
  const dim = ms.days.length, endAt = cum[lastI] / (lastI + 1) * dim;
  const stretch = ms.T.tiers.find((t) => t.n === 2 && t.i != null && t.amt < ms.goal);
  const cleared = ms.T.tiers.filter((t) => t.i != null && t.i <= lastI);
  const tgt = ms.T.on ? ms.T.cur : (ms.T.tiers.find((t) => t.i == null) || ms.T.tiers[1]);
  const vals = cum.filter((v) => v != null), max = Math.max(ms.goal, endAt, ...vals) * 1.1, min = Math.min(0, ...vals);
  const x = (i) => L + i * (W - L - Rt) / Math.max(1, dim - 1), y = (v) => T + (H - T - B) * (1 - (v - min) / (max - min || 1));
  const pts = cum.slice(0, lastI + 1).map((v, i) => `${x(i)},${y(v)}`).join(' ');
  const stp = max >= 2500 ? 1000 : max >= 1200 ? 500 : max >= 500 ? 250 : 100, ticks = []; for (let t = 0; t <= max / 1.1; t += stp) ticks.push(t);
  const i = hv != null ? hv : lastI, d = ms.days[i], at = cum[i];
  const nxt = at == null ? null : ms.T.tiers.find((t) => t.amt > at);
  const move = (e) => { const r = e.currentTarget.getBoundingClientRect(); setHv(Math.max(0, Math.min(dim - 1, Math.round((e.clientX - r.left - L) / ((W - L - Rt) / Math.max(1, dim - 1)))))); };
  return html`<div ref=${box} class="phmini">
    <div class="phread"><b>${R.parseDay(d.d).toLocaleDateString('en-US', { weekday: 'short' })} ${mdLabel(d.d)}</b>${at == null ? html`<span class="muted">to come</span>` : html`<span class="pos">${signMoney(at)}</span>${nxt && html`<span class="muted">· ${R.money0(nxt.amt - at)} to ${nxt.name}</span>`}`}</div>
    <svg width=${W} height=${H} style=${`height:${H}px;touch-action:pan-y`} onPointerMove=${move} onPointerDown=${move} onPointerLeave=${() => setHv(null)}>
    ${ticks.map((t) => html`<line x1=${L} x2=${W - Rt} y1=${y(t)} y2=${y(t)} stroke="var(--line)" /><text x=${L - 6} y=${y(t) + 4} class="ax" text-anchor="end">${t >= 1000 ? '$' + (t / 1000).toFixed(t % 1000 ? 1 : 0) + 'k' : '$' + t}</text>`)}
    ${(ms.bands || []).map((b) => { const w = (W - L - Rt) / Math.max(1, dim - 1), x0 = Math.max(L, x(b.i0) - w / 2), x1 = Math.min(W - Rt, x(b.i1) + w / 2);
      return html`<rect x=${x0} y=${T - 6} width=${x1 - x0} height=${H - T - B + 6} fill="var(--mid)" fill-opacity=".09" /><line x1=${x0} x2=${x0} y1=${T - 6} y2=${H - B} stroke="var(--mid)" stroke-opacity=".5" stroke-dasharray="3 3" /><text x=${x0 + 4} y=${H - B - 5} class="ax" style="fill:var(--mid);font-weight:800;font-size:9.5px">SALE</text>`; })}
    <polygon points=${`${x(0)},${y(0)} ${pts} ${x(lastI)},${y(0)}`} fill="var(--pass)" fill-opacity=".16" />
    ${stretch && html`<line x1=${L} x2=${W - Rt} y1=${y(stretch.amt)} y2=${y(stretch.amt)} stroke="var(--mid)" stroke-opacity=".55" stroke-width="1.5" stroke-dasharray="5 4" /><text x=${W - Rt - 2} y=${y(stretch.amt) + 13} text-anchor="end" class="ax" style="fill:var(--mid);font-weight:700">Stretch ✓</text>`}
    <line x1=${L} x2=${W - Rt} y1=${y(ms.goal)} y2=${y(ms.goal)} stroke="var(--tier)" stroke-width="2.5" stroke-dasharray="9 5" /><text x=${L + 4} y=${y(ms.goal) - 6} class="ax" style="fill:var(--tier);font-weight:800">${tgt.name} · ${R.money0(ms.goal)}</text>
    <line x1=${x(lastI)} y1=${y(cum[lastI])} x2=${x(dim - 1)} y2=${y(endAt)} stroke="var(--pass)" stroke-width="3" stroke-dasharray="1 7" stroke-linecap="round" />
    <polyline points=${pts} fill="none" stroke="var(--pass)" stroke-width="4" stroke-linejoin="round" stroke-linecap="round" />
    ${cleared.map((t) => html`<g transform=${`translate(${x(t.i)},${y(cum[t.i])})`}><circle r="8" fill="var(--panel)" stroke="#fff" stroke-width="2" /><text y="3.5" text-anchor="middle" style="fill:#fff;font:900 9px var(--body)">✓</text></g>`)}
    <line x1=${x(i)} x2=${x(i)} y1=${T - 6} y2=${H - B} stroke="var(--dim)" stroke-opacity=".5" stroke-dasharray="3 3" />
    ${at != null && html`<circle cx=${x(i)} cy=${y(at)} r="6" fill="var(--pass)" stroke="#000" stroke-width="2" />`}
    <text x=${L} y=${H - 4} class="ax">${mdLabel(ms.days[0].d)}</text><text x=${(L + W - Rt) / 2} y=${H - 4} class="ax" text-anchor="middle">${mdLabel(ms.days[Math.floor((dim - 1) / 2)].d)}</text><text x=${W - Rt} y=${H - 4} class="ax" text-anchor="end">${mdLabel(ms.days[dim - 1].d)}</text></svg></div>`;
}

// The phone's + button: things you add on the go. (No Meta upload here; that's a computer job.)
function PhoneFab({ data, setModal, setView }) {
  const [open, setOpen] = useState(false), [hid, setHid] = useState(false);
  useEffect(() => { let y0 = window.scrollY; const on = () => { const y = window.scrollY; if (Math.abs(y - y0) > 8) { setHid(y > y0 && y > 120); y0 = y; } }; window.addEventListener('scroll', on, { passive: true }); return () => window.removeEventListener('scroll', on); }, []);
  const yd = R.addDays(R.today(), -1), have = enteredDays(data);
  const miss = have.has(yd) ? null : yd;
  const go = (f) => { setOpen(false); f(); };
  return html`<button class=${'phfab' + (hid ? ' hid' : '')} aria-label="Add" onClick=${() => setOpen(true)}>+</button>
    ${open && html`<div class="phsheetbg" onClick=${() => setOpen(false)}><div class="phsheet" onClick=${(e) => e.stopPropagation()}><div class="phgrab"></div><h2>Add</h2>
      <button class="phli" onClick=${() => go(() => setModal({ type: PeriodForm, props: miss ? { from: miss, to: miss } : {} }))}><span class="phic">$</span><span><b>Add numbers</b><span class="tiny muted">${miss ? `${R.parseDay(miss).toLocaleDateString('en-US', { weekday: 'short' })} ${mdLabel(miss)} isn't in Goals yet` : 'A day, a week or a month'}</span></span></button>
      <button class="phli" onClick=${() => go(() => setView('learn'))}><span class="phic">✎</span><span><b>Log a change</b><span class="tiny muted">Budget, paused an ad, site or offer change…</span></span></button>
      <button class="phli" onClick=${() => go(() => setModal({ type: AdForm, props: { mode: 'new' } }))}><span class="phic">＋</span><span><b>New ad idea</b><span class="tiny muted">Add a photo from your camera or gallery</span></span></button>
      <button class="phli" onClick=${() => go(() => setView('plan'))}><span class="phic">☐</span><span><b>Add a to-do</b><span class="tiny muted">On your Plan</span></span></button>
    </div></div>`}`;
}

// Phone Ads tab: one watchlist, with Main · Testing · Bench · Up next · Ideas.
const phSvg = (d) => html`<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const PH_ICON = {
  home: phSvg(html`<path d="M3 11l9-7 9 7" /><path d="M5 10v10h14V10" /><path d="M10 20v-6h4v6" />`),
  ads: phSvg(html`<rect x="3" y="3" width="7.5" height="7.5" rx="1.5" /><rect x="13.5" y="3" width="7.5" height="7.5" rx="1.5" /><rect x="3" y="13.5" width="7.5" height="7.5" rx="1.5" /><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.5" />`),
  goals: phSvg(html`<circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="5" /><circle cx="12" cy="12" r="1.3" fill="currentColor" />`),
  plan: phSvg(html`<rect x="3" y="4.5" width="18" height="16.5" rx="2" /><path d="M3 9.5h18M8 2.5v4M16 2.5v4" /><path d="M7.5 14l2 2 4-4" />`),
  more: phSvg(html`<circle cx="5" cy="12" r="1.6" fill="currentColor" /><circle cx="12" cy="12" r="1.6" fill="currentColor" /><circle cx="19" cy="12" r="1.6" fill="currentColor" />`),
};
const PH_STAGES = [['main', 'Main'], ['testing', 'Testing'], ['seasonal', 'Sale'], ['bench', 'Bench'], ['next', 'Up next'], ['ideas', 'Ideas']];
function PhoneAds({ data, products, setModal }) {
  const [stg, setStg0] = useState(() => lsGet('adlab-ph-stage', 'main')), [pf, setPf0] = useState(() => lsGet('adlab-ph-prod', 'all'));
  const setStg = (k) => { setStg0(k); lsSet('adlab-ph-stage', k); }, setPf = (k) => { setPf0(k); lsSet('adlab-ph-prod', k); };
  const last = lastMetaDay(data) || R.addDays(R.today(), -1);
  const pOf = (a) => products.find((x) => x.id === a.product_id) || {};
  const ads = data.ads.filter((a) => (a.stage === 'seasonal' || pf === 'all' || a.product_id === pf) && products.some((x) => x.id === a.product_id));
  const cnt = (k) => ads.filter((a) => a.stage === k && !(k === 'seasonal' && saleAdDone(data, a))).length;
  const r7 = (a) => { const t = sumRows(rowsForAd(a, data.meta_days).filter((r) => r.day > R.addDays(last, -7) && r.day <= last)); return t.spend ? { roas: t.revenue / t.spend, spend: t.spend, buys: t.purchases } : null; };
  const list = ads.filter((a) => a.stage === stg && !(stg === 'seasonal' && saleAdDone(data, a))).map((a) => ({ a, t: ['main', 'testing', 'seasonal'].includes(stg) ? r7(a) : null }))
    .sort((x, y) => (y.t ? y.t.roas : -1) - (x.t ? x.t.roas : -1));
  const nm = (a) => displayName(a).replace(/^(IMG|VID|Image|Video)\s*[|–-]\s*/i, '').replace(/\s*\|\s*V\d+$/i, '');
  return html`<div class="phads">
    <div class="row"><h1 style="font-size:26px;margin:0">Ads</h1><span class="spacer"></span><button class="btn sm" onClick=${() => setModal({ type: AdForm, props: { mode: 'new' } })}>+ New ad</button></div>
    <div class="phchips">${[['all', 'All products'], ...runningOrder(data, products).map((x) => [x.id, x.name])].map(([k, l]) => html`<button class=${pf === k ? 'on' : ''} onClick=${() => setPf(k)}>${l}</button>`)}</div>
    <div class="phseg">${PH_STAGES.map(([k, l]) => html`<button class=${stg === k ? 'on' : ''} onClick=${() => setStg(k)}>${l}<i>${cnt(k)}</i></button>`)}</div>
    ${['main', 'testing', 'seasonal'].includes(stg) && html`<div class="row tiny muted" style="margin:2px 2px 0"><span>ROAS · last 7 days</span></div>`}
    <section class="panel phlist">${list.length ? list.map(({ a, t }) => html`<button class="phad" onClick=${() => setModal({ type: AdDetail, props: { adId: a.id } })}>
        <${Media} path=${a.media_path} type=${a.media_type} poster=${a.tags && a.tags.poster} cls="sm" />
        <span class="phadn"><b>${nm(a)}</b><span class="tiny muted">${a.stage === 'seasonal' ? ((a.tags || {}).season || 'Sale') : html`<i class=${'tdot k-' + pOf(a).kind}></i> ${pOf(a).name}`}${t ? ` · ${R.money0(t.spend)} · ${Math.round(t.buys)} buys` : ''}</span></span>
        ${['main', 'testing', 'seasonal'].includes(stg) ? html`<${Spark} vals=${adDaily(a, data)} be=${R.econOf(pOf(a)).opBE || 2.85} />${roasPill(t ? t.roas : null)}` : html`<span class="muted">›</span>`}</button>`)
      : html`<div class="empty">No ${PH_STAGES.find((x) => x[0] === stg)[1].toLowerCase()} ads${pf !== 'all' ? ' for this product' : ''}.</div>`}</section>
  </div>`;
}

// Phone More tab: everything that isn't in the bottom bar.
function PhoneMore(ctx) {
  const { setView } = ctx;
  const goal = (t) => { lsSet('adlab-sk-gtab', t); setView('goal'); };
  const items = [['▥', 'Stats', 'Month by month, sales and profit', () => setView('stats')], ['★', 'Records', 'Your best days, weeks and months', () => setView('records')],
    ['🏆', 'Trophy room', 'Trophies and your level', () => goal('room')], ['▦', 'Calendar', 'Every day you entered', () => goal('calendar')], ['⛳', 'Milestones', 'The long game and its checks', () => goal('milestones')],
    ['⌛', 'History', 'Every ad you ran, by result', () => setView('archive')], ['%', 'Past sales', 'Black Friday and other sales: results', () => { lsSet('adlab-folder', 'seasonal'); setView('archive'); }], ['✎', 'Journal', 'Learnings, changes and decisions', () => setView('learn')], ['⚙', 'Rules', 'Testing rules, break-even and costs', () => setView('rules')], ['$', 'Apps and subscriptions', `${R.money(R.num(R.storeEcon().fixedMonthly) || 0)}/month · change the list`, () => ctx.setModal({ type: AppsForm, props: {} })]];
  return html`<div class="phmore"><h1 style="font-size:26px;margin:0 0 10px">More</h1>
    <section class="panel phlist">${items.map(([ic, t, d, f]) => html`<button class="phli" onClick=${f}><span class="phic">${ic}</span><span><b>${t}</b><span class="tiny muted">${d}</span></span><span class="spacer"></span><span class="muted">›</span></button>`)}</section>
    <div class="sklbl" style="margin:18px 2px 8px">Settings and data</div>
    <div class="phmoreset"><${More} ...${ctx} /></div></div>`;
}

function StocksOverview(p) {
  const { data, products, setModal, cur, prv, day, dayLbl, mt, gLo, gHi, dim, elapsed, todo, heads, liveRows, wk, ready, drop, green, known, budget, bev, VERB } = p;
  const [rng, setRng] = useState(() => lsGet('adlab-sk-range2', 'MTD'));
  const [newsAll, setNewsAll] = useState(false), [tradesAll, setTradesAll] = useState(false);
  const phone = useNarrow(700);
  const monthNow = useMemo(() => monthGoalNow(data, day, gLo, gHi, products), [data, day, gLo, gHi]);
  const econ = R.econOf(products.find((x) => x.kind === 'crew') || products[0]);
  const all = useMemo(() => {
    // Every day with Shopify numbers or with numbers you entered on Goals, so older months count too.
    const ds = [...new Set([...data.shop_days.map((d) => d.day), ...enteredDays(data).keys()])].filter((d) => d <= day && d >= day.slice(0, 4) + '-01-01').sort();
    let c = 0; const out = [];
    const em = enteredDays(data);
    for (const d of ds) { const t = periodTotals(data, d, d, econ), pr = dayProfit(data, d, econ); if (pr == null) continue; c += pr;
      const e = em.get(d), sales = t.hasShop ? t.revenue : e ? e.rev : null, spend = t.hasMeta ? t.spend : e ? e.spend : null;
      out.push({ day: d, v: pr, cum: c, sales, spend, mer: t.mer != null ? t.mer : sales && spend ? sales / spend : null }); }
    return out;
  }, [data, day]);
  // Ranges end on the last full day. This month starts on the 1st; This year on Jan 1, or the first day with Shopify numbers.
  const fromDay = { '1W': R.addDays(day, -6), MTD: day.slice(0, 8) + '01', '3M': R.addDays(day, -89), YTD: day.slice(0, 4) + '-01-01' }[rng] || day.slice(0, 8) + '01';
  const pts = all.filter((q) => q.day >= fromDay), base = pts.length && all.indexOf(pts[0]) > 0 ? all[all.indexOf(pts[0]) - 1].cum : 0;
  const rngLabel = { '1W': 'last 7 days', MTD: 'this month', '3M': 'last 3 months', YTD: 'this year' }[rng] || 'this month';
  const firstShop = all.length ? all[0].day : null;
  const daily = pts.map((q) => ({ ...q, cum: q.cum - base }));
  // This year is shown month by month; the other ranges day by day.
  const shown = rng !== 'YTD' ? daily : (() => { const out = []; for (const q of daily) { const ym = q.day.slice(0, 7); let m = out[out.length - 1];
      if (!m || m.ym !== ym) { m = { ym, unit: 'month', label: MON_LONG[+ym.slice(5) - 1].slice(0, 3), long: `${MON_LONG[+ym.slice(5) - 1]} ${ym.slice(0, 4)}`, v: 0, sales: null, spend: null, days: 0 }; out.push(m); }
      m.v += q.v; m.cum = q.cum; m.day = q.day; m.days++; if (q.sales != null) m.sales = (m.sales || 0) + q.sales; if (q.spend != null) m.spend = (m.spend || 0) + q.spend; }
    for (const m of out) { m.mer = m.sales && m.spend ? m.sales / m.spend : null; m.partial = m.day < monthEnd(m.ym) && m.ym === day.slice(0, 7); }
    return out; })();
  const [hv, setHv] = useState(null); const hp = hv != null && shown[hv] ? shown[hv] : null;
  const total = hp ? hp.cum : shown.length ? shown[shown.length - 1].cum : null;
  const before = shown.length > 1 ? shown[shown.length - 2].cum : null, chPct = before && cur.profit != null ? cur.profit / Math.abs(before) * 100 : null;
  const left = Math.max(1, dim - elapsed), need = mt.profit != null ? Math.max(0, (gHi - mt.profit) / left) : null, avg = mt.profit != null ? mt.profit / elapsed : null;
  const pace = mt.profit != null ? mt.profit / elapsed * dim : null, onTrack = gHi * elapsed / dim, ahead = mt.profit != null ? mt.profit - onTrack : null;
  const wd = (d) => R.parseDay(d).toLocaleDateString('en-US', { weekday: 'short' });
  const dayName = day === R.addDays(R.today(), -1) ? `yesterday · ${wd(day)} ${mdLabel(day)}` : `${wd(day)} ${mdLabel(day)}`;
  const strip = [
    ['Profit ' + dayLbl, signMoney(cur.profit), cur.profit == null ? '' : cur.profit >= 0 ? 'pos' : 'neg', cur.profit != null && prv.profit != null ? html`<span class=${cur.profit >= prv.profit ? 'pos' : 'neg'}>${cur.profit >= prv.profit ? '▲' : '▼'}</span> ${R.money0(Math.abs(cur.profit - prv.profit))} vs ${wd(R.addDays(day, -1))}` : ''],
    ['Sales (no tax)', cur.hasShop ? R.money0(cur.revenue) : '—', '', cur.hasShop ? `${cur.orders} order${cur.orders === 1 ? '' : 's'} · avg ${R.money(cur.aov)}` : 'no Shopify numbers'],
    ['Ad spend', cur.hasMeta ? R.money0(cur.spend) : '—', '', budget ? `of ${R.money0(budget)}/day budget` : 'Meta'],
    ['MER (blended ROAS)', R.xroas(cur.mer), cur.mer != null && bev.roas ? (cur.mer >= bev.roas ? 'pos' : 'neg') : '', `break-even ${R.xroas(bev.roas)}`],
    ['Profit / order', cur.profit != null && cur.orders ? R.money(cur.profit / cur.orders) : '—', cur.profit != null && cur.orders ? (cur.profit >= 0 ? 'pos' : 'neg') : '', 'after everything'],
    ['Green days', known.length ? `${green} of ${known.length}` : '—', known.length && green * 2 >= known.length ? 'pos' : '', 'last 7 days']];
  const team = (ad) => (products.find((x) => x.id === ad.product_id) || {}).kind;
  const wrow = (r) => html`<button class="skw" onClick=${() => setModal({ type: AdDetail, props: { adId: r.ad.id } })}><${Media} path=${r.ad.media_path} type=${r.ad.media_type} poster=${r.ad.tags && r.ad.tags.poster} cls="round" />
    <span class="skwn"><span class="skwt"><i class=${'tdot k-' + team(r.ad)}></i><b>${displayName(r.ad).replace(/^(IMG|VID|Image|Video)\s*[|–-]\s*/i, '').replace(/\s*\|\s*V\d+$/i, '')}</b></span><${SigChip} s=${adSignal(r.ad, data)} inline /></span>
    ${r.q ? html`<span class="small muted skqd">${r.q}</span>` : html`<${Spark} vals=${adDaily(r.ad, data)} be=${2.85} />${roasPill(r.roas)}`}</button>`;
  // Best first: highest ROAS on top, ads with no ROAS yet at the bottom.
  const byBest = (list) => list.slice().sort((x, y) => (y.roas ?? -1) - (x.roas ?? -1));
  const grp = (t, list) => list.length > 0 && html`<div class="sklbl">${t}</div>${list.map(wrow)}`;
  const evs = wk.days.flatMap((d) => (wk.byDay.get(d) || []).map((e) => ({ d, e }))).slice(0, 6);
  const trade = (it) => { const sg = it.ad ? adSignal(it.ad, data) : null;
    return html`<div class="sktrade">${it.ad ? html`<${Media} path=${it.ad.media_path} type=${it.ad.media_type} poster=${it.ad.tags && it.ad.tags.poster} cls="sm" />` : html`<span class="skup">⇪</span>`}
      <span class="grow"><span class="row" style="gap:8px;flex-wrap:wrap"><b>${it.title}</b>${sg && html`<${SigChip} s=${sg} inline />`}</span><span class="small muted">${it.sub}</span>
        <span class="row" style="gap:8px;margin-top:8px"><button class=${'btn sm ' + (it.tone === 'red' ? 'danger' : 'primary')} onClick=${it.go}>${VERB[it.tag] || 'Open'}</button>${it.ad && VERB[it.tag] !== 'Open ad' && html`<button class="btn sm" onClick=${() => setModal({ type: AdDetail, props: { adId: it.ad.id } })}>Open ad</button>`}</span></span></div>`; };
  const newsShown = newsAll ? heads : heads.slice(0, 4);
  if (phone) {
    const ms = monthNow, nowD = R.parseDay(R.today());
    const synced = data.shop_days.reduce((m, r) => (r.synced_at && r.synced_at > m ? r.synced_at : m), '');
    const goGoals = () => { lsSet('adlab-sk-gtab', 'month'); p.setView('goal'); };
    const prow = (it) => html`<button class="phad" onClick=${it.go}>${it.ad ? html`<${Media} path=${it.ad.media_path} type=${it.ad.media_type} poster=${it.ad.tags && it.ad.tags.poster} cls="sm" />` : html`<span class="phic">⇪</span>`}
      <span class="phadn"><b>${it.title}</b><span class="tiny muted phclamp">${it.sub}</span></span>${it.ad ? html`<${SigChip} s=${adSignal(it.ad, data)} inline />` : html`<span class="muted">›</span>`}</button>`;
    const kp = [['Profit ' + dayLbl, signMoney(cur.profit), cur.profit == null ? '' : cur.profit >= 0 ? 'pos' : 'neg'], ['Sales ' + dayLbl, cur.hasShop ? R.money0(cur.revenue) : '—', ''], ['MER ' + dayLbl, R.xroas(cur.mer), cur.mer != null && bev.roas ? (cur.mer >= bev.roas ? 'pos' : 'neg') : '']];
    const mains = byBest(liveRows.filter((r) => r.kind !== 'TEST')), tests = byBest(liveRows.filter((r) => r.kind === 'TEST'));
    return html`<div class="phhome">
      <div class="row phhead"><div><div class="tiny muted">${nowD.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' })}</div><div class="phhi">Hey Yasin</div></div><span class="spacer"></span>${synced && html`<span class="phpill">Synced ${new Date(synced).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}</span>`}</div>
      ${ms && html`<section class="panel phmonth">
        <div class="row" style="align-items:flex-start"><div><div class="tiny muted">Profit this month</div><div class="phbig">${signMoney(ms.T.actual)}</div>${cur.profit != null && html`<div class=${'small ' + (cur.profit >= 0 ? 'pos' : 'neg')}>${cur.profit >= 0 ? '+' : '−'}${R.money0(Math.abs(cur.profit))} ${dayLbl}</div>`}</div><span class="spacer"></span>
          <span class="tierbadge">${ms.T.on ? ms.T.cur.name.toUpperCase() + ' · ' : ''}${R.money0(Math.max(0, ms.goal - ms.T.actual))} to go</span></div>
        <${MiniGoalChart} ms=${ms} h=${170} />
        <div class="row tiny muted" style="gap:6px"><span>need <b style="color:var(--mid)">${R.money0(ms.needD)}/day</b> · averaging <b class="pos">${R.money0(ms.avgD)}/day</b>${ms.missing.length ? ` · ${mdLabel(ms.missing[ms.missing.length - 1])} not entered yet` : ''}</span><span class="spacer"></span><button class="link small" onClick=${goGoals}>Goals ›</button></div></section>`}
      <div class="phkpis">${kp.map(([a, b, c]) => html`<div class="panel"><span class="tiny muted">${a}</span><b class=${c}>${b}</b></div>`)}</div>
      <${TodoCheckins} data=${data} reload=${p.reload} say=${p.say} compact=${true} />
      <${CloseCalls} data=${data} setView=${p.setView} />
      <${SaleAds} data=${data} sale=${saleOn(data)} setModal=${setModal} compact=${true} canHide=${true} />
      ${todo.length > 0 && html`<section class="panel phlist"><div class="row"><h2>Needs you · ${todo.length}</h2></div>${(tradesAll ? todo : todo.slice(0, 4)).map(prow)}${todo.length > 4 && html`<button class="link small" style="align-self:flex-start;margin-top:6px" onClick=${() => setTradesAll(!tradesAll)}>${tradesAll ? 'Show less' : `Show ${todo.length - 4} more`}</button>`}</section>`}
      ${mains.length > 0 && html`<section class="panel phlist"><div class="row"><h2>Main · last 7 days</h2><span class="spacer"></span><button class="link small" onClick=${() => { lsSet('adlab-ph-stage', 'main'); p.setView('board'); }}>All ›</button></div>${mains.map(wrow)}</section>`}
      ${tests.length > 0 && html`<section class="panel phlist"><div class="row"><h2>Testing</h2><span class="spacer"></span><button class="link small" onClick=${() => { lsSet('adlab-ph-stage', 'testing'); p.setView('board'); }}>All ›</button></div>${tests.map(wrow)}</section>`}
    </div>`;
  }
  return html`<div class="skov">
    <div class="skmain">
      <div class="small skallp"><b>All products</b> <span class="muted">· ${products.map((x) => x.name).join(', ')}</span></div>
      <div class="row" style="align-items:flex-end;flex-wrap:wrap"><div><div class="small muted">Portfolio value · profit ${rngLabel}${daily.length ? ` · ${mdLabel(daily[0].day)} to ${mdLabel(daily[daily.length - 1].day)}` : ''}${rng === 'YTD' && firstShop && firstShop > day.slice(0, 4) + '-01-01' ? html` <span title="Shopify only gives the app your recent days">(numbers start ${mdLabel(firstShop)}, the first day with numbers)</span>` : ''}</div><div class="skbig">${total == null ? '—' : (total < 0 ? '−' : '') + R.money(Math.abs(total))}</div>
        ${hp ? html`<div class=${'skdelta ' + (hp.v >= 0 ? 'pos' : 'neg')}>${(hp.v >= 0 ? '+' : '−') + R.money(Math.abs(hp.v))} <span class="muted">${hp.unit === 'month' ? `in ${hp.long}${hp.partial ? ' so far' : ''}` : `on ${R.parseDay(hp.day).toLocaleDateString('en-US', { weekday: 'short' })} ${mdLabel(hp.day)}`} · total through then</span></div>`
          : html`<div class=${'skdelta ' + ((cur.profit || 0) >= 0 ? 'pos' : 'neg')}>${cur.profit == null ? '—' : (cur.profit >= 0 ? '+' : '−') + R.money(Math.abs(cur.profit))}${chPct != null ? ` (${chPct >= 0 ? '+' : ''}${chPct.toFixed(1)}%)` : ''} <span class="muted">${dayName}</span></div>`}</div><span class="spacer"></span>${drop}</div>
      <${PortfolioChart} key=${rng} pts=${shown} onSel=${setHv} />
      <div class="row skrng">${[['1W', '1W'], ['MTD', 'This month'], ['3M', '3M'], ['YTD', 'This year']].map(([k, l]) => html`<button class=${rng === k ? 'on' : ''} onClick=${() => { setRng(k); setHv(null); lsSet('adlab-sk-range2', k); }}>${l}</button>`)}<span class="spacer"></span><span class="small muted">profit after ads and all costs · your entered numbers, estimated on days without them</span></div>
      <div class="skstrip">${strip.map(([a, b, c, d]) => html`<div><div class="small muted">${a}</div><div class=${'skv ' + c}>${b}</div><div class="tiny muted">${d}</div></div>`)}</div>
      ${(() => { const ms = monthNow; if (!ms) return null; const { T, ym, goal, passed, dimM, needD, avgD, ahead2, missing, est, cleared, ordD } = ms;
        return html`<button class="panel sktarget" onClick=${() => { lsSet('adlab-sk-gtab', 'month'); p.setView && p.setView('goal'); }}>
          <div class="row small" style="gap:8px;flex-wrap:wrap"><b>${MON_LONG[+ym.slice(5) - 1]}</b>${T.on ? html`<span class="tierbadge">${T.cur.name.toUpperCase()}</span>` : html`<span class="muted">${R.money0(gLo)} goal · ${R.money0(gHi)} stretch</span>`}<span class="spacer"></span><span class=${'sig ' + (ahead2 >= 0 ? 'sig-buy' : 'sig-sell')}>${ahead2 >= 0 ? 'AHEAD ' : 'BEHIND '}${R.money0(Math.abs(ahead2))}</span></div>
          <div class="row" style="gap:10px;align-items:baseline"><b class="sktgt">${signMoney(T.actual)}</b><span class="small muted">of ${R.money0(goal)} · ${R.money0(Math.max(0, goal - T.actual))} to go · ${dimM - passed} days left</span></div>
          <div class="sktrack"><i style=${`width:${Math.max(0, Math.min(100, T.actual / goal * 100)).toFixed(1)}%`}></i>${(T.on ? cleared : [{ amt: gLo }]).map((t) => html`<b style=${`left:${(t.amt / goal * 100).toFixed(1)}%`}></b>`)}</div>
          <div class="small muted">need <b style="color:var(--mid)">${R.money0(needD)}/day</b>${T.on ? ` for ${T.cur.name}` : ' for the stretch'} · averaging <b class="pos">${R.money0(avgD)}/day</b>${T.proj != null ? html` · on pace for <b style="color:var(--ink)">${signMoney(T.proj)}</b>` : ''}</div>
          ${missing.length > 0 && html`<div class="tiny muted">${missing.length === 1 ? mdLabel(missing[0]) + ' isn’t' : missing.length + ' days aren’t'} in Goals yet${est ? ` (about ${signMoney(est)} from Shopify and Meta)` : ''} · Goals counts only what you enter</div>`}
        </button>`; })()}
      <div class="skgrid2">
        <div class="stack sktradecol" style="gap:14px"><section class="panel"><div class="row"><h2>Today’s trades · ${todo.length}</h2><span class="spacer"></span><span class="tiny muted">you make them in Meta · this only logs them</span></div>${todo.length ? html`${(tradesAll ? todo : todo.slice(0, 4)).map(trade)}${todo.length > 4 && html`<button class="link small" style="align-self:flex-start;margin-top:8px" onClick=${() => setTradesAll(!tradesAll)}>${tradesAll ? 'Show less' : `Show ${todo.length - 4} more`}</button>`}` : html`<div class="empty">Nothing to do today.</div>`}</section>
        <${Sectors} data=${data} products=${products} /></div>
        <div class="stack" style="gap:14px">
          <section class="panel"><h2>Earnings calendar · this week</h2>${evs.length ? evs.map(({ d, e }) => html`<div class="skcal"><i class=${'skdot ' + e.tone}></i><b>${d === R.today() ? 'Today' : `${wd(d)} ${mdLabel(d)}`}</b><span>${e.text}</span></div>`) : html`<div class="empty">Nothing due this week.</div>`}</section>
          <section class="panel"><div class="row"><h2>News · heads up</h2><span class="spacer"></span><span class="small muted">${heads.length}</span></div>${heads.length ? newsShown.map((it) => html`<button class="skcal sknews" onClick=${it.go}><i class=${'skdot ' + it.tone}></i><span>${it.title}</span></button>`) : html`<div class="empty">All quiet.</div>`}
            ${heads.length > 4 && html`<button class="link small" style="align-self:flex-start" onClick=${() => setNewsAll(!newsAll)}>${newsAll ? 'Show less' : `+${heads.length - 4} more`}</button>`}</section>
        </div></div>
    </div>
    <section class="panel skwatch"><div class="row"><h2>Watchlist · all products</h2><span class="spacer"></span><span class="tiny muted">ROAS 7d</span></div>
      ${grp('Holdings · Main', byBest(liveRows.filter((r) => r.kind !== 'TEST')))}${grp('IPOs · Testing', byBest(liveRows.filter((r) => r.kind === 'TEST')))}
      ${grp('Reserve · Bench', data.ads.filter((a) => a.stage === 'bench').slice(0, 4).map((ad) => ({ ad, q: 'ready' })))}${grp('Up next', ready.slice(0, 3).map((ad, i) => ({ ad, q: '#' + (i + 1) + ' in line' })))}
      <div class="tiny muted" style="margin-top:8px">Dot = product colour · tap ⓘ on Portfolio for what the signals mean</div></section>
  </div>`;
}

// Each product's ads over the last 7 full days, against the 7 days before.
function Sectors({ data, products }) {
  const last = lastMetaDay(data); if (!last) return null;
  const a = R.addDays(last, -6), pa = R.addDays(last, -13), pb = R.addDays(last, -7);
  const rows = products.filter((p) => !p.archived).map((p) => {
    const ads = data.ads.filter((x) => x.product_id === p.id), rs = ads.flatMap((x) => rowsForAd(x, data.meta_days));
    const c = sumRows(rs.filter((r) => r.day >= a && r.day <= last)), v = sumRows(rs.filter((r) => r.day >= pa && r.day <= pb));
    const be0 = R.econOf(p).opBE || 2.85;
    return { p, c, v, be0, live: ads.filter((x) => x.stage === 'main' || x.stage === 'testing').length };
  }).filter((x) => x.c.spend > 0 || x.live > 0).sort((x, y) => y.c.spend - x.c.spend);
  const all = rows.reduce((t, x) => ({ spend: t.spend + x.c.spend, rev: t.rev + x.c.revenue, buys: t.buys + x.c.purchases }), { spend: 0, rev: 0, buys: 0 });
  const mx = Math.max(1, ...rows.map((x) => x.c.spend));
  return html`<section class="panel"><div class="row"><h2>Products · last 7 days</h2><span class="spacer"></span><span class="tiny muted">${mdLabel(a)} to ${mdLabel(last)} · Meta</span></div>
    <div class="sksec sksech tiny muted"><span>Product</span><span>Ad spend</span><span>Buys</span><span>ROAS</span><span>vs week before</span></div>
    ${rows.map(({ p, c, v, be0 }) => { const r = c.spend ? c.revenue / c.spend : null, r0 = v.spend ? v.revenue / v.spend : null, d = r != null && r0 != null ? r - r0 : null;
      return html`<div class="sksec"><span class="skwt"><i class=${'tdot k-' + p.kind}></i><b>${p.name}</b></span><span><b>${R.money0(c.spend)}</b><i class="skspend" style=${`width:${Math.round(c.spend / mx * 100)}%`}></i></span><span>${Math.round(c.purchases)}</span><span><b class=${'skr0 ' + toneX(r, be0)}>${r == null ? '—' : R.xroas(r)}</b></span><span class=${d == null ? 'muted' : d >= 0 ? 'pos' : 'neg'}>${d == null ? 'new' : `${d >= 0 ? '▲ +' : '▼ '}${d.toFixed(2)}x`}</span></div>`; })}
    <div class="sksec sktot"><span><b>All products</b></span><span><b>${R.money0(all.spend)}</b></span><span>${Math.round(all.buys)}</span><span><b>${all.spend ? R.xroas(all.rev / all.spend) : '—'}</b></span><span class="tiny muted">Meta-reported</span></div></section>`;
}

// Search every ad from the top bar (Stocks look).
function TopSearch({ data, setModal }) {
  const [q, setQ] = useState(''); const [open, setOpen] = useState(false);
  const narrow = useNarrow();
  const s = q.trim().toLowerCase();
  const hits = s ? data.ads.filter((a) => [a.base_name, a.angle, a.concept, a.notes, a.headline, a.primary_text].some((x) => String(x || '').toLowerCase().includes(s))).slice(0, 8) : [];
  const pname = (a) => (data.products.find((p) => p.id === a.product_id) || {}).name || '';
  return html`<div class="sksearch" onFocusOut=${(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setTimeout(() => setOpen(false), 120); }}>
    <input type="search" placeholder=${narrow && !open ? '⌕' : '⌕ Search ads, angles, notes'} aria-label="Search ads, angles, notes" value=${q} onFocus=${() => setOpen(true)} onInput=${(e) => { setQ(e.target.value); setOpen(true); }} onKeyDown=${(e) => { if (e.key === 'Escape') { setQ(''); setOpen(false); } if (e.key === 'Enter' && hits[0]) { setModal({ type: AdDetail, props: { adId: hits[0].id } }); setOpen(false); } }} />
    ${open && s && html`<div class="skdrop">${hits.length ? hits.map((a) => html`<button class="skrow" onMouseDown=${(e) => e.preventDefault()} onClick=${() => { setModal({ type: AdDetail, props: { adId: a.id } }); setOpen(false); }}><${Media} path=${a.media_path} type=${a.media_type} poster=${a.tags && a.tags.poster} cls="round" /><span class="grow small"><b>${displayName(a)}</b><br/><span class="muted">${pname(a)} · ${skName(a.stage)}${a.angle ? ' · ' + a.angle : ''}</span></span></button>`) : html`<div class="small muted" style="padding:10px">No ads match "${q}"</div>`}</div>`}
  </div>`;
}

// =================== Stocks look: shared pieces ===================
const SK_STAGE = { next: ['Watchlist · Up next', 'Ready to launch, in order'], testing: ['IPOs · Testing', 'Tests live in Meta'], bench: ['Reserve · Bench', 'Passed. Backups for Main'], main: ['Holdings · Main', 'Running in Main now'],
  ideas: ['Ideas', 'Not listed yet'], retest: ['Relist', 'Never got a fair shot'], exhausted: ['Matured', 'Worked, then wore out'], mid: ['Flat', 'Close, not quite'], failed: ['Sold at a loss', 'Did not pass'], seasonal: ['Parked', 'Saved for a sale'], retired: ['Delisted', 'Put away'] };
const skName = (k) => (['next', 'testing', 'bench', 'main'].includes(k) ? SK_STAGE[k][0] : R.stageLabel(k));
// The last full day with Meta numbers: never today, since today isn't finished (matches Ads Manager's "Last 7 days").
const lastMetaCache = new WeakMap();
function lastMetaDay(data) { let m = lastMetaCache.get(data.meta_days); if (m == null) { m = data.meta_days.reduce((a, r) => (r.day > a ? r.day : a), ''); lastMetaCache.set(data.meta_days, m); } const y = R.addDays(R.today(), -1); return m && m > y ? y : m; }
// Today's numbers so far (today isn't finished, so they're shown separately, never mixed into the main numbers).
function todaySoFar(ad, data) { const t = sumRows(rowsForAd(ad, data.meta_days).filter((r) => r.day === R.today())); return t.spend ? t : null; }
const shortStat = (t) => `${R.money0(t.spend)} · ${Math.round(t.purchases)} buy${Math.round(t.purchases) === 1 ? '' : 's'} · ${t.purchases ? R.xroas(t.roas) : '0.00x'}`;
function adRange(ad, data, a, b) { return sumRows(rowsForAd(ad, data.meta_days).filter((r) => r.day >= a && r.day <= b)); }
function adDaily(ad, data, n = 7) {
  const last = lastMetaDay(data) || R.today(), rows = rowsForAd(ad, data.meta_days);
  return Array.from({ length: n }, (_, i) => { const d = R.addDays(last, i - n + 1); const t = sumRows(rows.filter((r) => r.day === d)); return t.spend ? t.revenue / t.spend : null; });
}
const toneX = (v, be = 2.85) => (v == null ? '' : v >= be ? 'g' : v >= 2 ? 'a' : 'r');
function SignalLegend() {
  const [open, setOpen] = useState(() => lsGet('adlab-sk-legend', window.matchMedia && window.matchMedia('(max-width:900px)').matches ? '0' : '1') === '1');
  const flip = () => { setOpen(!open); lsSet('adlab-sk-legend', open ? '0' : '1'); };
  return html`<section class="panel sklegend"><button class="link small" style="align-self:flex-start" onClick=${flip}>ⓘ What the signals mean ${open ? '▴' : '▾'}</button>
    ${open && html`<div class="sklegrow">${Object.entries(SIG).map(([k, [l, d]]) => html`<span><span class=${'sig sig-' + k}>${l}</span> <span class="small muted">${d}</span></span>`)}</div>`}</section>`;
}

function StockCard(props) {
  const { ad, data, setModal, select, selected, onToggle } = props;
  const p = data.products.find((x) => x.id === ad.product_id) || props.product;
  const be0 = R.econOf(p).opBE || 2.85;
  const ci = cardInfo(ad, props), sg = adSignal(ad, data), t = ad.tags || {};
  const last = lastMetaDay(data);
  const mfC = mainFrom(ad, data), wFrom = last ? [R.addDays(last, -6), mfC || ''].sort().pop() : null;
  const w = last && (!mfC || mfC <= last) ? adRange(ad, data, wFrom, last) : null;
  const q = quickStats(ad, data);
  const fin = ad.stage !== 'main' && ad.stage !== 'testing', fw = fin ? adWin(ad, data) : null;
  const has7 = !fin && w && w.spend > 0;
  let big = has7 ? w.roas : q && !mfC ? q.roas : null, bigl = has7 ? (mfC && wFrom === mfC ? 'ROAS since ' + mdLabel(mfC) : 'ROAS 7d') : q && !mfC ? (fin ? 'final ROAS' : 'ROAS all time') : '';
  if (fw && fw.kind === 'testres') { big = fw.t.spend ? fw.t.roas : null; bigl = `test ROAS · ${fw.days} days`; }
  const gr = ['main', 'bench', 'exhausted', 'mid', 'failed', 'retired', 'retest', 'seasonal'].includes(ad.stage) ? adGrade(ad, data, p) : null;
  const click = () => (select ? onToggle(ad.id) : setModal({ type: AdDetail, props: { adId: ad.id } }));
  const drag = (e) => { e.dataTransfer.setData('text/adlab', ad.id); e.dataTransfer.effectAllowed = 'move'; props.onDragState && props.onDragState(true); };
  const reorder = ad.stage === 'next' && props.onReorder;
  const test = data.tests.find((x) => x.ad_id === ad.id && x.status === 'active');
  const go = (m) => (e) => { e.stopPropagation(); setModal(m); };
  let btns = [];
  const tDone = !!(test && test.stage === 1 && ad.stage === 'testing' && test.start_date && R.today() > testEnd(test, data));
  if (!select && sg) {
    if (sg.k === 'dec' && test && test.stage === 2) btns = [['Keep or send back', go({ type: MainForm, props: { adId: ad.id, mode: 'record', testId: test.id } }), 'primary']];
    else if ((sg.k === 'dec' || tDone) && test) { const rs = ruleFor(test, data), q = (k) => (e) => { e.stopPropagation(); quickResult(test, data, k, props.reload, props.say); };
      btns = [['Pass', q('pass'), rs === 'pass' ? 'primary' : 'good'], ['Mid', q('mid'), rs === 'mid' ? 'primary' : ''], ['Fail', q('fail'), rs === 'fail' ? 'primary' : 'danger']]; }
    else if (sg.k === 'sell') btns = test && ad.stage === 'testing' ? [['Stop early', go({ type: StopForm, props: { adId: ad.id, testId: test.id } }), 'danger']] : [['Turn off', go({ type: ExhaustForm, props: { adId: ad.id } }), 'danger']];
    else if (sg.k === 'buy') btns = [['+ New version', go({ type: AdForm, props: { mode: 'version', adId: ad.id } }), '']];
  }
  let kv = fin && fw ? [['Spend', R.money0(fw.t.spend)], ['Buys', Math.round(fw.t.purchases)], ['CPA', R.money(fw.t.cpa)], ['CTR', fw.t.impressions ? (fw.t.link_clicks / fw.t.impressions * 100).toFixed(1) + '%' : '—']] : has7 ? [['Spend', R.money0(w.spend)], ['Buys', Math.round(w.purchases)], ['CPA', R.money(w.cpa)], ['CTR', w.impressions ? (w.link_clicks / w.impressions * 100).toFixed(1) + '%' : '—']] : null;
  // A live test: numbers since launch, day count and the full set of test stats.
  const lv = ad.stage === 'testing' && test ? liveFor(test, ad, data) : null, tp = test ? (test.planned_days || R.rulesOf(p).plannedDays || 7) : 7;
  const tday = test && ad.stage === 'testing' ? Math.max(0, R.testDay(test)) : null;
  let bigV = big, bigL = bigl;
  if (ad.stage === 'testing') {
    bigV = lv ? lv.m.roas : null; bigL = tDone ? 'test ROAS · 7 days' : 'ROAS so far';
    kv = lv ? [['Spend', R.money0(lv.m.spend)], ['Buys', lv.m.purchases], ['CPA', R.money(lv.m.cpa)], ['CTR', R.pct(lv.m.ctr)], ['Add to cart', Math.round(sumRows(rowsForAd(ad, data.meta_days).filter((r) => r.day >= ((test.conditions || {}).spendFrom || test.start_date) && r.day <= R.addDays(R.today(), -1))).adds_to_cart)], ['CPM', R.money0(lv.m.cpm)], ['Hook', R.pct(lv.m.hookRate)], ['Freq', lv.m.frequency ? lv.m.frequency.toFixed(1) : '—']] : null;
  }
  const loan = props.product && ad.product_id !== props.product.id && ad.stage === 'testing';
  return html`<div role="button" tabindex="0" class=${'skcard' + (selected ? ' sel' : '') + ' st-' + ad.stage + (props.product && ad.product_id !== props.product.id && ad.stage === 'testing' ? ' loan' : '')} onClick=${click} onKeyDown=${(e) => (e.key === 'Enter' ? click() : null)}
      draggable=${!select} onDragStart=${drag} onDragEnd=${() => props.onDragState && props.onDragState(false)}
      onDragOver=${reorder ? (e) => { if ([...e.dataTransfer.types].includes('text/adlab')) { e.preventDefault(); e.stopPropagation(); } } : null}
      onDrop=${reorder ? (e) => { e.preventDefault(); e.stopPropagation(); props.onReorder(e.dataTransfer.getData('text/adlab'), ad); } : null}>
    <span class="skimg"><${Media} path=${ad.media_path} type=${ad.media_type} poster=${t.poster} />
      ${gr && gr.g && html`<span class=${'gbadge t-' + gradeTone(gr.g)}>${gr.g}</span>`}
      ${select && html`<span class=${'check' + (selected ? ' on' : '')}>${selected ? '✓' : ''}</span>`}</span>
    <span class="skbody">
      <b class="skname">${props.showStage ? html`<span class="tiny muted">${skName(ad.stage)} · </span>` : ''}${displayName(ad)}</b>
      <span class="sigrow"><${SigChip} s=${sg} />${ci.chip && ad.stage !== 'testing' && ad.stage !== 'main' && !(sg && sg.k === 'dec') && html`<span class=${'chip t-' + (ci.tone || 'muted')}>${ci.chip}</span>`}</span>
      ${loan && html`<span class="skloan">${p.name.toUpperCase()} · shared test slot</span>`}
      ${ad.stage === 'testing' && lv && !lv.m.purchases ? html`<span class="skroas"><b class="skr r">0 buys</b><span class="tiny muted">${bigL}</span></span>`
        : bigV != null && html`<span class="skroas"><b class=${'skr ' + toneX(bigV, be0)}>${R.xroas(bigV)}</b><span class="tiny muted">${bigL}</span>${has7 && ad.stage !== 'testing' && html`<${Spark} vals=${adDaily(ad, data)} be=${be0} />`}</span>`}
      ${(() => { const ec = ad.stage === 'testing' ? earlyCheck(ad, data) : null; return ec && (ec.state === 'passed' || ec.state === 'kept') ? html`<span class="tiny" style=${ec.state === 'passed' ? 'color:var(--pass)' : 'color:var(--mid)'}>${ec.state === 'passed' ? `✓ Passed the day-${ec.ed} check` : `Kept running past the day-${ec.ed} check`}</span>` : null; })()}
      ${ad.stage === 'main' && (() => { const md = mainDay(ad, data); return md ? html`<span class="tiny muted">Day ${md.day} in Main</span>` : null; })()}
      ${tday != null && html`<span class="skprog2"><span class="row tiny muted"><span>Day ${Math.min(tday, tp)} of ${tp}</span><span class="spacer"></span><span>decide day ${tp + 1}</span></span><span class="skbar"><i style=${`width:${Math.min(100, tday / tp * 100).toFixed(0)}%;background:var(--ins,#4A8CFF)`}></i></span></span>`}
      ${ad.stage !== 'testing' && ci.line && html`<span class="small">${ci.line}</span>`}${ad.stage !== 'testing' && ci.line2 && html`<span class="small muted">${ci.line2}</span>`}
      ${sg && sg.why && html`<span class="tiny muted">Why: ${sg.why}</span>`}
      ${kv && html`<span class="skkv">${kv.map(([a, b]) => html`<span><small>${a}</small><b>${b}</b></span>`)}</span>`}
      ${btns.length > 0 && html`<span class="skbtns">${btns.map(([l, fn, c]) => html`<button class=${'btn sm ' + c} onClick=${fn}>${l}</button>`)}</span>`}
    </span></div>`;
}

// Ticker name: just the idea and variation, e.g. "IMG | Long | $8 Each | Light Timber Lineup | V1 | 11-06" → "$8 Each | Light Timber Lineup".
function tickName(n) {
  let parts = String(n || '').split(/\s*\|\s*/).filter(Boolean);
  if (parts.length === 1) parts = parts[0].split(/\s+[–-]\s+/);
  parts = parts.filter((x, i) => !(i === 0 && /^(img|image|vid|video|pic|carousel)$/i.test(x)))
    .filter((x) => !/^(long|crew|v-?neck|thermal|tank|ls)$/i.test(x) && !/^v\d+$/i.test(x) && !/^\d{1,2}[-/]\d{1,2}$/.test(x) && !/^(oct|nov|dec|jan|feb|mar|apr|may|jun|jul|aug|sep)\s+\d{1,2}$/i.test(x));
  return parts.join(' | ') || String(n || '');
}
// Moving ticker under the top bar: yesterday's profit, MER and each live ad's 7-day ROAS vs the week before.
function Ticker({ data }) {
  const items = useMemo(() => {
    const last = lastMetaDay(data); if (!last) return [];
    const out = [];
    const crew = data.products.find((p) => p.kind === 'crew') || data.products[0], econ = R.econOf(crew);
    const y = { ...periodTotals(data, last, last, econ), profit: dayProfit(data, last, econ) }, y0 = { profit: dayProfit(data, R.addDays(last, -1), econ) };
    if (y.profit != null) out.push(['PROFIT', signMoney(y.profit), y0.profit != null ? (y.profit >= y0.profit ? '▲ ' : '▼ ') + R.money0(Math.abs(y.profit - y0.profit)) : '', y.profit >= 0]);
    if (y.mer != null) out.push(['MER', R.xroas(y.mer), '', y.mer >= 2.62]);
    const live = data.ads.filter((a) => a.stage === 'main' || a.stage === 'testing');
    for (const ad of live) {
      const t = ad.stage === 'testing' ? data.tests.find((x) => x.ad_id === ad.id && x.status === 'active' && x.stage === 1) : null, tf = t ? ((t.conditions || {}).spendFrom || t.start_date) : null;
      const a0 = R.addDays(last, -6), c = adRange(ad, data, tf && tf > a0 ? tf : a0, last), pv = tf ? { spend: 0 } : adRange(ad, data, R.addDays(last, -13), R.addDays(last, -7));
      if (!c.spend) continue;
      const d = pv.spend ? c.roas - pv.roas : null;
      out.push([tickName(ad.base_name), c.purchases ? R.xroas(c.roas) : '0 buys', d == null ? 'new' : (d >= 0 ? '▲ +' : '▼ ') + d.toFixed(2) + 'x', d == null ? c.roas >= 2.85 : d >= 0, (data.products.find((p) => p.id === ad.product_id) || {}).kind]);
    }
    return out;
  }, [data]);
  if (!items.length) return null;
  const one = items.map(([a, b, c, up, kind], i) => html`<span key=${i}>${kind && html`<i class=${'tdot k-' + kind}></i> `}<span class="tk-n">${a}</span> <span class=${up ? 'pos' : 'neg'}>${b} ${c}</span></span>`);
  return html`<div class="tape" aria-label="Ticker"><div class="run">${one}${one}</div></div>`;
}

// Numbers for an ad over several periods side by side.
// Report card: one grade per part of the ad, last 7 days. The overall grade is the money part (ROAS).
function gradeParts(ad, data, product) {
  const be = R.econOf(product).opBE || 2.85, l7 = adWin(ad, data); if (!l7 || !(l7.t.spend >= 20)) return null;
  const t = l7.t, avg = productAvg(data, product) || {}, aov = t.purchases ? t.revenue / t.purchases : R.econOf(product).aov;
  const beCpa = aov ? aov / be : null, cpm = t.impressions ? t.spend / t.impressions * 1000 : null, conv = t.link_clicks ? t.purchases / t.link_clicks : null, hook = t.hook_plays && t.impressions ? t.hook_plays / t.impressions * 100 : null;
  const P = [
    ['Money (ROAS)', R.xroas(t.roas), `break-even ${R.xroas(be)}`, gradeIdx((t.roas || 0) / be), 'Does it make more than it costs? This one is the overall grade.'],
    ['Cost per buy', t.purchases ? R.money(t.cpa) : 'no buys', beCpa ? `break-even ${R.money(beCpa)}` : '', t.purchases && beCpa ? gradeIdx(beCpa / t.cpa) : 0, 'What each sale costs in ads. Under break-even CPA = profit.'],
    ['Click rate (link CTR)', R.pct(t.ctr), avg.ctr ? `your average ${R.pct(avg.ctr)}` : '', t.ctr != null && avg.ctr ? relIdx(t.ctr / avg.ctr) : null, 'Does the ad make people tap? Low = the picture or hook isn’t stopping them.'],
    ['Buying rate', conv != null ? R.pct(conv * 100) + ' of clicks' : '—', avg.conv ? `your average ${R.pct(avg.conv * 100)}` : '', conv != null && avg.conv ? relIdx(conv / avg.conv) : null, 'Of people who tap, how many buy. Low = the site, price or offer, not the ad.'],
    ['Ad cost (CPM)', cpm != null ? R.money(cpm) : '—', avg.cpm ? `your average ${R.money(avg.cpm)}` : '', cpm && avg.cpm ? relIdx(avg.cpm / cpm) : null, 'What Meta charges per 1,000 views. Lower is better; it rises when Meta is busy.'],
    ...(hook != null ? [['Hook rate (video)', R.pct(hook), avg.hook ? `your video average ${R.pct(avg.hook)}` : '', avg.hook ? relIdx(hook / avg.hook) : null, 'Of people who see the video, how many watch the first 3 seconds.']] : []),
    ['Freshness (frequency)', t.frequency ? t.frequency.toFixed(2) : '—', '1.3 or less is fresh', t.frequency ? freqIdx(t.frequency) : null, 'How often the same person saw it. Over 2.5 = people are getting tired of it.']];
  return { t, w: l7, rows: P.map(([n, v, cmp, i, m]) => ({ n, v, cmp, g: i == null ? null : GRADES[i], m })), from: l7.a, to: l7.b };
}
function AdReportCard({ ad, data, product, setModal }) {
  const rc = gradeParts(ad, data, product); if (!rc) return null;
  const weak = rc.rows.filter((r) => r.g && 'CDF'.includes(r.g[0])).map((r) => r.n.split(' (')[0].toLowerCase());
  return html`<section class="panel"><div class="row"><h2>Report card · ${rc.w.kind === 'final' ? 'final numbers' : rc.w.kind === 'testres' ? 'test result' : winLabel(rc.w)}</h2><span class="spacer"></span><button class="link small" onClick=${() => setModal({ type: GradeGuide, props: {} })}>What do the grades mean?</button></div>
    <div class="tiny muted">${mdLabel(rc.from)} – ${mdLabel(rc.to)} · the overall grade is the Money grade</div>
    <div class="tscroll"><table class="t sktable"><thead><tr><th>Part</th><th>This ad</th><th>Grade</th></tr></thead><tbody>
    ${rc.rows.map((r, i) => html`<tr class=${i === 0 ? 'hl' : ''}><td style="white-space:normal"><b>${r.n}</b><div class="tiny muted" style="max-width:380px">${r.m}</div></td><td style="white-space:normal"><b>${r.v}</b><div class="tiny muted">${r.cmp || ''}</div></td><td>${r.g ? html`<span class=${'gbadge t-' + gradeTone(r.g)}>${r.g}</span>` : '—'}</td></tr>`)}
    </tbody></table></div>
    ${weak.length > 0 && html`<div class="small" style="margin-top:6px"><b>Weakest:</b> ${weak.join(', ')}.</div>`}</section>`;
}
function GradeGuideBody() {
  const L = [['A+', '40%+ over break-even', 'Excellent. Make new versions of it.'], ['A', '27–40% over', 'Great.'], ['A−', '16–27% over', 'Very good.'], ['B+', '9–16% over', 'Good, solid profit.'], ['B', '3.5–9% over', 'Okay, small profit.'], ['B−', '0–3.5% over', 'Just above break-even. Barely making money.'], ['C', '0–9% under', 'Around break-even, losing a little.'], ['D', '9–23% under', 'Losing money.'], ['F', '23%+ under', 'Losing a lot.']];
  return html`<div class="stack" style="gap:12px">
    <div class="small"><b>What the grade is based on</b> (always ROAS compared with that product’s break-even, finished days only, never today):<ul style="margin:4px 0 0;padding-left:18px"><li><b>Main ads:</b> the last 7 days.</li><li><b>Ads in a test:</b> the test so far.</li><li><b>Bench, Mid-Tier, Failed, Re-test:</b> its test result (the test’s own days). Not running doesn’t lower its grade.</li><li><b>Other ads not running</b> (Exhausted, Retired…): its final numbers, the whole time it ran.</li></ul></div>
    <div class="tscroll"><table class="t sktable skleft"><thead><tr><th>Grade</th><th>ROAS vs break-even</th><th>What it means</th></tr></thead><tbody>
      ${L.map(([g, r, m]) => html`<tr><td><span class=${'gbadge t-' + gradeTone(g)}>${g}</span></td><td>${r}</td><td style="white-space:normal">${m}</td></tr>`)}</tbody></table></div>
    <div class="small muted">Example with a 2.85x break-even: A+ is 4.0x or more, B− is 2.85–2.95x, D is about 2.2–2.6x, F is under 2.2x.</div>
    <div class="small"><b>Inside each ad</b> there’s a report card with a grade for each part: Money and Cost per buy (against break-even), Click rate, Buying rate, Ad cost and Hook rate (against your product’s 30-day average, where average = B), and Freshness (frequency). Only Money decides the overall grade; the parts show <i>why</i>.</div>
    <div class="small"><b>Numbers by period</b> on the ad page grades every period the same way (yesterday, 7, 14, 30 days, this month, all time), so you can see if it’s getting better or worse.</div>
    <div class="small muted">Grades are a summary. The signal (Outperform / Hold / Sell) is what tells you to act, and nothing changes in Meta unless you do it.</div></div>`;
}
function GradeGuide({ close }) { return html`<${Modal} title="How grades work" onClose=${close}><${GradeGuideBody} /><//>`; }
function PeriodTable({ ad, data, product, from }) {
  const fin = ad.stage !== 'main' && ad.stage !== 'testing';
  const be0 = R.econOf(product).opBE || 2.85, last = lastMetaDay(data); if (!last) return null;
  const rows = rowsForAd(ad, data.meta_days).filter((r) => !from || r.day >= from); if (!rows.length) return null;
  const first = rows.reduce((m, r) => (r.day < m ? r.day : m), last);
  const td = R.today(), hasToday = rows.some((r) => r.day === td);
  const P = [...(hasToday ? [['Today so far · ' + mdLabel(td), td, td]] : []), ['Yesterday · ' + mdLabel(last), last, last], ['Last 7 days', R.addDays(last, -6), last], ...(hasToday ? [['Last 7 days with today', R.addDays(last, -6), td]] : []), ['Last 14 days', R.addDays(last, -13), last], ['Last 30 days', R.addDays(last, -29), last],
    ['This month', last.slice(0, 8) + '01', last], [`All time · ${R.daysBetween(first, last) + 1} days`, first, last]];
  const gl = (r) => (r == null ? '—' : GRADES[gradeIdx(r / be0)]);
  return html`<section class="panel"><h2>Numbers by period</h2><div class="tscroll"><table class="t sktable"><thead><tr><th>Period</th><th>Spend</th><th>Buys</th><th>ROAS</th><th>CPA</th><th>Link CTR</th><th>Grade</th></tr></thead><tbody>
    ${P.map(([l, a, b], i) => { const t = sumRows(rows.filter((r) => r.day >= a && r.day <= b)); const g = t.spend ? gl(t.roas) : '—';
      return html`<tr class=${(fin ? l.startsWith('All time') : l === 'Last 7 days') ? 'hl' : l.startsWith('Today') || l.includes('with today') ? 'sktr' : ''}><td><b>${l}</b></td><td>${R.money0(t.spend)}</td><td>${Math.round(t.purchases)}</td><td class=${'skr ' + toneX(t.spend ? t.roas : null, be0)}>${t.spend ? R.xroas(t.roas) : '—'}</td><td>${R.money(t.cpa)}</td><td>${R.pct(t.ctr)}</td><td>${g === '—' ? '—' : html`<span class=${'gbadge t-' + gradeTone(g)}>${g}</span>`}</td></tr>`; })}
  </tbody></table></div><div class="tiny muted">From your Ads Manager files${from ? `, only since the test started ${mdLabel(from)}` : ''}. Grade = ROAS against break-even ${R.xroas(be0)}.</div></section>`;
}

// =================== Stocks look: quote page (ad detail) ===================
function StockQuote(p) {
  const { ad, data, product, actions, tests, decisions, family, active, move, setModal, setLightbox, reload, say, close, confirmDel, setConfirmDel, del, rules, econ } = p;
  const tags = ad.tags || {}, hist = ad.history || {};
  const be0 = econ.opBE || 2.85, last = lastMetaDay(data);
  // During a test, only the test's own days count (from Day 1, or the partial day before it).
  const liveT = ad.stage === 'testing' ? tests.find((t) => t.status === 'active' && t.stage === 1) : null;
  const mFrom = ad.stage === 'main' ? mainFrom(ad, data) : null;
  const tFrom = liveT ? ((liveT.conditions || {}).spendFrom || liveT.start_date) : mFrom;
  const inTest = (a) => (tFrom && a < tFrom ? tFrom : a), tEnd = liveT ? testEnd(liveT, data) : null, tDone = tEnd && R.today() > tEnd;
  const fin = ad.stage !== 'main' && ad.stage !== 'testing', fw = fin ? adWin(ad, data) : null;
  const c = fin ? (fw ? fw.t : null) : tFrom && last ? adRange(ad, data, tFrom, [last, tEnd].sort()[0]) : last ? adRange(ad, data, inTest(R.addDays(last, -6)), last) : null, pv = last && !tFrom && !fin ? adRange(ad, data, R.addDays(last, -13), R.addDays(last, -7)) : null;
  const sg = adSignal(ad, data), gr = adGrade(ad, data, product), ec = earlyCheck(ad, data), md = mainDay(ad, data);
  const d = c && c.spend && pv && pv.spend ? c.roas - pv.roas : null;
  const rows = rowsForAd(ad, data.meta_days).filter((r) => !tFrom || r.day >= tFrom);
  const byDay = new Map(); rows.forEach((r) => { const g = byDay.get(r.day) || []; g.push(r); byDay.set(r.day, g); });
  const days = [...byDay.entries()].map(([day, rs]) => ({ day, t: sumRows(rs) })).filter((x) => x.t.spend > 0);
  const best = days.reduce((m, x) => (x.t.purchases && (!m || x.t.roas > m.t.roas) ? x : m), null);
  const above = days.filter((x) => x.t.roas >= be0).length;
  const keys = c && c.spend ? [['Spend', R.money0(c.spend)], ['Buys', Math.round(c.purchases)], ['ROAS', R.xroas(c.roas)], ['CPA', R.money(c.cpa)], ['Link CTR', R.pct(c.ctr)], ['CPM', c.impressions ? R.money(c.spend / c.impressions * 1000) : '—'], ['Hook rate', c.impressions && c.hook_plays ? R.pct(c.hook_plays / c.impressions * 100) : '—'], ['Frequency', c.frequency ? c.frequency.toFixed(2) : '—']] : null;
  const h = ad.stage === 'main' ? mainHealth(ad, data, product) : null;
  const wear = tags.fatiguing ? ['Fatiguing', 85, 'fail'] : h && h.creative === 'fatigue' ? ['Possible fatigue', 60, 'mid'] : h ? ['Fresh', 25, 'pass'] : null;
  const [al, setAl] = useState(tags.alertBelow != null ? String(tags.alertBelow) : '');
  const saveAlert = async () => { const v = R.num(al); await be.update('ads', ad.id, { tags: { ...tags, alertBelow: v == null ? null : v } }); await reload(); say(v == null ? 'Price alert off' : `Alert set: below ${R.xroas(v)}`); };
  const alertHit = tags.alertBelow != null && c && c.spend && c.roas < tags.alertBelow;
  return html`<${Modal} wide title=${displayName(ad)} sub=${`${ad.stage === 'seasonal' ? ((ad.tags || {}).season || 'Sale') + ' sale' : product.name} · ${skName(ad.stage)} · ${ad.format || 'image'}`} onClose=${close}>
    <div class="skq">
      <div class="skq-main">
        <div class="row" style="gap:8px;flex-wrap:wrap"><${SigChip} s=${sg} />${gr && gr.g && html`<button class=${'gbadge t-' + gradeTone(gr.g)} style="cursor:pointer" title="How grades work" onClick=${() => setModal({ type: GradeGuide, props: {} })}>${gr.g}</button><span class="tiny muted">${gr.kind === 'testres' ? 'grade, test result' : gr.kind === 'final' ? 'grade, final numbers' : gr.kind === 'test' ? 'grade, test so far' : 'grade, last 7 days'}</span>`}<span class="chip t-muted">${skName(ad.stage)}</span>${ec && html`<span class="chip t-ins">Day ${Math.min(ec.day, ec.planned)} of ${ec.planned}${ec.day > ec.planned ? ' · done' : ''}</span>`}${md && html`<span class="chip t-ins">Day ${md.day} in Main · since ${mdLabel(md.since)}</span>`}${ad.launched_on && html`<span class="chip t-muted">Live ${mdLabel(ad.launched_on)}</span>`}</div>
        <div class="skq-big"><span class="skbig">${c && c.spend ? R.xroas(c.roas) : '—'}</span>${d != null && html`<span class=${'skq-d ' + (d >= 0 ? 'pos' : 'neg')}>${d >= 0 ? '+' : ''}${d.toFixed(2)}x this week</span>`}<span class="small muted">${fin ? (fw ? `${fw.kind === 'testres' ? `Test result · ${fw.days} test days` : 'Final ROAS · ran'} ${mdLabel(fw.a)} – ${mdLabel(fw.b)} · not running now` : 'Not run yet') : tFrom ? (mFrom && !liveT ? `ROAS in Main since ${mdLabel(mFrom)}` : tDone ? `Test result · ${mdLabel(tFrom)} – ${mdLabel(tEnd)}` : `ROAS since the test started ${mdLabel(tFrom)}`) : 'ROAS, last 7 days'} · break-even ${R.xroas(be0)}</span></div>
        ${(() => { const td = !fin && !tDone && todaySoFar(ad, data); if (!td) return null; const from = tFrom || R.addDays(R.today(), -7);
          const w2 = sumRows(rowsForAd(ad, data.meta_days).filter((r) => r.day >= from && r.day <= R.today()));
          return html`<div class="small sktodayq"><span><span class="muted">Today so far (${mdLabel(R.today())}, not finished):</span> <b>${shortStat(td)}</b></span><span><span class="muted">${mFrom && !liveT ? 'Main with today' : tFrom ? 'Test with today' : 'Last 7 days with today'}:</span> <b>${shortStat(w2)}</b></span></div>`; })()}
        ${ad.setup_era === 'era1' && html`<div class="status warn small">${R.ERAS.era1.note}</div>`}
        ${ec && ec.state !== 'done' && !tDone && html`<${EarlyCheckPanel} ec=${ec} ad=${ad} setModal=${setModal} reload=${reload} say=${say} />`}
        ${ad.stage === 'main' && html`<${VerdictPanel} ad=${ad} data=${data} product=${product} />`}
        <${TrendPanel} ad=${ad} data=${data} product=${product} testFrom=${tFrom} />
        ${tFrom && !(c && c.spend) && html`<section class="panel"><div class="small muted">${mFrom && !liveT ? `In Main since ${mdLabel(mFrom)}. No Main numbers yet: they start with the next Ads Manager file that has a full day of it in Main. Its test days don't count here.` : `No numbers since the test started ${mdLabel(tFrom)} yet. Earlier days don't count toward this test.`}</div></section>`}
        ${keys && html`<section class="panel"><h2>Key statistics · ${fin ? (fw && fw.kind === 'testres' ? 'test result' : 'final numbers') : tFrom ? (mFrom && !liveT ? 'since it went into Main ' + mdLabel(mFrom) : tDone ? 'test result' : 'since the test started') : 'last 7 days'}</h2><div class="skkeys">${keys.map(([a, b]) => html`<div><small>${a}</small><b>${b}</b></div>`)}</div>
          ${c.purchases > 0 && ad.stage !== 'testing' && html`<${ProfitLine} econ=${econ} m=${{ purchases: c.purchases, roas: c.roas, cpa: c.cpa, aov: c.revenue / c.purchases }} product=${product} />`}</section>`}
        <${AdReportCard} ad=${ad} data=${data} product=${product} setModal=${setModal} />
        <${PeriodTable} ad=${ad} data=${data} product=${product} from=${tFrom} />
        ${ad.stage === 'main' && html`<${HealthPanel} ad=${ad} data=${data} product=${product} />`}
        <${PhaseCompare} ad=${ad} data=${data} product=${product} />
        <div class="grid2">
          <section class="panel"><h2>Record</h2>${[['Days run', days.length], ['Days over break-even', `${above}${days.length ? ' · ' + Math.round(above / days.length * 100) + '%' : ''}`], ['Best day', best ? `${R.xroas(best.t.roas)} · ${mdLabel(best.day)}` : '—'], ['Spend, all files', R.money0(sumRows(rows).spend)]].map(([a, b]) => html`<div class="li small"><span class="grow muted">${a}</span><b>${b}</b></div>`)}</section>
          <section class="panel"><h2>About</h2>
            <div class="li small"><span class="grow muted">Angle</span><b>${ad.angle || '—'}</b></div><div class="li small"><span class="grow muted">Concept</span><b>${ad.concept || '—'}</b></div>
            <div class="li small"><span class="grow muted">Hook</span><b>${hookOf(ad)}</b></div><div class="li small"><span class="grow muted">Offer</span><b>${offerOf(ad)}</b></div>
            ${ad.headline && html`<div class="small"><span class="muted">Headline:</span> ${ad.headline}</div>`}${ad.primary_text && html`<div class="small" style="white-space:pre-wrap"><span class="muted">Primary text:</span> ${ad.primary_text}</div>`}${ad.notes && html`<div class="small" style="white-space:pre-wrap"><span class="muted">Notes:</span> ${ad.notes}</div>`}</section>
        </div>
        <${ConceptPanel} key=${ad.id + (ad.concept || '')} ad=${ad} ...${p} />
        ${hist.spend != null && html`<section class="panel"><h2>History (imported)</h2><div class="skkeys">${[['Spend', R.money0(hist.spend)], ['Buys', hist.purchases], ['CPA', R.money(hist.cpa)], ['ROAS', R.xroas(hist.roas)]].map(([a, b]) => html`<div><small>${a}</small><b>${b}</b></div>`)}</div>${hist.yourNote && html`<div class="status live">Your note: ${hist.yourNote}</div>`}</section>`}
        ${tests.map((t) => html`<${TestPanel} key=${t.id} ...${p} test=${t} rules=${rules} econ=${econ} />`)}
        ${decisions.length > 0 && html`<section class="panel"><h2>Filings · decisions</h2><div class="list">${decisions.map((dd) => html`<${DecisionRow} key=${dd.id} d=${dd} reload=${reload} say=${say} />`)}</div></section>`}
      </div>
      <div class="skq-side">
        <${MediaGallery} ad=${ad} ...${p} />
        <section class="panel"><div class="small muted">Signal</div><div><${SigChip} s=${sg} /></div><div class="small">${sg ? sg.why || SIG[sg.k][1] : 'No signal for this folder.'}</div>
          ${actions.length > 0 && html`<div class="stack" style="gap:8px">${actions}</div>`}
          <label class="f" style="flex-direction:row;align-items:center;gap:8px">Move to
            <select class="inp" style="width:auto;min-height:36px" value=${ad.stage} onChange=${(e) => (e.target.value === 'testing' && !active ? setModal({ type: LaunchForm, props: { adId: ad.id } }) : e.target.value === 'main' && ad.stage !== 'main' ? setModal({ type: MainForm, props: { adId: ad.id, mode: 'start' } }) : move(e.target.value, 'Moved by hand'))}>
              ${[...R.STAGES, ...R.SHELVES].map((s) => html`<option value=${s.key}>${skName(s.key)}</option>`)}</select></label>
          <div class="tiny muted" style="text-align:center">Logs it here. You change it in Meta.</div></section>
        <${AdTimeline} ad=${ad} data=${data} reload=${reload} say=${say} />
        <section class=${'panel' + (alertHit ? ' skalert' : '')}><div class="row"><b>🔔 Price alert</b><span class="spacer"></span>${alertHit && html`<span class="sig sig-sell">TRIGGERED</span>`}</div>
          <div class="row small" style="gap:6px">Tell me if 7-day ROAS drops below <input class="inp" style="width:70px;min-height:32px" inputmode="decimal" placeholder=${be0.toFixed(2)} value=${al} onInput=${(e) => setAl(e.target.value)} />x <button class="btn sm" onClick=${saveAlert}>Save</button></div>
          <div class="tiny muted">Shows on the Overview under News when it happens.</div></section>
        ${wear && html`<section class="panel"><div class="small muted">Wear-out (fatigue)</div><div class="skwear"><i style=${`width:${wear[1]}%`}></i></div><div class=${'small t-' + wear[2]} style="background:none">${wear[0]}</div></section>`}
        <div class="row" style="flex-wrap:wrap;gap:6px"><button class="btn sm" onClick=${() => setModal({ type: AdForm, props: { mode: 'edit', adId: ad.id } })}>Edit</button>
          <button class="btn sm" onClick=${() => setModal({ type: AdForm, props: { mode: 'version', adId: ad.id } })}>+ New version</button>
          ${confirmDel ? html`<button class="btn sm danger" onClick=${del}>Delete for good</button><button class="btn sm ghost" onClick=${() => setConfirmDel(false)}>Keep</button>` : html`<button class="btn sm ghost danger" onClick=${() => setConfirmDel(true)}>Delete</button>`}</div>
        ${family.length > 0 && html`<section class="panel"><h2>Versions</h2>${family.map((f) => html`<button class="skrow" onClick=${() => setModal({ type: AdDetail, props: { adId: f.id } })}><${Media} path=${f.media_path} type=${f.media_type} cls="round" /><span class="grow small"><b>${displayName(f)}</b><br/><span class="muted">${skName(f.stage)}</span></span></button>`)}</section>`}
      </div>
    </div><//>`;
}

function EarlyCheckPanel({ ec, ad, setModal, reload, say }) {
  const { st, day, ed, state, rules, t } = ec, m = st.m;
  const stop = () => setModal({ type: StopForm, props: { adId: ad.id, testId: t.id } });
  const keep = async () => { await be.update('tests', t.id, { conditions: { ...(t.conditions || {}), keepRunning: R.today() } }); await reload(); say('Kept running'); };
  const rule = `Stop rule: $${rules.earlySpend}+ spent with ${rules.earlyMaxPurchases} or fewer buys, or $${rules.underSpend ?? rules.earlySpend}+ spent under the ${rules.failRoas}x fail line.`;
  const now = m ? `${R.money0(m.spend)} spent, ${m.purchases} buy${m.purchases === 1 ? '' : 's'}, ${R.xroas(m.roas)}` : 'no numbers yet';
  if (state === 'flag') return html`<section class="panel skbad"><div class="row"><h2>Day-${ed} check · hit the stop rule</h2><span class="spacer"></span><span class="sig sig-sell">PAUSE?</span></div><div class="small">${st.text}</div><div class="tiny muted">${rule}</div>
    <div class="row" style="gap:8px;flex-wrap:wrap"><button class="btn sm danger" onClick=${stop}>Stop early</button><button class="btn sm" onClick=${keep}>Keep it running (override)</button></div></section>`;
  if (state === 'kept') return html`<section class="panel"><div class="row"><h2>Day-${ed} check · you kept it running</h2><span class="spacer"></span><span class="sig sig-hold">OVERRIDE</span></div><div class="small">It hit the stop rule and you chose to keep going (${mdLabel((t.conditions || {}).keepRunning)}). Now: ${now}.</div>
    <div class="row"><button class="btn sm danger" onClick=${stop}>Stop early now</button></div></section>`;
  if (state === 'passed') return html`<section class="panel skok"><div class="row"><h2>✓ Passed the day-${ed} check</h2><span class="spacer"></span><span class="chip t-ins">Day ${day} of ${ec.planned}</span></div><div class="small">It didn't hit your stop rule, so it keeps running to decision day. Now: ${now}.</div><div class="tiny muted">${rule} The app keeps checking every time you add a file.</div>
    <div class="row"><button class="btn sm ghost danger" onClick=${stop}>Stop early anyway (override)</button></div></section>`;
  return html`<section class="panel"><div class="row"><h2>Day-${ed} check · coming up</h2><span class="spacer"></span><span class="chip t-ins">Day ${day} of ${ec.planned}</span></div><div class="small">On day ${ed}, once day ${ed - 1}'s numbers are in, the app checks it against your stop rule, then again every time you add a file. Now: ${now}.</div><div class="tiny muted">${rule}</div></section>`;
}

// =================== Stocks look: trophies ===================
const TIER = { B: ['Bronze', '#E0A06A', '#8C5523', 15], S: ['Silver', '#F2F4F8', '#8E96A3', 30], G: ['Gold', '#FFE08A', '#C9971C', 90], P: ['Platinum', '#EAF6FF', '#7FA7CC', 300] };
let cupId = 0;
function Cup({ t, w = 44, got = true }) {
  const [, a, b] = TIER[t]; const id = 'cup' + (++cupId);
  return html`<svg role="img" aria-label=${TIER[t][0] + ' trophy' + (got ? '' : ', not won yet')} width=${w} height=${Math.round(w * 1.1)} viewBox="0 0 120 132" style=${got ? '' : 'opacity:.28'}><defs><linearGradient id=${id} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color=${a} /><stop offset=".55" stop-color=${b} /><stop offset="1" stop-color=${a} /></linearGradient></defs>
    <path d="M30 22 Q6 22 9 44 Q12 62 34 64" fill="none" stroke=${'url(#' + id + ')'} stroke-width="7" /><path d="M90 22 Q114 22 111 44 Q108 62 86 64" fill="none" stroke=${'url(#' + id + ')'} stroke-width="7" />
    <path d="M28 12 L92 12 L88 58 Q84 84 60 88 Q36 84 32 58Z" fill=${'url(#' + id + ')'} /><path d="M40 18 L46 18 L44 56 Q42 70 52 78 Q38 72 38 56Z" fill="#fff" opacity=".35" />
    <rect x="53" y="88" width="14" height="16" fill=${'url(#' + id + ')'} /><rect x="38" y="104" width="44" height="9" fill=${'url(#' + id + ')'} /><rect x="30" y="113" width="60" height="13" fill="#2A2A33" stroke=${'url(#' + id + ')'} stroke-width="3" /></svg>`;
}
// Trophies from your real numbers. Month ones reset each month; season ones run for the stage; store ones never reset.
function trophySets({ data, dm, cm, months, stage, curYm, auto }) {
  const crew = data.products.find((p) => p.kind === 'crew') || data.products[0], be0 = R.econOf(crew).opBE || 2.85;
  const inMonth = (d, ym) => d && String(d).slice(0, 7) === ym;
  const tests1 = data.tests.filter((t) => t.stage === 1 && !isDupTest(t));
  const passed = (t) => t.result === 'pass' || t.result === 'strong_pass';
  const metaDays = [...new Set(data.meta_days.map((r) => r.day))].sort();
  const streakEnding = (end) => { let n = 0, d = end; const s = new Set(metaDays); while (s.has(d)) { n++; d = R.addDays(d, -1); } return n; };
  const bestStreak = (() => { let b = 0, cur = 0, prev = null; for (const d of metaDays) { cur = prev && R.addDays(prev, 1) === d ? cur + 1 : 1; b = Math.max(b, cur); prev = d; } return b; })();
  const month = (ym) => {
    const a = ym + '-01', b = monthEnd(ym), y = R.addDays(R.today(), -1), end = b < y ? b : y;
    const s = sumRange(dm, a, end), m = months.find((x) => x.ym === ym) || { lo: cm.lo, hi: cm.hi };
    const weeks = []; for (let d = a; d <= end; d = R.addDays(d, 7)) { const e = R.addDays(d, 6) < end ? R.addDays(d, 6) : end; weeks.push(sumRange(dm, d, e)); }
    const raises = data.decisions.filter((x) => x.kind === 'budget' && inMonth(x.day || x.created_at, ym) && /\+/.test(x.choice || '')).length;
    const list = [
      ['B', 'Test 4 new ads this month', tests1.filter((t) => inMonth(t.start_date, ym)).length, 4],
      ['B', 'Add your Ads Manager file 7 days in a row', Math.min(7, metaDays.filter((d) => inMonth(d, ym)).reduce((mx, d) => Math.max(mx, streakEnding(d)), 0)), 7],
      ['B', 'A green week (profit after everything)', weeks.some((w) => w.days >= 5 && w.profit > 0) ? 1 : 0, 1],
      ['S', '2 ads pass their test', tests1.filter((t) => passed(t) && inMonth(t.end_date || t.updated_at || t.start_date, ym)).length, 2],
      ['S', 'Raise the Main budget 2 times', raises, 2],
      ['S', 'Store MER over 3.0x for the month', s.spend && s.rev / s.spend >= 3 ? 1 : 0, 1],
      ['G', `Hit the ${R.money0(m.lo)} goal`, Math.max(0, Math.round(s.profit || 0)), m.lo],
      ['G', 'Every week above break-even', weeks.filter((w) => w.spend && w.rev / w.spend >= be0).length, Math.max(1, weeks.length)],
    ];
    const won = list.filter((x) => x[2] >= x[3]).length;
    list.push(['P', 'Win every other trophy this month', won, list.length]);
    return list;
  };
  // Ads tested: every ad with a test logged, plus older ads you judged before the app had tests (Bench, Main, Failed, Mid-Tier, Exhausted, Retest, Archived).
  // Ads tested from Sep 1 2026 on (the current setup era). A batch (CBO) test from then on counts too; Straight to Main never does.
  const era3 = (a) => (a.setup_era || R.eraOf(a.launched_on)) === 'era3';
  const straight = (a) => data.tests.some((t) => t.ad_id === a.id && /straight/i.test((t.conditions || {}).method || '')) || data.decisions.some((d) => d.ad_id === a.id && /straight to main/i.test(d.choice || ''));
  // Also any ad that ran in a test campaign (name has "Test") from Sep 1 on, per your Ads Manager files.
  // Counting starts Sep 24 2026, when the one-ad $17 ABO test campaign started. An ad counts if its first day in a test campaign is on or after that.
  const SINCE = '2026-09-24';
  // Any spend in a test campaign from then on counts, so a retest of an older ad counts too.
  const inTestCamp = data.ads.filter((a) => !straight(a) && rowsForAd(a, data.meta_days).some((r) => r.day >= SINCE && /test/i.test(r.campaign || '') && +r.spend > 0)).map((a) => a.id);
  const testedIds = new Set([...inTestCamp, ...tests1.filter((t) => t.start_date >= SINCE && !/straight/i.test((t.conditions || {}).method || '')).map((t) => t.ad_id),
    ...data.ads.filter((a) => a.launched_on && a.launched_on >= SINCE && (['testing', 'bench', 'main', 'exhausted', 'mid', 'failed', 'retired'].includes(a.stage) || a.result)
      && !straight(a)).map((a) => a.id)]), tested = testedIds.size, winners = data.ads.filter((a) => ['bench', 'main', 'exhausted'].includes(a.stage) || a.result === 'pass' || a.result === 'strong_pass').length;
  const bestDay = [...dm.values()].reduce((mx, v) => Math.max(mx, v.profit), 0), bestMonth = Math.max(0, ...months.filter((x) => x.actual != null).map((x) => x.actual));
  const five = tests1.some((t) => { const ad = data.ads.find((a) => a.id === t.ad_id); const r = ad && runsFor(t, ad, data); return r && r.d7 && r.d7.roas >= 5; });
  // All Main campaigns combined, from the start of the season to the last day in your files, against their combined break-even
  // (each product's break-even weighted by how much it spent).
  const seasonMain = (() => { let sp = 0, rev = 0, beW = 0; const last = lastMetaDay(data) || R.today();
    for (const p of data.products.filter((x) => !x.archived)) { const t = sumRows(mainCampaignRows(data, p).filter((r) => r.day >= stage.from && r.day <= last)); const pbe = R.econOf(p).opBE; if (!t.spend || !pbe) continue; sp += t.spend; rev += t.revenue; beW += pbe * t.spend; }
    return sp ? { roas: rev / sp, be: beW / sp } : null; })();
  const season = [
    ['B', '10-day file streak', Math.min(10, bestStreak), 10], ['B', 'Found a 5x winner', five ? 1 : 0, 1], ['S', `${stage.ms.length > 1 ? '2 tested backups on the Bench' : 'Backup on the Bench'}`, auto.bench2 ? 2 : data.ads.filter((a) => a.product_id === crew.id && a.stage === 'bench').length, 2],
    ['S', seasonMain ? `All Mains combined above break-even this season (${R.xroas(seasonMain.roas)} vs ${R.xroas(seasonMain.be)})` : 'All Mains combined above break-even this season', seasonMain && seasonMain.roas >= seasonMain.be ? 1 : 0, 1], ['S', '3 green weeks in a row', (() => { let n = 0, bestN = 0; for (let d = stage.from; d <= R.today(); d = R.addDays(d, 7)) { const w = sumRange(dm, d, R.addDays(d, 6)); if (w.days >= 5 && w.profit > 0) { n++; bestN = Math.max(bestN, n); } else if (w.days >= 5) n = 0; } return bestN; })(), 3],
    ['G', `A ${R.money0(stage.profit[1])} month (stretch)`, Math.round(Math.max(0, ...months.filter((x) => x.ym >= stage.from.slice(0, 7) && x.ym <= stage.to.slice(0, 7) && x.actual != null).map((x) => x.actual))), stage.profit[1]],
  ];
  stage.ms.filter(([, , how]) => how === 'manual').forEach(([k, l]) => season.push(['G', l, (R.storeEcon().goalChecks || {})[k] ? 1 : 0, 1]));
  season.push(['P', `${stage.name} platinum: every ${stage.name} trophy`, season.filter((x) => x[2] >= x[3]).length, season.length]);
  const store = [['B', 'First sale from an ad', data.meta_days.some((r) => +r.purchases > 0) ? 1 : 0, 1], ['B', '25 ads tested', tested, 25], ['S', '50 ads tested', tested, 50], ['S', 'First $100 profit day', Math.round(bestDay), 100],
    ['S', '5 winners (passed tests)', winners, 5], ['G', 'First $5,000 month', Math.round(bestMonth), 5000], ['G', '100 ads tested', tested, 100], ['P', 'The target: a $12,000 month', Math.round(bestMonth), 12000]];
  return { month, season, store, testedAds: data.ads.filter((a) => testedIds.has(a.id)) };
}
function TrophyCard({ x: [t, name, a, b] }) {
  const got = a >= b, pct = Math.max(0, Math.min(1, a / b)) * 100;
  return html`<div class=${'sktro' + (got ? ' got' : '')}><${Cup} t=${t} w=${42} got=${got} /><div class="grow"><div class="tiny" style=${`font-weight:800;letter-spacing:.06em;color:${got ? TIER[t][1] : 'var(--muted)'}`}>${TIER[t][0].toUpperCase()}</div><b class="small">${name}</b>
    ${got ? html`<div class="tiny pos">✓ won</div>` : html`<div class="skbar"><i style=${`width:${pct.toFixed(0)}%;background:${TIER[t][2]}`}></i></div><div class="tiny muted">${/\$/.test(name) ? `${R.money0(a)} of ${R.money0(b)}` : `${a} of ${b}`}</div>`}</div></div>`;
}

// Days covered only by a long entry (an older save removed the daily ones): rebuild each day from Shopify's daily orders and
// sales and Meta's daily spend, with the long entry's costs shared out (product cost and fees by sales, labels and packaging
// by orders, apps and other costs by day). The days add up to the long entry, and the long entry still sets the totals.
function rebuildGaps(data) {
  const per = goalPeriods(data), out = [];
  for (const M of per.filter((x) => x.days >= 20 && x.revType === 'net' && x.exact == null)) {
    const days = []; for (let d = M.from; d <= M.to; d = R.addDays(d, 1)) days.push(d);
    const short = new Set(); per.filter((x) => x.id !== M.id && x.days < M.days).forEach((x) => { for (let d = x.from; d <= x.to; d = R.addDays(d, 1)) short.add(d); });
    const shop = new Map(data.shop_days.map((r) => [String(r.day).slice(0, 10), r])), have = days.filter((d) => shop.has(d));
    const missing = have.filter((d) => !short.has(d));
    if (have.length < days.length * 0.8 || missing.length < days.length * 0.5) continue;
    out.push({ M, days, missing, shop });
  }
  return out;
}
async function rebuildDays(data, g) {
  const { M, days, missing, shop } = g, sales = (r) => Math.max(0, (+r.gross || 0) - (+r.tax || 0) - (+r.refunds || 0));
  const totS = days.reduce((t, d) => t + (shop.has(d) ? sales(shop.get(d)) : 0), 0) || 1, totO = days.reduce((t, d) => t + (shop.has(d) ? +shop.get(d).orders || 0 : 0), 0) || 1;
  const sh = (v, w) => (v == null ? null : Math.round(v * w * 100) / 100);
  for (const d of missing) {
    const r = shop.get(d), wS = sales(r) / totS, wO = (+r.orders || 0) / totO, wD = 1 / days.length;
    const spend = Math.round(sumRows(data.meta_days.filter((x) => x.day === d)).spend * 100) / 100;
    const text = JSON.stringify({ from: d, rev: sh(M.rev, wS) || 0, revType: 'net', spend: spend || sh(M.spend, wS) || 0, orders: +r.orders || 0, profit: null, refunds: sh(M.refunds, wS) || 0, other: sh(M.other, wD) || 0, exact: null,
      shipIn: sh(M.shipIn, wS), retFees: sh(M.retFees, wS), cogs: M.cogs != null ? sh(M.cogs, wS) : null, packs: M.packs != null ? Math.round(M.packs * wO) : null, labels: sh(M.labels, wO), packaging: sh(M.packaging, wO), fees: sh(M.fees, wS), fixedCost: sh(M.fixedCost, wD), costFinal: M.costFinal, rebuilt: true });
    await be.insert('learnings', { kind: 'period', day: d, text, source: 'Shopify' });
  }
  return missing.length;
}
// Month close: is last month in as one whole-month entry, and is its Sada bill final?
function monthClose(data, ym) {
  const a = ym + '-01', b = monthEnd(ym);
  const whole = goalPeriods(data).find((x) => x.revType === 'net' && x.exact == null && x.from <= a && x.to >= b && x.from >= R.addDays(a, -31));
  return { ym, a, b, mn: MON_LONG[+ym.slice(5) - 1], whole, final: !!(whole && whole.costFinal) };
}
// The same inputs Goals uses, worked out on their own so trophies can be checked from any page.
function trophyInputs(data) {
  const st = R.storeEcon(), stage = stageNow(), y = R.addDays(R.today(), -1), dm = dayMap(goalPeriods(data), st), curYm = monthKey(R.today());
  const months = []; for (let d = '2026-10-01'; d <= GOAL.by; d = R.addDays(monthEnd(monthKey(d)), 1)) { const ym = monthKey(d), g = stageFor(ym + '-01'), a = ym + '-01', e = monthEnd(ym), last = e < y ? e : y;
    const s0 = a > y ? null : sumRange(dm, a, last), dim = R.daysBetween(a, e) + 1;
    months.push({ ym, lo: monthTarget(ym)[0], hi: monthTarget(ym)[1], actual: s0 && s0.days ? s0.profit : null, done: e <= y && s0 && s0.days === dim, current: ym === curYm }); }
  const cm = months.find((m) => m.current) || { lo: monthTarget(curYm)[0], hi: monthTarget(curYm)[1], actual: null };
  const crew = data.products.find((p) => p.kind === 'crew') || data.products[0], be0 = R.econOf(crew).opBE || 2.85, mp = crew ? mainPlan(data, crew) : null;
  const auto = { mainBE: !!(mp && mp.cur.spend && mp.cur.roas >= be0), bench2: data.ads.filter((a) => crew && a.product_id === crew.id && a.stage === 'bench').length >= 2 };
  return { data, dm, cm, months, stage, curYm, auto };
}
// PlayStation-style pop-ups: a corner card for bronze/silver/gold, the whole screen for platinum. Each trophy pops once.
function TrophyWatcher({ data, setView }) {
  const [queue, setQueue] = useState([]);
  useEffect(() => {
    if (!data || !data.ads.length) return;
    let sets; try { sets = trophySets(trophyInputs(data)); } catch (e) { return; }
    const ym = monthKey(R.today());
    const won = [...sets.month(ym).map((x) => ['m' + ym, x]), ...sets.season.map((x) => ['s' + stageNow().name, x]), ...sets.store.map((x) => ['store', x])].filter(([, x]) => x[2] >= x[3]).map(([k, x]) => ({ id: k + '|' + x[1], x }));
    let seen = null; try { seen = JSON.parse(localStorage.getItem('adlab-tro-seen') || 'null'); } catch (e) {}
    if (!seen) { try { localStorage.setItem('adlab-tro-seen', JSON.stringify(won.map((w) => w.id))); } catch (e) {} return; } // first time: don't flood with old trophies
    const fresh = won.filter((w) => !seen.includes(w.id));
    if (!fresh.length) return;
    try { localStorage.setItem('adlab-tro-seen', JSON.stringify([...seen, ...fresh.map((w) => w.id)])); } catch (e) {}
    setQueue((q) => [...q, ...fresh.sort((a, b) => 'BSGP'.indexOf(a.x[0]) - 'BSGP'.indexOf(b.x[0]))]);
  }, [data]);
  const cur = queue[0], next = () => setQueue((q) => q.slice(1));
  useEffect(() => { if (!cur) return; if (cur.x[0] === 'P') { confetti(); return; } const t = setTimeout(next, 6000); return () => clearTimeout(t); }, [cur]);
  if (!cur) return null;
  const [t, name] = cur.x;
  if (t === 'P') return html`<div class="tro-full" role="dialog" aria-label="Platinum trophy earned" onClick=${next}>
    <div class="tro-fullin"><${Cup} t="P" w=${200} /><div class="tro-tag">PLATINUM TROPHY</div><h1>${name}</h1><div class="small muted">You won every other trophy in this set.</div>
      <div class="row" style="gap:10px;justify-content:center;margin-top:14px"><button class="btn primary" onClick=${(e) => { e.stopPropagation(); next(); setView('goal'); }}>See the Trophy room</button><button class="btn" onClick=${next}>Close</button></div></div></div>`;
  return html`<button class="tro-pop" aria-live="polite" onClick=${() => { next(); setView('goal'); }}><${Cup} t=${t} w=${46} /><span><span class="tiny muted">You earned a trophy</span><br/><b style=${'color:' + TIER[t][1]}>${TIER[t][0]}</b> · <b>${name}</b></span><span class="tro-x" onClick=${(e) => { e.stopPropagation(); next(); }}>×</span></button>`;
}

// =================== Records ===================
// All-time bests from your real numbers. Orders, sales and packs come from Shopify (sales after refunds, no tax);
// ROAS, spend and streaks from your Ads Manager files (Meta-reported sales ÷ spend, the same basis as break-even);
// profit is the same estimate as Overview. A day, week (Mon–Sun), month or year only counts when every day in it has data,
// so a half-covered month can't set a fake record. A record you break pops up the next day, once on each device.
const REC_MILES = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 7.5];
const recMileFloor = { day: 500, week: 2500, month: 10000, year: 50000 };
const recMilesUpTo = (v, floor) => { const out = []; for (let k = 2; k < 9; k++) for (const m of REC_MILES) { const t = m * 10 ** k; if (t >= floor && t <= v) out.push(t); } return out; };
const recPct = (v, old, lower) => (old ? Math.round(((lower ? old - v : v - old) / old) * 100) : null);
const REC_GROUPS = [['day', 'Day'], ['week', 'Week'], ['month', 'Month'], ['year', 'Year'], ['mile', 'Milestones']];
function recordBook(data) {
  const y = R.addDays(R.today(), -1);
  const crew = data.products.find((p) => p.kind === 'crew') || data.products[0], econ = crew ? R.econOf(crew) : null, be0 = (econ && econ.opBE) || 2.85;
  const shop = new Map(), meta = new Map();
  // Sales = Shopify's "Total sales": order totals after discounts, with shipping and tax, minus refunds and reversals.
  for (const d of data.shop_days) if (d.day <= y) shop.set(d.day, { orders: +d.orders || 0, sales: (+d.gross || 0) - (+d.refunds || 0), units: +d.units || 0 });
  for (const r of data.meta_days) { if (r.day > y) continue; const m = meta.get(r.day) || { spend: 0, rev: 0, buys: 0 }; m.spend += +r.spend || 0; m.rev += +r.revenue || 0; m.buys += +r.purchases || 0; meta.set(r.day, m); }
  if (!goalCE && econ) goalCE = econ;
  const st = R.storeEcon(), ent = goalPeriods(data).map((x) => ({ ...x, pr: periodProfit(x, st) }));
  const dayNet = new Map(); for (const x of ent) for (let k = 0; k < x.days; k++) { const d = R.addDays(x.from, k), c = dayNet.get(d); if (!c || x.created >= c.created) dayNet.set(d, x); }
  const days = [...new Set([...shop.keys(), ...meta.keys(), ...[...dayNet.keys()].filter((d) => d <= y)])].sort();
  if (!days.length) return { defs: [], events: [], best: {}, y, be0 };
  const first = days[0];
  // Sale periods from your Plan (Black Friday and so on): a day inside a sale, a week with 2+ sale days, a month with 5+.
  // They get a SALE badge and their own list, so a sale doesn't make your normal records unbeatable.
  let saleSteps = []; try { saleSteps = planOf(data).steps.filter((s) => s.kind === 'sale' && s.start); } catch (e) {}
  const saleDay = new Map(); for (const s of saleSteps) for (let d = s.start; d <= (saleLastDay(s) || s.start); d = R.addDays(d, 1)) saleDay.set(d, s);
  const saleCount = (a, b) => { let n = 0; for (let d = a; d <= b; d = R.addDays(d, 1)) if (saleDay.has(d)) n++; return n; };
  // Only days and weeks get kept apart for a sale. A month with a sale in it is still a normal month: it competes with every other month.
  const isSale = (g, p) => (g === 'day' ? saleDay.has(p.a) : g === 'week' ? saleCount(p.a, p.b) >= 2 : false);
  const span = (a, b) => { const o = { orders: 0, sales: 0, units: 0, spend: 0, rev: 0, buys: 0, shopAll: true, metaAll: true, n: 0, metaN: 0 };
    for (let d = a; d <= b; d = R.addDays(d, 1)) { o.n++; const s = shop.get(d), m = meta.get(d); if (s) { o.orders += s.orders; o.sales += s.sales; o.units += s.units; } else o.shopAll = false; if (m) { o.spend += m.spend; o.rev += m.rev; o.buys += m.buys; o.metaN++; } else o.metaAll = false; }
    return o; };
  // Normal spend: average daily spend over the 30 days before a period starts (days that have a file).
  const normalDaily = (a) => { let s = 0, n = 0; for (let d = R.addDays(a, -30); d < a; d = R.addDays(d, 1)) { const m = meta.get(d); if (m) { s += m.spend; n++; } } return n >= 7 ? s / n : null; };
  const spendOk = (p, o) => { const nd = normalDaily(p.a); return nd != null && o.spend >= 0.75 * nd * o.n; };
  // The periods
  const P = { day: [], week: [], month: [], year: [] };
  // Dates from another year carry the year, so Jun 9, 2025 and Jun 8 (this year) don't look like neighbours.
  const yy = (d) => (d.slice(0, 4) !== R.today().slice(0, 4) ? ', ' + d.slice(0, 4) : '');
  for (const d of days) P.day.push({ a: d, b: d, label: longDate(d) + yy(d), end: d });
  const mon = (d) => R.addDays(d, -((R.parseDay(d).getDay() + 6) % 7));
  for (let a = mon(first); R.addDays(a, 6) <= y; a = R.addDays(a, 7)) { const b = R.addDays(a, 6); P.week.push({ a, b, label: `Week of ${mdLabel(a)}${yy(a)}`, sub: `${mdLabel(a)} – ${mdLabel(b)}${yy(b)}`, end: b }); }
  for (let a = first.slice(0, 7) + '-01'; monthEnd(a.slice(0, 7)) <= y; a = R.addDays(monthEnd(a.slice(0, 7)), 1)) { const b = monthEnd(a.slice(0, 7)); P.month.push({ a, b, label: MON_LONG[+a.slice(5, 7) - 1] + (a.slice(0, 4) !== y.slice(0, 4) ? ' ' + a.slice(0, 4) : ''), end: b }); }
  // Years: a year counts from its first day with numbers (your first year is labeled "from …").
  for (let yr = +first.slice(0, 4); `${yr}-12-31` <= y; yr++) P.year.push({ a: `${yr}-01-01`, b: `${yr}-12-31`, label: String(yr), end: `${yr}-12-31` });
  // This year so far also competes on the Years page (no pop-up; "Passed all of last year" covers that).
  const ytdP = y.slice(0, 4) + '-01-01' <= y ? { a: y.slice(0, 4) + '-01-01', b: y, label: `${y.slice(0, 4)} so far`, end: y, ytd: true } : null;
  const cache = new Map(); const sp = (p) => { const k = p.a + p.b; if (!cache.has(k)) cache.set(k, span(p.a, p.b)); return cache.get(k); };
  // Profit only from numbers you entered in Goals. For each day, the newest entry that covers it (like Goals does).
  // A period counts only if every day is covered and no entry spills past the period, and the app didn't have to guess most costs.
  // Two views: newest entry per day (a whole-month entry wins, for month and year records) and shortest entry per day (the
  // numbers you typed for each day, for day and week records). A period uses the first view that covers it exactly.
  const dayEnt = new Map(), dayEntF = new Map(); for (const x of ent) for (let k = 0; k < x.days; k++) { const d = R.addDays(x.from, k), c = dayEnt.get(d), cf = dayEntF.get(d); if (!c || x.days > c.days || (x.days === c.days && x.created >= c.created)) dayEnt.set(d, x); if (!cf || x.days < cf.days || (x.days === cf.days && x.created >= cf.created)) dayEntF.set(d, x); }
  const localDay = (iso) => { const t = new Date(iso); return isNaN(t) ? null : t.getFullYear() + '-' + String(t.getMonth() + 1).padStart(2, '0') + '-' + String(t.getDate()).padStart(2, '0'); };
  const entered = new Map();
  const profitMap = (p, map) => { let v = 0, made = ''; for (let d = p.a; d <= p.b; d = R.addDays(d, 1)) { const x = map.get(d); if (!x || x.pr.how === 'est' || x.from < p.a || x.to > p.b) return null; v += x.pr.value / x.days; if (x.created > made) made = x.created; }
    entered.set(p.a + p.b, localDay(made)); return v; };
  const profitOf = (p) => { const v = profitMap(p, dayEnt); return v != null ? v : profitMap(p, dayEntF); };
  const money = (v) => R.money0(v), x2 = (v) => R.xroas(v);
  // Before Shopify's ~60 days of orders, fall back to the Shopify numbers you entered in Goals (net sales + shipping + return
  // fees, orders, packs). A period counts if your entries cover every day of it without spilling past it.
  const fromGoals = new Set();
  const fromEntries = (p, f) => { let v = 0; for (let d = p.a; d <= p.b; d = R.addDays(d, 1)) { const x = dayNet.get(d); if (!x || x.from < p.a || x.to > p.b) return null; const t = f(x); if (t == null) return null; v += t / x.days; } return v; };
  const shopOr = (key, field, f) => (p) => { const o = sp(p); if (o.shopAll) return o[field]; const v = fromEntries(p, f); if (v != null) fromGoals.add(key + '|' + p.a); return v; };
  const salesE = (x) => (!x.rev ? null : x.revType === 'net' ? x.rev + (x.shipIn || 0) + (x.retFees || 0) : x.rev), ordersE = (x) => (x.orders > 0 ? x.orders : null);
  // One day's sales or orders: Shopify if the app has that day, otherwise that day's share of your Goals entry.
  const dayMix = (d, k) => { const s0 = shop.get(d); if (s0) return s0[k]; const x = dayNet.get(d); if (!x) return null; const t = (k === 'sales' ? salesE : ordersE)(x); return t == null ? null : t / x.days; };
  // A year: Shopify days plus your Goals entries, counted from that year's first day with numbers (sales for sales and orders,
  // Ads Manager files for ROAS). It counts if 90%+ of the days from there to Dec 31 have numbers.
  const yrLab = new Map();
  const firstWith = (a, b, has) => { for (let d = a; d <= b; d = R.addDays(d, 1)) if (has(d)) return d; return null; };
  const fromLab = (yr, st0) => String(yr) + (st0 > `${yr}-01-01` ? ` · from ${mdLabel(st0)}` : '');
  const yearSum = (st0, b, k) => { let v = 0, have = 0, n = 0, goals = false; for (let d = st0; d <= b; d = R.addDays(d, 1)) { n++; const t = dayMix(d, k); if (t != null) { v += t; have++; if (!shop.has(d)) goals = true; } } return n && have / n >= 0.9 ? { v, goals } : null; };
  const yearVal = (key, k) => (p) => { const st0 = firstWith(p.a, p.b, (d) => dayMix(d, k) != null); if (!st0) return null; const r = yearSum(st0, p.b, k); if (!r) return null; if (r.goals) fromGoals.add(key + '|' + p.a); yrLab.set(key + '|' + p.a, fromLab(p.a.slice(0, 4), st0)); return r.v; };
  const yearMeta = (key) => (p) => { const st0 = firstWith(p.a, p.b, (d) => meta.has(d)); if (!st0) return null; const o = span(st0, p.b); if (!(o.metaN / o.n >= 0.9 && o.spend > 0)) return null; yrLab.set(key + '|' + p.a, fromLab(p.a.slice(0, 4), st0)); return o; };
  // Profit for a year: your Goals entries (not mostly-guessed ones), from that year's first entered day; 90%+ of days covered.
  const yearProfit = (key) => (p) => { const ok = (d) => { const x = dayEnt.get(d); return x && x.pr.how !== 'est' ? x : null; }; const st0 = firstWith(p.a, p.b, ok); if (!st0) return null;
    let v = 0, have = 0, n = 0; for (let d = st0; d <= p.b; d = R.addDays(d, 1)) { n++; const x = ok(d); if (x) { v += x.pr.value / x.days; have++; } } if (have / n < 0.9) return null; yrLab.set(key + '|' + p.a, fromLab(p.a.slice(0, 4), st0)); return v; };
  // Cost per order for a year: Meta spend ÷ orders, from the first day with both orders and an Ads Manager file. Lower is better.
  const yearCpo = (key) => (p) => { const st0 = firstWith(p.a, p.b, (d) => dayMix(d, 'orders') != null && meta.has(d)); if (!st0) return null; const r = yearSum(st0, p.b, 'orders'), o = span(st0, p.b); if (!r || !r.v || !(o.metaN / o.n >= 0.9 && o.spend > 0)) return null; if (r.goals) fromGoals.add(key + '|' + p.a); yrLab.set(key + '|' + p.a, fromLab(p.a.slice(0, 4), st0)); return o.spend / r.v; };
  // MER for a year: from the first day that has both sales numbers and an Ads Manager file.
  const yearMer = (key) => (p) => { const st0 = firstWith(p.a, p.b, (d) => dayMix(d, 'sales') != null && meta.has(d)); if (!st0) return null; const r = yearSum(st0, p.b, 'sales'), o = span(st0, p.b); if (!r || !(o.metaN / o.n >= 0.9 && o.spend > 0)) return null; if (r.goals) fromGoals.add(key + '|' + p.a); yrLab.set(key + '|' + p.a, fromLab(p.a.slice(0, 4), st0)); return r.v / o.spend; };
  // [key, group, name, periods, value(p) → number|null, format, lower is better, prior periods needed before a record counts]
  const defs = [
    ['d_orders', 'day', 'Most orders in a day', P.day, shopOr('d_orders', 'orders', ordersE), (v) => Math.round(v).toLocaleString(), false, 14],
    ['d_sales', 'day', 'Best sales day', P.day, shopOr('d_sales', 'sales', salesE), money, false, 14],
    ['d_profit', 'day', 'Most profit in a day', P.day, profitOf, money, false, 14],
    ['d_aov', 'day', 'Biggest average order (AOV)', P.day, (p) => { const sv = shopOr('d_aov', 'sales', salesE)(p), ov = shopOr('d_aov', 'orders', ordersE)(p); return sv != null && ov >= 10 ? sv / ov : null; }, (v) => '$' + v.toFixed(2), false, 14],
    ['d_buys', 'day', 'Most Meta purchases in a day', P.day, (p) => (sp(p).metaAll ? sp(p).buys : null), (v) => Math.round(v).toLocaleString(), false, 14],
    ['w_orders', 'week', 'Most orders in a week', P.week, shopOr('w_orders', 'orders', ordersE), (v) => Math.round(v).toLocaleString(), false, 3],
    ['w_sales', 'week', 'Best sales week', P.week, shopOr('w_sales', 'sales', salesE), money, false, 3],
    ['w_roas', 'week', 'Best ROAS week', P.week, (p) => { const o = sp(p); return o.metaAll && o.spend > 0 && spendOk(p, o) ? o.rev / o.spend : null; }, x2, false, 3],
    ['w_mer', 'week', 'Best MER week', P.week, (p) => { const o = sp(p), sv = shopOr('w_mer', 'sales', salesE)(p); return o.metaAll && o.spend > 0 && sv != null && spendOk(p, o) ? sv / o.spend : null; }, x2, false, 3],
    ['w_cpo', 'week', 'Lowest cost per order', P.week, (p) => { const o = sp(p); return o.metaAll && o.shopAll && o.orders > 0 && spendOk(p, o) ? o.spend / o.orders : null; }, (v) => '$' + v.toFixed(2), true, 3],
    ['w_profit', 'week', 'Most profit in a week', P.week, profitOf, money, false, 3],
    ['m_orders', 'month', 'Most orders in a month', P.month, shopOr('m_orders', 'orders', ordersE), (v) => Math.round(v).toLocaleString(), false, 1],
    ['m_sales', 'month', 'Best sales month', P.month, shopOr('m_sales', 'sales', salesE), money, false, 1],
    ['m_roas', 'month', 'Best ROAS month', P.month, (p) => { const o = sp(p); return o.metaAll && o.spend > 0 && spendOk(p, o) ? o.rev / o.spend : null; }, x2, false, 1],
    ['m_mer', 'month', 'Best MER month', P.month, (p) => { const o = sp(p), sv = shopOr('m_mer', 'sales', salesE)(p); return o.metaAll && o.spend > 0 && sv != null && spendOk(p, o) ? sv / o.spend : null; }, x2, false, 1],
    ['m_margin', 'month', 'Best profit margin month', P.month, (p) => { const pr = profitOf(p), sv = shopOr('m_margin', 'sales', salesE)(p); return pr != null && sv > 0 ? (pr / sv) * 100 : null; }, (v) => v.toFixed(1) + '%', false, 1],
    ['m_profit', 'month', 'Most profit in a month', P.month, profitOf, money, false, 1],
    ['y_orders', 'year', 'Most orders in a year', P.year, yearVal('y_orders', 'orders'), (v) => Math.round(v).toLocaleString(), false, 1],
    ['y_sales', 'year', 'Best sales year', P.year, yearVal('y_sales', 'sales'), money, false, 1],
    ['y_roas', 'year', 'Best ROAS year', P.year, (p) => { const o = yearMeta('y_roas')(p); return o ? o.rev / o.spend : null; }, x2, false, 1],
    ['y_mer', 'year', 'Best MER year', P.year, yearMer('y_mer'), x2, false, 1],
    ['y_profit', 'year', 'Most profit in a year', P.year, yearProfit('y_profit'), money, false, 1],
    ['y_cpo', 'year', 'Lowest cost per order (year)', P.year, yearCpo('y_cpo'), (v) => '$' + v.toFixed(2), true, 1],
  ];
  const events = [], best = {};
  const ev = (o) => { const after = R.addDays(o.end, 1), made = /_profit$/.test(o.rk) ? entered.get(o.pa + o.end) : null; events.push({ ...o, show: made && made > after ? made : after }); };
  const close = [], K = { day: 30, week: 4, month: 3, year: 1 };
  for (const [key, group, name, list, val, fmt, lower, need] of defs) {
    // b = best normal (non-sale) period, bA = best of everything. A sale period only pops up if it beats everything.
    let b = null, bA = null, n = 0, nA = 0; const all = [], sale = [];
    const bt = (v, x) => x == null || (lower ? v < x.v : v > x.v);
    for (const p of list) {
      const v = val(p); if (v == null || !isFinite(v)) continue;
      const isS = isSale(group, p), base = { key: key + '|' + p.a, pa: p.a, pb: p.b, rk: key, group, name, when: p.label, sub: p.sub, end: p.end, value: fmt(v), lower };
      if (isS) { sale.push({ v, p }); if (bA != null && bt(v, bA) && nA >= need) ev({ ...base, sale: true, old: fmt(bA.v), oldWhen: bA.p.label, pct: recPct(v, bA.v, lower) }); }
      else { all.push({ v, p }); if (b != null && bt(v, b) && n >= need) ev({ ...base, old: fmt(b.v), oldWhen: b.p.label, pct: recPct(v, b.v, lower) }); if (bt(v, b)) b = { v, p }; n++; }
      if (bt(v, bA)) bA = { v, p }; nA++;
    }
    if (group === 'year' && ytdP) { const v = val(ytdP); if (v != null && isFinite(v)) { all.push({ v, p: ytdP }); yrLab.set(key + '|' + ytdP.a, ytdP.label); } }
    const recentV = all.filter((x) => !x.p.ytd).filter((x) => !b || x.p !== b.p).slice(-K[group]).map((x) => x.v), avg = recentV.length >= Math.min(2, K[group]) ? recentV.reduce((t, v) => t + v, 0) / recentV.length : null;
    const srt = (arr) => [...arr].sort((x, z) => (lower ? x.v - z.v : z.v - x.v)), sorted = srt(all);
    // Ranks: equal values (as shown) share a place, so 96, 96, 90 is 1st, 1st, 3rd.
    const ranked = (arr) => { const out = []; arr.forEach((x, j) => { const r = j && fmt(x.v) === fmt(arr[j - 1].v) ? out[j - 1].rank : j + 1; out.push({ ...x, rank: r }); }); return out; };
    const rk = ranked(sorted);
    // Close call: the period that just ended came 2nd or 3rd, or tied the record
    // A sale period is ranked against everything (sale and normal), so a sale day that comes 2nd or 3rd ever still shows.
    const lastSale = sale.find((x) => x.p.end === y), pool = lastSale ? srt([...all, ...sale]) : sorted, rkC = lastSale ? ranked(pool) : rk;
    const i = rkC.findIndex((x) => x.p.end === y && !x.p.ytd);
    if (i > 0 && rkC[i].rank <= 3 && (lastSale ? nA : n) > need) close.push({ key, group, name, rank: rkC[i].rank, tie: rkC[i].rank === 1, value: fmt(rkC[i].v), gap: fmt(Math.abs(pool[0].v - rkC[i].v)), rec: fmt(pool[0].v), recWhen: pool[0].p.label, when: rkC[i].p.label, lower, a: rkC[i].p.a, b: rkC[i].p.b, sale: !!lastSale });
    const other = (x) => { if (group === 'year') { if (/_roas$/.test(key)) { const m = yearMer('')(x.p); return m != null ? 'MER ' + x2(m) : ''; } if (/_mer$/.test(key)) { const o = yearMeta('')(x.p); return o ? 'Meta ROAS ' + x2(o.rev / o.spend) : ''; } return ''; }
      const o = sp(x.p); if (!o.spend) return ''; if (/_roas$/.test(key)) { const sv = o.shopAll ? o.sales : fromEntries(x.p, salesE); return sv != null ? 'MER ' + x2(sv / o.spend) : ''; } if (/_mer$/.test(key)) return 'Meta ROAS ' + x2(o.rev / o.spend); return ''; };
    const beatY = (x) => { if (!x.p.ytd || x.rank !== 1) return ''; const prev = rk.find((z) => !z.p.ytd); return prev && fmt(prev.v) !== fmt(x.v) ? ` · already beat ${prev.p.a.slice(0, 4)}` : ''; };
    const tagG = (x) => { const lab = yrLab.get(key + '|' + x.p.a); return { ...x, p: lab ? { ...x.p, label: lab + beatY(x) } : x.p, g: fromGoals.has(key + '|' + x.p.a), other: other(x) }; };
    best[key] = { group, name, b, n, need, fmt, lower, top3: rk.filter((x) => x.rank <= 3).slice(0, 5).map(tagG), saleTop3: ranked(srt(sale)).filter((x) => x.rank <= 3).slice(0, 5).map(tagG), avg, avgN: recentV.length,
      note: /_profit$/.test(key) ? 'from numbers you enter in Goals' : '', empty: /_profit$/.test(key) ? `Enter a whole ${group}'s numbers in Goals (+ Add numbers) and it shows here.` : '' };
  }
  // Longest streak of days in a row above break-even (needs a file every day)
  { let run = 0, top = 0, topEnd = null, prev = null, n = 0, runStart = null, topStart = null; const runs = new Map();
    for (const d of days) { const m = meta.get(d); const good = m && m.spend > 0 && m.rev / m.spend >= be0; const cont = good && prev && R.addDays(prev, 1) === d && run; run = good ? (cont ? run + 1 : 1) : 0; if (good && !cont) runStart = d; prev = d; n++; if (good) runs.set(runStart, { v: run, p: { a: runStart, b: d, label: run === 1 ? mdLabel(d) + yy(d) : `${mdLabel(runStart)}${runStart.slice(0, 4) !== d.slice(0, 4) ? yy(runStart) || ', ' + runStart.slice(0, 4) : ''} – ${mdLabel(d)}${yy(d)}` } });
      if (run > top) { if (top > 0 && n > 14 && topStart !== runStart) ev({ key: 'd_streak|' + d, pa: d, pb: d, rk: 'd_streak', group: 'day', name: 'Longest streak above break-even', when: longDate(d), end: d, value: run + ' days', old: top + ' days', oldWhen: 'ended ' + mdLabel(topEnd), pct: null }); top = run; topEnd = d; topStart = runStart; } }
    best.d_streak = { group: 'day', name: 'Longest streak above break-even', b: top ? { v: top, p: { label: 'through ' + mdLabel(topEnd) + yy(topEnd) } } : null, n, need: 14, top, topStart, runStart, fmt: (v) => v + (v === 1 ? ' day' : ' days'), run, top3: (() => { const arr = [...runs.values()].sort((x, z) => z.v - x.v), out = []; arr.forEach((r, j) => out.push({ ...r, rank: j && r.v === arr[j - 1].v ? out[j - 1].rank : j + 1 })); return out.filter((r) => r.rank <= 3).slice(0, 5); })() }; }
  // Passed last year: the first day this year's total beats all of last year's (what the app has of it).
  const yrs = [...new Set(days.map((d) => d.slice(0, 4)))];
  for (const yr of yrs) { const prevY = String(+yr - 1); if (!yrs.includes(prevY)) continue;
    const tot = (k) => { let v = 0; for (let d = `${prevY}-01-01`; d <= `${prevY}-12-31`; d = R.addDays(d, 1)) v += dayMix(d, k) || 0; return v; };
    for (const [k, nm, fmt] of [['orders', 'orders', (v) => Math.round(v).toLocaleString()], ['sales', 'sales', money]]) {
      const target = tot(k); if (!target) continue; let run = 0;
      for (let d = `${yr}-01-01`; d <= y && d <= `${yr}-12-31`; d = R.addDays(d, 1)) { run += dayMix(d, k) || 0;
        if (run > target) { ev({ key: `y_pass_${k}|${yr}`, rk: 'y_pass_' + k, group: 'year', name: `Passed all of ${prevY}'s ${nm}`, when: `${yr} so far · ${mdLabel(d)}`, end: d, value: fmt(run), old: fmt(target), oldWhen: `all of ${prevY}`, pct: null }); break; } } } }
  // Round-number sales milestones: the first day, week, month or year (so far) to reach $X.
  const miles = {};
  for (const [g, list, nm] of [['day', P.day, 'day'], ['week', P.week, 'week'], ['month', P.month, 'month']]) {
    let top = 0; for (const p of list) { const o = sp(p), sv = o.shopAll ? o.sales : fromEntries(p, salesE); if (sv == null) continue; const hit = recMilesUpTo(sv, recMileFloor[g]).filter((t) => t > top);
      if (hit.length) { const t = hit[hit.length - 1]; if (top) ev({ key: `mile_${g}|${t}`, rk: 'mile_' + g, group: 'mile', name: `First ${money(t)} ${nm}`, when: p.label, sub: p.sub, end: p.end, pa: p.a, pb: p.b, sale: isSale(g, p), value: money(sv), old: money(top), oldWhen: 'last milestone', pct: null }); top = t; } }
    miles[g] = top; }
  { let top = 0; for (const yr of yrs) { let run = 0; for (let d = `${yr}-01-01`; d <= y && d <= `${yr}-12-31`; d = R.addDays(d, 1)) { const t = dayMix(d, 'sales'); if (t == null) continue; run += t; const hit = recMilesUpTo(run, recMileFloor.year).filter((t) => t > top);
      if (hit.length) { const t = hit[hit.length - 1]; if (top || yr !== yrs[0]) ev({ key: `mile_year|${t}`, rk: 'mile_year', group: 'mile', name: `First ${money(t)} year`, when: `${yr} so far · ${mdLabel(d)}`, end: d, value: money(run), old: top ? money(top) : '—', oldWhen: 'last milestone', pct: null }); top = t; } } }
    miles.year = top; }
  // Pace for the week, month and year still running
  const wa = mon(R.today()), ma = R.today().slice(0, 8) + '01', ya = R.today().slice(0, 4) + '-01-01';
  const mixSum = (a, b, k) => { let v = 0; for (let d = a; d <= b; d = R.addDays(d, 1)) v += dayMix(d, k) || 0; return v; };
  const yearSoFar = ya <= y ? { ...span(ya, y), sales: mixSum(ya, y, 'sales'), orders: mixSum(ya, y, 'orders') } : null;
  const prevY = String(+ya.slice(0, 4) - 1), prevA = firstWith(`${prevY}-01-01`, `${prevY}-12-31`, (d) => dayMix(d, 'sales') != null) || `${prevY}-01-01`;
  const lastYear = first <= `${prevY}-12-31` && dayMix(prevA, 'sales') != null ? { yr: prevY, from: prevA, sales: mixSum(prevA, `${prevY}-12-31`, 'sales'), orders: mixSum(prevA, `${prevY}-12-31`, 'orders') } : null;
  const pace = { week: wa <= y ? span(wa, y) : null, month: ma <= y ? span(ma, y) : null, year: yearSoFar, lastYear, wa, ma, ya };
  events.sort((a, b) => (a.end < b.end ? 1 : a.end > b.end ? -1 : 0));
  const metaIn = (a, b) => span(a, b).metaAll;
  const profitIn = (a, b) => { for (let d = a; d <= b; d = R.addDays(d, 1)) { const x = dayEntF.get(d); if (!x || x.pr.how === 'est') return false; } return true; };
  return { events, best, y, be0, miles, pace, first, normalDaily, close, saleDay, metaIn, profitIn };
}
// One record book per data load and day, shared by the pop-up, Overview and the Records tab.
const RB_CACHE = new WeakMap();
function recordBookOf(data) { const t = R.today(), c = RB_CACHE.get(data); if (c && c.t === t) return c.b; const b0 = recordBook(data); RB_CACHE.set(data, { t, b: b0 }); return b0; }
// Record pop-ups. Any record you haven't seen from the last 8 days pops up the next time you open the app, so a Saturday
// record still shows on Monday if you skipped Sunday. Each record shows once on each device.
// Shopify records (orders, sales, average order, milestones) show as soon as they're in. Meta records (purchases, ROAS, cost per order,
// streak, MER) show once that period's Ads Manager file is in; profit records once the profit is entered (or after 3 days either way).
const recWave2 = (rk) => /^(d_streak|d_buys|w_roas|w_cpo|m_roas|m_margin|y_roas|y_cpo)$|_profit$|_mer$/.test(rk || '');
const REC_SEEN = 'adlab-rec-seen3';
function recSeen() { try { const v = JSON.parse(localStorage.getItem(REC_SEEN) || 'null'); return Array.isArray(v) ? v : null; } catch (e) { return null; } }
function recDue(book) {
  const today = R.today(), y = book.y, recent = book.events.filter((e) => e.end >= R.addDays(today, -8));
  let seen = recSeen();
  if (!seen) { // first time on this device: count what's older than yesterday (and anything already shown) as seen, so nothing old floods in
    let d1 = {}, d2 = []; try { d1 = JSON.parse(localStorage.getItem('adlab-rec-seen') || '{}'); d2 = JSON.parse(localStorage.getItem('adlab-rec-seen2') || '[]') || []; } catch (e) {}
    seen = [...recent.filter((e) => e.end < y).map((e) => e.key), ...(d1.keys || []), ...d2];
    try { localStorage.setItem(REC_SEEN, JSON.stringify(seen)); } catch (e) {}
  }
  // Each record pops up as soon as the numbers it's made of are in: Meta records (purchases, ROAS, streak, MER, cost per order)
  // when the Ads Manager file covers that period, profit and margin records when the profit is entered.
  const needsProfit = (rk) => /_profit$|^m_margin$/.test(rk || '');
  const ready = (e) => { if (!recWave2(e.rk)) return true; const a = e.pa || e.end, b = e.pb || e.end; return (needsProfit(e.rk) ? book.profitIn(a, b) : book.metaIn(a, b)) || today >= R.addDays(e.end, 3); };
  return recent.filter((e) => !seen.includes(e.key) && ready(e)).sort((x, z) => (x.end < z.end ? -1 : x.end > z.end ? 1 : 0));
}
function RecordWatcher({ data, setView }) {
  const [list, setList] = useState(null);
  useEffect(() => {
    if (!data) return;
    let book; try { book = recordBookOf(data); } catch (e) { console.warn('records', e); return; }
    const all = recDue(book);
    if (all.length) { setList(all); confetti(); }
  }, [data]);
  if (!list) return null;
  const done = (go) => { try { localStorage.setItem(REC_SEEN, JSON.stringify([...(recSeen() || []), ...list.map((e) => e.key)].slice(-600))); } catch (e) {}
    setList(null); if (go) { lsSet('adlab-sk-gtab', 'records'); lsSet('adlab-rec-tab', list[0].group === 'mile' ? (list[0].rk || 'mile_day').replace('mile_', '') : list[0].group); setView(LOOK === 'stocks' ? 'goal' : 'records'); } };
  const n = list.length;
  // Group by kind and period, so Saturday's and Sunday's records (entered Monday) each get their own heading.
  const groups = []; for (const [g, l] of REC_GROUPS) for (const e of list.filter((x) => x.group === g)) { const k = g + '|' + (g === 'mile' || g === 'year' ? '' : e.end); let x = groups.find((q) => q[0] === k); if (!x) { x = [k, g, l + (g !== 'mile' && g !== 'year' ? ' · ' + (e.sub || e.when) : ''), []]; groups.push(x); } x[3].push(e); }
  return html`<div class="recback" role="dialog" aria-modal="true" aria-label="New records">
    <div class="recmod">
      <button class="recx" aria-label="Close" onClick=${() => done(false)}>×</button>
      <div class="rechead"><${Cup} t="G" w=${44} /><div><div class="reck">${n === 1 ? 'NEW RECORD' : `${n} NEW RECORDS`} · ${longDate(R.today()).toUpperCase()}</div><div class="rech">${n === 1 ? 'You broke a record' : `You broke ${n} records`}</div></div></div>
      ${groups.map(([, g, label, es]) => html`<div class="recgl">${label}</div>
        <div class=${'reccg' + (n === 1 ? ' one' : es.length > 1 ? ' two' : '')}>${es.map((e) => html`<div class="reccd">
          <div class="recn">${e.name}${e.sale ? html`<span class="salebadge">SALE</span>` : ''}</div><div class="recv">${e.value}</div>
          <div class="tiny muted">${g === 'mile' || g === 'year' ? e.when + ' · ' : ''}old ${e.old}${e.oldWhen ? ' · ' + e.oldWhen : ''}</div>
          ${e.pct != null && html`<span class="recpct">${e.lower ? e.pct + '% lower' : '+' + e.pct + '%'}</span>`}</div>`)}</div>`)}
      <div class="row" style="gap:10px;margin-top:16px"><button class="btn primary grow" onClick=${() => done(false)}>Nice</button><button class="btn" onClick=${() => done(true)}>See all records</button></div>
      <div class="tiny muted" style="text-align:center;margin-top:8px">Each record shows once on this device</div>
    </div></div>`;
}
// Records: its own tab in Goals. Pages: Days, Weeks, Months, Years (hall of fame) and Ads (your best ads ever).
// Each period page: a banner with your newest record (last 30 days) or, if none, your most important one; then a card per
// record with gold (the record), silver (2nd) and bronze (3rd), what it takes to beat it, and a Sale list kept apart.
// Tap any gold, silver or bronze to see what drove it.
const REC_PAGES = { day: ['Days', ['d_profit', 'd_sales', 'd_orders', 'd_aov', 'd_buys', 'd_streak']], week: ['Weeks', ['w_profit', 'w_sales', 'w_orders', 'w_roas', 'w_mer', 'w_cpo']],
  month: ['Months', ['m_profit', 'm_sales', 'm_orders', 'm_roas', 'm_mer', 'm_margin']], year: ['Years', ['y_profit', 'y_sales', 'y_orders', 'y_roas', 'y_mer', 'y_cpo']], ads: ['Ads', []] };
const recUnit = (k) => (/orders$/.test(k) ? ' orders' : /buys$/.test(k) ? ' purchases' : '');
function RecMedal({ t, w }) { return html`<span class=${'rmed ' + t} style=${`width:${w}px;height:${w}px;font-size:${Math.round(w * 0.4)}px`} aria-label=${t === 'G' ? '1st' : t === 'S' ? '2nd' : '3rd'}>${t === 'G' ? 1 : t === 'S' ? 2 : 3}</span>`; }
const RAVG = { day: 'last 30 days', week: 'last 4 weeks', month: 'last 3 months', year: 'last year' };
// What it takes to beat a record, from your recent normal (non-sale) periods.
function recTarget(r, k) {
  if (k === 'd_streak') { const run = r.run || 0, top = r.top || 0; if (!top) return null; return run && r.runStart === r.topStart ? `You're on it: day ${run} of your record streak. Every day above break-even adds to it.` : `Current streak ${run} ${run === 1 ? 'day' : 'days'} · ${top - run + 1} more in a row to beat it`; }
  if (!r.b || r.avg == null || r.group === 'year') return null;
  const pct = r.lower ? Math.round((1 - r.b.v / r.avg) * 100) : Math.round((r.b.v / r.avg - 1) * 100);
  if (pct <= 0) return `Your ${RAVG[r.group]} average ${r.fmt(r.avg)} is right at the record. One more good ${r.group} beats it.`;
  return `Your ${RAVG[r.group]} average ${r.fmt(r.avg)} · beat it by ${r.lower ? pct + '% lower' : '+' + pct + '%'}`;
}
// Tap a record: what was happening in that period.
function recWhy(data, a, b) {
  const sh = data.shop_days.filter((d) => d.day >= a && d.day <= b), n = R.daysBetween(a, b) + 1;
  const o = { orders: 0, sales: 0 }; sh.forEach((d) => { o.orders += +d.orders || 0; o.sales += (+d.gross || 0) - (+d.refunds || 0); });
  const m = sumRows(data.meta_days.filter((r) => r.day >= a && r.day <= b));
  const pa = R.addDays(a, -30), pe = R.addDays(a, -1), psh = data.shop_days.filter((d) => d.day >= pa && d.day <= pe), pm = sumRows(data.meta_days.filter((r) => r.day >= pa && r.day <= pe));
  const pn = Math.max(1, new Set(psh.map((d) => d.day)).size), pmn = Math.max(1, new Set(data.meta_days.filter((r) => r.day >= pa && r.day <= pe).map((r) => r.day)).size);
  const norm = { orders: psh.reduce((t, d) => t + (+d.orders || 0), 0) / pn * n, sales: psh.reduce((t, d) => t + (+d.gross || 0) - (+d.refunds || 0), 0) / pn * n, spend: pm.spend / pmn * n, roas: pm.spend ? pm.revenue / pm.spend : null };
  const ads = data.ads.map((ad) => { const rows = rowsForAd(ad, data.meta_days).filter((r) => r.day >= a && r.day <= b); const t = sumRows(rows); return { ad, t, test: rows.some((r) => /test/i.test(r.campaign || '')) }; })
    .filter((x) => x.t.spend > 0).sort((x, z) => z.t.spend - x.t.spend).slice(0, 6);
  const tests = data.tests.filter((t) => t.stage === 1 && t.start_date && t.start_date <= b && R.addDays(t.start_date, (t.planned_days || 7) - 1) >= a).map((t) => data.ads.find((x) => x.id === t.ad_id)).filter(Boolean);
  const changes = (data.events || []).filter((e) => e.day >= R.addDays(a, -2) && e.day <= b).map((e) => ({ day: String(e.day).slice(0, 10), what: `${e.kind}${e.note ? ': ' + e.note : ''}` }));
  const moves = (data.decisions || []).filter((d) => String(d.day || '').slice(0, 10) >= R.addDays(a, -2) && String(d.day || '').slice(0, 10) <= b).map((d) => ({ day: String(d.day).slice(0, 10), what: `${d.kind === 'budget' ? 'Budget' : d.kind}: ${d.choice || ''}${d.reason ? ' · ' + d.reason : ''}` }));
  let sale = null; try { sale = planOf(data).steps.find((s) => s.kind === 'sale' && s.start <= b && (s.end || s.start) >= a) || null; } catch (e) {}
  return { n, o, m, norm, ads, tests, log: [...changes, ...moves].sort((x, z) => (x.day < z.day ? -1 : 1)), sale };
}
function RecordWhy({ data, why, close, setModal }) {
  const w = useMemo(() => recWhy(data, why.a, why.b), [data, why.a, why.b]);
  const vs = (now, base) => (base ? html` <span class=${now >= base ? 'pos' : 'neg'}>${now >= base ? '+' : ''}${Math.round((now / base - 1) * 100)}% vs normal</span>` : '');
  const roas = w.m.spend ? w.m.revenue / w.m.spend : null;
  return html`<div class="recback" role="dialog" aria-modal="true" aria-label="What drove it" onClick=${(e) => { if (e.target === e.currentTarget) close(); }}>
    <div class="recmod wide"><button class="recx" aria-label="Close" onClick=${close}>×</button>
      <div class="reck">WHAT DROVE IT · ${why.label.toUpperCase()}</div><div class="rech">${why.name}: ${why.value}</div>
      ${w.sale && html`<div class="rwsale"><span class="salebadge">SALE</span> ${w.sale.name || 'Sale'}${w.sale.offer ? ' · ' + w.sale.offer : ''}</div>`}
      <div class="rwstats">
        <div><span>Orders</span><b>${Math.round(w.o.orders).toLocaleString()}</b>${vs(w.o.orders, w.norm.orders)}</div>
        <div><span>Sales</span><b>${R.money0(w.o.sales)}</b>${vs(w.o.sales, w.norm.sales)}</div>
        <div><span>Ad spend</span><b>${R.money0(w.m.spend)}</b>${vs(w.m.spend, w.norm.spend)}</div>
        <div><span>ROAS</span><b>${roas != null ? R.xroas(roas) : '—'}</b>${roas != null && w.norm.roas ? html` <span class=${roas >= w.norm.roas ? 'pos' : 'neg'}>normal ${R.xroas(w.norm.roas)}</span>` : ''}</div>
        <div><span>MER (all sales ÷ spend)</span><b>${w.m.spend ? R.xroas(w.o.sales / w.m.spend) : '—'}</b>${w.m.spend && roas != null ? html` <span class="muted">${w.o.sales / w.m.spend > roas * 1.3 ? 'well above Meta ROAS: sales beyond the ads' : 'close to Meta ROAS'}</span>` : ''}</div>
      </div>
      <div class="tiny muted">"Normal" = your 30 days before${w.n > 1 ? `, scaled to ${w.n} days` : ''}.</div>
      <div class="recgl">Ads that ran</div>
      ${w.ads.length ? html`<div class="rwads">${w.ads.map((x) => html`<button class="rwad" onClick=${() => { if (setModal) { close(); setModal({ type: AdDetail, props: { adId: x.ad.id } }); } }}>
          <span class="rwname">${displayName(x.ad)}</span><span class=${'chip ' + (x.test ? 't-mid' : 't-pass')}>${x.test ? 'Test' : 'Main'}</span>
          <span class="mono">${R.money0(x.t.spend)}</span><span class="mono">${Math.round(x.t.purchases)} ${Math.round(x.t.purchases) === 1 ? 'buy' : 'buys'}</span><b class=${x.t.spend && x.t.revenue / x.t.spend >= (R.econOf(data.products.find((p) => p.id === x.ad.product_id) || data.products[0]).opBE || 2.85) ? 'pos' : 'neg'}>${x.t.spend ? R.xroas(x.t.revenue / x.t.spend) : '—'}</b></button>`)}</div>`
        : html`<div class="small muted">No Ads Manager file for these days.</div>`}
      ${w.tests.length > 0 && html`<div class="recgl">Tests running</div><div class="small">${w.tests.map((ad) => displayName(ad)).join(' · ')}</div>`}
      <div class="recgl">What changed</div>
      ${w.log.length ? w.log.map((l) => html`<div class="rwlog"><b>${mdLabel(l.day)}</b><span>${l.what}</span></div>`)
        : html`<div class="small muted">Nothing in your change log or decisions around these days. Log changes (emails, price, site, budget) in History so next time you'll know why.</div>`}
    </div></div>`;
}
// Your best ads ever, from every Ads Manager file.
function adFame(data) {
  const per = data.ads.map((ad) => { const rows = rowsForAd(ad, data.meta_days); if (!rows.length) return null; const t = sumRows(rows), mainRows = rows.filter((r) => !/test/i.test(r.campaign || ''));
    const tm = sumRows(mainRows), days = new Set(mainRows.filter((r) => +r.spend > 0).map((r) => r.day)).size;
    // Best 30 days in a row in Main (it ran on 28+ of them and spent $500+): ads wear out, so judge them at their peak, not all-time.
    const byDay = new Map(); for (const r of mainRows) { const x = byDay.get(r.day) || { s: 0, rv: 0, b: 0 }; x.s += +r.spend || 0; x.rv += +r.revenue || 0; x.b += +r.purchases || 0; byDay.set(r.day, x); }
    const ds = [...byDay.keys()].sort(); let bestR = null, bestC = null, i0 = 0, S = 0, RV = 0, B = 0, N = 0;
    for (let j = 0; j < ds.length; j++) { const x = byDay.get(ds[j]); S += x.s; RV += x.rv; B += x.b; if (x.s > 0) N++;
      while (ds[i0] < R.addDays(ds[j], -29)) { const y0 = byDay.get(ds[i0]); S -= y0.s; RV -= y0.rv; B -= y0.b; if (y0.s > 0) N--; i0++; }
      if (S >= 500 && N >= 28) { const w = `${mdLabel(R.addDays(ds[j], -29) > ds[i0] ? ds[i0] : R.addDays(ds[j], -29))} – ${mdLabel(ds[j])}`;
        if (!bestR || RV / S > bestR.v) bestR = { v: RV / S, when: w };
        if (B > 0 && (!bestC || S / B < bestC.v)) bestC = { v: S / B, when: w }; } }
    return { ad, t, tm, days, bestR, bestC }; }).filter(Boolean);
  const tests = data.tests.filter((t) => t.stage === 1 && !isDupTest(t)).map((t) => { const ad = data.ads.find((a) => a.id === t.ad_id); const r = ad && runsFor(t, ad, data); return r && r.windowDone && r.d7 && r.d7.spend >= 30 && r.d7.roas != null ? { ad, v: r.d7.roas, when: 'test from ' + mdLabel(t.start_date) } : null; }).filter(Boolean);
  const best = new Map(); for (const x of tests) if (!best.has(x.ad.id) || best.get(x.ad.id).v < x.v) best.set(x.ad.id, x);
  const rankIt = (arr) => { const out = []; arr.forEach((x, j) => { out.push({ ...x, rank: j && x.fmt(x.v) === x.fmt(arr[j - 1].v) ? out[j - 1].rank : j + 1 }); }); return out.filter((x) => x.rank <= 3).slice(0, 5); };
  const top = (arr, f, fmt, when) => rankIt(arr.map((x) => ({ ad: x.ad, v: f(x) })).filter((x) => x.v != null && x.v > 0).sort((x, z) => z.v - x.v).map((x) => ({ ...x, fmt, when: when ? when(x) : '' })));
  const cnt = (v) => Math.round(v).toLocaleString();
  return [
    ['Most purchases from one ad', top(per, (x) => x.t.purchases, (v) => cnt(v) + ' buys')],
    ['Most sales from one ad', top(per, (x) => x.t.revenue, R.money0)],
    ['Longest run in Main', top(per, (x) => x.days || null, (v) => v + (v === 1 ? ' day' : ' days'))],
    ['Best Main ROAS · best 30 days', rankIt(per.filter((x) => x.bestR).map((x) => ({ ad: x.ad, v: x.bestR.v, fmt: R.xroas, when: x.bestR.when })).sort((x, z) => z.v - x.v))],
    ['Lowest cost per purchase · best 30 days', rankIt(per.filter((x) => x.bestC).map((x) => ({ ad: x.ad, v: x.bestC.v, fmt: (v) => '$' + v.toFixed(2), when: x.bestC.when })).sort((x, z) => x.v - z.v))],
    ['Best test result', rankIt([...best.values()].sort((x, z) => z.v - x.v).map((x) => ({ ad: x.ad, v: x.v, fmt: R.xroas, when: x.when })))],
  ];
}
function RecordsPage({ data, inRoom, setModal }) {
  const book = useMemo(() => { try { return recordBookOf(data); } catch (e) { console.warn(e); return null; } }, [data]);
  const fame = useMemo(() => { try { return adFame(data); } catch (e) { console.warn(e); return []; } }, [data]);
  const [why, setWhy] = useState(null);
  const [tab, setTab0] = useState(() => { const t = lsGet('adlab-rec-tab', 'day'); return REC_PAGES[t] ? t : 'day'; });
  const setTab = (k) => { setTab0(k); lsSet('adlab-rec-tab', k); };
  const seg = html`<div class="skseg" role="tablist" aria-label="Records">${Object.entries(REC_PAGES).map(([k, [l]]) => html`<button role="tab" aria-selected=${tab === k} class=${tab === k ? 'on' : ''} onClick=${() => setTab(k)}>${l}</button>`)}</div>`;
  const whyM = why && html`<${RecordWhy} data=${data} why=${why} close=${() => setWhy(null)} setModal=${setModal} />`;
  if (tab === 'ads') {
    const lead = fame[0] && fame[0][1][0];
    return html`<div class="recbar">${seg}<span class="small muted">Your best ads ever, from every Ads Manager file. ROAS and cost per purchase use each ad's best 30 days in a row in Main (it ran on 28+ of them and spent $500+), so wear-out later doesn't drag them down and a short hot streak can't win. Tap an ad to open it.</span></div>
      ${lead && html`<section class="rhero"><div class="rhthumb"><${Media} path=${lead.ad.media_path} type=${lead.ad.media_type} poster=${lead.ad.tags && lead.ad.tags.poster} /></div><div class="grow">
        <div class="rhk">TOP AD · MOST PURCHASES EVER</div><div class="rhv">${lead.fmt(lead.v)}</div><div class="rhs">${displayName(lead.ad)} · ${pName(data, lead.ad.product_id)}</div>
        <div class="rhm">${R.stageLabel(lead.ad.stage)}${lead.ad.angle ? ' · ' + lead.ad.angle : ''}</div></div></section>`}
      <div class="rgrid">${fame.map(([name, t3]) => html`<section class="rcard">
        ${t3[0] ? html`<button class="rctop rbtn" onClick=${() => setModal && setModal({ type: AdDetail, props: { adId: t3[0].ad.id } })}><div class="rcthumb"><${Media} path=${t3[0].ad.media_path} type=${t3[0].ad.media_type} poster=${t3[0].ad.tags && t3[0].ad.tags.poster} /><${RecMedal} t="G" w=${24} /></div>
            <div class="grow" style="min-width:0"><div class="rcn">${name}</div><div class="rcv">${t3[0].fmt(t3[0].v)}</div><div class="rcd ell">${displayName(t3[0].ad)}${t3[0].when ? ' · ' + t3[0].when : ''}</div></div></button>`
          : html`<div class="rcn">${name}</div><div class="rcd" style="margin-top:6px">Not enough data yet.</div>`}
        ${t3[0] && [...t3.slice(1), null, null].slice(0, Math.max(2, t3.length - 1)).map((x, i) => { const rank = x ? x.rank : i + 2; return html`<button class="rcrow rbtn" onClick=${() => x && setModal && setModal({ type: AdDetail, props: { adId: x.ad.id } })}><${RecMedal} t=${rank === 1 ? 'G' : rank === 2 ? 'S' : 'B'} w=${22} />${x ? html`<b>${x.fmt(x.v)}</b><span class="ell">${displayName(x.ad)}</span>` : html`<span class="muted" style="margin-left:0">not yet</span>`}</button>`; })}
      </section>`)}</div>`;
  }
  if (!book || !book.first) return html`<div class="recbar">${seg}</div><section class="panel"><p class="muted" style="margin:0">Records show up once the app has your Shopify orders and Ads Manager files.</p></section>`;
  const keys = REC_PAGES[tab][1], bw = book.best, rank = (k) => keys.indexOf(k);
  const recent = R.addDays(book.y, -6), month = R.addDays(book.y, -29);
  const isNew = (k) => book.events.some((e) => e.rk === k && !e.sale && e.end >= recent);
  const open = (r, x, sale) => x && x.p && x.p.a && setWhy({ a: x.p.a, b: x.p.b || x.p.a, name: r.name, value: r.fmt(x.v) + recUnit(Object.keys(bw).find((k) => bw[k] === r) || ''), label: x.p.label + (sale ? ' · sale' : '') });
  // The banner: newest record on this page from the last 30 days (most important first on a tie), else the most important record.
  const evs = book.events.filter((e) => keys.includes(e.rk) && e.end >= month).sort((a, b) => (a.end !== b.end ? (a.end < b.end ? 1 : -1) : rank(a.rk) - rank(b.rk)));
  const lead = evs[0], also = lead ? evs.filter((e) => e !== lead && e.end === lead.end) : [];
  const topK = keys.find((k) => bw[k] && ((bw[k].top3 && bw[k].top3[0]) || bw[k].b));
  const unitWord = { day: 'that day', week: 'that week', month: 'that month', year: 'that year' }[tab];
  const hero = lead ? html`<section class="rhero rclick" onClick=${() => setWhy({ a: lead.pa, b: lead.pb || lead.pa, name: lead.name, value: lead.value + recUnit(lead.rk), label: lead.when })}><div class="rhcup"><${Cup} t="G" w=${84} /></div><div class="grow">
        <div class="rhk">${lead.sale ? html`<span class="salebadge">SALE</span> ` : ''}LATEST RECORD · ${(lead.sub || lead.when).toUpperCase()}</div><div class="rhv">${lead.value}${recUnit(lead.rk)}</div>
        <div class="rhs">${lead.name} · beat ${lead.old}${lead.pct != null ? html` by <b class="pos">${lead.lower ? lead.pct + '% lower' : '+' + lead.pct + '%'}</b>` : ''}</div>
        ${also.length > 0 && html`<div class="rhm">Also ${unitWord}: ${also.map((e) => `${e.name[0].toLowerCase() + e.name.slice(1)} ${e.value}${recUnit(e.rk)}`).join(' · ')}</div>`}
        <div class="rhm">Tap to see what drove it</div></div></section>`
    : topK ? html`<section class="rhero rclick" onClick=${() => open(bw[topK], (bw[topK].top3 && bw[topK].top3[0]) || bw[topK].b)}><div class="rhcup"><${Cup} t="G" w=${84} /></div><div class="grow"><div class="rhk">TOP RECORD · ${((bw[topK].top3 && bw[topK].top3[0]) || bw[topK].b).p.label.toUpperCase()}</div>
        <div class="rhv">${bw[topK].fmt(((bw[topK].top3 && bw[topK].top3[0]) || bw[topK].b).v)}${recUnit(topK)}</div><div class="rhs">${bw[topK].name}</div><div class="rhm">${(bw[topK].top3 && bw[topK].top3[0] && bw[topK].top3[0].p.ytd) ? `This year is already ahead of every past year. Everything from here adds to the record.` : `No new ${tab} records in the last 30 days. Beat this one to see your next record here.`}</div></div></section>` : null;
  const card = (k, sale) => { const r = bw[k]; if (!r) return null; const t3 = (sale ? r.saleTop3 : r.top3) || [], nw = !sale && isNew(k), tgt = !sale && recTarget(r, k);
    if (sale && !t3.length) return null;
    return html`<section class=${'rcard' + (nw ? ' nw' : '') + (sale ? ' sale' : '')}>
      <button class="rctop rbtn" onClick=${() => open(r, t3[0], sale)} disabled=${!t3[0]}><${RecMedal} t="G" w=${46} /><div class="grow" style="min-width:0"><div class="rcn">${r.name}${nw ? html`<span class="recnew">NEW</span>` : ''}${sale ? html`<span class="salebadge">SALE</span>` : ''}</div>
        ${t3[0] ? html`<div class="rcv">${r.fmt(t3[0].v)}${recUnit(k)}</div><div class="rcd">${t3[0].p.label}${t3[0].g ? ' · your Goals numbers' : ''}${t3[0].other ? html` · <b>${t3[0].other}</b>` : ''}</div>` : html`<div class="rcd" style="margin-top:6px">${r.empty || `No full ${r.group} with enough data yet.`}</div>`}</div></button>
      ${t3[0] && [...t3.slice(1), ...[null, null]].slice(0, Math.max(2, t3.length - 1)).map((x, i) => { const rank = x ? x.rank : i + 2, t = rank === 1 ? 'G' : rank === 2 ? 'S' : 'B'; return html`<button class="rcrow rbtn" onClick=${() => open(r, x, sale)} disabled=${!x}><${RecMedal} t=${t} w=${22} />${x ? html`<b>${r.fmt(x.v)}</b><span>${x.p.label}${x.g ? ' · Goals' : ''}${x.other ? ' · ' + x.other : ''}</span>` : html`<span class="muted" style="margin-left:0">not yet</span>`}</button>`; })}
      ${tgt && html`<div class="rctgt">${tgt}</div>`}
      ${r.note && html`<div class="rcnote">${r.note}</div>`}</section>`; };
  const saleCards = keys.map((k) => card(k, true)).filter(Boolean);
  // This week / month / year so far, and the round-number milestone
  const P = book.pace;
  const recOf = (k) => (bw[k] && bw[k].b ? bw[k].b.v : null);
  const dimNow = R.daysBetween(P.ma, monthEnd(P.ma.slice(0, 7))) + 1, yr = P.ya.slice(0, 4);
  const needPer = (now, rec, n, total) => { if (!rec) return ''; const left = total - n; if (now > rec) return 'Already past the record. Keep going.'; return left > 0 ? `Need ${R.money0((rec - now) / left)} a day for the last ${left} ${left === 1 ? 'day' : 'days'} to break it.` : ''; };
  const pace = tab === 'week' && P.week ? [`This week so far · ${P.week.n} of 7 days`, P.week.sales, recOf('w_sales'), R.money0, (P.week.sales / P.week.n) * 7, needPer(P.week.sales, recOf('w_sales'), P.week.n, 7)]
    : tab === 'month' && P.month ? [`${MON_LONG[+P.ma.slice(5, 7) - 1]} so far · ${P.month.n} of ${dimNow} days`, P.month.sales, recOf('m_sales'), R.money0, (P.month.sales / P.month.n) * dimNow, needPer(P.month.sales, recOf('m_sales'), P.month.n, dimNow)]
    : tab === 'year' && P.year ? (() => { const dIn = R.daysBetween(P.ya, book.y) + 1, dTot = R.daysBetween(P.ya, `${yr}-12-31`) + 1, ly = P.lastYear;
        return [`${yr} so far · ${dIn} of ${dTot} days`, P.year.sales, ly ? ly.sales : null, R.money0, (P.year.sales / dIn) * dTot, ly ? (P.year.sales > ly.sales ? `Already past all of ${ly.yr}${ly.from > ly.yr + '-01-01' ? ` (from ${mdLabel(ly.from)})` : ''}.` : `${ly.yr}${ly.from > ly.yr + '-01-01' ? ` (from ${mdLabel(ly.from)})` : ''} total ${R.money0(ly.sales)} · need ${R.money0((ly.sales - P.year.sales) / Math.max(1, dTot - dIn))} a day to pass it this year.`) : '']; })()
    : tab === 'day' ? [`Current streak above break-even`, (bw.d_streak && bw.d_streak.run) || 0, recOf('d_streak') || 0, (v) => v + (v === 1 ? ' day' : ' days'), null, ''] : null;
  const nextMile = REC_MILES.flatMap((m) => [2, 3, 4, 5, 6, 7, 8].map((k) => m * 10 ** k)).filter((t) => t > (book.miles[tab] || 0) && t >= recMileFloor[tab]).sort((a, b) => a - b)[0];
  const mine = book.events.filter((e) => keys.includes(e.rk) || e.rk === 'mile_' + tab || (tab === 'year' && /^y_pass/.test(e.rk))).slice(0, 24);
  const byDay = []; for (const e of mine) { const g = byDay.find((x) => x[0] === e.end); if (g) g[1].push(e); else byDay.push([e.end, [e]]); }
  return html`<div class="recbar">${seg}<span class="small muted">All-time bests since ${mdLabel(book.first)}. Tap any record to see what drove it.</span></div>
    ${hero}
    <div class="rgrid">${keys.map((k) => card(k, false))}</div>
    ${saleCards.length > 0 && html`<div class="rsalehd"><span class="salebadge">SALE</span><b>Sale records</b><span class="small muted">${tab === 'day' ? 'Days' : tab === 'week' ? 'Weeks with 2+ sale days' : 'Months with 5+ sale days'} from your Plan's sales. Kept apart so your normal records stay beatable.</span></div><div class="rgrid">${saleCards}</div>`}
    <div class="rgrid2">
      ${pace && html`<section class="rcard"><div class="rcn">${pace[0]}</div><div class="rcv" style="color:var(--ink)">${pace[3](pace[1])}</div>
        ${pace[2] ? html`<div class="skbar" style="margin:8px 0 6px"><i style=${`width:${Math.min(100, (pace[1] / pace[2]) * 100).toFixed(0)}%`}></i></div><div class="rcd">${pace[4] != null ? `On pace for ${pace[3](pace[4])} · ` : ''}${tab === 'year' ? 'last year' : 'record'} ${pace[3](pace[2])}</div>${pace[5] && html`<div class="rctgt">${pace[5]}</div>`}`
          : html`<div class="rcd">${tab === 'year' ? (book.first <= `${+yr - 1}-12-31` ? `You'll get a pop-up the day ${yr} passes all of ${+yr - 1}.` : `Year records start once a full year is in the app. In ${+yr + 1} you'll get a pop-up the day it passes all of ${yr}.`) : ''}</div>`}</section>`}
      <section class="rcard"><div class="rcn">Sales milestone · first ${tab} to reach</div><div class="row" style="gap:22px;margin-top:4px">
        <div><div class="rcd">Reached</div><div class="rcv sm">${book.miles[tab] ? R.money0(book.miles[tab]) : '—'}</div></div>
        <div><div class="rcd">Next</div><div class="rcv sm" style="color:var(--ink)">${R.money0(nextMile)}</div></div></div></section>
    </div>
    <section class="panel"><h2>Records you've broken</h2>${byDay.length ? html`<div class="rhist">${byDay.map(([d, es]) => html`<div class="rhday"><b>${mdLabel(d)}</b>${es.map((e) => html`<button class="rhit rbtn" onClick=${() => e.pa && setWhy({ a: e.pa, b: e.pb || e.pa, name: e.name, value: e.value + recUnit(e.rk), label: e.when })}><${RecMedal} t="G" w=${16} /><span>${e.name}${e.sale ? html`<span class="salebadge">SALE</span>` : ''}</span><b>${e.value}${recUnit(e.rk)}</b></button>`)}</div>`)}</div>`
      : html`<p class="small muted" style="margin:0">None yet. ${tab === 'day' ? 'Day records start after 2 weeks of history.' : tab === 'week' ? 'Week records start after 3 full weeks.' : tab === 'month' ? 'Month records start after 1 full month.' : 'Year records start after 1 full year.'}</p>`}</section>
    <details class="panel"><summary class="small" style="cursor:pointer"><b>How records count</b></summary><div class="small" style="margin-top:8px;line-height:1.55">
      <p><b>Orders and sales</b> come from Shopify on their own. Sales match Shopify's "Total sales": after discounts and refunds, with shipping and tax. Shopify only gives the app your last ~60 days of orders; before that, records use the numbers you entered in Goals (Shopify: net sales + shipping + return fees; Triple Whale: revenue; plus orders), marked "your Goals numbers". Every day the app syncs from Shopify is saved for good, even after Shopify's 60 days pass.</p>
      <p><b>ROAS, spend and streaks</b> need your Ads Manager file for every day. ROAS is Meta-reported sales ÷ spend, the same basis as break-even (${R.xroas(book.be0)}). There's no daily ROAS record because one day can be luck. Week, month and year ROAS and lowest cost per order only count when spend was at least 75% of your normal.</p>
      <p><b>Biggest average order (AOV)</b> is sales ÷ orders, only on days with 10+ orders so one big order can't win it. <b>Most Meta purchases</b> is the purchases Meta credits to your ads that day. <b>Profit margin</b> is profit ÷ sales for months you entered in Goals.</p>
      <p><b>Years</b> use Shopify days plus your Goals entries. This year competes as "so far": once it's ahead of a past year it takes its place (ROAS and MER so far can still move). A year counts from its first day with numbers (so a first year shows "from …"), once 90% of the days from there to Dec 31 have numbers. Sales and orders start from your first sales numbers, ROAS from your first Ads Manager file, MER from the first day with both.</p>
      <p><b>Sales</b> = net sales + shipping charges + return fees, the same as Stats → Month by month. Days the app syncs from Shopify also include sales tax, like Shopify's Total sales; your Goals entries don't have tax, so those are a few dollars lower.</p>
      <p><b>MER</b> is all your sales (Shopify's Total sales, or your Goals numbers) ÷ Meta ad spend. Meta ROAS only counts sales Meta says its ads drove; MER counts everything. When MER is well above Meta ROAS, something besides the ads (organic, email, repeat customers, word of mouth) is adding sales. Each ROAS record shows that period's MER and each MER record shows its Meta ROAS so you can compare. Weeks, months and years only, with the same 75%-of-normal spend rule.</p>
      <p>Equal records (as shown) share a place: two 96-order days are both gold and the next one is bronze.</p>
      <p><b>Profit</b> only uses numbers you enter in Goals (+ Add numbers). A day counts if you entered that one day; a week or month counts if your entries cover every day of it without spilling past it. Entries where the app had to guess most of the costs don't count. A profit record pops up the day you enter the numbers.</p>
      <p><b>Pop-ups</b>: any record you haven't seen from the last 8 days pops up the next time you open the app, so Saturday's record still shows on Monday. Orders, sales, average order and milestones show as soon as Shopify has them. ROAS, cost per order, streak and profit records wait until that day (or week, month) has both your Ads Manager file and your profit, so they come together; if only the file is in after 3 days, they show anyway. Each record shows once on each device.</p>
      <p><b>Sales</b> (from your Plan, like Black Friday): a sale day, a week with 2+ sale days or a month with 5+ go in the Sale list instead. They still pop up, with a SALE badge, if they beat everything.</p>
      <p><b>Beat it by</b> compares the record to your recent normal: the last 30 days, 4 weeks or 3 months, not counting sales or the record itself. It's hidden until there are at least 2 to compare.</p>
      <p>The banner shows your newest record from the last 30 days; if there isn't one, your most important record. Importance: profit, sales, orders, ROAS, then the rest. A day, week (Monday–Sunday), month or year only counts when every day in it has data. Meta keeps adding late sales to past days for up to 7 days; if that pushes an old day past a record, it's added here without a pop-up.</p></div></details>
    ${whyM}`;
}
// On Overview, the day after: yesterday (or the week or month that just ended) came 2nd or 3rd best. Close, not a record.
// On Overview, the day after: the records you broke (yesterday, or the week/month that just ended) and the close calls
// (2nd or 3rd best, or a tie). Hide it for the day with ×.
const recUnitN = (k, v) => { const u = recUnit(k); return String(v) === '1' ? u.replace(/s$/, '') : u; };
function CloseCalls({ data, setView }) {
  const [hide, setHide] = useState(() => lsGet('adlab-close-seen', '') === R.today());
  const book = useMemo(() => { try { return recordBookOf(data); } catch (e) { return null; } }, [data]);
  if (hide || !book) return null;
  const order = ['d_profit', 'd_sales', 'd_orders', 'd_aov', 'd_buys', 'd_streak', 'w_profit', 'w_sales', 'w_orders', 'w_roas', 'w_mer', 'w_cpo', 'm_profit', 'm_sales', 'm_orders', 'm_roas', 'm_mer', 'm_margin', 'y_profit', 'y_sales', 'y_orders', 'y_roas', 'y_mer', 'y_cpo'];
  const rank = (k) => { const i = order.indexOf(k); return i < 0 ? 99 : i; };
  const beat = book.events.filter((e) => e.end === book.y).sort((a, b) => rank(a.rk) - rank(b.rk));
  const list = [...(book.close || [])].sort((a, b) => rank(a.key) - rank(b.key)).slice(0, 3);
  if (!beat.length && !list.length) return null;
  const when = { day: 'Yesterday', week: 'Last week', month: 'Last month', year: 'Last year' };
  const kind = (c) => c.name.replace(/^(Most|Best|Biggest|Lowest|Longest) /, (m) => m.toLowerCase());
  const go = (g) => { lsSet('adlab-sk-gtab', 'records'); lsSet('adlab-rec-tab', g); setView(LOOK === 'stocks' ? 'goal' : 'records'); };
  const beatRow = (e) => { const mg = e.group === 'mile' ? String(e.rk || '').replace('mile_', '') : null, w = mg && when[mg] && mg !== 'year' ? when[mg] : e.group === 'mile' || e.group === 'year' ? 'Yesterday' : when[e.group];
    if (e.group === 'mile') return html`${w}: <b>${e.name[0].toLowerCase() + e.name.slice(1)}</b> ever: <b>${e.value}</b>.`;
    if (/^y_pass/.test(e.rk)) return html`${w} ${e.when.slice(0, 4)} <b>${e.name[0].toLowerCase() + e.name.slice(1)}</b>: <b>${e.value}${recUnitN(e.rk, e.value)}</b> (all of last year: ${e.old}).`;
    return html`${w} set a <b>new record</b> for ${kind(e)}: <b>${e.value}${recUnitN(e.rk, e.value)}</b> (old ${e.old}${e.oldWhen ? ' · ' + e.oldWhen : ''}${e.pct != null ? `, ${e.lower ? e.pct + '% lower' : '+' + e.pct + '%'}` : ''}).`; };
  return html`<section class="closecall"><div class="row" style="gap:10px;align-items:center"><b class="small" style="letter-spacing:.06em">${beat.length ? `RECORD${beat.length > 1 ? 'S' : ''} YOU BROKE` : `CLOSE CALL${list.length > 1 ? 'S' : ''}`}</b><span class="spacer"></span>
      <button class="link small" onClick=${() => go(beat.length ? (beat[0].group === 'mile' ? (beat[0].rk || 'mile_day').replace('mile_', '') : beat[0].group) : list[0].group)}>See records</button>
      <button class="recx" style="position:static" aria-label="Hide for today" onClick=${() => { lsSet('adlab-close-seen', R.today()); setHide(true); }}>×</button></div>
    ${beat.map((e) => html`<div class="ccrow"><${RecMedal} t="G" w=${24} /><span>${beatRow(e)}${e.sale ? html`<span class="salebadge">SALE</span>` : ''}</span></div>`)}
    ${beat.length > 0 && list.length > 0 && html`<b class="small" style="letter-spacing:.06em;display:block;margin-top:10px">CLOSE CALL${list.length > 1 ? 'S' : ''}</b>`}
    ${list.map((c) => html`<div class="ccrow"><${RecMedal} t=${c.rank === 1 ? 'G' : c.rank === 2 ? 'S' : 'B'} w=${24} /><span>${c.tie ? html`${when[c.group]} <b>tied your ${kind(c)}</b> record: <b>${c.value}${recUnitN(c.key, c.value)}</b>, same as ${c.recWhen}.` : html`${when[c.group]} was your <b>${c.rank === 2 ? '2nd' : '3rd'} ${kind(c)}</b> ever: <b>${c.value}${recUnitN(c.key, c.value)}</b>, ${c.gap}${recUnitN(c.key, c.gap)} ${c.lower ? 'above' : 'short of'} the record (${c.rec} · ${c.recWhen}).`}${c.sale ? html`<span class="salebadge">SALE</span>` : ''}</span></div>`)}</section>`;
}

// Goal tiers, like a battle pass that never ends: Tier 1 is the month's goal, Tier 2 the stretch, and after that a new
// tier every $500. A tier is cleared the first day your profit so far reaches it, and stays cleared.
const TIER_STEP = 500;
function goalTiers(lo, hi, days) {
  let c = 0; const cum = days.map((d) => (d.v == null ? null : (c += d.v)));
  const lastI = cum.reduce((m, v, i) => (v != null ? i : m), -1), actual = lastI >= 0 ? cum[lastI] : null;
  const proj = lastI >= 0 ? cum[lastI] / (lastI + 1) * days.length : null;
  const amt = (n) => (n === 1 ? lo : n === 2 ? hi : hi + TIER_STEP * (n - 2));
  const name = (n) => (n === 1 ? 'Goal' : n === 2 ? 'Stretch' : 'Tier ' + n);
  const out = [];
  for (let n = 1; n < 60; n++) {
    const a = amt(n), i = cum.findIndex((v) => v != null && v >= a);
    out.push({ n, amt: a, name: name(n), i: i >= 0 ? i : null, on: i >= 0 ? days[i].d : null });
    const cur = out.find((t) => t.i == null);
    // Enough locked tiers to cover where this pace ends, plus one more (at least 3, at most 5 after the current one).
    if (cur && n >= cur.n + 3 && (a > (proj || 0) || n >= cur.n + 5)) break;
  }
  const cur = out.find((t) => t.i == null) || out[out.length - 1];
  return { tiers: out, cur, prev: out[cur.n - 2] || null, actual, proj, cum, lastI, on: !!(cur && cur.n >= 3) };
}
// Pops up once per device when you clear a tier (any time in the last 8 days, so a weekend clear shows on Monday).
const TIER_SEEN = 'adlab-tier-seen';
const tierSeen = () => { try { return JSON.parse(localStorage.getItem(TIER_SEEN) || '[]'); } catch (e) { return []; } };
function TierWatcher({ data, setView }) {
  const [pop, setPop] = useState(null);
  useEffect(() => {
    if (!data) return; let tm;
    try {
      const st = R.storeEcon(), crew = data.products.find((p) => p.kind === 'crew') || data.products[0];
      if (!goalCE && crew) goalCE = R.econOf(crew);
      const dm = dayMap(goalPeriods(data), st, true), td = R.today(), seen = tierSeen();
      const found = [];
      for (const ym of [monthKey(R.addDays(td.slice(0, 7) + '-01', -1)), monthKey(td)]) {
        const g = stageFor(ym + '-01'), end = monthEnd(ym), dim = R.daysBetween(ym + '-01', end) + 1;
        const days = Array.from({ length: dim }, (_, i) => { const d = ym + '-' + String(i + 1).padStart(2, '0'); const v = d < td ? dm.get(d) : null; return { d, v: v ? v.profit : null }; });
        const T = goalTiers(monthTarget(ym)[0], monthTarget(ym)[1], days);
        T.tiers.filter((t) => t.on && t.on >= R.addDays(td, -8) && !seen.includes(ym + ':' + t.n)).forEach((t) => found.push({ ...t, ym, next: T.cur, dim, left: Math.max(1, R.daysBetween(td, end) + 1), actual: T.actual, money: t.i != null && days[t.i] ? days[t.i].v : null, early: R.daysBetween(t.on, end) }));
      }
      if (!found.length) return;
      // Wait for the record pop-up to close first, so they don't stack.
      const show = () => { if (document.querySelector('.recback')) { tm = setTimeout(show, 700); return; } setPop(found); };
      tm = setTimeout(show, 400);
    } catch (e) { console.warn('tiers', e); }
    return () => clearTimeout(tm);
  }, [data]);
  if (!pop) return null;
  const top = pop[pop.length - 1], nx = top.next, curMonth = top.ym === monthKey(R.today());
  const close = (go) => { lsSet(TIER_SEEN, JSON.stringify([...tierSeen(), ...pop.map((t) => t.ym + ':' + t.n)].slice(-200))); setPop(null); if (go) { lsSet('adlab-sk-gtab', 'month'); setView('goal'); } };
  return html`<div class="recback" role="dialog" aria-modal="true" aria-label="Tier cleared">
    <div class="recmod tierpop">
      <button class="recx" aria-label="Close" onClick=${() => close(false)}>×</button>
      <div class="tpk">${pop.length > 1 ? `${pop.length} TIERS CLEARED` : 'TIER CLEARED'} · ${MON_LONG[+top.ym.slice(5) - 1].toUpperCase()}</div>
      <div class="tph">${pop.length > 1 ? pop.map((t) => t.name).join(' + ') : `${top.name} ${R.money0(top.amt)}`} cleared</div>
      <div class="small muted">${mdLabel(top.on)}${top.early > 0 ? ` · ${top.early} day${top.early === 1 ? '' : 's'} early` : ''}${top.money != null && top.money > 0 ? ` · a ${R.money0(top.money)} day did it` : ''}</div>
      <div class="tptrack">${pop.map((t) => html`<span class="tpchip done">✓ ${t.name} ${R.money0(t.amt)}</span>`)}${curMonth && nx && html`<span class="tpchip now">▶ ${nx.name} ${R.money0(nx.amt)}</span>`}</div>
      ${curMonth && nx && top.actual != null && html`<div class="small" style="margin:6px 0 2px">Next: <b>${nx.name} · ${R.money0(nx.amt)}</b> · ${R.money0(Math.max(0, (nx.amt - top.actual) / top.left))}/day gets you there</div>`}
      <div class="row" style="gap:10px;margin-top:16px"><button class="btn primary grow" onClick=${() => close(false)}>Let’s go</button><button class="btn" onClick=${() => close(true)}>See Goals</button></div>
      <div class="tiny muted" style="text-align:center;margin-top:8px">Shows once on this device</div>
    </div></div>`;
}

// =================== Stocks look: Goals ===================
function StocksGoal(g) {
  const { data, products, cm, dm, months, periods, st, stage, msDone, auto, ready, msReq = [], setModal, curYm, dimNow, elapsed, classicBody, crew, be, reload, say, toggleCheck, autoInfo = {} } = g;
  const dmF = useMemo(() => dayMap(periods, st, true), [periods, st]);
  const [tab, setTab0] = useState(() => lsGet('adlab-sk-gtab', 'month'));
  const setTab = (k) => { setTab0(k); lsSet('adlab-sk-gtab', k); };
  const [tset, setTset] = useState('month');
  const [showTiers, setShowTiers0] = useState(() => lsGet('adlab-tiers-show', '0') === '1');
  const setShowTiers = (v) => { setShowTiers0(v); lsSet('adlab-tiers-show', v ? '1' : '0'); };
  const phoneG = useNarrow(700);
  const [phHide, setPhHide0] = useState(() => { try { return JSON.parse(localStorage.getItem('adlab-ph-ghide') || '{}'); } catch (e) { return {}; } });
  const phFlip = (k) => { const n = { ...phHide, [k]: !phHide[k] }; setPhHide0(n); lsSet('adlab-ph-ghide', JSON.stringify(n)); };
  const sets = trophySets(g);
  const nowSet = sets.month(curYm);
  const all = [...nowSet, ...sets.season, ...sets.store], pts = all.filter((x) => x[2] >= x[3]).reduce((s, x) => s + TIER[x[0]][3], 0);
  const level = Math.floor(pts / 100) + 1, lvlPct = pts % 100;
  const count = (t) => all.filter((x) => x[0] === t && x[2] >= x[3]).length;
  const tabs = html`<div class="row skgtabsrow" style="gap:8px;flex-wrap:wrap"><h1 style="font-size:28px">Goals</h1><div class="skseg skgtabs">${[['month', 'This month', 'Month'], ['calendar', 'Calendar', 'Calendar'], ['milestones', 'Milestones', 'Milestones'], ['room', 'Trophy room', 'Trophies'], ['records', 'Records', 'Records'], ['how', 'How it works', 'How']].map(([k, l, sh]) => html`<button class=${tab === k ? 'on' : ''} onClick=${() => setTab(k)}>${phoneG ? sh : l}</button>`)}</div><span class="spacer"></span><button class="btn primary" onClick=${() => setModal({ type: PeriodForm, props: {} })}>+ Add numbers</button></div>`;
  const levelBar = html`<section class="panel skrow2"><span class="small muted">Investor level</span><b style="font-size:28px">${level}</b><div class="skbar grow"><i style=${`width:${lvlPct}%`}></i></div><span class="small muted">${lvlPct}% to level ${level + 1}</span>${['P', 'G', 'S', 'B'].map((t) => html`<span class="row" style="gap:4px"><${Cup} t=${t} w=${22} /><b>${count(t)}</b></span>`)}</section>`;
  if (tab === 'calendar') return html`${tabs}${classicBody}`;
  if (tab === 'milestones') {
    const list = tset === 'month' ? nowSet : tset === 'season' ? sets.season : sets.store;
    const tsets = [['month', MON_LONG[+curYm.slice(5) - 1], 'resets on the 1st', nowSet, 'var(--pass)'], ['season', `Season · ${stage.name}`, stage.months, sets.season, 'var(--mid)'], ['store', 'Store · forever', 'never resets', sets.store, '#C084FC']];
    return html`${tabs}${levelBar}<div class="skgrid3">${tsets.map(([k, l, s, it, c]) => html`<button class=${'panel sktset' + (tset === k ? ' on' : '')} style=${tset === k ? `border:1px solid ${c}` : ''} onClick=${() => setTset(k)}><b>${l}</b><span class="small muted">${s} · <b style="color:var(--ink)">${it.filter((x) => x[2] >= x[3]).length} of ${it.length}</b></span><div class="skbar"><i style=${`width:${it.filter((x) => x[2] >= x[3]).length / it.length * 100}%;background:${c}`}></i></div></button>`)}</div>
      <div class="skgrid3">${list.map((x) => html`<${TrophyCard} x=${x} />`)}</div>
      ${tset === 'store' && html`<details class="panel"><summary class="small" style="cursor:pointer"><b>Which ads count as tested (${sets.testedAds.length})</b> <span class="muted">· one-ad $17 tests from Sep 24 on, not Straight to Main</span></summary>
        <div class="sktestedlist">${sets.testedAds.slice().sort((a, b) => String(b.launched_on || '').localeCompare(String(a.launched_on || ''))).map((a) => html`<button class="skrow" onClick=${() => setModal({ type: AdDetail, props: { adId: a.id } })}><${Media} path=${a.media_path} type=${a.media_type} poster=${a.tags && a.tags.poster} cls="round" /><span class="grow small"><b>${displayName(a)}</b><br/><span class="muted">${(data.products.find((p) => p.id === a.product_id) || {}).name || ''} · ${skName(a.stage)}${a.launched_on ? ' · live ' + mdLabel(a.launched_on) : ''}</span></span></button>`)}</div></details>`}
      <div class="small muted">Bronze = habits · Silver = a solid week or month · Gold = the big money goals · Platinum = win every other one in the set.</div>`;
  }
  if (tab === 'records') return html`${tabs}<${RecordsPage} data=${data} inRoom=${true} setModal=${setModal} />`;
  if (tab === 'room') {
    const past = months.filter((m) => m.done).slice(-6).reverse();
    return html`${tabs}${levelBar}
      <section class="panel"><div class="row"><h2>Store cabinet · forever</h2><span class="spacer"></span><span class="small muted">${sets.store.filter((x) => x[2] >= x[3]).length} of ${sets.store.length}</span></div><div class="skshelf">${sets.store.map((x) => html`<div class=${'skplinth' + (x[2] >= x[3] ? '' : ' no')}><${Cup} t=${x[0]} w=${56} got=${x[2] >= x[3]} /><b class="tiny">${x[1]}</b></div>`)}</div></section>
      <section class="panel"><div class="row"><h2>Season · ${stage.name} shelf</h2><span class="spacer"></span><span class="small muted">${stage.months} · framed here when the season ends</span></div><div class="skshelf">${sets.season.map((x) => html`<div class=${'skplinth' + (x[2] >= x[3] ? '' : ' no')}><${Cup} t=${x[0]} w=${56} got=${x[2] >= x[3]} /><b class="tiny">${x[1]}</b></div>`)}</div></section>
      <section class="panel"><h2>Month by month</h2>${past.length ? past.map((m) => { const won = sets.month(m.ym).filter((x) => x[2] >= x[3]); return html`<div class="li"><b style="width:130px">${MON_LONG[+m.ym.slice(5) - 1]} ${m.ym.slice(0, 4)}</b><span class="row grow" style="gap:6px">${won.length ? won.map((x) => html`<span title=${x[1]}><${Cup} t=${x[0]} w=${30} /></span>`) : html`<span class="small muted">no trophies</span>`}</span><span class="small muted">${won.length} won · ${m.actual != null ? signMoney(m.actual) : '—'}</span></div>`; }) : html`<div class="empty">Finished months show here.</div>`}</section>`;
  }
  if (tab === 'how') return html`${tabs}<div class="skgrid3">
    <section class="panel"><h2>Monthly trophies</h2><div class="small">Up to 9 each month, bronze to platinum. When the month ends, what you won stays on that month in the Trophy room. The list resets on the 1st.</div></section>
    <section class="panel"><h2>Season trophies</h2><div class="small">A season is one stage of your plan (${STAGES_GOAL.map((s) => s.name).join(', ')}). Win them any day in the season. When it ends they're framed in the Trophy room; missed ones get an empty spot.</div></section>
    <section class="panel"><h2>Store trophies</h2><div class="small">Lifetime milestones that never reset: ads tested, best day, best month, the $12k target.</div></section></div>
    <section class="panel"><h2>Levels</h2><div class="small">Bronze 15 points · Silver 30 · Gold 90 · Platinum 300. Every 100 points is a level.</div></section>`;
  // ---- This month ----
  const actual = cm.actual, hi = cm.hi, lo = cm.lo, left = Math.max(1, dimNow - elapsed);
  const need = actual != null ? Math.max(0, (hi - actual) / left) : null, avg = actual != null && cm.days ? actual / cm.days : null;
  const shouldBe = hi * elapsed / dimNow, ahead = actual != null ? actual - shouldBe : null;
  const pct = actual != null ? Math.max(0, Math.min(100, actual / hi * 100)) : 0;
  const saleSteps = planOf(data).steps.filter((x) => x.kind === 'sale' && x.start && x.end);
  const saleOfDay = (d) => saleSteps.find((x) => d >= x.start && d <= saleLastDay(x)) || null;
  const daysArr = Array.from({ length: dimNow }, (_, i) => { const d = curYm + '-' + String(i + 1).padStart(2, '0'); const v = dmF.get(d); return { d, v: v ? v.profit : null, today: d === R.today(), sale: saleOfDay(d) }; });
  // Sale stretches in this month (for the chart band) and how much of the month's profit came during them.
  const saleBands = []; daysArr.forEach((x, i) => { if (!x.sale) return; const b = saleBands[saleBands.length - 1]; if (b && b.s === x.sale && b.i1 === i - 1) b.i1 = i; else saleBands.push({ s: x.sale, i0: i, i1: i }); });
  const saleProfit = saleBands.map((b) => ({ name: b.s.name || 'Sale', v: daysArr.slice(b.i0, b.i1 + 1).reduce((t, x) => t + (x.v || 0), 0), got: daysArr.slice(b.i0, b.i1 + 1).some((x) => x.v != null) })).filter((x) => x.got);
  const perDayNeed = hi / dimNow;
  // Tiers: once the stretch is cleared, the month keeps going like a battle pass (Tier 3, 4, 5…).
  const TT = goalTiers(lo, hi, daysArr), tierOn = actual != null && TT.on, tg = tierOn ? TT.cur.amt : hi, tPrev = tierOn ? TT.prev.amt : 0;
  const tNeed = actual != null ? Math.max(0, (tg - actual) / left) : null, tShould = tg * elapsed / dimNow, tAhead = actual != null ? actual - tShould : null;
  const tPct = tierOn ? Math.max(0, Math.min(100, (actual - tPrev) / (tg - tPrev) * 100)) : pct;
  const tLocked = tierOn ? TT.tiers.filter((t) => t.n > TT.cur.n) : [], tDone = TT.tiers.filter((t) => t.i != null);
  const reachN = tierOn && TT.proj != null ? TT.tiers.filter((t) => t.amt <= TT.proj).slice(-1)[0] : null;
  const s = cm.s || sumRange(dm, curYm + '-01', R.addDays(R.today(), -1));
  // The month by week (7-day blocks from the 1st), plus best, worst and average day.
  const wks = []; for (let i = 0; i < dimNow; i += 7) { const blk = daysArr.slice(i, i + 7), got = blk.filter((x) => x.v != null); wks.push({ a: blk[0].d, b: blk[blk.length - 1].d, v: got.length ? got.reduce((t, x) => t + x.v, 0) : null, n: got.length, len: blk.length, now: blk.some((x) => x.d === R.today()) }); }
  const wkMax = Math.max(1, ...wks.map((w) => Math.abs(w.v || 0)));
  const withV = daysArr.filter((x) => x.v != null), bestD = withV.slice().sort((a, b) => b.v - a.v)[0], worstD = withV.slice().sort((a, b) => a.v - b.v)[0];
  const lastW = wks.filter((w) => w.v != null && w.n === w.len).slice(-1)[0], curW = wks.find((w) => w.now);
  // Where the month's money went: your Goals entries' cost lines added up over the month so far.
  const flow = (() => {
    const a = curYm + '-01', b = [R.addDays(R.today(), -1), monthEnd(curYm)].sort()[0], L = new Map(), est = new Set(); let sales = 0, profit = 0, n = 0;
    const add = (k, v) => L.set(k, (L.get(k) || 0) + v);
    const estName = { 'product cost': 'Product cost', 'shipping labels': 'Shipping labels', packaging: 'Packaging', 'payment fees': 'Payment fees' };
    for (let d = a; d <= b; d = R.addDays(d, 1)) { const v = dm.get(d); if (!v) continue; n++; sales += v.rev; profit += v.profit;
      if (v.lines) { v.lines.forEach(([k, x]) => add(k, x)); (v.lineEst || []).forEach((e) => estName[e] && est.add(estName[e])); }
      else { add('Ad spend', v.spend); add('Not split up', v.rev - v.spend - v.profit); } }
    if (!n || sales <= 0) return null;
    const label = { 'Product cost': 'Product (Sada)', 'Shipping labels': 'Shipping', 'Payment fees': 'Payment fees', 'Apps and subscriptions': 'Apps', 'Other costs': 'Other' };
    const costs = [...L].filter(([, v]) => Math.abs(v) >= 0.5).map(([k, v]) => ({ k, name: label[k] || k, v, est: est.has(k) })).sort((x, y) => y.v - x.v);
    return { sales, profit, costs };
  })();
  const pctOf = (v) => { const x = flow ? v / flow.sales * 100 : 0; return (Math.abs(x) < 1 && x !== 0 ? x.toFixed(1) : Math.round(x)) + '%'; };
  const cps = []; for (let i = 1; i <= dimNow; i++) { const d = curYm + '-' + String(i).padStart(2, '0'); if (R.parseDay(d).getDay() === 0 || i === dimNow) cps.push({ d, t: Math.round(tg * i / dimNow) }); }
  const up = cps.filter((x) => x.d >= R.today()).slice(0, 4);
  // What would add the most profit: each $1 of ad spend makes (ROAS / break-even − 1) dollars.
  const ways = []; const mp = crew ? mainPlan(data, crew) : null;
  if (mp && mp.cur && mp.cur.spend) {
    const perDay = mp.cur.spend / 7, r = mp.cur.roas, step = (R.rulesOf(crew).raiseStep || 20) / 100;
    if (r > be) ways.push([`Raise the Main budget ${Math.round(step * 100)}%`, perDay * step * (r / be - 1)]);
    const mains = data.ads.filter((a) => a.product_id === crew.id && a.stage === 'main').map((a) => ({ a, h: mainHealth(a, data, crew) })).filter((x) => x.h && x.h.cur.spend);
    const worst = mains.filter((x) => x.h.cur.roas < be).sort((x, y) => x.h.cur.roas - y.h.cur.roas)[0];
    const bench = data.ads.filter((a) => a.product_id === crew.id && a.stage === 'bench').map((a) => { const q = quickStats(a, data); return { a, r: q && q.roas }; }).filter((x) => x.r).sort((x, y) => y.r - x.r)[0];
    if (worst && bench && bench.r > worst.h.cur.roas) ways.push([`Swap ${worst.a.base_name} (${R.xroas(worst.h.cur.roas)}) for ${bench.a.base_name}`, worst.h.cur.spend / 7 * (bench.r - worst.h.cur.roas) / be]);
  }
  if (s.orders && s.days) { const sb = R.storeBE(R.econOf(crew)); const keep = sb.missing ? 0.55 : 1 - sb.pct / 100 - (R.num(st.feePct) || 0) / 100; ways.push(['Bigger orders: +$5 average (push the 2-pack)', s.orders / s.days * 5 * keep]); }
  ways.sort((a, b) => b[1] - a[1]);
  const stIdx = STAGES_GOAL.indexOf(stage);
  const lc = monthClose(data, monthKey(R.addDays(curYm + '-01', -1))), cc = monthClose(data, curYm);
  const closeBanner = !lc.whole ? html`<section class="panel skclose"><div class="row" style="gap:10px;flex-wrap:wrap"><span class="sig sig-dec">MONTH CLOSE</span><b>Add ${lc.mn}'s numbers for the whole month</b><span class="spacer"></span><button class="btn sm primary" onClick=${() => setModal({ type: PeriodForm, props: { from: lc.a, to: lc.b } })}>Add ${lc.mn} numbers</button></div>
      <div class="small muted">${lc.mn} is over. Put in the full month from Shopify (Analytics → Reports → Finance summary, ${mdLabel(lc.a)} to ${mdLabel(lc.b)}) so shipping, fees and returns are exact.</div></section>`
    : !lc.final ? html`<section class="panel skclose"><div class="row" style="gap:10px;flex-wrap:wrap"><span class="sig sig-hold">SADA BILL</span><b>${lc.mn}: put in the final Sada bill when you pay it</b><span class="spacer"></span><button class="btn sm" onClick=${() => setModal({ type: PeriodForm, props: { id: lc.whole.id } })}>Update ${lc.mn}</button></div>
      <div class="small muted">Everything else for ${lc.mn} is exact. Product cost is still Shopify's estimate until you put in the bill and tick "final Sada bill".</div></section>` : null;
  // This week, Mon–Sun, day by day (phone and desktop both offer it).
  const wkStart = R.addDays(R.today(), -((R.parseDay(R.today()).getDay() + 6) % 7));
  const wkDays = Array.from({ length: 7 }, (_, k) => { const d = R.addDays(wkStart, k), v = d < R.today() ? dmF.get(d) : null; return { d, v: v ? v.profit : null }; });
  const wkMx = Math.max(1, ...wkDays.map((x) => Math.abs(x.v || 0)));
  if (phoneG) {
    const off = R.parseDay(curYm + '-01').getDay(), dayN = dimNow - elapsed;
    const cls = (v) => (v == null ? '' : v >= perDayNeed ? ' g' : v >= 0 ? ' a' : ' r');
    const ladder = (phHide.chart ? TT.tiers.filter((t) => t.n <= TT.cur.n + 2) : TT.tiers.filter((t) => t.n >= TT.cur.n - 1 && t.n <= TT.cur.n + 1)).slice().reverse();
    const head = (k, t, sum) => html`<div class="row"><h2>${t}</h2><span class="spacer"></span><button class="link small" onClick=${() => phFlip(k)}>${phHide[k] ? 'Show' : 'Hide'}</button></div>${phHide[k] && sum}`;
    const prevAmt = TT.prev ? TT.prev.amt : 0, curPct = actual == null ? 0 : Math.max(0, Math.min(100, (actual - prevAmt) / (tg - prevAmt) * 100));
    const daysTo = actual != null && avg > 0 && tg > actual ? Math.ceil((tg - actual) / avg) : null, hitOn = daysTo != null ? R.addDays(R.today(), daysTo - 1) : null;
    const tierSum = html`<button class="phsum" onClick=${() => phFlip('tiers')}><div class="row"><span class="tierbadge">${(TT.cur.n <= 2 ? TT.cur.name : 'Tier ' + TT.cur.n).toUpperCase()}</span><b>${R.money0(tg)}</b><span class="spacer"></span><b style="color:var(--tier)">${Math.round(curPct)}%</b></div><div class="phbar sm"><i style=${`width:${curPct.toFixed(0)}%;background:var(--tier)`}></i></div><div class="tiny muted">${actual == null ? '' : `${R.money0(Math.max(0, tg - actual))} to go · ${tNeed == null ? '' : R.money0(tNeed) + '/day'}`}${reachN && reachN.n > TT.cur.n ? ` · this pace reaches ${reachN.n <= 2 ? reachN.name : 'Tier ' + reachN.n}` : ''}</div></button>`;
    const chartSum = actual == null ? null : html`<button class="phsum" onClick=${() => phFlip('chart')}><div class="row" style="gap:12px"><div class="phsumk"><span class="tiny muted">On pace for</span><b class="pos">${signMoney(TT.proj)}</b></div><div class="phsumk"><span class="tiny muted">${TT.cur.n <= 2 ? TT.cur.name : 'Tier ' + TT.cur.n} by</span><b>${hitOn == null ? '—' : hitOn > monthEnd(curYm) ? 'not this month' : mdLabel(hitOn)}</b></div><span class="spacer"></span><${Spark} vals=${(() => { let c = 0; return daysArr.filter((x) => x.v != null).map((x) => (c += x.v)); })()} be=${0} /></div></button>`;
    return html`${tabs}${closeBanner}<div class="phgoals">
      <section class="panel"><div class="row" style="align-items:flex-start"><div><div class="tiny muted">${MON_LONG[+curYm.slice(5) - 1]} so far</div><div class="phbig">${signMoney(actual)}</div></div><span class="spacer"></span>${tierOn ? html`<span class="tierbadge">${TT.cur.name.toUpperCase()}</span>` : html`<span class="tiny muted">${R.money0(lo)} goal · ${R.money0(hi)} stretch</span>`}</div>
        <div class="small" style="margin-top:4px"><b>${actual == null ? '—' : R.money0(Math.max(0, tg - actual))} to go</b> to ${R.money0(tg)} · ${dayN} days left</div>
        <div class="phbar"><i style=${`width:${actual == null ? 0 : Math.max(0, Math.min(100, actual / tg * 100)).toFixed(1)}%`}></i>${tDone.filter((t) => t.amt < tg).map((t) => html`<b style=${`left:${(t.amt / tg * 100).toFixed(1)}%`}></b>`)}</div>
        ${saleProfit.length > 0 && html`${saleProfit.map((x) => html`<div class="salesum small"><span class="salechip">SALE</span><span><b>${signMoney(x.v)}</b> of this month's ${signMoney(actual)} came during ${x.name}${actual > 0 && x.v > 0 ? ` (${Math.round(x.v / actual * 100)}%)` : ''}.</span></div>`)}`}
        <div class="phkpis"><div class="panel"><span class="tiny muted">Need</span><b style="color:var(--mid)">${tNeed == null ? '—' : R.money0(tNeed)}/day</b></div><div class="panel"><span class="tiny muted">Averaging</span><b class="pos">${avg == null ? '—' : R.money0(avg)}/day</b></div><div class="panel"><span class="tiny muted">Ends near</span><b>${TT.proj == null ? '—' : signMoney(TT.proj)}</b></div></div>
        ${s.days > 0 && html`<div class="row small muted" style="gap:14px;margin-top:10px;flex-wrap:wrap"><span><b style="color:var(--ink)">${(s.orders / s.days).toFixed(1)}</b> orders/day</span><span><b style="color:var(--ink)">${Math.round(s.orders)}</b> orders</span><span><b style="color:var(--ink)">${R.money0(s.rev)}</b> sales</span><span>MER <b style="color:var(--ink)">${s.spend ? R.xroas(s.rev / s.spend) : '—'}</b></span></div>`}</section>
      <section class="panel">${head('chart', 'Chart', chartSum)}${!phHide.chart && actual != null && html`<${MiniGoalChart} ms=${{ days: daysArr, T: TT, goal: tg, bands: saleBands }} h=${210} /><div class="tiny muted">Dotted green = where this pace ends (~${signMoney(TT.proj)})</div>`}</section>
      <section class="panel">${head('tiers', 'Tiers', tierSum)}${!phHide.tiers && html`<div class=${'phladder' + (phHide.chart ? '' : ' tight')}>${ladder.map((t) => { const st2 = t.i != null ? 'done' : t.n === TT.cur.n ? 'now' : 'lock';
          return html`<div class=${'phrung ' + st2}><div class="row"><b>${t.n <= 2 ? t.name : 'Tier ' + t.n}</b>${st2 === 'lock' && html`<span class="tiny"> 🔒</span>`}<span class="spacer"></span><span class="small">${R.money0(t.amt)}</span></div>
            ${st2 === 'done' ? html`<div class="tiny muted">cleared ${mdLabel(t.on)}</div>` : st2 === 'now' ? html`<div class="phbar sm"><i style=${`width:${Math.max(0, Math.min(100, (actual - (TT.prev ? TT.prev.amt : 0)) / (t.amt - (TT.prev ? TT.prev.amt : 0)) * 100)).toFixed(0)}%`}></i></div><div class="tiny" style="color:var(--tier)">${R.money0(Math.max(0, t.amt - actual))} to go · ${tNeed == null ? '' : R.money0(tNeed) + '/day'}</div>` : reachN && reachN.n === t.n ? html`<div class="tiny" style="color:var(--tier)">this pace gets here (~${signMoney(TT.proj)})</div>` : ''}</div>`; })}</div>`}</section>
      <section class="panel"><div class="row"><h2>Every day</h2><span class="spacer"></span><span class="tiny muted">${withV.length} of ${dimNow} entered</span></div>
        <div class="phcal">${['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((w) => html`<span class="wd">${w}</span>`)}${Array.from({ length: off }, () => html`<span></span>`)}${daysArr.map((x, i) => html`<div class=${'skday' + cls(x.v) + (x.today ? ' today' : '') + (x.sale ? ' sale' : '')}>${x.v == null ? i + 1 : signMoney(x.v)}${x.sale && html`<span class="saletag">SALE</span>`}</div>`)}</div>
        <div class="tiny muted"><i class="skkey g"></i>made ${R.money0(perDayNeed)}+ · <i class="skkey a"></i>under · <i class="skkey r"></i>lost money</div></section>
      <section class="panel"><div class="row"><h2>${phHide.wkMode ? 'By week' : 'This week'}</h2><span class="spacer"></span><div class="phseg sm"><button class=${!phHide.wkMode ? 'on' : ''} onClick=${() => phHide.wkMode && phFlip('wkMode')}>This week</button><button class=${phHide.wkMode ? 'on' : ''} onClick=${() => !phHide.wkMode && phFlip('wkMode')}>By week</button></div></div>
        ${phHide.wkMode ? html`<div class="phwk">${wks.map((w) => html`<div><b class=${w.v != null && w.v < 0 ? 'neg' : ''}>${w.v == null ? '' : signMoney(w.v)}</b><i class=${(w.v == null ? '' : w.v >= 0 ? ' g' : ' r') + (w.now || (w.v != null && w.n < w.len) ? ' part' : '')} style=${`height:${w.v == null ? 0 : Math.max(4, Math.abs(w.v) / wkMax * 100).toFixed(0)}%`}></i><span>${mdLabel(w.a).replace(/^\w+ /, '')}–${mdLabel(w.b).replace(/^\w+ /, '')}</span></div>`)}</div>
          ${(() => { const cw = wks.find((w) => w.now), lw = wks.filter((w) => w.v != null && w.n === w.len && !w.now).slice(-1)[0]; return cw && cw.v != null && lw ? html`<div class="small" style="margin-bottom:8px">This week so far <b>${signMoney(cw.v)}</b> in ${cw.n} day${cw.n === 1 ? '' : 's'} · last full week <b>${signMoney(lw.v)}</b></div>` : ''; })()}`
        : html`<div class="phwk">${wkDays.map((x) => html`<div><b class=${x.v != null && x.v < 0 ? 'neg' : ''}>${x.v == null ? '' : signMoney(x.v)}</b><i class=${cls(x.v)} style=${`height:${x.v == null ? 0 : Math.max(4, Math.abs(x.v) / wkMx * 100).toFixed(0)}%`}></i><span>${R.parseDay(x.d).toLocaleDateString('en-US', { weekday: 'narrow' })}</span></div>`)}</div>`}
        ${withV.length > 0 && html`<div class="skbwa"><div><span class="tiny muted">Best day</span><b class="pos">${signMoney(bestD.v)}</b><span class="tiny muted">${mdLabel(bestD.d)}</span></div><div><span class="tiny muted">Worst day</span><b class=${worstD.v < 0 ? 'neg' : ''}>${signMoney(worstD.v)}</b><span class="tiny muted">${mdLabel(worstD.d)}</span></div><div><span class="tiny muted">Average</span><b>${signMoney(actual / withV.length)}</b><span class="tiny muted">${withV.length} days</span></div></div>`}</section>
      ${flow && (() => { const PAL = ['#FF5000', '#FF9548', '#FFC27A', '#B98CFF', '#7FA7FF', '#8A939C', '#5E656E', '#454B53'];
        const parts = [...flow.costs.map((c, k) => ({ name: c.name, v: c.v, col: PAL[Math.min(k, PAL.length - 1)], est: c.est })), ...(flow.profit > 0 ? [{ name: 'Profit (you keep)', v: flow.profit, col: 'var(--pass)', pf: true }] : [])];
        return html`<section class="panel"><h2>Where the money went</h2><div class="tiny muted">Out of ${R.money0(flow.sales)} in sales this month</div>
          <div class="phstack">${parts.map((x) => html`<i style=${`width:${Math.max(0, x.v / flow.sales * 100).toFixed(1)}%;background:${x.col}`}></i>`)}</div>
          <div class="phleg">${parts.map((x) => html`<div class=${x.pf ? 'pf' : ''}><i style=${`background:${x.col}`}></i><span>${x.name}${x.est ? html` <em class="tiny muted">est.</em>` : ''}</span><b>${pctOf(x.v)}</b><span class="muted">${x.pf ? signMoney(x.v) : '−' + R.money0(x.v)}</span></div>`)}</div></section>`; })()}
    </div>`;
  }
  return html`${tabs}
    ${closeBanner}
    <div class="skgoal">
      <section class="panel skhero">
        <div class="row" style="align-items:flex-start;gap:20px"><div><div class="small muted">${MON_LONG[+curYm.slice(5) - 1]} so far</div><div class="skhuge">${actual == null ? '—' : signMoney(actual)}</div>
          ${tierOn ? html`<div class="small" style="margin-top:16px"><span class="tierbadge">${TT.cur.name.toUpperCase()}</span> <b>${R.money0(Math.max(0, tg - actual))} to go</b> to ${R.money0(tg)} · <b>${dimNow - elapsed} days left</b></div>`
            : html`<div class="small">of the <b>${R.money0(hi)}</b> stretch · <b>${actual == null ? '—' : R.money0(Math.max(0, hi - actual))} to go</b> · <b>${dimNow - elapsed} days left</b></div>`}</div><span class="spacer"></span>
          <div class="skneed"><div><div class="small muted">You need${tierOn ? ` for ${TT.cur.name}` : ''}</div><div class="skper" style="color:var(--mid)">${tNeed == null ? '—' : R.money0(tNeed)}<small>/day</small></div></div><div><div class="small muted">You're averaging</div><div class="skper pos">${avg == null ? '—' : R.money0(avg)}<small>/day</small></div></div></div></div>
        ${tierOn && html`<div class="tierrow">${(showTiers ? [] : tDone).map((t) => html`<span class="tchip done">✓ ${t.name} ${R.money0(t.amt)} <em>${mdLabel(t.on)}</em></span>`)}${!showTiers && html`<span class="tchip now">▶ ${TT.cur.name} ${R.money0(tg)}</span>`}<span class="spacer"></span><button class="btn sm tiertog" onClick=${() => setShowTiers(!showTiers)}>${showTiers ? 'Hide tiers' : 'Show tiers'}</button></div>
          ${showTiers && html`<div class="ttrack">${TT.tiers.map((t) => { const st2 = t.i != null ? 'done' : t.n === TT.cur.n ? 'now' : 'lock', p0 = st2 === 'done' ? 100 : st2 === 'now' ? tPct : 0;
            return html`<div class=${'tcard ' + st2}><div class="tnum">${t.n}${st2 === 'done' ? html`<i>✓</i>` : st2 === 'lock' ? html`<i class="lk">🔒</i>` : ''}</div><div class="tname">${t.n <= 2 ? t.name : 'Tier ' + t.n}</div><div class="tamt">${R.money0(t.amt)}</div><div class="tbar"><i style=${`width:${p0.toFixed(0)}%`}></i></div><div class="tstate">${st2 === 'done' ? 'CLEARED ' + mdLabel(t.on).toUpperCase() : st2 === 'now' ? `${Math.round(tPct)}% · ${R.money0(Math.max(0, t.amt - actual))} to go` : reachN && t.n === reachN.n ? 'THIS PACE GETS HERE' : 'LOCKED'}</div></div>`; })}</div>`}
          <div class="skprog"><div class="trk"><i style=${`width:${Math.max(0, Math.min(100, actual / tg * 100)).toFixed(1)}%`}></i></div>
            ${tDone.map((t) => { const at = t.amt / tg * 100, edge = at < 9 ? 'left' : ''; return html`<b class="goal" style=${`left:${at.toFixed(1)}%`}></b><span class=${'lab ' + edge} style=${`left:${at.toFixed(1)}%`}><span class="tnm">${t.n <= 2 ? t.name.toUpperCase() : 'T' + t.n} </span>${R.money0(t.amt)} ✓</span>`; })}
            ${tShould > 0 && tShould < tg && html`<span class="ontrack" style=${`left:${(tShould / tg * 100).toFixed(1)}%`}></span>`}<span class="str" style="color:var(--tier)"><span class="tnm">${TT.cur.name.toUpperCase()} · </span>${R.money0(tg)}</span></div>
          <div class="row small" style="gap:16px;flex-wrap:wrap;margin-top:-6px"><span><b class="pos">■</b> you · <b>${signMoney(actual)}</b></span><span><b style="color:var(--mid)">┆</b> on track for ${R.money0(tg)} by today · <b>${R.money0(tShould)}</b></span><span class="muted">${Math.round(tPct)}% of ${TT.cur.name}${reachN && reachN.n > TT.cur.n ? ` · this pace reaches ${reachN.name}` : ''}</span></div>`}
        ${!tierOn && html`<div class="skprog"><div class="trk"><i style=${`width:${pct.toFixed(1)}%`}></i></div><b class="goal" style=${`left:${(lo / hi * 100).toFixed(1)}%`}></b><span class="lab" style=${`left:${(lo / hi * 100).toFixed(1)}%`}>GOAL ${R.money0(lo)}${actual != null ? ' · ' + Math.round(actual / lo * 100) + '%' : ''}</span>
          <span class="ontrack" style=${`left:${Math.min(99, shouldBe / hi * 100).toFixed(1)}%`}></span><span class="str">STRETCH ${R.money0(hi)}</span></div>
        <div class="row small" style="gap:16px;flex-wrap:wrap;margin-top:-6px"><span><b class="pos">■</b> you · <b>${signMoney(actual)}</b></span><span><b style="color:var(--mid)">┆</b> on track by today · <b>${R.money0(shouldBe)}</b></span><span><b>│</b> goal · <b>${R.money0(lo)}</b></span></div>`}
        <${GoalLine} days=${daysArr} bands=${saleBands} lo=${lo} hi=${hi} dim=${dimNow} tiers=${tierOn ? TT.tiers.filter((t) => t.n <= TT.cur.n || showTiers) : null} curN=${tierOn ? TT.cur.n : null} />
        ${saleProfit.length > 0 && html`${saleProfit.map((x) => html`<div class="salesum small"><span class="salechip">SALE</span><span><b>${signMoney(x.v)}</b> of this month's ${signMoney(actual)} came during ${x.name}${actual > 0 && x.v > 0 ? ` (${Math.round(x.v / actual * 100)}%)` : ''}. It counts toward your tiers; just don't read it as your normal pace.</span></div>`)}`}
        <div class="row small"><b>Every day this month</b><span class="spacer"></span><span class="muted"><i class="skkey g"></i>made ${R.money0(perDayNeed)}+ · <i class="skkey a"></i>made money, under ${R.money0(perDayNeed)} · <i class="skkey r"></i>lost money · empty = to come${saleBands.length ? ' · SALE = sale day' : ''}</span></div>
        <div class="skdays">${daysArr.map((x, i) => html`<div class=${'skday' + (x.v == null ? '' : x.v >= perDayNeed ? ' g' : x.v >= 0 ? ' a' : ' r') + (x.today ? ' today' : '') + (x.sale ? ' sale' : '')} title=${x.d + (x.sale ? ' · ' + (x.sale.name || 'Sale') : '')}>${x.v == null ? i + 1 : signMoney(x.v)}${x.sale && html`<span class="saletag">SALE</span>`}</div>`)}</div>
        <div class="skstrip s7" style="border-top:1px solid var(--line);padding-top:12px">${[['Sales', R.money0(s.rev)], ['Ad spend', R.money0(s.spend)], ['Profit', signMoney(actual)], ['MER', s.spend ? R.xroas(s.rev / s.spend) : '—'], ['Orders', Math.round(s.orders || 0)], ['Orders a day', s.days ? (s.orders / s.days).toFixed(1) : '—'], ['Days with numbers', `${cm.days} of ${dimNow}`]].map(([a, b]) => html`<div><div class="small muted">${a}</div><div class="skv">${b}</div></div>`)}</div>
        <div class="tiny muted">${cc.final ? `${MON_LONG[+curYm.slice(5) - 1]} is closed: these numbers are exact.` : cc.whole ? `Exact except product cost, which is an estimate until you put in the Sada bill.` : `Estimates for now: shipping, fees and returns aren't exact until the month ends. On ${mdLabel(R.addDays(monthEnd(curYm), 1))} the app will ask for ${MON_LONG[+curYm.slice(5) - 1]}'s whole-month numbers, and product cost is exact once you pay Sada.`}</div>
      </section>
      <div class="stack" style="gap:14px">
        <section class=${'panel ' + (tAhead != null && tAhead >= 0 ? 'skok' : 'skbad')}><div class="row"><h2>Verdict</h2><span class="spacer"></span>${tAhead != null && html`<span class=${'sig ' + (tAhead >= 0 ? 'sig-buy' : 'sig-sell')}>${tAhead >= 0 ? 'AHEAD BY ' : 'BEHIND BY '}${R.money0(Math.abs(tAhead))}</span>`}</div>
          <div class="small">${actual == null ? 'Add numbers for this month to see where you stand.' : tierOn ? `Goal and stretch cleared (stretch on ${mdLabel(TT.tiers[1].on)}). Now on ${TT.cur.name}: to be on track for ${R.money0(tg)} you should be at ${R.money0(tShould)} by now. You're at ${signMoney(actual)}. ${tAhead >= 0 ? 'Keep it up.' : `You need ${R.money0(tNeed)}/day from here.`}${reachN ? ` This pace ends near ${R.money0(TT.proj)}${reachN.n > TT.cur.n ? `, which clears ${reachN.name}` : ''}.` : ''}${R.daysBetween(R.today(), BF_DAY) >= 0 && R.daysBetween(R.today(), BF_DAY) <= 30 ? ' Black Friday can swing the month a lot either way.' : ''}` : `To be on track for ${R.money0(hi)} you should be at ${R.money0(shouldBe)} by now. You're at ${signMoney(actual)}. ${ahead >= 0 ? 'Keep it up.' : `You need ${R.money0(need)}/day from here.`}${R.daysBetween(R.today(), BF_DAY) >= 0 && R.daysBetween(R.today(), BF_DAY) <= 30 ? ' Black Friday can swing the month a lot either way.' : ''}`}</div></section>
        <section class="panel"><h2>Checkpoints</h2>${up.map((x, i) => html`<div class="skcp"><div class="row small"><b>${mdLabel(x.d)}</b><span class="spacer"></span><b>${signMoney(actual)}</b><span class="muted"> of ${R.money0(x.t)}</span></div><div class="skbar"><i style=${`width:${Math.max(0, Math.min(100, (actual || 0) / x.t * 100)).toFixed(0)}%`}></i></div>${i === 0 && actual != null && html`<div class="tiny muted">need ${R.money0(Math.max(0, (x.t - actual) / Math.max(1, R.daysBetween(R.today(), x.d) + 1)))}/day until then</div>`}</div>`)}</section>
        <section class="panel"><h2>What would add the most profit</h2><div class="tiny muted">Moves you could make, with the extra profit per day each would likely add, worked out from your own numbers.</div>${ways.length ? ways.map(([a, b]) => html`<div class="li small"><span class="grow">${a}</span><b class="pos">+${R.money0(b)}/day</b></div>`) : html`<div class="empty">Needs a few days of Main numbers.</div>`}</section>
        <section class="panel skweek"><div class="row"><h2>${phHide.dwk ? 'This week' : 'By week'}</h2><span class="spacer"></span><div class="phseg sm"><button class=${phHide.dwk ? 'on' : ''} onClick=${() => !phHide.dwk && phFlip('dwk')}>This week</button><button class=${!phHide.dwk ? 'on' : ''} onClick=${() => phHide.dwk && phFlip('dwk')}>By week</button></div></div>
          <div class="tiny muted">${phHide.dwk ? `Profit each day, ${mdLabel(wkStart)} to ${mdLabel(R.addDays(wkStart, 6))}` : `${MON_LONG[+curYm.slice(5) - 1]} profit each week · ${wks.some((w) => w.now) ? 'this week is still going' : 'Mon–Sun blocks from the 1st'}`}</div>
          ${phHide.dwk ? html`<div class="skwk">${wkDays.map((x) => html`<div class=${x.v == null ? 'none' : ''}><b class=${x.v != null && x.v < 0 ? 'neg' : ''}>${x.v == null ? '—' : signMoney(x.v)}</b><i class=${x.v == null ? '' : x.v >= perDayNeed ? '' : x.v >= 0 ? 'amb' : 'neg'} style=${`height:${x.v == null ? 0 : Math.max(3, Math.abs(x.v) / wkMx * 100).toFixed(0)}%`}></i><span>${R.parseDay(x.d).toLocaleDateString('en-US', { weekday: 'short' })}</span></div>`)}</div>
            ${(() => { const got = wkDays.filter((x) => x.v != null), tot = got.reduce((t, x) => t + x.v, 0); return got.length ? html`<div class="small">This week so far <b>${signMoney(tot)}</b> in ${got.length} day${got.length === 1 ? '' : 's'}${(() => { const pv = Array.from({ length: got.length }, (_, k) => dm.get(R.addDays(wkStart, k - 7))).filter(Boolean); return pv.length === got.length ? html` · same days last week <b>${signMoney(pv.reduce((t, v) => t + v.profit, 0))}</b>` : ''; })()}</div>` : html`<div class="small muted">No days entered yet this week.</div>`; })()}` : html`
          <div class="skwk">${wks.map((w) => html`<div class=${w.v == null ? 'none' : ''}><b class=${w.v != null && w.v < 0 ? 'neg' : ''}>${w.v == null ? '—' : signMoney(w.v)}</b><i class=${(w.now || (w.v != null && w.n < w.len) ? 'part' : '') + (w.v != null && w.v < 0 ? ' neg' : '')} style=${`height:${w.v == null ? 0 : Math.max(3, Math.abs(w.v) / wkMax * 100).toFixed(0)}%`}></i><span>${mdLabel(w.a).replace(/^\w+ /, '')}–${mdLabel(w.b).replace(/^\w+ /, '')}</span></div>`)}</div>
          ${curW && curW.v != null && lastW && lastW !== curW && lastW.v > 0 && html`<div class="small">This week: <b>${signMoney(curW.v)}</b> in ${curW.n} day${curW.n === 1 ? '' : 's'} vs <b>${signMoney(lastW.v)}</b> all of last week.</div>`}`}
          ${withV.length > 0 && html`<div class="skbwa"><div><span class="tiny muted">Best day</span><b class="pos">${signMoney(bestD.v)}</b><span class="tiny muted">${R.parseDay(bestD.d).toLocaleDateString('en-US', { weekday: 'short' })} ${mdLabel(bestD.d)}</span></div>
            <div><span class="tiny muted">Worst day</span><b class=${worstD.v < 0 ? 'neg' : ''}>${signMoney(worstD.v)}</b><span class="tiny muted">${R.parseDay(worstD.d).toLocaleDateString('en-US', { weekday: 'short' })} ${mdLabel(worstD.d)}</span></div>
            <div><span class="tiny muted">Average day</span><b>${signMoney(actual / withV.length)}</b><span class="tiny muted">over ${withV.length} day${withV.length === 1 ? '' : 's'}</span></div></div>`}</section>
      </div>
    </div>
    <div class="skrow3">
      ${flow ? html`<section class="panel skflow"><h2>Where ${MON_LONG[+curYm.slice(5) - 1]}’s money went</h2><div class="tiny muted">From your Goals entries, ${mdLabel(curYm + '-01')} to yesterday</div>
          <div class="skfr"><span>Sales</span><div class="skfb"><i style="left:0;width:100%;background:var(--tier)"></i></div><em>100%</em><b>${R.money0(flow.sales)}</b></div>
          ${(() => { let at = 0; return flow.costs.map((c) => { const w = Math.max(0, c.v / flow.sales * 100), l = at; at += w; return html`<div class="skfr"><span>${c.name}${c.est ? html` <em class="tiny muted">est.</em>` : ''}</span><div class="skfb"><i style=${`left:${Math.min(100, l).toFixed(1)}%;width:${Math.min(100 - Math.min(100, l), w).toFixed(1)}%;background:var(--fail)`}></i></div><em>${pctOf(c.v)}</em><b>−${R.money0(c.v)}</b></div>`; }); })()}
          <div class="skfr tot"><span>Profit</span><div class="skfb">${flow.profit > 0 && html`<i style=${`left:${(100 - flow.profit / flow.sales * 100).toFixed(1)}%;width:${(flow.profit / flow.sales * 100).toFixed(1)}%;background:var(--pass)`}></i>`}</div><em class=${flow.profit >= 0 ? 'pos' : 'neg'}>${pctOf(flow.profit)}</em><b class=${flow.profit >= 0 ? 'pos' : 'neg'}>${signMoney(flow.profit)}</b></div>
          <div class="small" style="margin-top:6px">You keep <b>${flow.profit >= 0 ? R.money(flow.profit / flow.sales * 100) : '−' + R.money(-flow.profit / flow.sales * 100)} of every $100</b> in sales.${flow.costs[0] ? ` Biggest cost: ${flow.costs[0].name} (${Math.round(flow.costs[0].v / flow.sales * 100)}%)${flow.costs[1] ? `, then ${flow.costs[1].name} (${Math.round(flow.costs[1].v / flow.sales * 100)}%)` : ''}.` : ''}</div>
          ${flow.costs.some((c) => c.est) && html`<div class="tiny muted">est. = the app guessed it because the entry left it blank.</div>`}${flow.costs.some((c) => c.k === 'Not split up') && html`<div class="tiny muted">Not split up = days where you typed the exact profit, so the app can't tell which costs it was.</div>`}</section>` : html`<section class="panel skflow"><h2>Where the money went</h2><div class="empty">Add numbers for this month to see it.</div></section>`}
      <section class="panel sklong"><h2>The long game · $12k/month stretch by Sep 2027</h2><div class="tiny muted">${PROFIT_DEF}. Dates are the plan; the checks say if you're ready.</div>
        ${STAGES_GOAL.map((x, i) => x === stage ? html`<div class="sklst on"><div class="row"><b>${x.name}</b><span class="spacer"></span><span class="tiny muted">${x.months} · ${R.money0(x.profit[0])}–${R.money0(x.profit[1])}/mo</span></div>
            <div class="tiny muted" style="margin:4px 0">${x.goal}</div>
            ${STAGES_GOAL[i + 1] && html`<div class="tiny" style="font-weight:800;margin:8px 0 2px">${ready ? `Ready for ${STAGES_GOAL[i + 1].name} ✓` : `Ready for ${STAGES_GOAL[i + 1].name}? ${msReq.filter(Boolean).length} of ${msReq.length} required checks`}</div>`}
            ${x.ms.map(([k, l, how, opt], j) => html`<div class="skck"><button class=${'pltick' + (msDone[j] ? ' on' : '')} disabled=${how === 'auto'} title=${how === 'auto' ? 'The app ticks this' : msDone[j] ? 'Untick' : 'Tick it off'} onClick=${() => how !== 'auto' && toggleCheck && toggleCheck(k)}>${msDone[j] ? '✓' : ''}</button><span><b>${l}</b>${opt ? html` <span class="tiny muted">(optional)</span>` : ''}<br/><span class="tiny muted">${autoInfo[k] ? autoInfo[k] + ' · ' : ''}${how === 'auto' ? 'the app ticks this' : 'you tick this'}</span></span></div>`)}
            ${x.key !== 'p1' && !x.past && auto && !auto.prove2 && html`<div class="tiny warnt" style="margin-top:6px">Prove isn't done yet: still need two months in a row at ${R.money0(PROVE_MIN)}+ without a major sale.</div>`}</div>`
          : html`<div class="sklst"><b>${x.name}${x.past || i < stIdx ? ' ✓' : ' 🔒'}</b><span class="tiny muted">${x.months} · ${R.money0(x.profit[0])}–${R.money0(x.profit[1])}</span></div>`)}</section>
      <section class="panel sknums"><div class="row"><h2>Numbers you've entered</h2><span class="spacer"></span><button class="link small" onClick=${() => setModal({ type: PeriodForm, props: {} })}>+ Add numbers</button></div><div class="tiny muted">Profit here comes from these. Add a week, a month or custom dates.</div>
        ${periods.length ? periods.slice().reverse().slice(0, 8).map((x) => { const pr = periodProfit(x, st); return html`<div class="li small"><b style="width:110px">${x.from === x.to ? mdLabel(x.from) : `${mdLabel(x.from)} to ${mdLabel(x.to)}`}</b><span class="grow muted">${x.revType === 'net' ? 'Shopify' : 'Triple Whale'}${x.costFinal ? ' · final Sada bill' : ''}</span><b class=${pr.value >= 0 ? 'pos' : 'neg'}>${signMoney(pr.value)}</b><button class="link small" onClick=${() => setModal({ type: PeriodForm, props: { id: x.id } })}>Edit</button></div>`; }) : html`<div class="empty">No numbers yet.</div>`}
        <span class="spacer"></span><button class="link small" style="align-self:flex-start" onClick=${() => setTab('calendar')}>All numbers and the monthly report →</button></section>
    </div>`;
}

// Profit so far this month as a line, against the pace for the goal and the stretch.
function GoalLine({ days, lo, hi, dim, tiers, curN, bands }) {
  // Goals are flat lines, like finish lines; your running total climbs through them.
  const [box, W] = useWidth(); const [hv, setHv] = useState(null);
  const H = W >= 700 ? 270 : 210, L = 52, Rt = 12, T = 12, B = 24;
  let c = 0; const cum = days.map((d) => (d.v == null ? null : (c += d.v)));
  const lastI = cum.reduce((m, v, i) => (v != null ? i : m), -1);
  const hitAt = (amt) => { const k = cum.findIndex((v) => v != null && v >= amt); return k >= 0 ? k : null; };
  const goals = tiers ? tiers.map((t) => ({ n: t.n, amt: t.amt, name: t.name, i: t.i, col: t.n === 1 ? '#fff' : t.n === 2 ? 'var(--mid)' : 'var(--tier)' }))
    : [{ n: 1, amt: lo, name: 'Goal', i: hitAt(lo), col: '#fff' }, { n: 2, amt: hi, name: 'Stretch', i: hitAt(hi), col: 'var(--mid)' }];
  const target = goals.find((g) => g.i == null) || goals[goals.length - 1];
  const endAt = lastI >= 0 ? cum[lastI] / (lastI + 1) * dim : null;
  const vals = [...cum.filter((v) => v != null), ...goals.map((g) => g.amt), ...(endAt != null ? [endAt] : []), 0];
  const max = Math.max(...vals) * 1.14, min = Math.min(0, ...vals);
  const clipId = 'gl' + dim + Math.round(hi);
  const x = (i) => L + i * (W - L - Rt) / Math.max(1, dim - 1), y = (v) => T + (H - T - B) * (1 - (v - min) / (max - min || 1));
  const act = cum.map((v, i) => (v == null || i > lastI ? null : `${x(i)},${y(v)}`)).filter(Boolean).join(' ');
  const area = lastI >= 0 ? `${x(0)},${y(0)} ${act} ${x(lastI)},${y(0)}` : '';
  const proj = lastI >= 0 ? `${x(lastI)},${y(cum[lastI])} ${x(dim - 1)},${y(endAt)}` : '';
  const i = hv != null ? hv : Math.max(0, lastI), d = days[i], atI = cum[i];
  const nextAt = atI == null ? null : goals.find((g) => g.amt > atI);
  const move = (e) => { const r = e.currentTarget.getBoundingClientRect(); setHv(Math.max(0, Math.min(dim - 1, Math.round((e.clientX - r.left - L) / ((W - L - Rt) / Math.max(1, dim - 1)))))); };
  const top0 = max / 1.14, stp = top0 >= 2000 ? 500 : top0 >= 400 ? 100 : 10, top = Math.max(stp, Math.floor(top0 / stp) * stp);
  const ticks = [min, Math.round(top / 2 / stp) * stp, top].map((v) => Math.round(v));
  return html`<div class="chart" ref=${box}>
    <div class="skread small"><b>${d ? `${R.parseDay(d.d).toLocaleDateString('en-US', { weekday: 'short' })} ${mdLabel(d.d)}` : ''}</b>
      <span><i style="background:var(--pass)"></i>you: <b>${atI == null ? 'to come' : signMoney(atI)}</b></span>
      ${nextAt && html`<span><i style=${`background:${nextAt.col}`}></i>${nextAt.name} ${R.money0(nextAt.amt)}: <b>${R.money0(nextAt.amt - atI)} to go</b></span>`}
      ${lastI >= 0 && html`<span class="muted">· ends near ${signMoney(endAt)} at this pace</span>`}</div>
    <svg width=${W} height=${H} style=${`height:${H}px`} onPointerMove=${move} onPointerDown=${move} onPointerLeave=${() => setHv(null)} role="img" aria-label="Profit so far this month against your goals">
      ${ticks.map((t) => html`<line x1=${L} x2=${W - Rt} y1=${y(t)} y2=${y(t)} class="grid" /><text x=${L - 6} y=${y(t) + 4} class="ax" text-anchor="end">${signMoney(t)}</text>`)}
      ${[0, 6, 13, 20, 27, dim - 1].filter((k, j, a) => k < dim && a.indexOf(k) === j && (k !== 27 || W >= 700 || dim - 1 - k > 3)).map((k) => html`<text x=${x(k)} y=${H - 6} class="ax" text-anchor=${k === dim - 1 ? 'end' : k === 0 ? 'start' : 'middle'}>${mdLabel(days[k].d)}</text>`)}
      ${(bands || []).map((b) => { const w = (W - L - Rt) / Math.max(1, dim - 1), x0 = Math.max(L, x(b.i0) - w / 2), x1 = Math.min(W - Rt, x(b.i1) + w / 2);
        return html`<rect x=${x0} y=${T} width=${x1 - x0} height=${H - T - B} fill="var(--mid)" fill-opacity=".08" /><line x1=${x0} x2=${x0} y1=${T} y2=${H - B} stroke="var(--mid)" stroke-opacity=".5" stroke-dasharray="3 3" />
          <text x=${x0 + 6} y=${H - B - 8} class="ax" style="fill:var(--mid);font-weight:800;letter-spacing:.04em">${(b.s.name || 'SALE').toUpperCase()} · ${mdLabel(days[b.i0].d)}–${mdLabel(days[b.i1].d).replace(/^\w+ /, '')}</text>`; })}
      ${area && html`<polygon points=${area} fill="var(--pass)" fill-opacity=".14" />`}
      ${goals.map((g) => { const done = g.i != null, cur = g === target && !done, op = done ? 0.45 : cur ? 1 : 0.6;
        return html`<line x1=${L} x2=${W - Rt} y1=${y(g.amt)} y2=${y(g.amt)} stroke=${g.col} stroke-opacity=${op} stroke-width="2" stroke-dasharray=${done ? '4 4' : cur ? '9 4' : '2 5'} />
          <text x=${L + 6} y=${y(g.amt) - 6} class="ax" style=${`fill:${g.col};opacity:${done ? 0.75 : cur ? 1 : 0.7};font-weight:700`}>${g.name} · ${R.money0(g.amt)}${done ? ' ✓' : ''}</text>`; })}
      <defs><clipPath id=${clipId}><rect x=${L} y=${T} width=${Math.max(0, W - L - Rt)} height=${H - T - B} /></clipPath></defs>
      ${proj && html`<polyline points=${proj} clip-path=${`url(#${clipId})`} fill="none" stroke="var(--pass)" stroke-opacity=".85" stroke-width="3" stroke-linecap="round" stroke-dasharray="1 7" vector-effect="non-scaling-stroke" />`}
      ${endAt != null && html`<text x=${W - Rt - 2} y=${y(endAt) - 8} class="ax" text-anchor="end" style="fill:var(--pass);font-weight:700">ends ~${signMoney(endAt)}</text>`}
      <polyline points=${act} fill="none" stroke="var(--pass)" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke" />
      ${lastI >= 0 && html`<circle cx=${x(lastI)} cy=${y(cum[lastI])} r="5" fill="var(--pass)" />`}
      ${W >= 600 && goals.filter((g) => g.i != null && g.i <= lastI).map((g) => html`<g transform=${`translate(${x(g.i)},${y(cum[g.i])})`}><circle r="8" fill="var(--panel)" stroke="#fff" stroke-width="2" /><text y="4" text-anchor="middle" style="fill:#fff;font:900 9px var(--body)">✓</text></g>`)}
      <line x1=${x(i)} x2=${x(i)} y1=${T} y2=${H - B} class="cross" />
    </svg>
    <div class="legend"><span><i style="background:var(--pass)"></i>You, adding up</span>${goals.map((g) => html`<span class=${g.i != null ? 'faded' : ''}><i style=${`background:none;height:0;border-top:2px ${g.i != null ? 'dashed' : g === target ? 'dashed' : 'dotted'} ${g.col}`}></i>${g.name} ${R.money0(g.amt)}${g.i != null ? ' ✓' : ''}</span>`)}<span><i style="background:none;height:0;border-top:3px dotted var(--pass)"></i>Where this pace ends${endAt != null ? ' · ' + signMoney(endAt) : ''}</span></div>
  </div>`;
}

// Live ads in the Stats range with their signal; sort and filter them however you want.
const POS_SORT = [['spend', 'Highest spend'], ['spendAsc', 'Lowest spend'], ['best', 'Best ROAS'], ['worst', 'Worst ROAS'], ['buys', 'Most buys'], ['cpa', 'Lowest CPA'], ['new', 'Newest'], ['old', 'Oldest'], ['signal', 'Needs a decision first']];
function Positions({ rows, data, setModal }) {
  const [sort, setSort0] = useState(() => lsGet('adlab-pos-sort', 'spend')); const [only, setOnly0] = useState(() => lsGet('adlab-pos-only', 'live')); const [all, setAll] = useState(false);
  const setSort = (v) => { setSort0(v); lsSet('adlab-pos-sort', v); }, setOnly = (v) => { setOnly0(v); lsSet('adlab-pos-only', v); };
  const SIGO = { dec: 0, sell: 1, buy: 2, wait: 3, hold: 4 };
  const roas = (r) => (r.t.spend ? (r.t.purchases ? r.t.roas : 0) : null), when = (a) => a.launched_on || String(a.created_at || '').slice(0, 10);
  let list = rows.filter((r) => r.ad && (only === 'all' ? r.t.spend > 0 : only === 'live' ? ['main', 'testing'].includes(r.ad.stage) : r.ad.stage === only)).map((r) => ({ ...r, sg: adSignal(r.ad, data) }));
  const cmp = { spend: (a, b) => b.t.spend - a.t.spend, spendAsc: (a, b) => a.t.spend - b.t.spend, best: (a, b) => (roas(b) ?? -1) - (roas(a) ?? -1), worst: (a, b) => (roas(a) ?? 1e9) - (roas(b) ?? 1e9),
    buys: (a, b) => b.t.purchases - a.t.purchases, cpa: (a, b) => (a.t.purchases ? a.t.spend / a.t.purchases : 1e9) - (b.t.purchases ? b.t.spend / b.t.purchases : 1e9),
    new: (a, b) => when(b.ad).localeCompare(when(a.ad)), old: (a, b) => when(a.ad).localeCompare(when(b.ad)), signal: (a, b) => (SIGO[(a.sg || {}).k] ?? 9) - (SIGO[(b.sg || {}).k] ?? 9) || b.t.spend - a.t.spend }[sort] || ((a, b) => b.t.spend - a.t.spend);
  list.sort(cmp);
  // Show as many rows as fit the card's height (it matches the cards beside it), then "Show all" for the rest.
  const boxRef = useRef(null), [fit, setFit] = useState(8);
  useEffect(() => { const el = boxRef.current; if (!el || all || typeof ResizeObserver === 'undefined') return;
    const calc = () => { const h = el.clientHeight, kids = [...el.children]; let n = 0; for (const k of kids) { if (k.offsetTop - el.offsetTop + k.offsetHeight <= h + 1) n++; else break; } setFit(Math.max(3, n)); };
    const ro = new ResizeObserver(calc); ro.observe(el); calc(); return () => ro.disconnect(); }, [all, list.length, sort, only]);
  const shown = all ? list : list.slice(0, Math.max(fit, 3));
  return html`<section class="panel posp"><div class="row" style="gap:8px;flex-wrap:wrap"><h2 style="margin:0">Positions · signals</h2><span class="spacer"></span>
      <select class="inp" style="width:auto;min-height:34px" aria-label="Which ads" value=${only} onChange=${(e) => setOnly(e.target.value)}><option value="live">Live (Main + Testing)</option><option value="main">Main</option><option value="testing">Testing</option><option value="all">Every ad that spent</option></select>
      <select class="inp" style="width:auto;min-height:34px" aria-label="Sort by" value=${sort} onChange=${(e) => setSort(e.target.value)}>${POS_SORT.map(([k, l]) => html`<option value=${k}>${l}</option>`)}</select></div>
    <div class=${'poslist' + (all ? '' : ' fit')} ref=${boxRef}>${(all ? list : list).map((r, ix) => html`<button class="skrow" style=${!all && ix >= fit ? 'visibility:hidden' : ''} onClick=${() => setModal({ type: AdDetail, props: { adId: r.ad.id } })}><${Media} path=${r.ad.media_path} type=${r.ad.media_type} poster=${r.ad.tags && r.ad.tags.poster} cls="round" /><span class="grow"><b class="ell">${r.ad.base_name}</b><span class="sigrow"><${SigChip} s=${r.sg} />${sort === 'new' || sort === 'old' ? html`<span class="tiny muted">live ${mdLabel(when(r.ad))}</span>` : ''}</span></span><span class="small muted">${R.money0(r.t.spend)}${sort === 'buys' || sort === 'cpa' ? ` · ${Math.round(r.t.purchases)} buys` : ''}</span>${roasPill(r.t.spend ? r.t.roas : null)}</button>`)}</div>
    ${!list.length && html`<div class="empty">No ads like that in this range.</div>`}
    ${(all || fit < list.length) && list.length > 3 && html`<button class="link small" style="align-self:flex-start" onClick=${() => setAll(!all)}>${all ? 'Show less' : `Show all ${list.length}`}</button>`}</section>`;
}

// Main vs Testing: how the ad budget splits between the campaigns that run proven ads and the test campaigns, and how each
// does on Meta's own numbers. Campaigns with "test" in the name are Testing; Black Friday and other sale ads are their own column.
function MainVsTesting({ data, start, end, econ }) {
  const [fun, setFun] = useState(() => { try { return localStorage.getItem('adlab-funnel') === '1'; } catch (e) { return false; } });
  const flip = () => { setFun(!fun); try { localStorage.setItem('adlab-funnel', fun ? '0' : '1'); } catch (e) {} };
  const last = lastMetaDay(data); if (!last) return null;
  const b = end > last ? last : end; if (b < start) return null;
  const grp = { main: [], test: [], sale: [] };
  for (const r of data.meta_days) { if (r.day < start || r.day > b) continue; const ad = adForName(data, r.ad_name); (ad && ad.stage === 'seasonal' ? grp.sale : /test/i.test(r.campaign || '') ? grp.test : grp.main).push(r); }
  const S = { main: sumRows(grp.main), test: sumRows(grp.test), sale: sumRows(grp.sale) }, tot = S.main.spend + S.test.spend + S.sale.spend;
  if (!tot) return null;
  const cols = [['main', 'Main'], ['test', 'Testing'], ...(S.sale.spend ? [['sale', 'Sale']] : [])], be = R.storeBE(econ).roas;
  const line = (l, f) => html`<tr><td>${l}</td>${cols.map(([k]) => html`<td class="mono">${f(S[k], k)}</td>`)}</tr>`;
  const ts = S.test.spend / tot;
  return html`<section class="panel mvt"><div class="row"><h2 style="margin:0">Main vs Testing</h2><span class="spacer"></span><span class="tiny muted">${mdLabel(start)}–${mdLabel(b)} · Meta</span></div>
    <div class="tscroll"><table class="t"><thead><tr><th></th>${cols.map(([, l]) => html`<th>${l}</th>`)}</tr></thead><tbody>
      ${line('Ad spend', (o) => R.money0(o.spend))}
      ${line('Share of spend', (o) => Math.round(o.spend / tot * 100) + '%')}
      ${line('Meta sales', (o) => R.money0(o.revenue))}
      ${line('Purchases', (o) => Math.round(o.purchases))}
      ${line('ROAS', (o) => (o.spend ? html`<span class=${be ? (o.roas >= be ? 'pos' : 'neg') : ''}>${R.xroas(o.roas)}</span>` : '—'))}
      ${line('Cost per purchase', (o) => (o.purchases ? R.money(o.cpa) : '—'))}
    </tbody></table></div>
    <div class="mvbar">${cols.map(([k, l]) => html`<i class=${'mv-' + k} style=${`width:${(S[k].spend / tot * 100).toFixed(1)}%`} title=${l}></i>`)}</div>
    <div class="row small"><span><b style="color:#4A8CFF">Main ${Math.round(S.main.spend / tot * 100)}%</b></span><span class="spacer"></span><span><b class="mvt-t">Testing ${Math.round(ts * 100)}%</b></span>${S.sale.spend ? html`<span style="margin-left:16px"><b style="color:#FF4D8D">Sale ${Math.round(S.sale.spend / tot * 100)}%</b></span>` : ''}</div>
    <div class="tiny muted">Testing guideline: about 20% of ad spend.${S.sale.spend ? ' Sale = Black Friday and other sale ads.' : ''} Meta-reported sales and ROAS (green above the store break-even ${be ? R.xroas(be) : ''}). Campaigns with "test" in the name count as Testing. Meta's numbers show how each part performs, not how much extra profit testing adds.</div>
    <button class="link small" style="align-self:flex-start" onClick=${flip}>${fun ? 'Hide' : 'Show'} from ad to order (where people drop off)</button>
    ${fun && html`<${AdFunnel} data=${data} start=${start} end=${end} inner=${true} />`}
  </section>`;
}
// Where people drop off between seeing an ad and buying, for the same dates, against the same number of days before.
// All from your Ads Manager files (sale ads included: it's every ad you ran).
function AdFunnel({ data, start, end, inner }) {
  const last = lastMetaDay(data); if (!last) return null;
  const b = end > last ? last : end; if (b < start) return null;
  const n = R.daysBetween(start, b) + 1, pb = R.addDays(start, -1), pa = R.addDays(pb, -(n - 1));
  const c = sumRows(data.meta_days.filter((r) => r.day >= start && r.day <= b)), q = sumRows(data.meta_days.filter((r) => r.day >= pa && r.day <= pb));
  if (!c.impressions) return null;
  const steps = [['Saw an ad', 'impressions'], ['Clicked', 'link_clicks'], ['Added to cart', 'adds_to_cart'], ['Started checkout', 'checkouts'], ['Bought', 'purchases']];
  const rate = (o, i) => (i && o[steps[i - 1][1]] ? o[steps[i][1]] / o[steps[i - 1][1]] : null);
  const fmt = (v) => (v == null ? '—' : v < 0.1 ? (v * 100).toFixed(2) + '%' : (v * 100).toFixed(1) + '%');
  const mx = Math.log10(Math.max(10, c.impressions));
  // Biggest drop relative to the period before: the step worth looking at.
  let worst = null; steps.forEach((st, i) => { if (!i) return; const a = rate(c, i), z = rate(q, i); if (a != null && z) { const d = a / z - 1; if (!worst || d < worst.d) worst = { i, d }; } });
  return html`<div class=${inner ? 'fnin' : 'panel'}>${!inner && html`<div class="row"><h2 style="margin:0">From ad to order</h2><span class="spacer"></span><span class="tiny muted">${mdLabel(start)}–${mdLabel(b)} · Meta</span></div>`}
    ${steps.map(([l, k], i) => { const v = c[k] || 0, r = rate(c, i), rq = rate(q, i), w = v ? Math.max(2, Math.log10(Math.max(1, v)) / mx * 100) : 0;
      return html`<div class="fnl"><div class="row small"><span>${l}</span><span class="spacer"></span><b class="mono">${Math.round(v).toLocaleString()}</b>${i ? html`<span class="fnr mono">${fmt(r)}${rq != null && r != null ? html` <span class=${'tiny ' + (r >= rq ? 'pos' : 'neg')}>${r >= rq ? '▲' : '▼'}</span>` : ''}</span>` : html`<span class="fnr tiny muted">step rate</span>`}</div><div class="fnbar"><i style=${`width:${w.toFixed(0)}%`}></i></div></div>`; })}
    <div class="tiny muted">${c.link_clicks ? `Cost per click ${R.money(c.spend / c.link_clicks)}` : ''}${c.purchases ? ` · cost per purchase ${R.money(c.spend / c.purchases)}` : ''}${c.impressions ? ` · CPM ${R.money(c.spend / c.impressions * 1000)}` : ''}${q.impressions ? ` · arrows vs the ${n} days before` : ''}</div>
    ${worst && worst.d < -0.1 && html`<div class="tiny warnt">Biggest drop vs before: ${steps[worst.i - 1][0].toLowerCase()} → ${steps[worst.i][0].toLowerCase()} (${Math.round(-worst.d * 100)}% lower). ${worst.i === 1 ? 'Usually the ad itself: hook or picture.' : worst.i === 2 ? 'Usually the product page or price.' : 'Usually the cart or checkout (shipping cost, payment).'}</div>`}
  </div>`;
}
// =================== Stocks look: Market data (Stats) ===================
function StockStatsTop({ cur, prev, n, start, end, data, econ }) {
  const sb = R.storeBE(econ), sto = R.storeEcon();
  const shop = data.shop_days.filter((d) => d.day >= start && d.day <= end);
  const ord = shop.reduce((s2, d) => s2 + (+d.orders || 0), 0), rev = cur.revenue || 0;
  const prod = sb.missing ? null : rev * sb.pct / 100, ship = ord * (R.num(sto.ship) || 0), fees = rev * (R.num(sto.feePct) || 0) / 100 + ord * ((R.num(sto.feeFixed) || 0) + (R.num(sto.pack) || 0) + (R.num(sto.other) || 0));
  const apps = (R.num(sto.fixedMonthly) || 0) * new Set(shop.map((d) => d.day)).size / 30.4;
  const lines = [['Product cost', prod, '#8A6FD1'], ['Shipping labels', ship, '#4A8CFF'], ['Ad spend', cur.spend, 'var(--fail)'], ['Fees + packaging', fees, 'var(--muted)'], ['Apps', apps, '#555'], ['Profit', cur.profit, 'var(--pass)']].filter((x) => x[1] != null);
  const days = new Set(shop.map((d) => d.day)).size;
  return html`<section class="panel mwcard"><div class="row"><h2 style="margin:0">Where the money went</h2><span class="spacer"></span><span class="tiny muted">${mdLabel(start)}–${mdLabel(end)}</span></div>
    ${!rev ? html`<div class="empty">No Shopify sales in this range.</div>` : html`
    <div class="row small"><span>Sales (no tax) <b>${R.money0(rev)}</b> · ${ord} orders${days ? ` · ${days} days` : ''}</span><span class="spacer"></span><span class="tiny muted">% of sales</span></div>
    ${lines.map(([a, v, c]) => html`<div class="skmw"><div class="row small"><span>${a}</span><span class="spacer"></span><b>${signMoney(v)}</b><span class="mwpct mono">${(v / rev * 100).toFixed(1)}%</span></div><div class="skbar"><i style=${`width:${Math.max(0, Math.min(100, v / rev * 100)).toFixed(0)}%;background:${c}`}></i></div></div>`)}
    <div class="tiny muted">Each line as a share of sales: what's left after everything is profit. Product cost uses your store's cost ratio, shipping your per-order label cost, fees your card fee and packaging, ad spend your Meta files${cur.metaTo && cur.metaTo < end ? ` (through ${mdLabel(cur.metaTo)})` : ''}. An estimate: Goals has the exact numbers you enter.</div>`}</section>`;
}
function MonthByMonth({ data, reload, say }) {
  const periods = goalPeriods(data), rows = costRows(periods, R.storeEcon()).filter((r) => r.month);
  if (!rows.length) return html`<section class="panel"><div class="empty">Add your Shopify numbers on Goals (Add numbers) to see each month here.</div></section>`;
  const last12 = rows.slice(-12), mx = Math.max(1, ...last12.map((r) => r.rev)), mxp = Math.max(1, ...last12.map((r) => Math.abs(r.profit || 0)));
  const yr = (r) => (last12.some((z) => z.key.slice(5) === r.key.slice(5) && z.key !== r.key) ? ` ’${r.key.slice(2, 4)}` : '');
  return html`<section class="panel"><div class="row"><h2>Sales and profit by month</h2><span class="spacer"></span><span class="small muted"><b style="color:#4A8CFF">■</b> sales · <b class="pos">■</b> profit</span></div>
      <div class="skmbars" ref=${(el) => { if (el && !el.dataset.sc) { el.dataset.sc = '1'; requestAnimationFrame(() => { el.scrollLeft = el.scrollWidth; }); } }}>${last12.map((r) => html`<div title=${`${r.label}: sales ${R.money0(r.rev)}, profit ${r.profit == null ? '—' : signMoney(r.profit)}`}><span class="tiny">${'$' + (r.rev / 1000).toFixed(1) + 'k'}</span>
        <span class="skmb2"><i style=${`height:${Math.round(r.rev / mx * 120)}px;background:#4A8CFF`}></i><i class=${r.profit != null && r.profit < 0 ? 'neg' : ''} style=${`height:${Math.round(Math.abs(r.profit || 0) / mxp * 60)}px`}></i></span>
        <span class=${'tiny ' + (r.profit == null ? 'muted' : r.profit >= 0 ? 'pos' : 'neg')}>${r.profit == null ? '—' : signMoney(r.profit)}</span><span class="tiny muted">${r.label.slice(0, 3)}${yr(r)}</span></div>`)}</div></section>
    <${CostTrend} periods=${periods} reload=${reload} say=${say} products=${data.products} />`;
}

// =================== Stocks look: Closed positions (Archive) ===================
function StockArchiveTop({ data, product, setFolder, folder }) {
  const ads = data.ads.filter((a) => a.product_id === product.id);
  const n = (k) => ads.filter((a) => a.stage === k).length;
  const failed = ads.filter((a) => a.stage === 'failed'), judged = n('exhausted') + n('mid') + n('failed') + n('bench') + n('main');
  const lost = failed.reduce((s, a) => { const q = quickStats(a, data); return s + (q ? q.spend : 0); }, 0);
  const why = {}; for (const a of failed) { const t = lastStage1(a, data); const r = (t && t.result_reason) || ''; const k = /early|stop/i.test(r) ? 'Stopped early' : /0 buys|no buys|zero/i.test(r) ? 'No buys' : /click/i.test(r) ? 'Clicks, no buys' : /fail line|under|below/i.test(r) || a.result === 'fail' ? 'Under the fail line after the test' : 'Other / older result'; why[k] = (why[k] || 0) + 1; }
  const whyL = Object.entries(why).sort((a, b) => b[1] - a[1]), mxw = Math.max(1, ...whyL.map((x) => x[1]));
  const relist = [...ads.filter((a) => a.stage === 'exhausted' && (a.tags || {}).offOn && R.daysBetween(a.tags.offOn, R.today()) >= 45).map((a) => ({ a, d: `Worked, then wore out · off ${R.daysBetween(a.tags.offOn, R.today())} days` })), ...ads.filter((a) => a.stage === 'mid').map((a) => ({ a, d: 'Mid-tier · close to passing, try a change' }))].slice(0, 4);
  return html`<div class="skstrip4">${[['Done testing', n('exhausted') + n('mid') + n('failed') + n('seasonal') + n('retired')], ['Pass rate', judged ? Math.round((n('exhausted') + n('bench') + n('main')) / judged * 100) + '%' : '—'], ['Spent on failed ads', R.money0(lost)], ['Waiting to retest', n('retest')]].map(([a, b]) => html`<section class="panel"><span class="small muted">${a}</span><b class="skv">${b}</b></section>`)}</div>
    <div class="grid2"><section class="panel"><h2>Why ads failed</h2>${whyL.length ? whyL.map(([k, v]) => html`<div class="row small" style="gap:10px"><span style="width:230px">${k}</span><div class="skbar grow"><i style=${`width:${v / mxw * 100}%;background:var(--fail)`}></i></div><b>${v}</b></div>`) : html`<div class="empty">No failed ads yet.</div>`}</section>
      <section class="panel"><h2>Worth trying again</h2>${relist.length ? relist.map(({ a, d }) => html`<div class="li small"><${Media} path=${a.media_path} type=${a.media_type} poster=${a.tags && a.tags.poster} cls="round" /><span class="grow"><b>${a.base_name}</b><br/><span class="muted">${d}</span></span></div>`) : html`<div class="empty">Nothing rested long enough yet.</div>`}</section></div>`;
}

// =================== Stocks look: Journal score ===================
function StockScore({ data }) {
  const done = data.tests.filter((t) => t.stage === 1 && t.status !== 'active' && guessCounts(t) && actualOf(t.result) && !isDupTest(t));
  const open = data.tests.filter((t) => t.stage === 1 && t.status === 'active' && (t.conditions || {}).guess).length;
  if (!done.length) return html`<section class="panel skscore"><h2>Your calls</h2><div class="small muted">When you launch a test, guess Pass, Mid or Fail. Once results are in, this shows how often your gut is right.${open ? ` ${open} waiting.` : ''}</div></section>`;
  const right = done.filter((t) => t.conditions.guess === actualOf(t.result)), pct = right.length / done.length;
  const by = GUESSES.map(([k, l]) => { const g = done.filter((t) => t.conditions.guess === k); return { l, n: g.length, ok: g.filter((t) => actualOf(t.result) === k).length }; }).filter((x) => x.n);
  const recent = done.slice().sort((a, b) => String(b.start_date).localeCompare(String(a.start_date))).slice(0, 10);
  const miss = recent.find((t) => t.conditions.guess !== actualOf(t.result)), mad = miss && data.ads.find((a) => a.id === miss.ad_id);
  const C = 2 * Math.PI * 46;
  return html`<section class="panel skscore"><h2>Your calls · prediction score</h2><div class="tiny muted">Guess Pass, Mid or Fail when you launch a test.</div>
    <div class="row" style="gap:14px"><svg width="110" height="110" viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="46" fill="none" stroke="var(--panel2)" stroke-width="12" /><circle cx="60" cy="60" r="46" fill="none" stroke="var(--pass)" stroke-width="12" stroke-linecap="round" stroke-dasharray=${`${(C * pct).toFixed(0)} ${C.toFixed(0)}`} transform="rotate(-90 60 60)" /><text x="60" y="67" text-anchor="middle" font-size="24" font-weight="800" fill="var(--ink)">${Math.round(pct * 100)}%</text></svg>
      <div class="small">Right <b>${right.length} of ${done.length}</b><div class="tiny muted">a coin flip is 50%</div>${open > 0 && html`<div class="tiny muted">${open} waiting for results</div>`}</div></div>
    ${by.map((x) => html`<div class="row small" style="gap:8px"><span style="width:80px">${x.l} calls</span><div class="skbar grow"><i style=${`width:${x.ok / x.n * 100}%`}></i></div><b>${x.ok} of ${x.n}</b></div>`)}
    <div class="tiny muted">Last ${recent.length} guesses · green right, red wrong</div><div class="row" style="gap:6px">${recent.map((t) => html`<span class=${'skdotb ' + (t.conditions.guess === actualOf(t.result) ? 'g' : 'r')} title=${(data.ads.find((a) => a.id === t.ad_id) || {}).base_name}></span>`)}</div>
    ${mad && html`<div class="sksurp"><${Media} path=${mad.media_path} type=${mad.media_type} poster=${mad.tags && mad.tags.poster} cls="sm" /><span><span class="tiny muted">Biggest surprise lately</span><br/><b>${mad.base_name}</b><br/><span class="tiny muted">you guessed ${miss.conditions.guess} · it was ${actualOf(miss.result)}</span></span></div>`}</section>`;
}

// Journal history: grouped by month, a filter per kind, full dates with the year when it isn't this year.
function StockHistory({ items, data, reload, say }) {
  const [f, setF] = useState('all'); const [more, setMore] = useState(false);
  const kinds = [['all', 'Everything'], ['Change', 'Changes'], ['Decision', 'Decisions'], ['Learning', 'Learnings'], ['Rule change', 'Rule changes'], ['Hypothesis', 'Ideas to test']].filter(([k]) => k === 'all' || items.some((it) => it.tag === k));
  const list = items.filter((it) => f === 'all' || it.tag === f), shown = more ? list : list.slice(0, 25);
  const groups = []; for (const it of shown) { const ym = String(it.day || '').slice(0, 7); const g = groups[groups.length - 1]; if (g && g.ym === ym) g.items.push(it); else groups.push({ ym, items: [it] }); }
  return html`<section class="panel"><div class="row" style="flex-wrap:wrap;gap:8px"><h2>History</h2><span class="spacer"></span><div class="skseg">${kinds.map(([k, l]) => html`<button class=${f === k ? 'on' : ''} onClick=${() => setF(k)}>${l} <span class="muted">${k === 'all' ? items.length : items.filter((it) => it.tag === k).length}</span></button>`)}</div></div>
    <div class="tiny muted">Changes = things you changed (site, offer, Meta setup). Decisions = moves you logged on an ad. Learnings = what you found out.</div>
    ${groups.length ? groups.map((g) => html`<div class="skhm">${g.ym ? `${MON_LONG[+g.ym.slice(5) - 1]} ${g.ym.slice(0, 4)}` : 'No date'}</div>${g.items.map((it) => html`<${HistoryRow} key=${(it.t || 'd') + (it.id || it.day + it.text)} it=${it} data=${data} reload=${reload} say=${say} />`)}`) : html`<div class="empty">Nothing yet</div>`}
    ${list.length > 25 && html`<button class="link small" style="align-self:flex-start" onClick=${() => setMore(!more)}>${more ? 'Show less' : `Show all ${list.length}`}</button>`}</section>`;
}

// =================== Stocks look: More ===================
function SignalGlossary() {
  const names = [['Portfolio value', 'total profit over the days with numbers'], ['Buy more', 'raise the Main campaign budget (Main only)'], ['Holdings', 'Main ads'], ['IPO', 'an ad in its test'], ['Reserve', 'Bench (passed, waiting)'], ['Watchlist', 'Up next'],
    ['Closed positions', 'History / Archive'], ['Outperform', 'strong ad · make more like it'], ['Sell', 'turn it off'], ['Price target', 'your monthly profit goal'], ['Market data', 'Stats'], ['Journal', 'Learnings'], ['Earnings calendar', 'this week’s dates'], ['Filings', 'the ad’s history']];
  return html`<div class="grid2"><section class="panel"><h2>What the signals mean</h2><div class="small muted">One signal per ad. Buttons only show when there's a real decision. Suggestions from your numbers; nothing changes in Meta.</div>
    ${Object.entries(SIG).map(([k, [l, d]]) => html`<div class="li"><span class=${'sig sig-' + k} style="min-width:104px;justify-content:center">${l}</span><span class="small grow">${d}</span></div>`)}
    <div class="small"><b class="pos">Buy more</b> only shows for the whole Main campaign: "Buy more? (raise the Main budget)" on Portfolio, when all checks pass.</div></section>
    <section class="panel"><h2>Stock word = real word</h2>${names.map(([a, b]) => html`<div class="li small"><b style="width:140px">${a}</b><span class="muted grow">${b}</span></div>`)}</section></div>`;
}

// ---------- overview helpers ----------
const mdLabel = (d) => { const x = R.parseDay(d); return `${MON[x.getMonth()]} ${x.getDate()}`; };
const signMoney = (v) => (v == null || !isFinite(v) ? '—' : (v < 0 ? '-' : '') + '$' + Math.round(Math.abs(v)).toLocaleString());
function useNarrow(px = 900) {
  const q = () => typeof matchMedia === 'function' && matchMedia(`(max-width:${px}px)`).matches;
  const [n, setN] = useState(q);
  useEffect(() => { if (typeof matchMedia !== 'function') return; const m = matchMedia(`(max-width:${px}px)`); const h = () => setN(m.matches); m.addEventListener ? m.addEventListener('change', h) : m.addListener(h); return () => (m.removeEventListener ? m.removeEventListener('change', h) : m.removeListener(h)); }, []);
  return n;
}
function ProfitBars({ days, vals }) {
  const [box, W] = useWidth(); const H = 160, B = 20, T = 18;
  const nums = vals.filter((v) => v != null);
  const lo = Math.min(0, ...nums), hi = Math.max(1, ...nums);
  const y = (v) => T + (H - T - B) * (hi - v) / ((hi - lo) || 1);
  const bw = W / days.length;
  return html`<div class="chart pbars" ref=${box}>${!nums.length ? html`<div class="empty">No profit numbers for these days yet. They need Shopify sales and an Ads Manager file.</div>` : html`<svg width=${W} height=${H} style=${`height:${H}px`} role="img" aria-label="Profit by day">
    <line x1="0" x2=${W} y1=${y(0)} y2=${y(0)} class="grid" />
    ${days.map((d, i) => { const v = vals[i], x0 = i * bw + bw * 0.2, w = bw * 0.6, cx = x0 + w / 2, lbl = html`<text x=${cx} y=${H - 5} class="ax" text-anchor="middle">${mdLabel(d)}</text>`;
      if (v == null) return html`<g>${lbl}<text x=${cx} y=${y(0) - 5} class="ax" text-anchor="middle">—</text></g>`;
      const top = v >= 0 ? y(v) : y(0), h = Math.max(2, Math.abs(y(v) - y(0)));
      return html`<g><title>${mdLabel(d)}: ${signMoney(v)}</title><rect x=${x0} y=${top} width=${w} height=${h} rx="3" fill=${v >= 0 ? 'var(--pass)' : 'var(--fail)'} opacity=${i === days.length - 1 ? 1 : 0.55} /><text x=${cx} y=${v >= 0 ? top - 5 : y(0) - 5} class="ax val" text-anchor="middle">${signMoney(v)}</text>${lbl}</g>`; })}
  </svg>`}</div>`;
}
// What happens on each of the next 7 days: today's to-dos, test last days, Main trials, fatigue forecasts, sale days and your logged events.
function weekEvents(data, products, todo, running) {
  const td = R.today(), days = Array.from({ length: 7 }, (_, i) => R.addDays(td, i)), last = days[6];
  const byDay = new Map(days.map((d) => [d, []])), lanes = [];
  const add = (d, e) => { if (byDay.has(d)) byDay.get(d).push(e); };
  const TONE = { red: 'red', amber: 'amber', blue: 'blue' };
  todo.forEach((it) => add(td, { text: it.title, tone: TONE[it.tone] || 'blue', solid: it.tone === 'red', go: it.go, detail: it.sub }));
  for (const t of running) {
    const ad = data.ads.find((a) => a.id === t.ad_id), p = products.find((x) => x.id === t.product_id); if (!ad || !p) continue;
    const rules = R.rulesOf(p);
    if (t.stage === 2) { const end = R.addDays(t.start_date, rules.stage2Min); add(end > td ? end : td, { text: `${ad.base_name} · judge in Main`, tone: 'blue', detail: `${rules.stage2Min} days in Main` }); lanes.push({ ad, from: td, to: end > td ? end : td, color: 'var(--accent)', label: 'trial', endText: 'judge in Main' }); continue; }
    const n = t.planned_days || rules.plannedDays || 7, d = R.testDay(t), end = R.addDays(td, Math.max(0, n - Math.max(d, 1)));
    const st = R.testStatus(t, data.checkpoints.filter((c) => c.test_id === t.id), rules, R.econOf(p).aov, liveFor(t, ad, data)), m = st.m;
    const col = !m || !m.spend ? 'var(--accent)' : !m.purchases || (m.roas != null && m.roas < rules.failRoas) ? 'var(--fail)' : m.roas != null && m.roas >= (rules.passRoas || 3) ? 'var(--pass)' : 'var(--mid)';
    if (end > td) add(end, { text: `${ad.base_name} · day ${n}, last day`, tone: col === 'var(--pass)' ? 'green' : col === 'var(--fail)' ? 'red' : col === 'var(--mid)' ? 'amber' : 'blue', detail: 'Record the result the morning after' });
    lanes.push({ ad, from: td, to: end, color: col, label: m && m.spend ? R.xroas(m.roas) : 'test', endText: `day ${n}` });
  }
  for (const p of products) for (const ad of data.ads.filter((a) => a.product_id === p.id && a.stage === 'main')) {
    const fc = fatigueForecast(ad, data, p); if (!fc || (fc.state !== 'soon' && fc.state !== 'at')) continue;
    const a0 = fc.state === 'at' ? td : R.addDays(td, fc.lo), b0 = fc.state === 'at' ? td : R.addDays(td, fc.hi);
    if (a0 <= last) { add(a0, { text: `${ad.base_name} may dip under break-even`, tone: 'amber', detail: fc.text }); lanes.push({ ad, from: a0, to: b0 > last ? last : b0, color: 'var(--mid)', label: 'may dip', striped: true }); }
  }
  for (const c of calendarOf(data)) {
    if (c.to < td || c.from > last) continue;
    if (c.from >= td) add(c.from, { text: c.name, tone: c.big ? 'blue' : 'muted', solid: !!c.big, detail: c.detail || '' });
    else add(td, { text: `${c.name} (on now)`, tone: 'muted', detail: c.detail || '' });
  }
  return { days, byDay, lanes };
}
function WeekModal({ wk, close, setModal }) {
  const head = wk.days.map((d, i) => { const x = R.parseDay(d); return html`<div class=${'wc hd' + (i === 0 ? ' today' : '')}>${i === 0 ? 'Today' : WKD[x.getDay()]}<small>${MON[x.getMonth()]} ${x.getDate()}</small></div>`; });
  const you = wk.days.map((d, i) => html`<div class=${'wc' + (i === 0 ? ' today' : '')}>${(wk.byDay.get(d) || []).filter((e) => !wk.lanes.some((l) => e.text.startsWith(l.ad.base_name + ' ·') || e.text.startsWith(l.ad.base_name + ' may'))).map((e) => html`<button class=${'ev ' + e.tone + (e.solid ? ' solid' : '')} onClick=${e.go ? () => { close(); e.go(); } : null} title=${e.detail || ''}>${e.text}</button>`)}</div>`);
  return html`<${Modal} title="This week" sub="What happens when, so nothing sneaks up on you. Bars run to each test's last day." wide=${true} onClose=${close}>
    <div class="wkgrid">
      <div class="wc lane"></div>${head}
      <div class="wc lane"><b>You</b><small>things to do</small></div>${you}
      ${wk.lanes.map((l) => html`<div class="wc lane"><${Media} path=${l.ad.media_path} type=${l.ad.media_type} poster=${l.ad.tags && l.ad.tags.poster} cls="sm" /><span><b>${l.ad.base_name}</b></span></div>
        ${wk.days.map((d, i) => { const on = d >= l.from && d <= l.to, first = d === l.from, endD = d === l.to;
          return html`<div class=${'wc' + (i === 0 ? ' today' : '')}>${on && html`<div class=${'lanebar' + (l.striped ? ' striped' : '') + (first ? ' l' : '') + (endD ? ' r' : '')} style=${`--c:${l.color}`}>${first ? l.label : endD && l.endText ? l.endText : ''}</div>`}</div>`; })}`)}
    </div>
    ${!wk.lanes.length && html`<div class="empty">No live tests or Main forecasts this week.</div>`}
  </${Modal}>`;
}

// ---------- angles ----------
function adNumbers(ad, data) {
  const h = ad.history || {};
  let spend = +h.spend || 0, buys = +h.purchases || 0, rev = h.roas != null && h.spend ? h.roas * h.spend : 0;
  for (const t of data.tests.filter((x) => x.ad_id === ad.id)) {
    const c = data.checkpoints.filter((x) => x.test_id === t.id).sort((a, b) => b.day - a.day)[0];
    if (!c) continue;
    spend += +c.spend || 0; buys += +c.purchases || 0; rev += c.revenue != null ? +c.revenue : 0;
  }
  return { spend, buys, rev };
}
const BUCKETS = [
  ['worked', 'Worked', 'pass', (a) => a.stage === 'bench' || a.stage === 'main'],
  ['exhausted', 'Exhausted (worked, then fatigued)', 'muted', (a) => a.stage === 'exhausted'],
  ['mid', 'Mid-Tier', 'mid', (a) => a.stage === 'mid'],
  ['failed', 'Failed', 'fail', (a) => a.stage === 'failed'],
  ['seasonal', 'Seasonal', 'ins', (a) => a.stage === 'seasonal'],
  ['open', 'Up Next, Ideas or Retest', 'live', () => true],
];
function summarize(list, data, withEra1) {
  const counted = withEra1 ? list : list.filter((a) => a.setup_era !== 'era1');
  const b = {}; BUCKETS.forEach(([k]) => { b[k] = []; });
  list.forEach((a) => { const hit = BUCKETS.find(([, , , fn]) => fn(a)); b[hit[0]].push(a); });
  const cnt = {}; BUCKETS.forEach(([k, , , fn]) => { cnt[k] = counted.filter((a) => BUCKETS.find(([, , , f]) => f(a))[0] === k).length; });
  // Same numbers as the cards: your Ads Manager files when they cover more, otherwise imported history and check-ins.
  const tot = counted.reduce((s, a) => { const q = quickStats(a, data); return q ? { spend: s.spend + q.spend, buys: s.buys + (q.buys || 0), rev: s.rev + (q.roas || 0) * q.spend } : s; }, { spend: 0, buys: 0, rev: 0 });
  const judged = cnt.worked + cnt.exhausted + cnt.mid + cnt.failed;
  return { b, cnt, tot, roas: tot.spend ? tot.rev / tot.spend : null, cpa: tot.buys ? tot.spend / tot.buys : null, winRate: judged ? (cnt.worked + cnt.exhausted) / judged : null, judged, hidden: list.length - counted.length };
}

function QuickSet({ list, field, data, reload, say, product: ctxProduct }) {
  const opts = field === 'angle' ? allAngles(data, ctxProduct) : allConcepts(data, ctxProduct);
  const [custom, setCustom] = useState({});
  const setIt = async (ad, v) => { if (!v) return; await be.update('ads', ad.id, { [field]: v }); await reload(); say('Saved'); };
  return html`<section class="panel"><h2>Set the ${field} here</h2><p class="small muted" style="margin:0">Pick one per ad. It moves into that ${field} right away.</p>
    <div class="list">${list.map((ad) => html`<div class="li"><${Media} path=${ad.media_path} type=${ad.media_type} /><span class="grow small"><b>${ad.base_name}</b></span>
      ${custom[ad.id] != null ? html`<input class="inp" style="max-width:200px;min-height:34px" placeholder="New ${field}" value=${custom[ad.id]} onInput=${(e) => setCustom({ ...custom, [ad.id]: e.target.value })} onKeyDown=${(e) => e.key === 'Enter' && setIt(ad, e.target.value.trim())} onBlur=${(e) => setIt(ad, e.target.value.trim())} />`
        : html`<select class="inp" style="max-width:220px;min-height:34px" value="" onChange=${(e) => e.target.value === '__new' ? setCustom({ ...custom, [ad.id]: '' }) : setIt(ad, e.target.value)}><option value="">Choose…</option>${opts.map((o) => html`<option value=${o}>${o}</option>`)}<option value="__new">+ New ${field}…</option></select>`}</div>`)}</div></section>`;
}

// Hook = the words people see first (the on-image text or opening line). Set it on the ad, or it's read from the name:
// "IMG | Crew | Why Sada | Olive | V1" → "Why Sada".
const HOOK_SKIP = /^(img|image|vid|video|car|carousel|crew|crew neck|v-?neck|ls|long sleeve|tank|tank top|thermal|v\d+|\d{1,2}[-/]\d{1,2}|(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]* \d{1,2}|olive|navy|black|white|grey|gray|heather|mix|color mix|9x16|1x1|stories|feed)$/i;
function hookOf(ad) {
  const t = ((ad.tags || {}).hook || '').trim(); if (t) return t;
  const parts = String(ad.base_name || '').split('|').map((x) => x.trim()).filter(Boolean);
  if (parts.length > 1) { const keep = parts.filter((x) => !HOOK_SKIP.test(x)); if (keep.length) return keep[0]; }
  return String(ad.base_name || '').replace(/^(img|image|vid|video)\s*[–|-]\s*/i, '').replace(/\s*[|–-]\s*V\d+\s*$/i, '').trim() || 'No name';
}
// Offer: one of a short fixed list, so results compare. Older free-text offers are read into the list.
const OFFERS = ['Standard: $6 each, free shipping', 'Bundle deal (10% / 15% off)', 'Sale / % off', 'Black Friday / holiday', 'Free gift', 'Other'];
function offerOf(ad) {
  const o = String(ad.offer || '').trim();
  if (OFFERS.includes(o)) return o;
  if (/black friday|bfcm|cyber|holiday|christmas/i.test(o)) return OFFERS[3];
  if (/bundle|2 packs|3 packs|10%|15%/i.test(o)) return OFFERS[1];
  if (/% off|sale|discount/i.test(o)) return OFFERS[2];
  if (/gift|free \w+ with/i.test(o)) return OFFERS[4];
  return OFFERS[0];
}
function Angles(ctx) {
  const { data, product } = ctx;
  const [by, setBy] = useState('angle');
  const [sel, setSel] = useState(null);
  const [era1, setEra1] = useState(false);
  const ads = data.ads.filter((a) => a.product_id === product.id && a.stage !== 'retired');
  const keyOf = (a) => (by === 'hook' ? hookOf(a) : by === 'offer' ? offerOf(a) : ((by === 'angle' ? a.angle : a.concept) || '').trim());
  const ranked = by === 'hook' || by === 'offer';
  const groups = {};
  ads.forEach((a) => { const k = keyOf(a) || '__none'; (groups[k] = groups[k] || []).push(a); });
  const rows = Object.entries(groups).map(([k, list]) => ({ k, label: k === '__none' ? 'Not set' : k, list, s: summarize(list, data, era1) }))
    .sort((x, y) => (x.k === '__none') - (y.k === '__none') || (ranked ? ((y.s.tot.spend >= 50) - (x.s.tot.spend >= 50) || (y.s.roas || 0) - (x.s.roas || 0)) : 0) || (y.s.cnt.worked + y.s.cnt.exhausted) - (x.s.cnt.worked + x.s.cnt.exhausted) || y.s.tot.spend - x.s.tot.spend);
  const what = by;
  const TITLE = { angle: 'Angles', concept: 'Concepts', hook: 'Hooks', offer: 'Offers' };
  const EXPLAIN = { angle: 'Angle = the message ($6 per shirt, lifestyle, pack value).', concept: 'Concept = the creative itself (same footage or shot, different text).', hook: 'Hook = the words people see first. Read from the ad name, or set it on the ad. Ranked by ROAS (ads with $50+ spend first).', offer: 'Offer = the deal in the ad. Set it on the ad (Edit → More details). Ranked by ROAS.' };
  const head = html`<div class="row" style="flex-wrap:wrap"><h1 style="font-size:30px">${TITLE[by]} · ${product.name}</h1><span class="spacer"></span>
    <div class="seg wide" role="group" aria-label="Group by">${['angle', 'concept', 'hook', 'offer'].map((k) => html`<button class=${by === k ? 'on' : ''} onClick=${() => { setBy(k); setSel(null); }}>By ${k}</button>`)}</div></div>
    <div class="row small muted" style="margin-top:-6px"><span>${EXPLAIN[by]}</span><span class="spacer"></span>
      <label class="chk" style="margin:0"><input type="checkbox" checked=${era1} onChange=${(e) => setEra1(e.target.checked)} /> Count Era 1 in totals</label></div>`;
  const cur = sel && rows.find((r) => r.k === sel);
  if (cur) {
    const s = cur.s;
    return html`${head}
      <div class="row"><button class="btn sm ghost" onClick=${() => setSel(null)}>← All ${what}s</button><h2 style="font-size:22px;margin:0">${cur.label}</h2></div>
      <section class="tiles">
        <div class="tile"><div class="k">Ads</div><div class="v">${cur.list.length}</div><div class="s">${s.judged} judged${s.hidden ? ` · ${s.hidden} Era 1 not counted` : ''}</div></div>
        <div class="tile"><div class="k">Worked</div><div class="v">${s.winRate != null ? Math.round(s.winRate * 100) + '%' : '—'}</div><div class="s">${s.cnt.worked + s.cnt.exhausted} of ${s.judged} (incl. exhausted)${s.hidden && !era1 ? ', Era 1 not counted' : ''}</div></div>
        <div class="tile"><div class="k">ROAS</div><div class="v">${R.xroas(s.roas)}</div><div class="s">${R.money(s.cpa)} CPA</div></div>
        <div class="tile"><div class="k">Spend</div><div class="v">${R.money0(s.tot.spend)}</div><div class="s">${Math.round(s.tot.buys)} purchases</div></div>
      </section>
      ${cur.k === '__none' && !ranked && html`<${QuickSet} list=${cur.list} field=${by} ...${ctx} />`}
      ${BUCKETS.map(([k, label, tone]) => s.b[k].length > 0 && html`<section class="panel"><div class="row"><h2>${label}</h2><span class=${'chip t-' + tone}>${s.b[k].length}</span></div>
        <div class="shelf">${s.b[k].map((ad) => html`<${Card} key=${ad.id} ad=${ad} ...${ctx} />`)}</div></section>`)}`;
  }
  return html`${head}
    ${rows.length ? html`<div class="angles">${rows.map((r) => { const s = r.s; const total = BUCKETS.reduce((n, [k]) => n + s.b[k].length, 0);
      return html`<button class=${'angle' + (r.k === '__none' ? ' none' : '')} onClick=${() => setSel(r.k)}>
        <span class="row" style="gap:6px">${ranked && r.s.tot.spend >= 50 ? html`<span class="mono small muted">#${rows.filter((z) => z.s.tot.spend >= 50).indexOf(r) + 1}</span>` : ''}<b>${r.label}</b><span class="spacer"></span><span class="mono small muted">${r.list.length} ad${r.list.length === 1 ? '' : 's'}</span></span>
        <span class="abar">${BUCKETS.map(([k, , tone]) => s.b[k].length > 0 && html`<i class=${'b-' + tone} style=${`flex:${s.b[k].length}`} title=${k}></i>`)}</span>
        <span class="small">${s.b.worked.length + s.b.exhausted.length} worked · ${s.b.mid.length} mid · ${s.b.failed.length} failed${s.b.open.length ? ` · ${s.b.open.length} untested` : ''}${s.b.seasonal.length ? ` · ${s.b.seasonal.length} seasonal` : ''}</span>
        <span class="mono small muted">${s.tot.spend ? `${R.xroas(s.roas)} · ${R.money0(s.tot.spend)} spent` : 'No spend counted'}${s.hidden ? ` · ${s.hidden} Era 1 not counted` : ''}</span>
      </button>`; })}</div>` : html`<div class="empty">No ads yet</div>`}`;
}

// ---------- pre-launch check ----------
const CHECKS = [
  { k: 'price', q: 'Does the headline lead with $6 per shirt, not the pack total?', w: 20, size: 'small', fix: 'Lead with "$6". "Only $6 Each" won; "6 TEES. $36." did 1.01x and "6 TEES. ONE DRAWER." 0.57x.' },
  { k: 'product', q: 'Are the shirts big and clear in the first frame?', w: 20, size: 'big', fix: 'Show the shirts stacked or laid flat, filling the frame. Your image winners all do this.' },
  { k: 'hook', q: 'Is a person wearing the shirt, or the shirts themselves, on screen in the first 2 seconds?', w: 20, size: 'big', only: 'video', fix: 'Open on someone wearing it (Try-On won). Opening on packaging failed (0.97x).' },
  { k: 'bg', q: 'Light or clean background?', w: 10, size: 'small', only: 'image', fix: 'Light backgrounds won most often. Dark can work (Dark Stack), but most dark ads did not hold.' },
  { k: 'onepack', q: 'Does it push one specific pack or color mix?', w: 15, size: 'big', bad: true, fix: 'Single-pack ads pull orders down (Navy + Olive averaged about $36 vs $47). Show the range and let the bundles work.' },
  { k: 'match', q: 'Does the product in the ad match the page it links to?', w: 15, size: 'big', fix: 'V-neck creatives sent to the Crew page never passed. Link to the product the ad shows.' },
  { k: 'short', q: 'Is the text on the creative short (one headline, a few words)?', w: 10, size: 'small', fix: 'Cut it to one short line. The long testimonial caption failed (1.07x).' },
  { k: 'enh', q: 'Will Advantage+ creative enhancements be off?', w: 10, size: 'small', fix: "Turn them off so the result is about your creative, not Meta's edits." },
];
function scoreReview(ad, answers, data) {
  const fmt = ad.format === 'video' ? 'video' : 'image';
  const list = CHECKS.filter((c) => !c.only || c.only === fmt);
  let got = 0, max = 0; const fixes = [];
  for (const c of list) {
    max += c.w; const a = answers[c.k];
    const good = a === 'unsure' ? 0.5 : a == null ? 0 : (c.bad ? a === 'no' : a === 'yes') ? 1 : 0;
    got += c.w * good;
    if (a != null && good < 1) fixes.push({ size: c.size, text: c.fix });
  }
  const cs = conceptStats(data, ad.concept);
  if (false) { max += 10; fixes.push({ size: 'big', text: `This concept has ${cs.fam.length} versions${cs.counted ? ` and ${cs.won} of ${cs.counted} worked since Era 1` : ''}. Change the hook, first frame or offer, not just the text.` }); }
  else if (ad.concept) { max += 10; got += 10; }
  const done = list.every((c) => answers[c.k] != null);
  const score = max ? Math.round(got / max * 100) : 0;
  const verdict = score >= 80 ? 'Ready to launch' : score >= 60 ? 'Small changes first' : 'Big changes needed';
  return { list, score, verdict, fixes, done };
}
function ReviewForm(ctx) {
  const { data, adId, close, reload, say } = ctx;
  const ad = data.ads.find((a) => a.id === adId);
  const prev = (ad.tags && ad.tags.review) || {};
  const [ans, setAns] = useState(prev.answers || {});
  const r = scoreReview(ad, ans, data);
  const save = async (markReady) => {
    const into = markReady && ad.stage !== 'next' && ad.stage !== 'testing';
    await be.update('ads', ad.id, { ...(into ? { stage: 'next' } : {}), tags: { ...(ad.tags || {}), review: { answers: ans, score: r.score, verdict: r.verdict, day: R.today() }, ...(into ? { queue: Date.now() } : {}) } });
    await reload(); close(); say(markReady ? 'Scored and put in Up Next' : 'Check saved');
  };
  const tone = r.score >= 80 ? 'good' : r.score >= 60 ? 'warn' : 'bad';
  return html`<${Modal} title="Pre-launch check" sub=${ad.base_name} onClose=${close}>
    <p class="small muted" style="margin:0">Scored against what has won and lost in your own ads. The AI review that looks at the image itself comes later.</p>
    <div class="stack" style="gap:8px">${r.list.map((c) => html`<div class="qrow"><span class="small">${c.q}</span>
      <span class="seg sm">${['yes', 'no', 'unsure'].map((v) => html`<button class=${ans[c.k] === v ? 'on' : ''} onClick=${() => setAns({ ...ans, [c.k]: v })}>${v === 'unsure' ? 'Not sure' : v[0].toUpperCase() + v.slice(1)}</button>`)}</span></div>`)}</div>
    <div class=${'status ' + tone}><b>${r.score}/100 · ${r.done ? r.verdict : 'Answer every question'}</b>
      ${r.fixes.length > 0 && html`${['big', 'small'].map((sz) => r.fixes.filter((f) => f.size === sz).length > 0 && html`<div class="small" style="margin-top:6px"><b>${sz === 'big' ? 'Big changes' : 'Small changes'}</b><ul style="margin:4px 0 0;padding-left:18px">${r.fixes.filter((f) => f.size === sz).map((f) => html`<li>${f.text}</li>`)}</ul></div>`)}`}</div>
    <div class="row"><button class="btn primary" disabled=${!r.done} onClick=${() => save(r.score >= 80)}>${r.score >= 80 && ad.stage !== 'next' ? 'Save and put in Up Next' : 'Save'}</button><button class="btn ghost" onClick=${close}>Cancel</button></div>
  <//>`;
}

// ---------- analyst: file drop, auto check-ins, fatigue, stats ----------
const round2 = (n) => (n == null ? null : Math.round(n * 100) / 100);

// Fill day 3 / day 7 check-ins for live tests from the Ads Manager rows. Numbers you typed yourself are never overwritten.
async function autoCheckins(data) {
  const filled = [];
  for (const t of data.tests.filter((x) => x.status === 'active' && x.stage === 1 && x.start_date)) {
    const ad = data.ads.find((a) => a.id === t.ad_id); const p = data.products.find((x) => x.id === t.product_id);
    if (!ad || !p) continue;
    const rules = R.rulesOf(p); const planned = t.planned_days || rules.plannedDays;
    const rows = rowsForAd(ad, data.meta_days).filter((r) => r.day >= ((t.conditions || {}).spendFrom || t.start_date));
    if (!rows.length) continue;
    const maxDay = rows.map((r) => r.day).sort().pop();
    const want = [...new Set([...R.checkinDays(rules).map((d) => Math.min(d, planned)), planned])];
    for (const d of want) {
      const end = R.addDays(t.start_date, d - 1);
      if (maxDay < end || end >= R.today()) continue; // only once that day is fully over
      const existing = data.checkpoints.find((c) => c.test_id === t.id && c.day === d);
      if (existing && existing.source !== 'file') continue;
      const tot = sumRows(rows.filter((r) => r.day <= end));
      const from = R.addDays(end, -((rules.collapseDays || 3) - 1));
      const row = { test_id: t.id, day: d, spend: round2(tot.spend), purchases: tot.purchases, revenue: round2(tot.revenue), impressions: tot.impressions, link_clicks: tot.link_clicks,
        adds_to_cart: tot.adds_to_cart, checkouts: tot.checkouts, frequency: round2(tot.frequency), hook_plays: tot.hook_plays || null,
        last3_purchases: d >= planned ? sumRows(rows.filter((r) => r.day >= from && r.day <= end)).purchases : null, notes: 'From Ads Manager file', source: 'file' };
      if (existing) await be.update('checkpoints', existing.id, row); else await be.insert('checkpoints', row);
      filled.push(`${ad.base_name}: day ${d}`);
    }
  }
  return filled;
}

// Day by day for one ad: spend bars (bottom) and the 7-day ROAS line (top), on the same dates.
// Hover or tap a day for exact numbers. "Show each day" opens the same numbers as a table.
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WKD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const longDate = (d, yr) => { const x = R.parseDay(d); return `${WKD[x.getDay()]} ${MON[x.getMonth()]} ${x.getDate()}${yr ? ', ' + x.getFullYear() : ''}`; };
// Real width of a chart box. A callback ref, so it also works when the chart appears after the first render.
function useWidth() {
  const [el, setEl] = useState(null); const [w, setW] = useState(640);
  useEffect(() => { if (!el) return; const ro = new ResizeObserver(() => { if (el.clientWidth) setW(Math.max(260, el.clientWidth)); }); ro.observe(el); if (el.clientWidth) setW(Math.max(260, el.clientWidth)); return () => ro.disconnect(); }, [el]);
  return [setEl, w];
}
// Sale calendar: shopping holidays, your own sales and anything you logged as a change, marked on the charts.
const SALE_CAL = [
  ['2026-02-14', '2026-02-14', "Valentine's Day"], ['2026-04-05', '2026-04-05', 'Easter'], ['2026-05-10', '2026-05-10', "Mother's Day"],
  ['2026-05-25', '2026-05-25', 'Memorial Day'], ['2026-06-21', '2026-06-21', "Father's Day"], ['2026-07-04', '2026-07-04', 'July 4th'],
  ['2026-09-07', '2026-09-07', 'Labor Day'], ['2026-10-31', '2026-10-31', 'Halloween'], ['2026-11-25', '2026-12-01', 'Your Black Friday sale', true],
  ['2026-11-26', '2026-11-26', 'Thanksgiving'], ['2026-11-27', '2026-11-27', 'Black Friday', true], ['2026-11-30', '2026-11-30', 'Cyber Monday', true],
  ['2026-12-25', '2026-12-25', 'Christmas', true], ['2027-01-01', '2027-01-01', "New Year's Day"], ['2027-02-14', '2027-02-14', "Valentine's Day"],
  ['2027-03-28', '2027-03-28', 'Easter'], ['2027-05-09', '2027-05-09', "Mother's Day", true], ['2027-05-31', '2027-05-31', 'Memorial Day', true],
  ['2027-06-20', '2027-06-20', "Father's Day", true], ['2027-07-04', '2027-07-04', 'July 4th', true], ['2027-09-06', '2027-09-06', 'Labor Day', true],
].map(([from, to, name, big]) => ({ from, to, name, big: !!big }));
// A logged change can cover the whole product, only Main, only Testing, or specific ads. The scope is kept inside the note.
const PARTS = { all: 'Whole product', main: 'Main campaign', test: 'Testing campaign', ads: 'Specific ads' };
function evInfo(e) { const n = String(e.note || ''); if (n.startsWith('{')) { try { const v = JSON.parse(n); return { text: v.text || '', part: v.part || 'all', ads: v.ads || [] }; } catch (x) {} } return { text: n, part: 'all', ads: [] }; }
function evText(e, data) {
  const v = evInfo(e);
  const scope = v.part === 'ads' ? ` (${v.ads.map((id) => { const a = data.ads.find((x) => x.id === id); return a ? a.base_name : 'removed ad'; }).join(', ') || 'no ads picked'})` : v.part !== 'all' ? ` (${PARTS[v.part]})` : '';
  return `${e.kind}${scope}${v.text ? ': ' + v.text : ''}`;
}
const evNote = (text, part, ads) => (part && part !== 'all' ? JSON.stringify({ text, part, ads: part === 'ads' ? ads : undefined }) : text);
// Does this change touch that ad? (Product match is checked separately.)
const evHits = (e, ad) => { const v = evInfo(e); return v.part !== 'ads' || v.ads.includes(ad.id); };
function calendarOf(data, ad) { return [...SALE_CAL, ...(data.events || []).filter((e) => e.day && (!ad || ((!e.product_id || e.product_id === ad.product_id) && evHits(e, ad)))).map((e) => ({ from: String(e.day).slice(0, 10), to: String(e.day).slice(0, 10), name: evShort(e, data), detail: evText(e, data), mine: true }))]; }
// Short label for charts: the type and which part, no note (the full note is in Learnings → History).
function evShort(e, data) { const v = evInfo(e); return `${e.kind}${v.part === 'ads' ? ` (${v.ads.length} ad${v.ads.length === 1 ? '' : 's'})` : v.part !== 'all' ? ` (${PARTS[v.part].replace(' campaign', '')})` : ''}`; }
const marksDetail = (cal, d) => cal.filter((c) => d >= c.from && d <= c.to).map((c) => c.detail || c.name).join('\n');
const marksOn = (cal, d) => cal.filter((c) => d >= c.from && d <= c.to).map((c) => c.name);
// Testing vs Main: how the ad did in its Stage 1 test next to how it's doing in Main, side by side on one scale.
// Testing rows = its test ad set (or any campaign with "test" in the name); Main rows = everything else.
function PhaseCompare({ ad, data, product }) {
  const [charts, setCharts0] = useState(() => { try { return localStorage.getItem('adlab-tvm-charts') !== '0'; } catch (e) { return true; } });
  const setCharts = (v) => { setCharts0(v); try { localStorage.setItem('adlab-tvm-charts', v ? '1' : '0'); } catch (e) {} };
  const rows = rowsForAd(ad, data.meta_days || []);
  const t = lastStage1(ad, data), r = t && runsFor(t, ad, data);
  let key = null;
  if (t && t.start_date) { const end = R.addDays(t.start_date, (t.planned_days || 7) - 1), from = (t.conditions || {}).spendFrom || t.start_date; const sets = new Map(); rows.filter((x) => x.day >= from && x.day <= end).forEach((x) => { const k = x.campaign + '|' + x.adset; sets.set(k, (sets.get(k) || 0) + (+x.spend || 0)); }); key = [...sets.entries()].sort((a, b) => b[1] - a[1]).map((x) => x[0])[0] || null; }
  const isTest = (x) => /test/i.test(x.campaign || '') || (key && x.campaign + '|' + x.adset === key);
  const tRows = rows.filter(isTest), mRows = rows.filter((x) => !isTest(x));
  const T = sumRows(tRows), M = sumRows(mRows);
  const inMainNow = ad.stage === 'main';
  if (!(T.spend > 0 && (M.spend > 0 || inMainNow))) return null;
  const be = R.econOf(product).opBE;
  const byDay = (list) => { const m = new Map(); for (const x of list) { const g = m.get(x.day) || { spend: 0, revenue: 0, purchases: 0 }; g.spend += +x.spend || 0; g.revenue += +x.revenue || 0; g.purchases += +x.purchases || 0; m.set(x.day, g); } return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([d, g]) => ({ d, ...g, roas: g.spend ? g.revenue / g.spend : null })).filter((v) => v.spend > 0); };
  const tDays = byDay(tRows);
  let mDays = byDay(mRows), mWeekly = false;
  if (mDays.length > 21) { mWeekly = true; const wk = new Map(); for (const v of mDays) { const w = R.addDays(v.d, -((R.parseDay(v.d).getDay() + 6) % 7)); const g = wk.get(w) || { d: w, spend: 0, revenue: 0, purchases: 0 }; g.spend += v.spend; g.revenue += v.revenue; g.purchases += v.purchases; wk.set(w, g); } mDays = [...wk.values()].map((g) => ({ ...g, roas: g.revenue / g.spend })); }
  const top = Math.max(1, Math.min(Math.max(...[...tDays, ...mDays].map((v) => v.roas || 0)), be ? be * 2.5 : 8), be || 0) * 1.15; // same scale for both
  const tone = (v) => (be && v < be ? 'var(--fail)' : 'var(--pass)');
  const mini = (list, W, ref, label, weekly) => html`<${MiniBars} list=${list} top=${top} be=${be} label=${label} weekly=${weekly} />`;
  const stat = (k, v, cls) => html`<div class="mp-tile"><small>${k}</small><b class=${cls || ''}>${v}</b></div>`;
  const cls = (ro) => (!be || ro == null ? '' : ro >= be ? 'good' : 'bad');
  const m7 = sumRows(mRows.filter((x) => { const w = healthWindow(data); return w && x.day >= w.a && x.day <= w.end; }));
  const tR = T.spend ? T.revenue / T.spend : null, mR = M.spend ? M.revenue / M.spend : null;
  const mRan = byDay(mRows).length;
  const verdict = !M.spend || M.spend < 100 || mRan < 5 ? { tone: 'live', text: `Too early to compare: ${mRan} day${mRan === 1 ? '' : 's'} and ${R.money0(M.spend)} in Main so far. Give it at least 5 days and $100 (your Stage 2 window is 5–7 days).` }
    // Judge Main by break-even. A drop from testing is normal: Main spends more and reaches colder people.
    : (() => { const drop = Math.round((1 - mR / tR) * 100), vs = `${R.xroas(mR)} vs ${R.xroas(tR)} in testing`;
      if (be && mR < be) return { tone: 'bad', text: `Under break-even in Main: ${vs}, break-even ${R.xroas(be)}. It tested well but isn't paying off at Main's budget.` };
      if (mR >= tR * 0.9) return { tone: 'good', text: `Holding up in Main: ${vs}${be ? `, well above break-even ${R.xroas(be)}` : ''}.` };
      if (!be || mR >= be * 1.3) return { tone: 'good', text: `Doing its job: ${vs} (${drop}% lower). A drop like this is normal, because Main spends more and reaches colder people. It's still well above break-even${be ? ` (${R.xroas(be)})` : ''}, so it's making money.` };
      return { tone: 'warn', text: `Making money but close to break-even: ${vs} (${drop}% lower), break-even ${R.xroas(be)}. Watch it; a little more drop and it starts losing.` }; })();
  return html`<div class="panel"><div class="row"><h2 style="margin:0">Testing vs Main</h2><span class="spacer"></span><button class="link small" onClick=${() => setCharts(!charts)}>${charts ? 'Hide charts' : 'Show charts'}</button></div>
    <div class=${'status small ' + verdict.tone}>${verdict.text}</div>
    <div class="grid2">
      <div class="stack" style="gap:6px"><div class="small"><b>In testing</b> <span class="muted">${tDays.length ? `${R.shortDate(tDays[0].d)} to ${R.shortDate(tDays[tDays.length - 1].d)} · ${tDays.length} days` : ''}</span></div>
        <div class="mp-tiles">${stat('ROAS', R.xroas(tR), cls(tR))}${stat('Spent', R.money0(T.spend))}${stat('Buys', T.purchases)}${stat('CPA', R.money(T.purchases ? T.spend / T.purchases : null))}</div>
        ${r && r.d7 && html`<div class="tiny muted">Day-7 result ${R.xroas(r.d7.roas)} on ${r.d7.purchases} buys${t.result && R.RESULTS[t.result] ? ` · filed as ${R.RESULTS[t.result].label}` : ''}</div>`}
        ${charts && html`${mini(tDays, 0, null, 'ROAS each day in testing')}<div class="tiny muted">Each day in testing</div>`}</div>
      <div class="stack" style="gap:6px"><div class="small"><b>In Main</b> <span class="muted">${mDays.length ? `since ${R.shortDate(byDay(mRows)[0].d)} · ${byDay(mRows).length} days` : 'no spend in your files yet'}</span></div>
        <div class="mp-tiles">${stat('ROAS', R.xroas(mR), cls(mR))}${stat('Spent', R.money0(M.spend))}${stat('Buys', M.purchases)}${stat('Last 7 days', R.xroas(m7.spend ? m7.revenue / m7.spend : null), cls(m7.spend ? m7.revenue / m7.spend : null))}</div>
        ${charts && html`${mini(mDays, 0, null, 'ROAS in Main', mWeekly)}<div class="tiny muted">${mWeekly ? 'Each week in Main' : 'Each day in Main'}</div>`}</div>
    </div>
    ${charts && html`<div class="tiny muted">Same scale on both, dashed line = break-even${be ? ` (${R.xroas(be)})` : ''}. Green above, red below, thin red line = no sales. Hover or tap a bar for its numbers.</div>`}
  </div>`;
}
// Small bar chart with a fixed info line above it (no floating box).
function MiniBars({ list, top, be, label, weekly }) {
  const [box, W] = useWidth(); const [hi, setHi] = useState(null);
  const H = 120, L = 34, Rt = 6, Tp = 8, B = 18, n = list.length || 1, step = (W - L - Rt) / n, x = (i) => L + step * (i + 0.5), bw = Math.max(3, Math.min(22, step * 0.6)), y = (v) => Tp + (H - Tp - B) * (1 - Math.min(v, top) / top), every = Math.max(1, Math.ceil(n / Math.max(2, Math.floor((W - L) / 52))));
  const tone = (v) => (be && v < be ? 'var(--fail)' : 'var(--pass)');
  const move = (e) => { const r = e.currentTarget.getBoundingClientRect(); const i = Math.floor((e.clientX - r.left - L) / step); setHi(i >= 0 && i < n ? i : null); };
  const h = hi != null ? list[hi] : null;
  return html`<div class="small" style="min-height:18px">${h ? html`<b>${weekly ? 'Week of ' : ''}${longDate(h.d)}</b> · ${R.money(h.spend)} spent · ${h.purchases} buy${h.purchases === 1 ? '' : 's'} · <b style=${'color:' + tone(h.roas || 0)}>${R.xroas(h.roas)}</b>` : html`<span class="muted tiny">Hover or tap a bar</span>`}</div>
    <div class="chart" ref=${box}><svg width=${W} height=${H} style=${`height:${H}px`} onPointerMove=${move} onPointerDown=${move} role="img" aria-label=${label}>
      ${[0, top / 1.15].map((v) => html`<line x1=${L} x2=${W - Rt} y1=${y(v)} y2=${y(v)} class="grid" /><text x=${L - 4} y=${y(v) + 4} class="ax" text-anchor="end">${v.toFixed(1)}x</text>`)}
      ${be && html`<line x1=${L} x2=${W - Rt} y1=${y(be)} y2=${y(be)} class="ref" />`}
      ${list.map((v, i) => (v.purchases > 0 ? html`<rect x=${x(i) - bw / 2} y=${y(v.roas)} width=${bw} height=${Math.max(2, y(0) - y(v.roas))} rx="2" fill=${tone(v.roas)} opacity=${hi == null || hi === i ? 0.9 : 0.45} />` : html`<rect x=${x(i) - bw / 2} y=${y(0) - 3} width=${bw} height="3" fill="var(--fail)" />`))}
      ${list.map((v, i) => i % every === 0 && html`<text x=${x(i)} y=${H - 4} class="ax" text-anchor="middle">${R.shortDate(v.d)}</text>`)}
      ${hi != null && html`<line x1=${x(hi)} x2=${x(hi)} y1=${Tp} y2=${H - B} class="cross" />`}
    </svg></div>`;
}
// Ad grade: a running ad is graded on its last 7 days only (ROAS against break-even).
// An ad that isn't running (no spend in the last 7 days) is graded on its whole life.
const GRADES = ['F', 'D', 'C', 'B−', 'B', 'B+', 'A−', 'A', 'A+'];
const gradeIdx = (r) => (r >= 1.4 ? 8 : r >= 1.27 ? 7 : r >= 1.16 ? 6 : r >= 1.09 ? 5 : r >= 1.035 ? 4 : r >= 1 ? 3 : r >= 0.91 ? 2 : r >= 0.77 ? 1 : 0);
// For parts compared with your product average: average = B.
const relIdx = (r) => (r >= 1.3 ? 8 : r >= 1.2 ? 7 : r >= 1.1 ? 6 : r >= 1.05 ? 5 : r >= 0.97 ? 4 : r >= 0.9 ? 3 : r >= 0.8 ? 2 : r >= 0.65 ? 1 : 0);
const freqIdx = (f) => (f <= 1.3 ? 8 : f <= 1.6 ? 7 : f <= 2 ? 5 : f <= 2.5 ? 2 : f <= 3 ? 1 : 0);
function last7(ad, data) {
  const w = healthWindow(data); if (!w) return null;
  return { t: sumRows(rowsForAd(ad, data.meta_days).filter((r) => r.day >= w.a && r.day <= w.end)), a: w.a, end: w.end };
}
// Which numbers an ad is judged on: Main = last 7 finished days; a live test = since the test started;
// anything not running (Bench, Next, shelves) = its final numbers, the whole run.
function adWin(ad, data) {
  const y = R.addDays(R.today(), -1);
  if (ad.stage === 'main') { const l = last7(ad, data); return l ? { kind: '7d', a: l.a, b: l.end, t: l.t } : null; }
  const test = ad.stage === 'testing' ? data.tests.find((t) => t.ad_id === ad.id && t.status === 'active' && t.stage === 1) : null;
  if (test) { const a = (test.conditions || {}).spendFrom || test.start_date, b = [y, testEnd(test, data)].sort()[0]; return { kind: 'test', a, b, t: sumRows(rowsForAd(ad, data.meta_days).filter((r) => r.day >= a && r.day <= b)) }; }
  // Bench, Mid-Tier, Failed, Re-test: its test result (the test's own days and ad set).
  if (['bench', 'mid', 'failed', 'retest', 'next'].includes(ad.stage)) {
    const lt = lastStage1(ad, data), rr = lt && runsFor(lt, ad, data);
    if (rr && rr.d7) {
      let tr = rowsForAd(ad, data.meta_days).filter((r) => r.day >= rr.from && r.day <= rr.end && (!rr.off || r.day <= rr.off));
      const sets = new Map(); tr.forEach((r) => { const k = r.campaign + '|' + r.adset; sets.set(k, (sets.get(k) || 0) + (+r.spend || 0)); });
      const key = [...sets.entries()].sort((x, z) => z[1] - x[1]).map((x) => x[0])[0]; if (key) tr = tr.filter((r) => r.campaign + '|' + r.adset === key);
      if (tr.length) return { kind: 'testres', a: rr.from, b: rr.end, t: sumRows(tr), days: R.daysBetween(rr.from, rr.end) + 1 };
    }
  }
  const rows = rowsForAd(ad, data.meta_days).filter((r) => r.day <= y && +r.spend > 0); if (!rows.length) return null;
  const a = rows.reduce((m, r) => (r.day < m ? r.day : m), rows[0].day), b = rows.reduce((m, r) => (r.day > m ? r.day : m), rows[0].day);
  return { kind: 'final', a, b, t: sumRows(rows) };
}
const winLabel = (w) => (!w ? '' : w.kind === '7d' ? 'last 7 days' : w.kind === 'test' ? (w.b < R.addDays(R.today(), -1) ? 'test result' : 'since the test started') : w.kind === 'testres' ? `test result · ${mdLabel(w.a)} – ${mdLabel(w.b)}` : `final · ${mdLabel(w.a)} – ${mdLabel(w.b)}`);
function adGrade(ad, data, product) {
  const be = product && R.econOf(product).opBE; if (!be) return null;
  const w = adWin(ad, data);
  if (w && w.kind !== 'final' && w.t.spend >= 20) return { g: GRADES[gradeIdx((w.t.roas || 0) / be)], recent: w.t.roas, kind: w.kind, w, be };
  if (w && w.kind === 'testres') return { g: null, w, be };
  const q = quickStats(ad, data);
  if (!q || q.spend < 100 || (q.buys || 0) < 5) return { g: null, q, be };
  return { g: GRADES[gradeIdx((q.roas || 0) / be)], recent: null, kind: 'final', w, q, be };
}
// Your product's average for the last 30 days (all its ads), to compare one ad's parts against.
const _avgCache = new WeakMap();
function productAvg(data, product) {
  let m = _avgCache.get(data.meta_days); if (!m) { m = new Map(); _avgCache.set(data.meta_days, m); }
  if (m.has(product.id)) return m.get(product.id);
  const w = healthWindow(data); if (!w) return null;
  const from = R.addDays(w.end, -29), seen = new Set(), rows = [];
  data.ads.filter((a) => a.product_id === product.id).forEach((a) => rowsForAd(a, data.meta_days).forEach((r) => { if (r.day >= from && r.day <= w.end && !seen.has(r)) { seen.add(r); rows.push(r); } }));
  const t = sumRows(rows), vid = sumRows(rows.filter((r) => +r.hook_plays > 0));
  const v = { ctr: t.ctr, cpm: t.impressions ? t.spend / t.impressions * 1000 : null, conv: t.link_clicks ? t.purchases / t.link_clicks : null, hook: vid.impressions ? vid.hook_plays / vid.impressions * 100 : null };
  m.set(product.id, v); return v;
}
function gradeAdvice(gr, ad) {
  if (!gr || !gr.g) return 'Too early to grade: needs $100 spend and 5 buys.';
  const top = gr.g[0] === 'A', mid = gr.g[0] === 'B', low = !top && !mid;
  const why = gr.kind === 'testres' ? ` Graded on its test result (${R.xroas(gr.recent)}) because it isn't running.` : gr.kind === 'final' ? ` Graded on its final numbers (${R.xroas(gr.q.roas)}) because it isn't running.` : gr.kind === 'test' ? ` Graded on its test so far (${R.xroas(gr.recent)}).` : ` Graded on its last 7 days (${R.xroas(gr.recent)}).`;
  if (ad.stage === 'main') return (top ? (gr.g === 'A−' ? 'Keep it running.' : 'Keep it. Make 1–2 new versions (same hook, new visual) so its replacement is ready.') : mid ? (gr.g === 'B+' ? 'Keep it running.' : 'Keep it, but get its replacement tested: it\'s only just above break-even.') : gr.g === 'C' ? 'Around break-even. If next week is no better, swap in your best Bench ad.' : 'Losing money. Swap in your best Bench ad, or turn it off if the Bench is empty.') + why;
  if (ad.stage === 'bench') return (top ? 'Strong backup: first in line for Main.' : mid ? 'Okay backup.' : "Weak backup: don't put it in Main. Test something better.") + why;
  if (ad.stage === 'testing') return 'Still testing: the day-7 result decides. This grade is just its numbers so far.';
  return top || mid ? 'Worked before. Worth a re-test with a fresh version.' : "Don't bring it back as it is.";
}
function TrendPanel({ ad, data, product, testFrom }) {
  const [hi, setHi0] = useState(null); const [table, setTable] = useState(false); const [noteOpen, setNoteOpen] = useState(false);
  const setHi = (i) => { setHi0(i); if (i !== hi) setNoteOpen(false); };
  const [tab, setTab0] = useState(() => { try { return localStorage.getItem('adlab-trend2') || 'weeks'; } catch (e) { return 'weeks'; } });
  const setTab = (k) => { setTab0(k); setHi(null); setTable(false); try { localStorage.setItem('adlab-trend2', k); } catch (e) {} };
  const [box, W] = useWidth(); const [box2, W2] = useWidth();
  const rows = rowsForAd(ad, data.meta_days || []);
  const byDay = new Map(); rows.forEach((r) => { const t = byDay.get(r.day) || { spend: 0, revenue: 0, purchases: 0 }; t.spend += +r.spend || 0; t.revenue += +r.revenue || 0; t.purchases += +r.purchases || 0; byDay.set(r.day, t); });
  const spent = [...byDay.keys()].filter((d) => byDay.get(d).spend > 0).sort();
  if (spent.length < 3) return null;
  const y1 = R.addDays(R.today(), -1), last = spent[spent.length - 1] < y1 ? spent[spent.length - 1] : y1, first = spent[0];
  if (R.daysBetween(first, last) < 2) return null;
  const econ = R.econOf(product), be = econ.opBE || null;
  const showYear = first.slice(0, 4) !== R.today().slice(0, 4);
  const dayOf = (d) => byDay.get(d) || { spend: 0, revenue: 0, purchases: 0 };
  const tone = (roas) => (be && roas < be ? 'var(--fail)' : 'var(--pass)');
  // profit after ads, estimated: sales turned into profit at your break-even (flat at break-even, up above it, down below)
  const profitOf = (t) => (be ? t.revenue / be : t.revenue * 0.35) - t.spend;
  // ----- the three views -----
  let items = [], kind = 'bars';
  if (tab === 'days') {
    const from = R.daysBetween(first, last) > 29 ? R.addDays(last, -29) : first;
    for (let d = from; d <= last; d = R.addDays(d, 1)) { const t = dayOf(d); items.push({ key: d, label: R.shortDate(d), title: longDate(d, showYear), ...t, roas: t.spend > 0 ? t.revenue / t.spend : null }); }
  } else if (tab === 'weeks') {
    const mon = (d) => R.addDays(d, -((R.parseDay(d).getDay() + 6) % 7));
    for (let w = mon(first); w <= last; w = R.addDays(w, 7)) {
      const end = R.addDays(w, 6), stop = end < last ? end : last; const t = { spend: 0, revenue: 0, purchases: 0 };
      for (let d = w; d <= stop; d = R.addDays(d, 1)) { const u = dayOf(d); t.spend += u.spend; t.revenue += u.revenue; t.purchases += u.purchases; }
      const partial = end > last;
      items.push({ key: w, end: stop, label: R.shortDate(w) + (end > last ? ' so far' : ''), title: `Week ${items.length + 1} · ${R.shortDate(w)} – ${R.shortDate(stop)}${partial ? ' (so far)' : ''}`, partial, ...t, roas: t.spend > 0 ? t.revenue / t.spend : null });
    }
  } else {
    kind = 'line'; let cum = 0;
    for (let d = first; d <= last; d = R.addDays(d, 1)) { const t = dayOf(d); cum += profitOf(t); items.push({ key: d, label: R.shortDate(d), title: longDate(d, showYear), ...t, roas: t.spend > 0 ? t.revenue / t.spend : null, cum }); }
  }
  const n = items.length;
  // sale calendar: holidays, your sales and logged changes
  const cal = calendarOf(data, ad);
  items.forEach((v) => { const days = tab === 'weeks' ? Array.from({ length: 7 }, (_, k) => R.addDays(v.key, k)) : [v.key]; v.marks = [...new Set(days.flatMap((d) => marksOn(cal, d)))]; });
  // ----- all-time summary -----
  const life = sumRows(rows), lifeProfit = profitOf(life);
  const weeksAll = (() => { const mon = (d) => R.addDays(d, -((R.parseDay(d).getDay() + 6) % 7)); const out = []; for (let w = mon(first); w <= last; w = R.addDays(w, 7)) { const t = { spend: 0, revenue: 0 }; for (let k = 0; k < 7; k++) { const d = R.addDays(w, k); if (d > last) break; const u = dayOf(d); t.spend += u.spend; t.revenue += u.revenue; } if (t.spend >= 20) out.push({ w, roas: t.revenue / t.spend }); } return out; })();
  const bestW = weeksAll.slice().sort((a, b) => b.roas - a.roas)[0], worstW = weeksAll.slice().sort((a, b) => a.roas - b.roas)[0];
  // Trend in plain words, from its weekly ROAS (weeks with $20+ spend): going up, going down, up and down, or stable.
  const wTrend = (() => { const r = weeksAll.map((x) => x.roas); if (r.length < 3) return { label: 'Too new to tell', tone: 'muted', why: 'Needs 3 weeks with spend.' };
    const m = r.reduce((a, b) => a + b, 0) / r.length, k = r.length, mx = (k - 1) / 2;
    const slope = r.reduce((t, v, i) => t + (i - mx) * (v - m), 0) / (r.reduce((t, v, i) => t + (i - mx) ** 2, 0) || 1);
    const vol = Math.sqrt(r.reduce((t, v) => t + (v - m) ** 2, 0) / k) / (m || 1), rel = slope / (m || 1);
    const why = `Weekly ROAS: ${r.slice(-6).map((v) => v.toFixed(1)).join(' → ')}`;
    return rel <= -0.08 ? { label: 'Going down', tone: 'fail', why } : rel >= 0.08 ? { label: 'Going up', tone: 'pass', why } : vol > 0.3 ? { label: 'Up and down', tone: 'mid', why } : { label: 'Stable', tone: 'pass', why }; })();
  const trend = (() => { if (tab !== 'all' || n < 7) return null; const k = Math.min(14, n - 1); const d14 = items[n - 1].cum - items[n - 1 - k].cum; let s14 = 0; for (let i = n - k; i < n; i++) s14 += items[i].spend; if (s14 < 20) return { label: 'Not running lately', tone: 'muted' }; const r = d14 / s14; return r >= 0.1 ? { label: 'Rising', tone: 'pass' } : r >= -0.05 ? { label: 'Steady', tone: 'live' } : r >= -0.2 ? { label: 'Slipping', tone: 'mid' } : { label: 'Falling', tone: 'fail' }; })();
  // ----- geometry (real pixels) -----
  const L = 44, Rt = 8, T1 = 10, H1 = kind === 'line' ? 170 : 120, G = 18, H2 = kind === 'line' ? 0 : 64, B = 22, H = T1 + H1 + (H2 ? G + H2 : 0) + B;
  // Days before this test started (an older version of the ad) are shown faded and don't count.
  const pre = (v) => !!(testFrom && tab === 'days' && v.key < testFrom), tStart = testFrom && tab === 'days' ? items.findIndex((v) => v.key >= testFrom) : -1;
  const step = (W - L - Rt) / n, x = (i) => L + step * (i + 0.5), bw = Math.max(2, Math.min(kind === 'bars' && tab === 'weeks' ? 34 : 14, step * 0.6));
  let yV, ticks, top2 = T1 + H1 + G, yS = null, sMax = 0;
  if (kind === 'bars') {
    const rMax = Math.max(1, Math.min(Math.max(...items.map((v) => v.roas || 0)), be ? be * 2.5 : 8), be || 0) * 1.15;
    yV = (v) => T1 + H1 * (1 - Math.min(v, rMax) / rMax); ticks = [[0, '0.0x'], [rMax / 1.15, (rMax / 1.15).toFixed(1) + 'x']];
    sMax = Math.max(1, ...items.map((v) => v.spend)) * 1.1; yS = (v) => top2 + H2 * (1 - v / sMax);
  } else {
    const lo = Math.min(0, ...items.map((v) => v.cum)), hiV = Math.max(0, ...items.map((v) => v.cum)), pad = Math.max(10, (hiV - lo) * 0.12);
    const a = lo - (lo < 0 ? pad : 0), b2 = hiV + pad; yV = (v) => T1 + H1 * (1 - (v - a) / (b2 - a)); ticks = [[0, '$0'], ...(hiV > 0 ? [[hiV, R.money0(hiV)]] : []), ...(lo < 0 ? [[lo, '−' + R.money0(-lo)]] : [])];
  }
  const lblEvery = Math.max(1, Math.ceil(n / Math.max(3, Math.floor((W - L) / 64))));
  const pick = (e) => { const r = e.currentTarget.getBoundingClientRect(); const i = Math.floor((e.clientX - r.left - L) / step); setHi(i >= 0 && i < n ? i : null); };
  const h = hi != null ? items[hi] : null;
  // ----- info line (above the chart, never on top of it) -----
  const info = h ? html`<b>${h.title}</b>${pre(h) ? html` <span class="muted">(before this test, not counted)</span>` : ''} · ${h.spend > 0 ? html`${R.money(h.spend)} spent · ${h.purchases} buy${h.purchases === 1 ? '' : 's'} · <b style=${'color:' + tone(h.roas || 0)}>${R.xroas(h.roas)}</b>` : '$0 spent (not running)'}${kind === 'line' ? html` · made so far <b>${(h.cum < 0 ? '−' : '') + R.money0(Math.abs(h.cum))}</b>` : ''}${h.marks.length ? html` · <span style="color:var(--mid);cursor:pointer" title=${marksDetail(cal, h.key)} onClick=${() => setNoteOpen(!noteOpen)}>${h.marks.join(' · ')} <u>ⓘ</u></span>${noteOpen ? html`<div class="tiny" style="white-space:pre-wrap;color:var(--soft);margin-top:4px">${marksDetail(cal, h.key)}</div>` : ''}` : ''}`
    : tab === 'all' ? html`Lifetime ${R.xroas(life.roas)} on ${R.money0(life.spend)} · ${life.purchases} buys${be ? ` · break-even ${R.xroas(be)}` : ''}`
    : tab === 'weeks' ? html`One dot per week (Mon–Sun) with its ROAS. Green above break-even${be ? ` (${R.xroas(be)})` : ''}, yellow close to it, red below. Bigger dot = more spend.`
    : html`One bar per day, last ${n} days. Green above break-even, red below, thin red line = no sales.${tStart > 0 ? ` Faded days are from before this test (it started ${mdLabel(testFrom)}): shown, but not counted in any number.` : ''}`;
  const ln = kind === 'line' ? items.map((v, i) => `${x(i)},${yV(v.cum)}`).join(' ') : '';
  return html`<div class="panel">
    <div class="row" style="gap:8px;flex-wrap:wrap"><h2 style="margin:0">Performance</h2><span class="spacer"></span>
      <div class="seg sm" role="group" aria-label="View">${[['days', 'Days'], ['weeks', 'Weeks'], ['all', 'All time']].map(([k, l]) => html`<button class=${tab === k ? 'on' : ''} onClick=${() => setTab(k)}>${l}</button>`)}</div></div>
    ${tab === 'all' && (() => { const gr = adGrade(ad, data, product); return html`<div class="row" style="gap:10px;align-items:center"><span class=${'gbadge big t-' + gradeTone(gr && gr.g)}>${gr && gr.g ? gr.g : '—'}</span><span class="small">${gradeAdvice(gr, ad)}${gr && gr.g && ['main', 'bench'].includes(ad.stage) && wTrend.label === 'Going down' ? ' Heads up: it\'s going down week by week, so have its replacement ready.' : ''}</span></div>`; })()}
    ${tab === 'all' && html`<div class="row" style="gap:10px;align-items:center;flex-wrap:wrap"><span class="small muted">Trend</span><span class=${'chip t-' + wTrend.tone}>${wTrend.label}</span><span class="tiny muted">${wTrend.why}</span></div>`}
    <div class="small" style="min-height:20px">${info}</div>
    <div class="chart" ref=${box} style=${tab === 'all' || tab === 'weeks' ? 'display:none' : ''}>
      <svg width=${W} height=${H} style=${`height:${H}px`} onPointerMove=${pick} onPointerDown=${pick} role="img" aria-label=${tab === 'all' ? 'Profit so far' : 'ROAS and spend'}>
        ${items.map((v, i) => v.marks.length > 0 && html`<rect x=${x(i) - step / 2} y=${T1} width=${step} height=${H - B - T1} fill="var(--mid)" opacity=${tab === 'weeks' ? 0.05 : 0.10} />`)}
        ${ticks.map(([v, t]) => html`<line x1=${L} x2=${W - Rt} y1=${yV(v)} y2=${yV(v)} class=${v === 0 && kind === 'line' ? 'ref' : 'grid'} /><text x=${L - 6} y=${yV(v) + 4} class="ax" text-anchor="end">${t}</text>`)}
        ${kind === 'bars' && be && html`<line x1=${L} x2=${W - Rt} y1=${yV(be)} y2=${yV(be)} class="ref" /><text x=${W - Rt} y=${yV(be) - 4} class="ax" text-anchor="end">break-even ${R.xroas(be)}</text>`}
        ${kind === 'bars' && html`<text x=${L} y=${T1 - 1} class="ax">ROAS</text>`}
        ${kind === 'bars' && items.map((v, i) => v.spend > 0 && (v.purchases > 0
          ? html`<rect x=${x(i) - bw / 2} y=${yV(v.roas)} width=${bw} height=${Math.max(2, yV(0) - yV(v.roas))} rx="2" fill=${tone(v.roas)} opacity=${(hi == null || hi === i ? 0.9 : 0.45) * (v.partial ? 0.6 : 1) * (pre(v) ? 0.3 : 1)} />`
          : html`<rect x=${x(i) - bw / 2} y=${yV(0) - 3} width=${bw} height="3" rx="1" fill="var(--fail)" />`))}
        ${kind === 'bars' && html`<text x=${L} y=${top2 - 5} class="ax">Spend</text><line x1=${L} x2=${W - Rt} y1=${top2 + H2} y2=${top2 + H2} class="grid" /><text x=${L - 6} y=${top2 + 8} class="ax" text-anchor="end">${R.money0(sMax / 1.1)}</text>
          ${items.map((v, i) => v.spend > 0 && html`<rect x=${x(i) - bw / 2} y=${yS(v.spend)} width=${bw} height=${Math.max(1, top2 + H2 - yS(v.spend))} rx="2" fill="#C2669E" opacity=${(hi == null || hi === i ? 1 : 0.5) * (pre(v) ? 0.3 : 1)} />`)}`}
        ${tStart > 0 && html`<line x1=${x(tStart) - step / 2} x2=${x(tStart) - step / 2} y1=${T1 - 4} y2=${H - B} stroke="var(--ins)" stroke-width="1.5" stroke-dasharray="4 3" /><text x=${x(tStart) - step / 2 + 4} y=${T1 + 8} class="ax" style="fill:var(--ins)">test starts ${R.shortDate(testFrom)}</text>`}
        ${kind === 'line' && html`<polyline points=${ln} fill="none" stroke="#3D8BFF" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" />${hi != null && html`<circle cx=${x(hi)} cy=${yV(h.cum)} r="4" fill="#3D8BFF" stroke="var(--panel)" stroke-width="2" />`}`}
        ${items.map((v, i) => i % lblEvery === 0 && html`<text x=${x(i)} y=${H - 6} class="ax" text-anchor="middle">${v.label}</text>`)}
        ${hi != null && html`<line x1=${x(hi)} x2=${x(hi)} y1=${T1} y2=${H - B} class="cross" />`}
      </svg>
    </div>
    ${tab === 'weeks' && (() => {
      // Weekly ROAS line: the number on every week, dot colour = vs break-even, dot size = spend.
      const k = n, Lw = 44, Rw = 14, Th = 26, Hh = 170, Bh = 34, Hw = Th + Hh + Bh, Wd = W2 || 600, pad = 26;
      const pts = items.map((v, i) => ({ ...v, i })).filter((v) => v.spend > 0);
      const mx = Math.max(be || 0, ...pts.map((v) => v.roas || 0), 1) * 1.18, sMx = Math.max(1, ...pts.map((v) => v.spend));
      const xw = (i) => Lw + pad + (k === 1 ? 0 : i * (Wd - Lw - Rw - 2 * pad) / (k - 1)), yw = (v) => Th + Hh * (1 - Math.min(v, mx) / mx);
      const wcol = (r) => (!be ? 'var(--pass)' : r >= be * 1.05 ? 'var(--pass)' : r >= be * 0.95 ? 'var(--mid)' : 'var(--fail)');
      const rad = (v) => 4 + Math.min(1, v.spend / sMx) * 6;
      const pickW = (e) => { const r = e.currentTarget.getBoundingClientRect(); const px = e.clientX - r.left; let best = null, bd = 1e9; items.forEach((v, i) => { const d = Math.abs(xw(i) - px); if (d < bd) { bd = d; best = i; } }); setHi(best); };
      const every = Math.max(1, Math.ceil(k / Math.max(3, Math.floor((Wd - Lw) / 74))));
      return html`<div class="chart" ref=${box2}><svg width=${Wd} height=${Hw} style=${`height:${Hw}px`} onPointerMove=${pickW} onPointerDown=${pickW} role="img" aria-label="ROAS each week">
        ${[0, mx / 1.18].map((v) => html`<line x1=${Lw} x2=${Wd - Rw} y1=${yw(v)} y2=${yw(v)} class="grid" /><text x=${Lw - 6} y=${yw(v) + 4} class="ax" text-anchor="end">${v.toFixed(1)}x</text>`)}
        ${be && html`<line x1=${Lw} x2=${Wd - Rw} y1=${yw(be)} y2=${yw(be)} class="ref" /><text x=${Lw + 4} y=${yw(be) + 14} class="ax">break-even ${R.xroas(be)}</text>`}
        <polyline points=${pts.map((v) => `${xw(v.i)},${yw(v.roas || 0)}`).join(' ')} fill="none" stroke="#5A6470" stroke-width="2" stroke-linejoin="round" />
        ${hi != null && html`<line x1=${xw(hi)} x2=${xw(hi)} y1=${Th - 8} y2=${Th + Hh} class="cross" />`}
        ${pts.map((v) => html`<circle cx=${xw(v.i)} cy=${yw(v.roas || 0)} r=${rad(v)} fill=${v.partial ? 'var(--panel)' : wcol(v.roas || 0)} stroke=${wcol(v.roas || 0)} stroke-width=${v.partial ? 2 : 0} opacity=${hi == null || hi === v.i ? 1 : 0.55} />
          <text x=${xw(v.i)} y=${yw(v.roas || 0) - rad(v) - 6} class="ax" text-anchor="middle" style="fill:var(--ink);font-weight:700">${(v.roas || 0).toFixed(2)}x</text>`)}
        ${items.map((v, i) => i % every === 0 && html`<text x=${xw(i)} y=${Hw - 18} class="ax" text-anchor="middle" style="fill:var(--ink)">Week ${i + 1}</text><text x=${xw(i)} y=${Hw - 5} class="ax" text-anchor="middle">${R.shortDate(v.key)}${v.partial ? ' so far' : ''}</text>`)}
      </svg></div>`; })()}
    ${tab === 'all' && weeksAll.length >= 2 && (() => {
      // Week-by-week ROAS line: one point per Mon–Sun week with $20+ spend.
      const k = weeksAll.length, Lw = 44, Rw = 12, Th = 18, Hh = 150, Bh = 22, Hw = Th + Hh + Bh;
      const mx = Math.max(be || 0, ...weeksAll.map((w) => w.roas)) * 1.15;
      const W = W2, pad = 22, xw = (i) => Lw + pad + (k === 1 ? 0 : i * (W - Lw - Rw - 2 * pad) / (k - 1)), yw = (v) => Th + Hh * (1 - v / mx);
      return html`<div class="chart" ref=${box2}><svg width=${W} height=${Hw} style=${`height:${Hw}px`} role="img" aria-label="ROAS each week">
        <text x=${Lw} y=${Th - 6} class="ax">ROAS each week</text>
        ${[0, mx / 1.15].map((v) => html`<line x1=${Lw} x2=${W - Rw} y1=${yw(v)} y2=${yw(v)} class="grid" /><text x=${Lw - 6} y=${yw(v) + 4} class="ax" text-anchor="end">${v.toFixed(1)}x</text>`)}
        ${be && html`<line x1=${Lw} x2=${W - Rw} y1=${yw(be)} y2=${yw(be)} class="ref" /><text x=${W - Rw} y=${yw(be) + 13} class="ax" text-anchor="end">break-even ${R.xroas(be)}</text>`}
        <polyline points=${weeksAll.map((w, i) => `${xw(i)},${yw(w.roas)}`).join(' ')} fill="none" stroke="#3D8BFF" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" />
        ${weeksAll.map((w, i) => html`<circle cx=${xw(i)} cy=${yw(w.roas)} r="4.5" fill=${tone(w.roas)} stroke="var(--panel)" stroke-width="2" /><text x=${xw(i)} y=${yw(w.roas) - 9} class="ax" text-anchor="middle" style="fill:var(--ink)">${w.roas.toFixed(1)}x</text>
          <text x=${xw(i)} y=${Hw - 6} class="ax" text-anchor="middle">${R.shortDate(w.w)}</text>`)}
      </svg></div>`; })()}
    ${tab === 'all' && html`<div class="mp-tiles">
      <div class="mp-tile"><small>Lifetime ROAS</small><b class=${be && life.roas < be ? 'bad' : 'good'}>${R.xroas(life.roas)}</b><span>${R.money0(life.spend)} spent · ${life.purchases} buys</span></div>
      <div class="mp-tile"><small>Ran</small><b>${spent.length} days</b><span>${R.shortDate(first)} to ${R.shortDate(spent[spent.length - 1])}</span></div>
      <div class="mp-tile"><small>Best week</small><b class=${bestW && be && bestW.roas < be ? 'bad' : 'good'}>${bestW ? R.xroas(bestW.roas) : '—'}</b><span>${bestW ? 'week of ' + R.shortDate(bestW.w) : 'needs $20+ in a week'}</span></div>
      <div class="mp-tile"><small>Worst week</small><b class=${worstW && be && worstW.roas >= be ? 'good' : 'bad'}>${worstW && weeksAll.length > 1 ? R.xroas(worstW.roas) : '—'}</b><span>${worstW && weeksAll.length > 1 ? 'week of ' + R.shortDate(worstW.w) : ''}</span></div>
    </div>`}
    <div class="tiny muted">${tab === 'all' ? 'Grade: all-time ROAS against break-even. Trend and line: each Mon–Sun week with $20+ spend (dates are the Mondays).' : (tab === 'weeks' ? 'Tap a week for its numbers.' : 'Tap a bar for its numbers; they stay up so you can tap ⓘ for a logged change.')}${tab === 'days' && items.some((v) => v.marks.length) ? ' Shaded: holidays, sales or changes you logged.' : ''}</div>
    ${tab === 'weeks' && html`<button class="link small" style="align-self:flex-start" onClick=${() => setTable(!table)}>${table ? 'Hide weeks' : 'Show each week'}</button>
    ${table && html`<div class="tscroll"><table class="t"><thead><tr><th>Week</th><th>Spend</th><th>Buys</th><th>ROAS</th><th class="wkcpa">CPA</th><th>vs before</th></tr></thead><tbody>
      ${items.map((v, i) => { const pv = i > 0 ? items[i - 1] : null, d = pv && pv.spend > 0 && v.spend > 0 ? (v.roas || 0) - (pv.roas || 0) : null;
        return html`<tr><td style="white-space:nowrap"><b>Week ${i + 1}</b><div class="tiny muted">${mdLabel(v.key)} – ${mdLabel(v.end)}${v.partial ? ' so far' : ''}</div></td><td>${v.spend > 0 ? R.money0(v.spend) : '—'}</td><td>${v.spend > 0 ? v.purchases : '—'}</td>
          <td style=${v.spend > 0 ? `color:${!be ? 'var(--pass)' : (v.roas || 0) >= be * 1.05 ? 'var(--pass)' : (v.roas || 0) >= be * 0.95 ? 'var(--mid)' : 'var(--fail)'};font-weight:700` : ''}>${v.spend > 0 ? R.xroas(v.roas) : '—'}</td><td class="wkcpa">${v.purchases > 0 ? R.money(v.spend / v.purchases) : '—'}</td>
          <td class=${d == null ? 'muted' : d >= 0 ? 'good' : 'bad'} style="white-space:nowrap">${d == null ? '—' : `${d >= 0 ? '▲' : '▼'} ${Math.abs(d).toFixed(2)}x`}</td></tr>`; })}
    </tbody></table></div>`}`}
    ${tab === 'days' && html`<button class="link small" style="align-self:flex-start" onClick=${() => setTable(!table)}>${table ? 'Hide days' : 'Show each day'}</button>
    ${table && html`<div class="tscroll"><table class="t"><thead><tr><th>Day</th><th>Spend</th><th>Buys</th><th>Value</th><th>ROAS</th></tr></thead><tbody>
      ${items.slice().reverse().map((v) => html`<tr><td>${v.title}</td><td>${v.spend > 0 ? R.money(v.spend) : '—'}</td><td>${v.spend > 0 ? v.purchases : '—'}</td><td>${v.spend > 0 ? R.money(v.revenue) : '—'}</td><td>${v.spend > 0 ? R.xroas(v.roas) : '—'}</td></tr>`)}
    </tbody></table></div>`}`}
  </div>`;
}

// ---------- Main ad health ----------
// One set of 7-day windows used everywhere: the last 7 complete days your files cover (never today's partial day).
function healthWindow(data) {
  const last = (data.meta_days || []).reduce((m, r) => (r.day > m ? r.day : m), '');
  if (!last) return null;
  const y = R.addDays(R.today(), -1), end = last < y ? last : y;
  return { end, a: R.addDays(end, -6), pb: R.addDays(end, -13), pe: R.addDays(end, -7), r: R.addDays(end, -2) };
}
const linkCtr = (t) => (t && t.impressions && t.link_clicks ? t.link_clicks / t.impressions * 100 : null);
// Two separate checks: creative health (is the ad wearing out?) and money (is it above break-even?).
// Suggestions only: nothing is paused, moved or marked automatically.
function mainHealth(ad, data, product) {
  const w = healthWindow(data); if (!w) return null;
  const rules = R.rulesOf(product), econ = R.econOf(product);
  const mf = mainFrom(ad, data), rows = rowsForAd(ad, data.meta_days).filter((r) => !mf || r.day >= mf);
  const pick = (a, b) => sumRows(rows.filter((r) => r.day >= a && r.day <= b));
  const cur = pick(w.a, w.end), prev = pick(w.pb, w.pe), rec = pick(w.r, w.end);
  const c0 = linkCtr(prev), c1 = linkCtr(cur), c3 = linkCtr(rec);
  let creative = 'none', roasDown = null, cpaUp = null, ctrDown = null;
  if (cur.spend >= rules.fatigueMinSpend && prev.spend >= rules.fatigueMinSpend) {
    roasDown = prev.roas ? (1 - (cur.roas || 0) / prev.roas) * 100 : 0;
    cpaUp = prev.cpa && cur.cpa ? (cur.cpa / prev.cpa - 1) * 100 : prev.purchases && !cur.purchases ? 100 : 0;
    const decline = roasDown >= rules.fatigueRoasDown || cpaUp >= rules.fatigueCpaUp;
    ctrDown = c0 && c1 != null ? (1 - c1 / c0) * 100 : null;
    const ctrSig = ctrDown != null && ctrDown >= rules.fatigueCtrDown;
    // The last 3 days only confirm direction (still weaker than the week before), not a second percentage test.
    const persist = rec.spend > 0 && (prev.roas == null || (rec.roas || 0) < prev.roas) && (c3 == null || c0 == null || c3 < c0);
    // Spend jumped 50%+: Meta is reaching new, colder people, so a dip is expected. That isn't wear-out.
    const spendUp = prev.spend ? cur.spend / prev.spend - 1 : 0;
    creative = !decline ? 'healthy' : spendUp >= 0.5 ? 'scaling' : ctrSig && persist ? 'fatigue' : 'cooling';
  }
  let money = 'uncertain', v = null, be = null;
  if (econ.opBE && cur.spend > 0) {
    if (cur.purchases > 0) { v = R.vsBreakEven(econ, { purchases: cur.purchases, roas: cur.roas, cpa: cur.cpa, aov: cur.revenue / cur.purchases }); if (v && !v.missing) money = v.band; }
    else { const beCpa = econ.aov / econ.opBE; if (cur.spend >= 2 * beCpa) money = 'below'; }
  }
  const band = (t) => (!econ.opBE || !t.spend ? null : !t.purchases ? (t.spend >= 2 * econ.aov / econ.opBE ? 'below' : null) : t.roas >= econ.opBE * 1.05 ? 'above' : t.roas <= econ.opBE * 0.95 ? 'below' : 'near');
  return { w, cur, prev, rec, c0, c1, creative, money, v, be, roasDown, cpaUp, ctrDown, limited: cur.purchases < 5, econSet: !!econ.opBE, opBE: econ.opBE, prevBand: band(prev), life: sumRows(rows), lifeBand: band(sumRows(rows)) };
}
// Fatigue forecast: the trend of the ad's 7-day ROAS over the last 3 weeks, projected to break-even.
// A rough guide, not a promise: it assumes the recent pace continues.
function fatigueForecast(ad, data, product) {
  const w = healthWindow(data); if (!w) return null;
  const be = R.econOf(product).opBE; if (!be) return null;
  const rows = rowsForAd(ad, data.meta_days);
  const pts = [];
  for (let k = 20; k >= 0; k--) { const d = R.addDays(w.end, -k), t = sumRows(rows.filter((r) => r.day > R.addDays(d, -7) && r.day <= d)); if (t.spend >= 30) pts.push([20 - k, t.spend ? t.revenue / t.spend : 0]); }
  const buys = sumRows(rows.filter((r) => r.day > R.addDays(w.end, -14))).purchases;
  if (pts.length < 10) return { state: 'none', text: 'Not enough days with spend to forecast yet.' };
  const n = pts.length, mx = pts.reduce((t, p) => t + p[0], 0) / n, my = pts.reduce((t, p) => t + p[1], 0) / n;
  const slope = pts.reduce((t, p) => t + (p[0] - mx) * (p[1] - my), 0) / (pts.reduce((t, p) => t + (p[0] - mx) ** 2, 0) || 1);
  const cur = pts[n - 1][1], rough = buys < 8 ? ' Rough: few purchases.' : '';
  const wk = (a, b) => sumRows(rows.filter((r) => r.day > R.addDays(w.end, -a) && r.day <= R.addDays(w.end, -b))).spend, s1 = wk(7, 0), s0 = wk(14, 7);
  if (s0 >= 20 && s1 >= s0 * 1.5 && cur >= be) return { state: 'none', cur, text: `No forecast this week: spend jumped ${Math.round((s1 / s0 - 1) * 100)}% (${R.money0(s0)} → ${R.money0(s1)}), so the dip comes from spending more, not from the ad wearing out. Check again after a steady week.` };
  if (cur < be * 0.95) return { state: 'below', cur, slope, text: `Under break-even now (${R.xroas(cur)} vs ${R.xroas(be)}).` };
  if (cur < be * 1.03 && slope < -0.01) return { state: 'at', cur, slope, text: `At break-even and falling: its last 7 days are ${R.xroas(cur)} vs ${R.xroas(be)}. Have its replacement ready.` };
  if (slope >= -0.01) return { state: 'steady', cur, slope, text: `Holding steady at ${R.xroas(cur)}${slope > 0.01 ? ' and improving' : ''}. No end in sight yet.${rough}` };
  const days = (cur - be) / -slope;
  if (days > 30) return { state: 'steady', cur, slope, days, text: `Slowly easing (${R.xroas(cur)}), 30+ good days left at this pace.${rough}` };
  const lo = Math.max(1, Math.round(days * 0.7)), hi = Math.max(lo + 1, Math.round(days * 1.3));
  return { state: days <= 7 ? 'soon' : 'fading', cur, slope, days, lo, hi, text: `About ${lo}–${hi} days until it drops under break-even: its last 7 days are ${R.xroas(cur)} and falling ~${Math.abs(slope).toFixed(2)}x a day toward ${R.xroas(be)}.${rough}` };
}
const CREATIVE = { scaling: ['Spend went up · not fatigue', 'live'], healthy: ['Healthy', 'pass'], cooling: ['Cooling off', 'muted'], fatigue: ['Possible fatigue', 'mid'], none: ['Not enough data', 'muted'] };
const MONEY = { above: ['Above break-even', 'pass'], near: ['Near break-even', 'mid'], below: ['Below break-even', 'fail'], uncertain: ['Economics uncertain', 'muted'] };
function healthText(h) {
  const d = `ROAS ${R.xroas(h.prev.roas)} → ${R.xroas(h.cur.roas)}, CPA ${R.money(h.prev.cpa)} → ${R.money(h.cur.cpa)}`;
  const ctr = h.c0 != null && h.c1 != null ? `, link CTR ${h.c0.toFixed(2)}% → ${h.c1.toFixed(2)}%` : '';
  const c = h.creative === 'none' ? `Needs at least $50 spend in each of the two weeks to judge.`
    : h.creative === 'healthy' ? `No meaningful decline (${d}${ctr}).`
    : h.creative === 'cooling' ? `Recent CPA up and ROAS down (${d}${ctr}); monitor. Not enough evidence of creative fatigue.`
    : h.creative === 'scaling' ? `Numbers dipped (${d}${ctr}) because Meta spent ${Math.round((h.cur.spend / h.prev.spend - 1) * 100)}% more (${R.money0(h.prev.spend)} → ${R.money0(h.cur.spend)}). More spend reaches people less likely to buy, so CTR and ROAS drop. That's normal when an ad gets more budget, not wear-out. Fatigue is numbers falling while spend stays about the same.`
    : `${d}${ctr}, and the last 3 days are still weaker. Your call whether to mark it fatiguing.`;
  const m = !h.econSet ? 'Costs not set for this product.'
    : h.v && !h.v.missing ? `${R.xroas(h.cur.roas)} vs ${R.xroas(h.v.be.roas)} break-even (estimate).`
    : h.money === 'below' ? `${R.money(h.cur.spend)} spent with no purchases.` : 'Too little spend to tell.';
  return { c: c + (h.limited && h.creative !== 'none' ? ' Limited evidence: fewer than 5 purchases in the last 7 days.' : ''), m };
}
// Real frequency from whole-period exports (no daily breakdown). Only compared across equal-length periods.
function freqCheckpoints(ad) {
  const list = ((ad.tags || {}).freq || []).slice().sort((a, b) => String(b.to).localeCompare(String(a.to)));
  const byLen = new Map();
  for (const f of list) { const n = R.daysBetween(f.from, f.to) + 1; if (!byLen.has(n)) byLen.set(n, []); if (byLen.get(n).length < 2) byLen.get(n).push(f); }
  return [...byLen.entries()].sort((a, b) => a[0] - b[0]);
}
// Plain-language read of an ad that's spending: how it's doing overall, this week, why, and what I'd do.
// Suggestions only. Nothing is paused or moved.
function adVerdict(ad, data, product) {
  const h = mainHealth(ad, data, product);
  if (!h || h.cur.spend < 15) return null;
  const pc = (a, b) => (a != null && b ? (a / b - 1) * 100 : null);
  const cpm = (t) => (t.impressions ? t.spend / t.impressions * 1000 : null);
  const conv = (t) => (t.link_clicks ? t.purchases / t.link_clicks * 100 : null);
  const be = h.opBE, W = h.cur, P = h.prev, life = h.life;
  const why = [];
  const sp = pc(W.spend, P.spend);
  if (P.spend >= 20 && sp >= 30) why.push(`Meta spent ${Math.round(sp)}% more than the week before (${R.money0(W.spend)} vs ${R.money0(P.spend)}). ROAS usually drops when spend jumps.`);
  const cm = pc(cpm(W), cpm(P));
  if (cm != null && P.spend >= 20 && cm >= 20) why.push(`Showing the ad got ${Math.round(cm)}% more expensive (CPM ${R.money(cpm(P))} → ${R.money(cpm(W))}). That's usually the market, not your ad.`);
  const ctrCh = pc(h.c1, h.c0);
  const roasDown = h.roasDown != null && h.roasDown >= 15;
  if (ctrCh != null && roasDown && ctrCh > -10) why.push(`People still click (link CTR ${h.c0.toFixed(2)}% → ${h.c1.toFixed(2)}%), but fewer of them buy${conv(P) != null && conv(W) != null ? ` (${conv(P).toFixed(1)}% → ${conv(W).toFixed(1)}% of clicks)` : ''}. That points to the market, the site or the offer, not a worn-out ad.`);
  if (ctrCh != null && ctrCh <= -20) why.push(sp >= 50 ? `Fewer people click (link CTR ${h.c0.toFixed(2)}% → ${h.c1.toFixed(2)}%), which is expected when spend jumps: Meta is showing it to new, colder people. Not a sign of wear-out.` : `Fewer people click (link CTR ${h.c0.toFixed(2)}% → ${h.c1.toFixed(2)}%) while spend stayed about the same. That's how an ad wearing out usually starts.`);
  if (W.purchases < 5) why.push(`Only ${W.purchases} buy${W.purchases === 1 ? '' : 's'} this week, so one or two orders swing these numbers a lot.`);
  const week = h.money, prevB = h.prevBand, lifeB = h.lifeBand;
  const lifeTxt = life.spend ? `Over its life: ${R.xroas(life.roas)} on ${R.money0(life.spend)} (${life.purchases} buys)${be ? `, ${lifeB === 'above' ? 'above' : lifeB === 'below' ? 'below' : 'around'} break-even (${R.xroas(be)})` : ''}.` : '';
  const weekTxt = `This week (${R.shortDate(h.w.a)} to ${R.shortDate(h.w.end)}): ${R.xroas(W.roas)}${P.spend ? `, the week before ${R.xroas(P.roas)}` : ''}.`;
  const bench = data.ads.filter((a) => a.product_id === ad.product_id && a.stage === 'bench');
  const benchTxt = bench.length ? ` Your Bench has ${bench.map((a) => displayName(a)).slice(0, 2).join(' and ')}.` : ' Your Bench is empty, so start a test now.';
  let tone, head, todo;
  if (!be) { tone = 'live'; head = 'Costs not set for this product'; todo = 'Add the product cost in Rules to see whether it makes money.'; }
  else if (week === 'above') { tone = 'good'; head = h.creative === 'scaling' ? 'Doing well, even with more spend' : h.creative === 'cooling' ? 'Still making money, a bit weaker than last week' : 'Doing well'; todo = h.creative === 'scaling' ? 'Leave it alone. A dip after a spend jump is normal; judge it after a steady week.' : 'Leave it alone.'; }
  else if (week === 'near') { tone = 'warn'; head = 'Around break-even this week'; todo = 'Hold and check again in a few days. No changes needed yet.'; }
  else if (week === 'below' && prevB === 'below') { tone = 'bad'; head = 'Losing money two weeks in a row'; todo = 'Time to act: lower its spend, or pause it and bring in your best Bench ad.' + benchTxt; }
  else if (week === 'below' && lifeB === 'below') { tone = 'bad'; head = 'Losing money this week and overall'; todo = 'Consider turning it off.' + benchTxt; }
  else if (week === 'below') { tone = 'warn'; head = 'Bad week, but this ad has made money before'; todo = "Hold. Don't kill a proven ad on one bad week, especially while Meta is choppy. If next week is also under break-even, lower its spend or swap in a Bench ad." + (sp >= 30 ? " Don't let its budget grow until it recovers." : ''); }
  else { tone = 'live'; head = 'Not enough sales this week to judge'; todo = 'Wait for more data.'; }
  if (h.creative === 'fatigue') { tone = tone === 'good' ? 'warn' : tone; todo += ' Signs it is wearing out: get a replacement ready from the Bench.'; }
  return { tone, head, lifeTxt, weekTxt, why, todo };
}
function VerdictPanel({ ad, data, product }) {
  const v = adVerdict(ad, data, product); if (!v) return null;
  return html`<div class=${'panel verdict v-' + v.tone}><h2>What's going on</h2>
    <div class=${'status ' + v.tone}><b>${v.head}</b></div>
    <div class="small">${v.lifeTxt} ${v.weekTxt}</div>
    ${v.why.length > 0 && html`<div class="small"><b>Why it might be</b><ul style="margin:4px 0 0;padding-left:18px">${v.why.map((x) => html`<li>${x}</li>`)}</ul></div>`}
    <div class="small"><b>What I'd do:</b> ${v.todo}</div>
    <div class="tiny muted">A suggestion from your numbers. Nothing changes until you act.</div></div>`;
}

// Main plan: one card on the Board that reads Main as a whole and lists what to do, in order.
// Suggestions only. Nothing changes in Meta or in the app until you act.
const BF_DAY = '2026-11-25'; // Black Friday sale runs Nov 25 to the morning of Dec 1
// Every row the Main campaign spent for this product (any ad, including ones since turned off), test rows left out.
// One definition, so Main plan, day-by-day and the scale planner all show the same Main number.
function mainCampaignRows(data, product) {
  const tests = data.tests.filter((t) => t.stage === 1 && t.product_id === product.id && t.start_date);
  const inTest = (ad, d) => tests.some((t) => t.ad_id === ad.id && d >= ((t.conditions || {}).spendFrom || t.start_date) && (t.status === 'active' || d <= R.addDays(t.start_date, (t.planned_days || 7) - 1)));
  return data.ads.filter((a) => a.product_id === product.id && a.stage !== 'seasonal').flatMap((ad) => rowsForAd(ad, data.meta_days).filter((r) => !(/test/i.test(r.campaign || '') || inTest(ad, r.day))));
}
function mainPlan(data, product) {
  const w = healthWindow(data); if (!w) return null;
  const econ = R.econOf(product), be = econ.opBE, rules = R.rulesOf(product);
  const main = data.ads.filter((a) => a.product_id === product.id && a.stage === 'main');
  const per = main.map((ad) => ({ ad, h: mainHealth(ad, data, product) })).filter((x) => x.h);
  const mRows = mainCampaignRows(data, product);
  const tot = (k) => sumRows(mRows.filter((r) => (k === 'cur' ? r.day >= w.a && r.day <= w.end : r.day >= w.pb && r.day <= w.pe)));
  const cur = tot('cur'), prev = tot('prev');
  const bandOf = (t) => (!be || !t.spend ? null : t.roas >= be * 1.05 ? 'above' : t.roas <= be * 0.95 ? 'below' : 'near');
  const nowB = bandOf(cur), prevB = bandOf(prev);
  // Calendar weeks (Mon–Sun), the way you think about weeks: this week so far and last week.
  const td = R.parseDay(R.today()), mon = R.addDays(R.today(), -((td.getDay() + 6) % 7));
  const span = (a, b) => sumRows(mRows.filter((r) => r.day >= a && r.day <= b));
  const thisWk = mon <= w.end ? { ...span(mon, w.end), from: mon, to: w.end } : null;
  const lastWk = { ...span(R.addDays(mon, -7), R.addDays(mon, -1)), from: R.addDays(mon, -7), to: R.addDays(mon, -1) };
  const thisB = thisWk && thisWk.spend >= 30 ? bandOf(thisWk) : null;
  // Did every Main ad drop together? Then it's most likely Meta / the market, not one ad.
  const both = per.filter((x) => x.h.cur.spend > 0 && x.h.prev.spend > 0 && x.h.prev.roas);
  const market = both.length >= 2 && both.every((x) => (x.h.cur.roas || 0) <= x.h.prev.roas * 0.85);
  const ads = per.filter((x) => x.h.cur.spend > 0).map((x) => ({ ad: x.ad, roas: x.h.cur.roas, prev: x.h.prev.roas, spend: x.h.cur.spend, band: x.h.money })).sort((a, b) => (a.roas || 0) - (b.roas || 0));
  const weak = ads.find((x) => x.band === 'below');
  const bench = data.ads.filter((a) => a.product_id === product.id && a.stage === 'bench').map((a) => { const t = lastStage1(a, data), r = t && runsFor(t, a, data); return { a, r, score: r ? (r.full.roas || 0) : 0 }; }).sort((x, y) => y.score - x.score);
  const best = bench[0];
  // Budget call
  let budget;
  if (!main.length) budget = { call: 'Fill Main', tone: 'bad', why: 'Nothing is in Main. Put your best Bench ad in.' };
  else if (!cur.spend) budget = { call: 'No data', tone: 'live', why: 'No Main spend in your files for the last 7 days.' };
  else if (nowB === 'below' && prevB === 'below') budget = { call: `Lower ~${rules.raiseStep}%`, tone: 'bad', why: 'Under break-even two weeks in a row.' };
  else if (nowB === 'below') budget = { call: 'Hold', tone: 'warn', why: market ? 'One bad week, and every Main ad fell together, so it looks like Meta, not your ads.' : 'One bad week. Lower it only if next week is also under.' };
  else if (nowB === 'near') budget = { call: 'Hold', tone: 'warn', why: 'Around break-even.' };
  else budget = { call: 'Leave it', tone: 'good', why: 'Making money this week.' };
  // Scale planner: can Main go up ~20% today? Every check has to pass.
  const l3 = sumRows(mRows.filter((r) => r.day > R.addDays(w.end, -3) && r.day <= w.end));
  const dDay = (d) => String(d.day || d.created_at || '').slice(0, 10);
  const raises = data.decisions.filter((d) => d.product_id === product.id && d.kind === 'budget').map(dDay).filter(Boolean).sort();
  const lastRaise = raises[raises.length - 1], sinceRaise = lastRaise ? R.daysBetween(lastRaise, R.today()) : null;
  const added = data.decisions.filter((d) => d.product_id === product.id && d.kind === 'move' && /Main/.test(d.choice || '') && !/Turned off/.test(d.choice || '')).map(dDay).filter(Boolean).sort().pop();
  const sinceAdd = added ? R.daysBetween(added, R.today()) : null;
  const alarms = spendAlarms(data).filter((a) => a.pid === product.id || (a.adId && (data.ads.find((x) => x.id === a.adId) || {}).product_id === product.id));
  const setB = R.num((product.rules || {}).mainBudget), perDay = setB || cur.spend / 7;
  const bw = rules.budgetWait || 5, aw = rules.mainAdWait || 5, ago = (d) => (d === 0 ? 'today' : d === 1 ? 'yesterday' : `${d} days ago`);
  // Checks in order of importance. Must-haves (*) all have to pass; the last one only decides 20% vs a smaller 10% step.
  const scaleChecks = [
    // Without the real budget, any raise would be worked out from a guess, so it comes first.
    [!!setB, setB ? `Main budget set (${R.money0(setB)}/day)` : 'Main budget not set in the app: set it first so the raise is worked out from the real budget', true],
    [nowB === 'above', `Last 7 days above break-even (${R.xroas(cur.roas)} vs ${R.xroas(be)})`, true],
    [l3.spend > 0 && l3.roas >= be, `Last 3 days holding above break-even (${R.xroas(l3.roas)})`, true],
    [!alarms.length, alarms.length ? 'A spend alarm is open (see Overview)' : 'No spend alarms', true],
    [sinceRaise == null || sinceRaise >= bw, sinceRaise == null ? 'No budget change logged yet' : sinceRaise >= bw ? `Last budget change ${sinceRaise} days ago` : `Budget changed ${ago(sinceRaise)} (wait at least ${bw} days between changes: ${bw - sinceRaise} more)`, true],
    [sinceAdd == null || sinceAdd >= aw, sinceAdd == null ? 'No ad added to Main recently' : sinceAdd >= aw ? `Last ad added to Main ${sinceAdd} days ago` : `Ad added to Main ${ago(sinceAdd)} (let it settle at least ${aw} days: ${aw - sinceAdd} more)`, true],
    [!R.isWeekendLock(), R.isWeekendLock() ? 'Weekend lock (your rule: no budget changes Fri night to Sun)' : 'Not the weekend lock', true],
    [prevB === 'above', `The week before was also above break-even (${R.xroas(prev.roas)})`, false],
  ];
  const musts = scaleChecks.filter((c) => c[2]), mustOk = musts.filter((c) => c[0]).length, extraOk = scaleChecks.filter((c) => !c[2]).every((c) => c[0]);
  const stepNow = mustOk === musts.length ? (extraOk ? rules.raiseStep : Math.round(rules.raiseStep / 2)) : 0;
  const scale = main.length && cur.spend ? { needBudget: !setB, ok: stepNow > 0, half: stepNow > 0 && !extraOk, checks: scaleChecks, mustOk, mustN: musts.length, perDay, to: perDay * (1 + (stepNow || rules.raiseStep) / 100), step: stepNow || rules.raiseStep, full: rules.raiseStep, lastRaise } : null;
  if (scale && scale.ok) budget = { call: `Can raise ${scale.step}%`, tone: 'good', why: scale.half ? 'Making money and holding, but only one good week, so a smaller step.' : 'Making money two weeks running and holding.' };
  // A new ad went into Main in the last 7 days: that's the swap already happening, so give it a week before suggesting another.
  const freshMain = main.map((a) => ({ a, d: mainSinceOf(a, data) })).filter((x) => x.d && x.d >= R.addDays(R.today(), -6)).sort((x, y) => y.d.localeCompare(x.d))[0] || null;
  const thisGood = thisWk && thisWk.spend >= 30 && bandOf(thisWk) !== 'below';
  const swapNow = nowB === 'below' && !freshMain && !market && !thisGood && (prevB === 'below' || (weak && per.find((x) => x.ad === weak.ad).h.prevBand === 'below'));
  // Testing: one testing campaign for every product, so slots are shared
  const slots = rules.slots, used = testingCount(data), free = Math.max(0, slots - used);
  const usedBy = [...new Set(data.ads.filter((a) => a.stage === 'testing').map((a) => (data.products.find((p) => p.id === a.product_id) || {}).name))].filter(Boolean);
  const next = data.ads.filter((a) => a.product_id === product.id && a.stage === 'next').length;
  const lastLaunch = R.addDays(BF_DAY, -16), daysLeft = R.daysBetween(R.today(), lastLaunch);
  // Detail lines (Show details)
  const steps = [];
  steps.push({ tone: budget.tone, text: `Budget: ${budget.call}. ${budget.why} Main made ${R.xroas(cur.roas)} on ${R.money0(cur.spend)} in the last 7 days (${R.shortDate(w.a)} to ${R.shortDate(w.end)}); the week before ${R.xroas(prev.roas)}. Break-even ${R.xroas(be)}.` });
  if (weak) steps.push({ tone: 'warn', ad: weak.ad, text: `${displayName(weak.ad)} is the weakest in Main (${R.xroas(weak.roas)} on ${R.money0(weak.spend)}).${market ? ' The others dropped too, so this is likely the market; keep an eye on it rather than act.' : ''}` });
  if (best) steps.push({ tone: 'live', ad: best.a, text: freshMain ? `${displayName(best.a)} is ready on the Bench. You just added ${displayName(freshMain.a)} to Main (${mdLabel(freshMain.d)}), so wait until ${mdLabel(R.addDays(freshMain.d, 7))} before adding another: each new ad restarts Meta's learning.` : swapNow ? `Swap in ${displayName(best.a)} (full run ${R.xroas(best.r && best.r.full.roas)}). Main has been losing money two weeks, so restarting Meta's learning is worth it.` : `${displayName(best.a)} is ready on the Bench (full run ${R.xroas(best.r && best.r.full.roas)}). Swap it in only if Main stays under break-even next week, since adding an ad restarts Meta's learning.` });
  steps.push({ tone: free ? 'warn' : 'good', text: free ? `${free} of ${slots} test slots free; Up Next has ${next} ${product.name} ad${next === 1 ? '' : 's'}.${free > next ? ` Make ${free - next} more.` : ''}` : used > slots ? `${used} tests live, ${used - slots} over your ${slots} slots${usedBy.length ? ` (${usedBy.join(', ')})` : ''}.` : `All ${slots} test slots in use${usedBy.length ? ` (${usedBy.join(', ')})` : ''}.` });
  if (daysLeft >= 0) steps.push({ tone: 'live', text: `Black Friday: last regular test batch by ${R.shortDate(lastLaunch)} (${daysLeft} days left), so new winners are proven before the sale. Sale ads themselves go live Nov 25.` });
  if (new Date().getDay() === 5) steps.push({ tone: 'live', text: `It's Friday: if Main is weak, lowering it ~30% before the weekend lock limits weekend overspending.` });
  const d7 = `the last 7 days (${R.shortDate(w.a)} to ${R.shortDate(w.end)})`;
  const better = thisB && thisB !== 'below' && nowB === 'below';
  const head = budget.tone === 'good' ? 'Main is making money.'
    : freshMain && nowB === 'below' ? `Under break-even over ${d7}, but you put ${displayName(freshMain.a)} in Main ${mdLabel(freshMain.d)}. Give it until ${mdLabel(R.addDays(freshMain.d, 7))} before swapping anything else. Hold.`
    : better ? `Under break-even over ${d7}, but this week is starting better (${R.xroas(thisWk.roas)} since Monday). Hold.`
    : nowB === 'below' && market ? `Under break-even over ${d7}, and every Main ad dropped together, so it looks like Meta. Hold.`
    : nowB === 'below' && swapNow ? 'Main has lost money two weeks running. Time to act.'
    : nowB === 'below' ? `Under break-even over ${d7}. Hold for now.`
    : nowB === 'near' ? `Around break-even over ${d7}.` : budget.why;
  return { head, w, cur, prev, be, nowB, prevB, thisWk, lastWk, thisB, market, ads, weak, best, swapNow, budget, slots, used, free, usedBy, next, lastLaunch, daysLeft, steps, mainCount: main.length, scale };
}

function ScaleRow({ s, product, reload, say, setModal }) {
  const [why, setWhy] = useState(false);
  const fail = s.checks.find((c) => !c[0] && c[2]);
  const log = () => setModal({ type: BudgetForm, props: { productId: product.id, suggest: s.to } });
  if (s.needBudget) return html`<div class="status small warn"><div class="row" style="gap:8px;flex-wrap:wrap"><span class="grow"><b>Set the Main budget first.</b> ${product.name} has ads running in Main, but the app doesn't know the campaign's daily budget, so it can't tell you how much to raise. Put in what Meta is set to now.</span><button class="btn sm primary" onClick=${() => setModal({ type: BudgetForm, props: { productId: product.id } })}>Set Main budget</button></div></div>`;
  const STAR = 'Must-have: every starred check has to pass before raising. The unstarred one only decides the size: 20% if it passes, 10% if not.';
  return html`<div class=${'status small ' + (s.ok ? 'good' : 'live')}><div class="row" style="gap:8px;flex-wrap:wrap"><span class="grow">Raise Main today? <b>${s.ok ? `Yes, ${s.step}%` : 'Not today'}</b> · <span class=${s.mustOk === s.mustN ? 'good' : ''}>${s.mustOk} of ${s.mustN} must-haves<span style="cursor:help" title=${STAR} onClick=${() => say(STAR)}>*</span></span>${s.ok ? ` · ${R.money0(s.perDay)}/day → ${R.money0(s.to)}/day${s.half ? ' (smaller step: only one good week)' : ''}` : ` · ${fail[1]}`}</span>
    <button class="link small" onClick=${() => setWhy(!why)}>${why ? 'Hide' : 'Why'}</button>${s.ok && html`<button class="btn sm" onClick=${log}>I raised it: update budget</button>`}</div>
    ${why && html`<div class="stack" style="gap:2px;margin-top:6px">${s.checks.map(([ok, t, must]) => html`<div><span class=${ok ? 'good' : 'bad'}>${ok ? '✓' : '✗'}</span> ${t}${must ? html`<span class="muted" style="cursor:help" title=${STAR}>*</span>` : html` <span class="tiny muted">(decides 20% vs 10%)</span>`}</div>`)}
      <div class="tiny muted">Most important first. * = must pass. ${s.lastRaise ? `Last raise logged ${R.shortDate(s.lastRaise)}.` : ''}</div></div>`}</div>`;
}
// Product day by day: everything this product's ads spent and sold, split into Main and Testing.
// Testing = rows from a campaign with "test" in its name, or an ad that was in its Stage 1 test that day.
// 7 / 30 days: a stick per day going up or down from break-even (All = a blue Main and a pink Testing stick side by side).
// Weeks: Main and Testing bars side by side for each week (Monday to Sunday), ROAS on top.
const PD_MAIN = '#3D8BFF', PD_TEST = '#C2669E';
function ProductDaily({ data, product }) {
  const [rng, setRng0] = useState(() => { try { return localStorage.getItem('adlab-pd-rng') || '7'; } catch (e) { return '7'; } });
  const [scope, setScope0] = useState(() => { try { return localStorage.getItem('adlab-pd-scope') || 'all'; } catch (e) { return 'all'; } });
  const [hi, setHi] = useState(null); const [box, W] = useWidth();
  const setRng = (v) => { setRng0(v); setHi(null); try { localStorage.setItem('adlab-pd-rng', v); } catch (e) {} };
  const setScope = (v) => { setScope0(v); setHi(null); try { localStorage.setItem('adlab-pd-scope', v); } catch (e) {} };
  const [open, setOpen0] = useState(() => { try { return localStorage.getItem('adlab-pd-open') !== '0'; } catch (e) { return true; } });
  const setOpen = (v) => { setOpen0(v); try { localStorage.setItem('adlab-pd-open', v ? '1' : '0'); } catch (e) {} };
  const w = healthWindow(data); if (!w) return null;
  const be = R.econOf(product).opBE;
  const ads = data.ads.filter((a) => a.product_id === product.id && a.stage !== 'seasonal');
  const tests = data.tests.filter((t) => t.stage === 1 && t.product_id === product.id && t.start_date);
  const inTest = (ad, d) => tests.some((t) => t.ad_id === ad.id && d >= ((t.conditions || {}).spendFrom || t.start_date) && (t.status === 'active' || d <= R.addDays(t.start_date, (t.planned_days || 7) - 1)));
  const z = () => ({ spend: 0, revenue: 0, purchases: 0 });
  const byDay = new Map();
  for (const ad of ads) for (const r of rowsForAd(ad, data.meta_days)) {
    if (r.day > w.end) continue;
    const x = byDay.get(r.day) || { main: z(), test: z() }; byDay.set(r.day, x);
    const g = /test/i.test(r.campaign || '') || inTest(ad, r.day) ? x.test : x.main;
    g.spend += +r.spend || 0; g.revenue += +r.revenue || 0; g.purchases += +r.purchases || 0;
  }
  const add = (a, b) => ({ spend: a.spend + b.spend, revenue: a.revenue + b.revenue, purchases: a.purchases + b.purchases });
  const dayOf = (d) => byDay.get(d) || { main: z(), test: z() };
  const weeksMode = rng === 'wk';
  // what the chart shows: days (7 or 30) or weeks
  let items = [];
  if (!weeksMode) {
    const n = +rng || 7, from = R.addDays(w.end, -(n - 1));
    for (let i = 0; i < n; i++) { const d = R.addDays(from, i), x = dayOf(d); items.push({ key: d, a: d, b: d, main: x.main, test: x.test }); }
  } else {
    const spentDays = [...byDay.keys()].filter((d) => { const x = byDay.get(d); return x.main.spend + x.test.spend > 0; }).sort();
    if (spentDays.length) {
      const mon = (d) => R.addDays(d, -((R.parseDay(d).getDay() + 6) % 7));
      let k = 0;
      for (let a = mon(spentDays[0]); a <= w.end; a = R.addDays(a, 7)) {
        k++; const end = R.addDays(a, 6), b = end < w.end ? end : w.end; let m = z(), t = z();
        for (let d = a; d <= b; d = R.addDays(d, 1)) { const x = dayOf(d); m = add(m, x.main); t = add(t, x.test); }
        items.push({ key: a, a, b, wk: k, partial: end > w.end, main: m, test: t });
      }
      items = items.slice(-(W < 520 ? 4 : 6));
    }
  }
  items.forEach((it) => { it.all = add(it.main, it.test); });
  const n = items.length;
  const from = n ? items[0].a : w.end, to = w.end;
  const M = items.reduce((s, x) => add(s, x.main), z()), Tt = items.reduce((s, x) => add(s, x.test), z()), all = add(M, Tt);
  if (!all.spend) return null;
  const ro = (t) => (t.spend ? R.xroas(t.revenue / t.spend) : '—');
  const rv = (t) => (t.spend > 0 ? t.revenue / t.spend : null);
  const tone = (r) => (!be || r >= be ? 'var(--pass)' : r >= be * 0.95 ? 'var(--mid)' : 'var(--fail)');
  // 7 days = a line (one ROAS a day) with spend bars under it; 30 days = sticks from break-even; on a phone the 30-day All view is one stick a day.
  const lineMode = !weeksMode && n <= 7, phoneAll = !weeksMode && !lineMode && scope === 'all' && W < 600;
  const both = [['main', PD_MAIN], ['test', PD_TEST]];
  const ser = lineMode || phoneAll ? [[scope, null]] : scope === 'all' ? both : [[scope, null]];
  const shown = items.flatMap((x) => ser.map(([k]) => rv(x[k]))).filter((v) => v != null);
  const rMax = Math.max(1, Math.min(Math.max(0, ...shown), be ? be * 2.5 : 8), be || 0) * 1.12;
  // layout
  const P = lineMode ? 44 : 8, PR = lineMode ? 8 : be ? (W < 500 ? 46 : 78) : 8, T = lineMode ? 16 : 24, Hc = lineMode ? 120 : weeksMode ? 170 : 160, G2 = 22, H2 = 60, B = lineMode ? 22 : 32, H = T + Hc + (lineMode ? G2 + H2 : 0) + B, step = (W - P - PR) / Math.max(1, n), x = (i) => P + step * (i + 0.5);
  const yR = (v) => T + Hc * (1 - Math.min(Math.max(v, 0), rMax) / rMax), base = be ? yR(be) : yR(0);
  const move = (e) => { const r = e.currentTarget.getBoundingClientRect(); const i = Math.floor((e.clientX - r.left - P) / step); setHi(i >= 0 && i < n ? i : null); };
  const fade = (i) => (hi == null || hi === i ? 1 : 0.4);
  const longNums = !weeksMode && n <= 7, dec1 = (v) => (v >= 10 ? Math.round(v) + '' : v.toFixed(1));
  const numsOn = weeksMode || (ser.length > 1 ? n <= 7 : step >= 22);
  // the color key, top right
  const key = lineMode || weeksMode || ser.length > 1
    ? (lineMode ? both : ser).map(([k, c]) => html`<span class="pdkey"><i style=${'background:' + (c || (k === 'main' ? PD_MAIN : PD_TEST))}></i>${k === 'main' ? 'Main' : 'Testing'}</span>`)
    : [['var(--pass)', 'above break-even'], ['var(--mid)', 'close'], ['var(--fail)', 'below']].map(([c, l]) => html`<span class="pdkey"><i style=${'background:' + c + ';border-radius:50%'}></i>${l}</span>`);
  // tapped day or week
  const h = hi != null ? items[hi] : null;
  const part = (l, t) => html`${l} ${R.money0(t.spend)} (${Math.round(t.purchases)} buys, <b style=${t.spend ? 'color:' + tone(t.revenue / t.spend) : ''}>${ro(t)}</b>)`;
  const info = h ? html`<b>${weeksMode ? `Week ${h.wk} · ${mdLabel(h.a)} – ${mdLabel(h.b)}${h.partial ? ' (so far)' : ''}` : longDate(h.a)}</b> · ${part('Main', h.main)} · ${h.test.spend ? part('Testing', h.test) : 'no test'}${scope === 'all' && h.main.spend && h.test.spend ? html` · together <b>${ro(add(h.main, h.test))}</b>` : ''}`
    : html`<span class="muted">Tap a ${weeksMode ? 'week' : 'day'} for its numbers.</span>`;
  // one stick from break-even to the day's ROAS
  const stick = (cx, v, c, i, wdt, r, numC) => {
    const y = yR(v), below = be && v < be;
    return html`<g opacity=${fade(i)}><line x1=${cx} x2=${cx} y1=${base} y2=${y} stroke=${c} stroke-width=${wdt} stroke-linecap="round" /><circle cx=${cx} cy=${y} r=${r} fill=${c} />
      ${numsOn && html`<text x=${cx} y=${below ? y + r + 11 : y - r - 4} class="ax" text-anchor="middle" style=${'font-weight:700;fill:' + (numC || 'var(--ink)')}>${longNums && (scope !== 'all' || step >= 90) ? R.xroas(v) : dec1(v)}</text>`}</g>`;
  };
  const dayChart = () => {
    const off = ser.length > 1 ? Math.min(n <= 7 ? 18 : 5, step * 0.22) : 0, wdt = n <= 7 ? 4 : step >= 18 ? 3 : 2, r = n <= 7 ? 5.5 : step >= 18 ? 4 : 3;
    const lblEvery = step >= 18 ? 1 : Math.ceil(18 / step);
    return html`${items.map((it, i) => ser.map(([k, c], j) => { const v = rv(it[k]); if (v == null) return null; const cx = x(i) + (ser.length > 1 ? (j ? off : -off) : 0); return stick(cx, v, c || tone(v), i, wdt, r, c || null); }))}
      ${items.map((it, i) => (n - 1 - i) % lblEvery === 0 && html`<text x=${x(i)} y=${H - 18} class="ax" text-anchor="middle" style="fill:var(--ink)">${n <= 7 ? R.parseDay(it.a).toLocaleDateString('en-US', { weekday: 'short' }) : 'SMTWTFS'[R.parseDay(it.a).getDay()]}</text><text x=${x(i)} y=${H - 5} class="ax" text-anchor="middle">${n <= 7 ? mdLabel(it.a) : +it.a.slice(8)}</text>`)}`;
  };
  const weekChart = () => {
    const y0 = yR(0), single = scope !== 'all', bw = Math.max(8, Math.min(single ? 48 : 40, step * (single ? 0.42 : 0.3))), gap = 3;
    return html`${items.map((it, i) => html`<g opacity=${fade(i)}>${ser.map(([k], j) => {
        const v = rv(it[k]), c = k === 'main' ? PD_MAIN : PD_TEST, cx = single ? x(i) : x(i) + (j ? bw / 2 + gap : -bw / 2 - gap);
        if (v == null) return html`<text x=${cx} y=${y0 - 6} class="ax" text-anchor="middle">${k === 'test' ? 'no test' : 'no Main'}</text>`;
        return html`<rect x=${cx - bw / 2} y=${yR(v)} width=${bw} height=${Math.max(2, y0 - yR(v))} rx="4" fill=${c} opacity=".92" /><text x=${cx} y=${yR(v) - 5} class="ax" text-anchor="middle" style="font-weight:700;fill:var(--ink)">${step < 90 && !single ? dec1(v) : R.xroas(v)}</text>`; })}
        <line x1=${x(i) - Math.min(step * 0.42, 70)} x2=${x(i) + Math.min(step * 0.42, 70)} y1=${y0} y2=${y0} class="grid" /></g>`)}
      ${items.map((it, i) => html`<text x=${x(i)} y=${H - 18} class="ax" text-anchor="middle" style="fill:var(--ink);font-weight:700">Week ${it.wk}</text><text x=${x(i)} y=${H - 5} class="ax" text-anchor="middle">${mdLabel(it.a)}${it.partial ? (step >= 80 ? ' so far' : '*') : ''}</text>`)}`;
  };
  const lineChart = () => {
    const k = ser[0][0], vals = items.map((it) => it[k]), lc = k === 'main' ? PD_MAIN : k === 'test' ? PD_TEST : '#8A94A6';
    const top2 = T + Hc + G2, sMax = Math.max(1, ...items.map((d) => d.all.spend)) * 1.1, yS = (v) => top2 + H2 * (1 - v / sMax), bw = Math.max(4, Math.min(22, step * 0.5)), bot = top2 + H2;
    const pts = vals.map((v, i) => (v.spend > 0 ? `${x(i)},${yR(rv(v))}` : null)).filter(Boolean).join(' ');
    return html`<text x=${P} y=${T - 5} class="ax">ROAS${k === 'all' ? ' · Main + Testing' : k === 'main' ? ' · Main' : ' · Testing'}</text>
      ${[0, rMax / 1.12].map((v) => html`<line x1=${P} x2=${W - PR} y1=${yR(v)} y2=${yR(v)} class="grid" /><text x=${P - 6} y=${yR(v) + 4} class="ax" text-anchor="end">${v.toFixed(1)}x</text>`)}
      <polyline points=${pts} fill="none" stroke=${lc} stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" />
      ${vals.map((v, i) => v.spend > 0 && html`<g opacity=${fade(i)}><circle cx=${x(i)} cy=${yR(rv(v))} r="5.5" fill=${tone(rv(v))} stroke="var(--panel)" stroke-width="2" /><text x=${x(i)} y=${yR(rv(v)) - 10} class="ax" text-anchor="middle" style="fill:var(--ink);font-weight:700">${step >= 60 ? R.xroas(rv(v)) : dec1(rv(v))}</text></g>`)}
      <text x=${P} y=${top2 - 6} class="ax">Spend each day</text><text x=${P - 6} y=${top2 + 8} class="ax" text-anchor="end">${R.money0(sMax / 1.1)}</text>
      <line x1=${P} x2=${W - PR} y1=${bot} y2=${bot} class="grid" />
      ${items.map((d, i) => html`<g opacity=${fade(i)}>${d.main.spend > 0 && html`<rect x=${x(i) - bw / 2} y=${yS(d.main.spend)} width=${bw} height=${Math.max(1, bot - yS(d.main.spend))} fill=${PD_MAIN} />`}${d.test.spend > 0 && html`<rect x=${x(i) - bw / 2} y=${yS(d.all.spend)} width=${bw} height=${Math.max(1, yS(d.main.spend) - yS(d.all.spend))} fill=${PD_TEST} />`}</g>`)}
      ${items.map((d, i) => html`<text x=${x(i)} y=${H - 6} class="ax" text-anchor="middle">${step >= 80 ? R.parseDay(d.a).toLocaleDateString('en-US', { weekday: 'short' }) + ' ' : ''}${mdLabel(d.a)}</text>`)}`;
  };
  const cap = weeksMode
    ? `Each week runs Monday to Sunday${items.some((x) => x.partial) ? '; * or "so far" = this week isn’t finished' : ''}. Bars show ROAS for the week; the dashed line is break-even. Week 1 is the first week this product spent.`
    : lineMode ? `Top: ROAS each day${scope === 'all' ? ' (Main and Testing together)' : ''}, dots green above break-even, yellow close, red below. Bottom: spend each day, blue = Main and pink = Testing stacked into the day’s total.`
    : phoneAll ? 'One stick per day (Main and Testing together) so the phone isn’t crowded: up from break-even = made money, down = lost. Tap a day to see Main and Testing apart; on a computer they show side by side.'
    : scope === 'all' ? `Blue stick = Main, pink stick = Testing, going up from break-even when it made money and down when it didn’t.${n > 7 ? ' Tap a day for the numbers.' : ''} Days with no test only have the blue one.`
    : scope === 'test' ? 'Only tests. No stick = no test running that day. Tests run on small budgets, so single days swing a lot; judge a test on its whole test, not one day.'
    : 'Only Main. Up from break-even = made money that day, down = lost money.';
  return html`<section class="panel">
    <div class="row" style="gap:8px;flex-wrap:wrap"><h2 style="margin:0">${product.name} · ${weeksMode ? 'week by week' : 'day by day'}</h2><span class="spacer"></span>
      <div class="seg sm" role="group" aria-label="Show">${[['all', 'All'], ['main', 'Main'], ['test', 'Testing']].map(([k, l]) => html`<button class=${scope === k ? 'on' : ''} onClick=${() => setScope(k)}>${l}</button>`)}</div>
      <div class="seg sm" role="group" aria-label="Range" style="grid-template-columns:repeat(3,auto)">${[['7', '7 days'], ['30', '30 days'], ['wk', 'Weeks']].map(([k, l]) => html`<button class=${rng === k ? 'on' : ''} onClick=${() => setRng(k)}>${l}</button>`)}</div>
      <button class="link small" onClick=${() => setOpen(!open)}>${open ? 'Hide chart' : 'Show chart'}</button></div>
    <div class="mp-tiles pdtiles">
      <div class="mp-tile"><small>Main + Testing · ${R.shortDate(from)} to ${R.shortDate(to)}</small><b class=${be && all.revenue / all.spend < be ? 'bad' : 'good'}>${ro(all)}</b><span>${R.money0(all.spend)} spent · ${Math.round(all.purchases)} buys</span></div>
      <div class="mp-tile"><small>Main</small><b class=${be && M.spend && M.revenue / M.spend < be ? 'bad' : M.spend ? 'good' : ''}>${ro(M)}</b><span>${R.money0(M.spend)} · ${Math.round(M.purchases)} buys</span></div>
      <div class="mp-tile"><small>Testing</small><b class=${be && Tt.spend && Tt.revenue / Tt.spend < be ? 'bad' : Tt.spend ? 'good' : ''}>${ro(Tt)}</b><span>${R.money0(Tt.spend)} · ${Math.round(Tt.purchases)} buys</span></div>
      <div class="mp-tile"><small>Break-even</small><b>${R.xroas(be)}</b><span>Meta-reported sales</span></div>
    </div>
    ${open && html`<div class="pdhead"><div class="small grow">${info}</div><div class="pdkeys">${key}</div></div>`}
    <div class="chart" ref=${box} style=${open ? '' : 'display:none'}><svg width=${W} height=${H} style=${`height:${H}px`} onPointerMove=${move} onPointerDown=${move} role="img" aria-label=${weeksMode ? 'ROAS each week, Main and Testing' : 'ROAS each day against break-even'}>
      ${be && lineMode && html`<line x1=${P} x2=${W - PR} y1=${yR(be)} y2=${yR(be)} class="ref" /><text x=${P + 4} y=${yR(be) + 12} class="ax">break-even ${R.xroas(be)}</text>`}
      ${be && !lineMode && html`<line x1=${P} x2=${W - PR + 4} y1=${yR(be)} y2=${yR(be)} class="ref" /><text x=${W - PR + 8} y=${yR(be) - 2} class="ax">${W < 500 ? 'BE' : 'break-even'}</text><text x=${W - PR + 8} y=${yR(be) + 10} class="ax">${R.xroas(be)}</text>`}
      ${hi != null && html`<rect x=${x(hi) - step / 2} y=${T - 18} width=${step} height=${H - B - T + 18} fill="var(--ink)" opacity=".05" rx="4" />`}
      ${weeksMode ? weekChart() : lineMode ? lineChart() : dayChart()}
    </svg></div>
    ${open && html`<div class="tiny muted">${cap} Only ads in Ad Lab count; Testing = your test campaign or an ad in its test that day.</div>`}
  </section>`;
}
function MainPlan({ data, product, setModal, reload, say }) {
  const [more, setMore] = useState(false);
  const p = mainPlan(data, product); if (!p) return null;
  const open = (ad) => setModal({ type: AdDetail, props: { adId: ad.id } });
  const head = p.head;
  return html`<section class="panel mainplan">
    <div class="row" style="gap:10px;flex-wrap:wrap"><h2 style="margin:0">${LOOK === 'stocks' ? 'Portfolio manager’s note' : 'Main plan'}</h2><span class=${'chip t-' + (p.budget.tone === 'good' ? 'pass' : p.budget.tone === 'bad' ? 'fail' : p.budget.tone === 'warn' ? 'mid' : 'live')}>${p.budget.call}</span><span class="small"><b>${head}</b></span></div>
    <div class="mp-tiles">
      <div class="mp-tile"><small>Main · last 7 days</small><b class=${p.nowB === 'above' ? 'good' : p.nowB === 'below' ? 'bad' : ''}>${R.xroas(p.cur.roas)}</b><span>${R.shortDate(p.w.a)} to ${R.shortDate(p.w.end)} · break-even ${R.xroas(p.be)}</span>
        <span>${p.thisWk && p.thisWk.spend ? html`This week so far <b class=${p.thisB === 'below' ? 'bad' : p.thisB ? 'good' : ''}>${R.xroas(p.thisWk.roas)}</b> · ` : ''}Last week (Mon–Sun) ${R.xroas(p.lastWk.roas)}${p.lastWk.to > p.w.end ? ` (files through ${R.shortDate(p.w.end)})` : ''}</span></div>
      <div class="mp-tile"><small>Main ads</small>${p.ads.length ? p.ads.map((x) => html`<button class="link mp-ad" onClick=${() => open(x.ad)}><i class=${'dot ' + (x.band === 'above' ? 'good' : x.band === 'below' ? 'bad' : 'warn')}></i>${displayName(x.ad).replace(/^(IMG|VID|Image|Video)\s*[|–-]\s*/i, '').slice(0, 26)} <b>${R.xroas(x.roas)}</b></button>${(() => { const f = fatigueForecast(x.ad, data, product); return f && (f.state === 'soon' || f.state === 'fading' || f.state === 'at') ? html`<span class="tiny" style=${'margin:-2px 0 2px 14px;white-space:normal;color:var(--' + (f.state === 'fading' ? 'mid' : 'fail') + ')'}>${f.state === 'at' ? 'at break-even, falling' : `~${f.lo}–${f.hi} days until under break-even`}</span>` : ''; })()}`) : html`<span>No spend this week</span>`}${p.market && html`<span>All fell together → likely Meta</span>`}</div>
      <div class="mp-tile"><small>Backup ready</small>${p.best ? html`<button class="link mp-ad" onClick=${() => open(p.best.a)}>${displayName(p.best.a).replace(/^(IMG|VID|Image|Video)\s*[|–-]\s*/i, '').replace(/\s*\|\s*\d{1,2}-\d{1,2}$/, '').slice(0, 26)} <b>${R.xroas(p.best.r && p.best.r.full.roas)}</b></button><span>${p.swapNow ? 'Swap it in now' : 'Swap only if next week is also bad'}</span>` : html`<b class="bad">None</b><span>Bench is empty</span>`}</div>
      ${LOOK === 'stocks' && p.scale ? (() => { const f = p.scale.checks.find((c) => !c[0] && c[2]); return html`<div class="mp-tile"><small>Buy more? (raise the Main budget)</small><b class=${p.scale.ok ? 'good' : ''}>${p.scale.ok ? `Yes · +${p.scale.step}%` : `Not today · ${p.scale.mustOk} of ${p.scale.mustN}`}</b><span>${p.scale.ok ? `${R.money0(p.scale.perDay)} → ${R.money0(p.scale.to)}/day` : f ? f[1] : ''}</span></div>`; })() : html`<div class="mp-tile"><small>Testing</small><b>${p.used}/${p.slots}</b><span>${p.free ? `${p.free} free · Up Next ${p.next}${p.free > p.next ? ` · make ${p.free - p.next}` : ''}` : `in use${p.usedBy.length ? ': ' + p.usedBy.join(', ') : ''}`}${p.daysLeft >= 0 ? ` · Black Friday batch by ${R.shortDate(p.lastLaunch)}` : ''}</span></div>`}
    </div>
    ${p.scale && html`<${ScaleRow} s=${p.scale} product=${product} reload=${reload} say=${say} setModal=${setModal} />`}
    <button class="link small" style="align-self:flex-start" onClick=${() => setMore(!more)}>${more ? 'Hide details' : 'Show details'}</button>
    ${more && html`<ol style="margin:0;padding-left:20px" class="small">${p.steps.map((st) => html`<li style="margin:4px 0"><span class=${'dot ' + st.tone}></span>${st.text}${st.ad && html` <button class="link small" onClick=${() => open(st.ad)}>Open</button>`}</li>`)}</ol>
      <div class="tiny muted">Suggestions from your numbers. Nothing changes until you act.</div>`}
  </section>`;
}

function HealthPanel({ ad, data, product }) {
  const h = mainHealth(ad, data, product); const fq = freqCheckpoints(ad);
  if (!h && !fq.length) return null;
  const t = h && healthText(h);
  return html`<div class="panel"><h2>Health · last 7 days</h2>
    ${h && html`<div class="tiny muted">${R.shortDate(h.w.a)} to ${R.shortDate(h.w.end)}, compared with ${R.shortDate(h.w.pb)} to ${R.shortDate(h.w.pe)}</div>
    <div class="stack" style="gap:6px">
      <div class="small"><span class=${'chip t-' + CREATIVE[h.creative][1]}>Creative: ${CREATIVE[h.creative][0]}</span> ${t.c}</div>
      <div class="small"><span class=${'chip t-' + MONEY[h.money][1]}>${MONEY[h.money][0]}</span> ${t.m}</div>
      ${ad.stage === 'main' && (() => { const f = fatigueForecast(ad, data, product); return f && html`<div class="small"><span class=${'chip t-' + (f.state === 'soon' || f.state === 'below' || f.state === 'at' ? 'fail' : f.state === 'fading' ? 'mid' : f.state === 'steady' ? 'pass' : 'muted')}>Forecast</span> ${f.text}</div>`; })()}</div>`}
    ${fq.length > 0 && html`<div class="small"><b>Real frequency</b> <span class="muted">(from your whole-period exports)</span>
      ${fq.map(([n, l]) => html`<div class="tiny">${n}-day ${R.shortDate(l[0].from)} to ${R.shortDate(l[0].to)}: <b>${l[0].frequency.toFixed(2)}</b>${l[1] ? ` · previous ${n}-day (${R.shortDate(l[1].from)} to ${R.shortDate(l[1].to)}): ${l[1].frequency.toFixed(2)}` : ''}</div>`)}
      <div class="tiny muted">Context only. Frequency never decides fatigue on its own.</div></div>`}
  </div>`;
}

function MetaFileModal(ctx) {
  return html`<${Modal} title="Add Ads Manager file" sub="One file fills every test, every Main ad and Stats" onClose=${ctx.close}><${MetaDrop} ...${ctx} /><//>`;
}
function MetaDrop({ data, reload, say, compact }) {
  const [st, setSt] = useState(null);
  const last = data.meta_days.reduce((m, r) => (r.day > m ? r.day : m), '');
  const go = async (file) => {
    if (!file) return;
    setSt({ msg: 'Reading ' + file.name + '…' });
    try {
      const f = await readMetaFile(file);
      if (f.kind === 'freq') {
        // Whole-period export: save real frequency on each matching ad. No spend or sales are added.
        const byName = new Map(); f.periods.forEach((x) => { const k = normName(x.ad_name); if (!byName.has(k)) byName.set(k, []); byName.get(k).push(x); });
        let n = 0;
        for (const ad of data.ads) {
          const list = namesOf(ad).flatMap((k) => byName.get(k) || []); if (!list.length) continue;
          const keep = new Map(((ad.tags || {}).freq || []).map((x) => [x.from + '|' + x.to + '|' + x.adset, x]));
          list.forEach((x) => keep.set(x.from + '|' + x.to + '|' + x.adset, { from: x.from, to: x.to, adset: x.adset, reach: x.reach, impressions: x.impressions, frequency: x.frequency }));
          const freq = [...keep.values()].sort((a, b) => String(b.to).localeCompare(String(a.to))).slice(0, 24);
          await be.update('ads', ad.id, { tags: { ...(ad.tags || {}), freq } }); n++;
        }
        const pr = [...new Set(f.periods.map((x) => `${x.from} to ${x.to}`))];
        await reload();
        // Most of the time this is a daily export missing its Day breakdown, so say that loudly.
        setSt({ warn: true, msg: `This file has no daily breakdown (one row per ad for ${pr.slice(0, 2).join(', ')}${pr.length > 2 ? '…' : ''}), so it can't update spend, sales or your tests. To update them, export again with Breakdown → By time → Day. It was saved as a frequency checkpoint only, for ${n} ad${n === 1 ? '' : 's'}.` });
        say('No daily breakdown: numbers not updated'); return;
      }
      setSt({ msg: `Saving ${f.rows.length.toLocaleString()} rows…` });
      await be.upsert('meta_days', f.rows.map((r) => ({ ...r, imported_at: new Date().toISOString() })), (d, n) => setSt({ msg: `Saving ${d.toLocaleString()} of ${n.toLocaleString()} rows…` }));
      try { await be.cleanMetaDays(); } catch (e) { /* optional */ }
      const fresh = await be.loadAll(); fresh.ads = fresh.ads.map(R.normalizeAd);
      const filled = await autoCheckins(fresh);
      const known = new Set(fresh.ads.flatMap((a) => namesOf(a)));
      const unmatched = [...new Set(f.rows.filter((r) => r.spend > 0 && !known.has(normName(r.ad_name))).map((r) => r.ad_name))];
      await reload();
      setSt({ ok: true, msg: `Added ${f.days.length === 1 ? f.days[0] : f.days[0] + ' to ' + f.days[f.days.length - 1]}: ${f.rows.length} ad rows, ${R.money0(f.spend)} spend.`
        + (filled.length ? ` Filled check-ins: ${filled.join(', ')}.` : '') + (f.ranged ? ` Skipped ${f.ranged} rows that covered several days.` : '') + (f.empty ? ` Skipped ${f.empty.toLocaleString()} rows for ads that didn't run.` : '') + (f.attribution && f.attribution.length ? ` Attribution in this file: ${f.attribution.join(', ')}.` : '') + (f.notBuys && f.notBuys.length ? ` ${f.notBuys.length} ad${f.notBuys.length > 1 ? 's' : ''} optimize for something other than purchases, so their buys show as 0.` : ''), unmatched });
      say('Ads Manager file added');
    } catch (e) { setSt({ err: true, msg: e.message }); }
  };
  return html`<div class=${'drop' + (compact ? ' compact' : '')}>
    <label class="btn primary"><input type="file" accept=".csv,.xlsx,.xls" hidden onChange=${(e) => { go(e.target.files[0]); e.target.value = ''; }} />Add Ads Manager file</label>
    <span class="small muted">${last ? `Meta numbers through ${last}.` : 'No Meta numbers yet.'} Export the Ads tab for yesterday (or with Breakdown → Day), CSV or Excel.</span>
    ${st && html`<div class=${'status small ' + (st.err ? 'bad' : st.warn ? 'warn' : st.ok ? 'good' : 'live')}>${st.msg}
      ${st.unmatched && st.unmatched.length > 0 && html`<div class="tiny muted" style="margin-top:4px">Not in Ad Lab yet (counted in totals): ${st.unmatched.slice(0, 6).join(' · ')}${st.unmatched.length > 6 ? ` +${st.unmatched.length - 6} more` : ''}</div>`}</div>`}
  </div>`;
}

function ShopSync({ data, reload, say }) {
  const [st, setSt] = useState(null);
  const last = data.shop_days.reduce((m, r) => (String(r.synced_at) > m ? String(r.synced_at) : m), '');
  const go = async () => {
    setSt({ msg: 'Pulling orders from Shopify…' });
    try { const r = await be.syncShopify(58); await reload(); setSt({ ok: true, msg: `Synced ${r.orders} orders over ${r.days} days.` }); say('Shopify synced'); }
    catch (e) { setSt({ err: true, msg: e.message }); }
  };
  return html`<div class="drop compact">
    <button class="btn" onClick=${go}>Sync Shopify</button>
    <span class="small muted">${last ? 'Last synced ' + new Date(last).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + '. Syncs on its own when you open the app.' : 'Not connected yet.'}</span>
    ${st && html`<div class=${'status small ' + (st.err ? 'bad' : st.warn ? 'warn' : st.ok ? 'good' : 'live')}>${st.msg}</div>`}
  </div>`;
}

// Line chart: one money axis, hover crosshair + tooltip.
function LineChart({ labels, series, fmt, refLine, height = 190, cap, marks }) {
  const [hi, setHi] = useState(null);
  const [box, W] = useWidth(); const H = height, L = 48, Rt = 10, T = 12, B = 24;
  const vals = series.flatMap((s) => s.values.filter((v) => v != null));
  if (refLine) vals.push(refLine.value);
  // cap: an upper limit for the scale, so one freak day doesn't squash everything. Points above it sit on the top edge.
  const max = Math.max(1e-9, cap != null ? Math.min(cap, Math.max(...vals)) : Math.max(...vals)) * 1.1;
  const x = (i) => L + (labels.length <= 1 ? 0 : i * (W - L - Rt) / (labels.length - 1));
  const y = (v) => T + (H - T - B) * (1 - Math.min(v, max) / max);
  const ticks = [0, 0.5, 1].map((f) => max / 1.1 * f);
  const step = Math.max(1, Math.ceil(labels.length / Math.max(3, Math.floor((W - L) / 64))));
  const move = (e) => { const r = e.currentTarget.getBoundingClientRect(); const px = (e.clientX - r.left); const i = Math.round((px - L) / ((W - L - Rt) / Math.max(1, labels.length - 1))); setHi(Math.max(0, Math.min(labels.length - 1, i))); };
  const sk = LOOK === 'stocks', ri = hi != null ? hi : labels.reduce((m, _, i) => (series.some((s) => s.values[i] != null) ? i : m), labels.length - 1);
  return html`<div class="chart" ref=${box}>
    ${sk && labels.length > 0 && html`<div class="skread small"><b>${R.parseDay(labels[ri]).toLocaleDateString('en-US', { weekday: 'short' })} ${mdLabel(labels[ri])}</b>${series.map((s) => html`<span><i style=${'background:' + s.color}></i>${s.name}: <b>${s.values[ri] == null ? '—' : fmt(s.values[ri])}</b></span>`)}${marks && marks[ri] && marks[ri].length > 0 && html`<span style="color:var(--mid)">${marks[ri].join(' · ')}</span>`}${hi == null && html`<span class="muted">· hover or tap a day</span>`}</div>`}
    <svg width=${W} height=${H} style=${`height:${H}px`} onPointerMove=${move} onPointerDown=${move} role="img">
      ${marks && marks.map((m, i) => m.length > 0 && html`<rect x=${x(i) - (W - L - Rt) / Math.max(1, labels.length - 1) / 2} y=${T} width=${(W - L - Rt) / Math.max(1, labels.length - 1)} height=${H - T - B} fill="var(--mid)" opacity="0.10" />`)}
      ${ticks.map((t) => html`<line x1=${L} x2=${W - Rt} y1=${y(t)} y2=${y(t)} class="grid" /><text x=${L - 6} y=${y(t) + 4} class="ax" text-anchor="end">${fmt(t, true)}</text>`)}
      ${labels.map((l, i) => i % step === 0 && html`<text x=${x(i)} y=${H - 6} class="ax" text-anchor="middle">${sk ? mdLabel(l) : R.shortDate(l)}</text>`)}
      ${refLine && html`<line x1=${L} x2=${W - Rt} y1=${y(refLine.value)} y2=${y(refLine.value)} class="ref" /><text x=${W - Rt} y=${y(refLine.value) - 5} class="ax" text-anchor="end">${refLine.label}</text>`}
      ${series.filter((s) => s.dots).map((s) => s.values.map((v, i) => v != null && html`<circle cx=${x(i)} cy=${y(v)} r="4" fill=${s.color} fill-opacity="0.6" stroke="var(--panel)" stroke-width="2" vector-effect="non-scaling-stroke" />`))}
      ${series.filter((s) => !s.dots).map((s) => { const pts = s.values.map((v, i) => (v == null ? null : `${x(i)},${y(v)}`)).filter(Boolean).join(' '); return html`<polyline points=${pts} fill="none" stroke=${s.color} stroke-width="2" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke" />`; })}
      ${hi != null && html`<line x1=${x(hi)} x2=${x(hi)} y1=${T} y2=${H - B} class="cross" />${series.map((s) => s.values[hi] != null && html`<circle cx=${x(hi)} cy=${y(s.values[hi])} r="4" fill=${s.color} stroke="var(--panel)" stroke-width="2" vector-effect="non-scaling-stroke" />`)}`}
    </svg>
    ${series.length > 1 && html`<div class="legend">${series.map((s) => html`<span><i style=${'background:' + s.color + (s.dots ? ';opacity:.6;border-radius:50%;width:9px;height:9px' : '')}></i>${s.name}</span>`)}</div>`}
    ${hi != null && !sk && html`<div class="tip" style=${`left:${Math.min(80, Math.max(8, x(hi) / W * 100))}%`}><b>${labels[hi]}</b>${series.map((s) => html`<div><i style=${'background:' + s.color}></i>${s.name}: ${s.values[hi] == null ? '—' : fmt(s.values[hi])}</div>`)}${marks && marks[hi] && marks[hi].length ? html`<div style="color:var(--mid)">${marks[hi].join(' · ')}</div>` : ''}</div>`}
  </div>`;
}

const RANGES = [['today', 'Today'], ['yday', 'Yesterday'], ['7', '7 days'], ['30', '30 days'], ['90', '90 days'], ['mtd', 'This month'], ['lm', 'Last month'], ['custom', 'Custom']];
// Every range runs from start to end, both days included.
function rangeDays(key, custom) {
  const end = R.today(), mk = (start, e = end) => ({ start, end: e, n: R.daysBetween(start, e) + 1 });
  if (key === 'today') return mk(end);
  if (key === 'yday') { const y = R.addDays(end, -1); return mk(y, y); }
  if (key === 'mtd') return mk(end.slice(0, 8) + '01');
  if (key === 'lm') { const last = R.addDays(end.slice(0, 8) + '01', -1); return mk(last.slice(0, 8) + '01', last); }
  if (key === 'custom' && custom && custom.from && custom.to) { const a = custom.from <= custom.to ? custom.from : custom.to, b = custom.from <= custom.to ? custom.to : custom.from; return mk(a, b > end ? end : b); }
  // 7, 30 and 90 days are full days ending yesterday, like Ads Manager's "Last 7 days". Today isn't finished.
  const n = +key || 7, y = R.addDays(end, -1); return mk(R.addDays(y, -(n - 1)), y);
}
// Profit for one day: the numbers you entered on Goals when that day has them (exact),
// otherwise the estimate from Shopify + Meta. Every page uses this so the totals match.
const enteredCache = new WeakMap();
function enteredDays(data) { let dm = enteredCache.get(data); if (!dm) { dm = dayMap(goalPeriods(data), R.storeEcon()); enteredCache.set(data, dm); } return dm; }
function dayProfit(data, d, econ) { const v = enteredDays(data).get(d); return v && v.profit != null ? v.profit : periodTotals(data, d, d, econ).profit; }
function rangeProfit(data, a, b, econ) { let t = null; for (let d = a; d <= b; d = R.addDays(d, 1)) { const v = dayProfit(data, d, econ); if (v != null) t = (t || 0) + v; } return t; }
function periodTotals(data, start, end, econ) {
  const shop = data.shop_days.filter((d) => d.day >= start && d.day <= end);
  const meta = data.meta_days.filter((d) => d.day >= start && d.day <= end);
  // Sales after refunds, without sales tax (tax collected isn't your money).
  const revenue = shop.reduce((s, d) => s + (+d.gross || 0) - (+d.refunds || 0) - (+d.tax || 0), 0);
  const orders = shop.reduce((s, d) => s + (+d.orders || 0), 0), units = shop.reduce((s, d) => s + (+d.units || 0), 0);
  const m = sumRows(meta);
  // Blended numbers (MER, profit) only use days that have BOTH Shopify sales and Meta spend,
  // so a range that reaches past Shopify's history (about 60 days) doesn't count spend without its sales.
  const shopSet = new Set(shop.map((d) => d.day));
  const mBoth = shop.length ? sumRows(meta.filter((r) => shopSet.has(r.day))) : m;
  // Sales after the last Meta file (usually today) have no ad spend yet, so leave them out of MER and profit.
  const lastMeta = data.meta_days.reduce((a, r) => (r.day > a ? r.day : a), '');
  const shopB = lastMeta ? shop.filter((d) => d.day <= lastMeta) : shop;
  const revB = shopB.reduce((s, d) => s + (+d.gross || 0) - (+d.refunds || 0) - (+d.tax || 0), 0), ordB = shopB.reduce((s, d) => s + (+d.orders || 0), 0);
  // Store-wide: product cost from the store's cost % (or Crew's ratio until it's entered), plus per-order costs.
  const st = R.storeEcon(), sb = R.storeBE(econ);
  const perOrder = (R.num(st.ship) || 0) + (R.num(st.pack) || 0) + (R.num(st.feeFixed) || 0) + (R.num(st.other) || 0);
  // Apps and subscriptions: the monthly total, spread over the days counted.
  const appsCost = (R.num(st.fixedMonthly) || 0) * new Set(shopB.map((d) => d.day)).size / 30.4;
  const profit = shopB.length && !sb.missing ? revB * (1 - sb.pct / 100 - (R.num(st.feePct) || 0) / 100) - ordB * perOrder - mBoth.spend - appsCost : null;
  const shopDays = shopSet.size, days = R.daysBetween(start, end) + 1;
  const shopFrom = shop.length ? shop.reduce((a, d) => (d.day < a ? d.day : a), shop[0].day) : null;
  // Cutoffs, so the page can say which numbers are live and which stop at the last full day in your Ads Manager files.
  const shopTo = shop.length ? shop.reduce((x, d) => (d.day > x ? d.day : x), '') : null, metaTo = meta.length ? meta.reduce((x, r) => (r.day > x ? r.day : x), '') : null;
  return { shopTo, metaTo, revB, ordB, revenue, orders, units, spend: m.spend, metaRev: m.revenue, metaBuys: m.purchases, mer: mBoth.spend && shopB.length ? revB / mBoth.spend : null, roas: m.roas,
    aov: orders ? revenue / orders : null, cpa: ordB && mBoth.spend ? mBoth.spend / ordB : null, profit, hasShop: shop.length > 0, hasMeta: meta.length > 0,
    shopDays, days, shopFrom, partial: shop.length > 0 && shopDays < days };
}
function Delta({ now, prev, good = 'up' }) {
  if (now == null || prev == null || !prev) return null;
  const d = (now / prev - 1) * 100; if (!isFinite(d)) return null;
  const better = good === 'up' ? d >= 0 : d <= 0;
  return html`<span class=${'delta ' + (good === 'flat' || Math.abs(d) < 1 ? '' : better ? 'up' : 'down')}>${d >= 0 ? '▲' : '▼'} ${Math.abs(d).toFixed(0)}%</span>`;
}

function Stats(ctx) {
  const { data, product, setModal } = ctx;
  const [rk, setRk] = useState(() => { try { return localStorage.getItem('adlab-range') || '7'; } catch (e) { return '7'; } });
  const [tab, setTab] = useState('ads');
  const [skTab, setSkTab0] = useState(() => lsGet('adlab-sk-stab', 'ov')); const setSkTab = (k) => { setSkTab0(k); lsSet('adlab-sk-stab', k); };
  const [all, setAll] = useState(false);
  useEffect(() => { try { localStorage.setItem('adlab-range', rk); } catch (e) {} }, [rk]);
  const [cr, setCr] = useState(() => { try { return JSON.parse(localStorage.getItem('adlab-range-custom')) || { from: R.addDays(R.today(), -29), to: R.today() }; } catch (e) { return { from: R.addDays(R.today(), -29), to: R.today() }; } });
  useEffect(() => { try { localStorage.setItem('adlab-range-custom', JSON.stringify(cr)); } catch (e) {} }, [cr]);
  const crewE = R.econOf(data.products.find((p) => p.kind === 'crew'));
  const econ = crewE, bev = R.storeBE(crewE);
  const { start, end, n } = rangeDays(rk, cr);
  const pStart = R.addDays(start, -n), pEnd = R.addDays(start, -1);
  const cur = periodTotals(data, start, end, econ), prev = periodTotals(data, pStart, pEnd, econ);
  // Live vs full days: Shopify sales and orders include today so far; ad spend, MER and profit stop at the last day in your Ads Manager files.
  const live = cur.shopTo && cur.shopTo >= R.today(), cut = cur.metaTo && cur.metaTo < end ? cur.metaTo : null;
  const cutTxt = cut ? `${mdLabel(start)}–${mdLabel(cut)}` : null;
  const labels = Array.from({ length: n }, (_, i) => R.addDays(start, i));
  const byDayShop = new Map(data.shop_days.map((d) => [d.day, d]));
  const metaByDay = new Map(); data.meta_days.forEach((r) => { if (r.day >= start && r.day <= end) metaByDay.set(r.day, (metaByDay.get(r.day) || 0) + (+r.spend || 0)); });
  const revS = labels.map((d) => (byDayShop.has(d) ? (+byDayShop.get(d).gross || 0) - (+byDayShop.get(d).refunds || 0) - (+byDayShop.get(d).tax || 0) : null));
  const spS = labels.map((d) => (metaByDay.has(d) ? metaByDay.get(d) : null));
  const merS = labels.map((d, i) => (revS[i] != null && spS[i] ? revS[i] / spS[i] : null));
  // per-ad rows
  const inRange = data.meta_days.filter((r) => r.day >= start && r.day <= end);
  const groups = new Map();
  inRange.forEach((r) => { const a0 = adForName(data, r.ad_name), k = a0 ? 'id:' + a0.id : normName(r.ad_name); if (!groups.has(k)) groups.set(k, { name: a0 ? a0.base_name : r.ad_name, rows: [] }); groups.get(k).rows.push(r); });
  const adRows = [...groups.values()].map((g) => { const ad = adForName(data, g.name); return { ...g, ad, t: sumRows(g.rows) }; }).sort((a, b) => b.t.spend - a.t.spend);
  const by = (keyFn) => { const m = new Map(); adRows.forEach((r) => { const k = keyFn(r) || 'Not in Ad Lab'; if (!m.has(k)) m.set(k, []); m.get(k).push(...r.rows); }); return [...m.entries()].map(([k, rows]) => ({ k, t: sumRows(rows) })).sort((a, b) => b.t.spend - a.t.spend); };
  const angleRows = by((r) => r.ad && (r.ad.angle || 'No angle set'));
  const campRows = (() => { const m = new Map(); inRange.forEach((r) => { const k = r.campaign || '—'; if (!m.has(k)) m.set(k, []); m.get(k).push(r); }); return [...m.entries()].map(([k, rows]) => ({ k, t: sumRows(rows) })).sort((a, b) => b.t.spend - a.t.spend); })();
  // Each ad is judged against break-even at its own average order, using its product's costs.
  const tone = (t, ad) => { const p = ad && data.products.find((x) => x.id === ad.product_id); const v = R.vsBreakEven(R.econOf(p || product), { purchases: t.purchases, roas: t.roas, cpa: t.cpa, aov: t.purchases ? t.revenue / t.purchases : null }); return !v || v.missing ? '' : v.band === 'above' ? 'good' : v.band === 'below' ? 'bad' : ''; };
  const shown = all ? adRows : adRows.slice(0, 10);
  const noData = !data.shop_days.length && !data.meta_days.length;
  const skTabs = LOOK === 'stocks' && html`<div class="skseg">${[['ov', 'Overview'], ['mbm', 'Month by month']].map(([k, l]) => html`<button class=${skTab === k ? 'on' : ''} onClick=${() => setSkTab(k)}>${l}</button>`)}</div>`;
  if (LOOK === 'stocks' && skTab === 'mbm') return html`<div class="row"><h1 style="font-size:28px">Market data</h1>${skTabs}</div><${MonthByMonth} data=${data} reload=${ctx.reload} say=${ctx.say} />`;
  return html`
    <div class="row"><h1 style="font-size:30px">${LOOK === 'stocks' ? 'Market data' : 'Stats'}</h1>${skTabs}<span class="small muted">${(() => { const f = (d) => MON_LONG[+d.slice(5, 7) - 1].slice(0, 3) + ' ' + +d.slice(8); return start === end ? `${f(start)}${end === R.today() ? ' (today)' : ''}` : `${f(start)} to ${f(end)} (${n} days${end === R.today() ? ', today included' : ''})`; })()}</span><span class="spacer"></span>
      <div class="seg wide" role="group" aria-label="Date range">${RANGES.map(([k, l]) => html`<button class=${rk === k ? 'on' : ''} onClick=${() => setRk(k)}>${l}</button>`)}</div></div>
    ${rk === 'custom' && html`<div class="row" style="gap:8px;flex-wrap:wrap;align-items:center"><span class="small muted">From</span><input type="date" class="inp" style="max-width:170px" max=${R.today()} value=${cr.from} onInput=${(e) => e.target.value && setCr({ ...cr, from: e.target.value })} /><span class="small muted">to</span><input type="date" class="inp" style="max-width:170px" max=${R.today()} value=${cr.to} onInput=${(e) => e.target.value && setCr({ ...cr, to: e.target.value })} /><span class="tiny muted">Both days included. Compared with the same number of days right before.</span></div>`}
    <div class="grid2"><${ShopSync} ...${ctx} /><${MetaDrop} ...${ctx} /></div>
    ${noData ? html`<div class="empty">No numbers yet. Connect Shopify and add your first Ads Manager file to see stats.</div>` : html`
    <section class="tiles k6">
      <div class="tile"><div class="k" title="Shopify's Total sales minus taxes: product sales after discounts and refunds, plus shipping charges and return fees.">Sales (no tax)</div><div class="v">${cur.hasShop ? R.money0(cur.revenue) : '—'}</div>${live && html`<div class="s"><span class="livet">LIVE</span> includes today so far</div>`}<div class="s">${cur.partial ? html`<span class="warnt">Shopify only has ${cur.shopDays} of these ${cur.days} days (from ${R.shortDate(cur.shopFrom)})</span>` : html`<${Delta} now=${cur.revenue} prev=${prev.partial || !prev.hasShop ? null : prev.revenue} /> vs prior ${n} days`}</div></div>
      <div class="tile"><div class="k">Ad spend</div><div class="v">${cur.hasMeta ? R.money0(cur.spend) : '—'}</div>${cutTxt && html`<div class="s"><span class="cutt">FULL DAYS</span> ${cutTxt} · last Ads Manager file</div>`}<div class="s"><${Delta} now=${cur.spend} prev=${prev.spend} good="flat" /> Meta</div></div>
      <div class=${'tile ' + (cur.mer != null && cur.mer < (bev.roas || 0) ? 'warn' : '')}><div class="k">MER (blended ROAS)</div><div class="v">${R.xroas(cur.mer)}</div>${cutTxt && html`<div class="s"><span class="cutt">FULL DAYS</span> ${cutTxt}: ${R.money0(cur.revB)} sales ÷ ${R.money0(cur.mer ? cur.revB / cur.mer : cur.spend)} spend</div>`}<div class="s">Store break-even ${R.xroas(bev.roas)}${bev.estimated ? ' (est.)' : ''} · <${Delta} now=${cur.mer} prev=${prev.mer} /></div></div>
      <div class="tile"><div class="k">Profit (est.)</div><div class="v">${cur.profit == null ? '—' : R.money0(cur.profit)}</div>${cutTxt && html`<div class="s"><span class="cutt">FULL DAYS</span> ${cutTxt}</div>`}<div class="s">After product, postage, fees, ads and apps${cur.partial ? ` · ${cur.shopDays} days with Shopify data` : ''}${bev.estimated ? ' · uses Crew\'s cost ratio' : ''}</div></div>
      <div class="tile"><div class="k">Orders · AOV</div><div class="v">${cur.hasShop ? cur.orders : '—'} <small>· ${R.money(cur.aov)}</small></div>${live && html`<div class="s"><span class="livet">LIVE</span> includes today so far</div>`}<div class="s"><${Delta} now=${cur.orders} prev=${prev.orders} /> orders</div></div>
      <div class="tile"><div class="k">Meta ROAS · CPA</div><div class="v">${R.xroas(cur.roas)} <small>· ${R.money(cur.cpa)}</small></div>${cutTxt && html`<div class="s"><span class="cutt">FULL DAYS</span> ${cutTxt}</div>`}<div class="s">${Math.round(cur.metaBuys)} Meta-reported buys</div></div>
    </section>
    ${LOOK === 'stocks' && html`<div class="grid2"><div class="gcol"><${StockStatsTop} cur=${cur} start=${start} end=${end} data=${data} econ=${econ} /><${MainVsTesting} data=${data} start=${start} end=${end} econ=${econ} /></div><${Positions} rows=${adRows} data=${data} setModal=${setModal} /></div>`}
    <div class="grid2">
      <section class="panel"><h2>Sales and ad spend</h2><${LineChart} labels=${labels} marks=${labels.map((d) => marksOn(calendarOf(data), d))} fmt=${(v, ax) => (ax ? '$' + Math.round(v) : R.money0(v))} series=${[{ name: 'Sales, no tax (Shopify)', color: '#3D8BFF', values: revS }, { name: 'Ad spend (Meta)', color: '#C2669E', values: spS }]} /></section>
      <section class="panel"><h2>MER by day</h2><${LineChart} labels=${labels} marks=${labels.map((d) => marksOn(calendarOf(data), d))} fmt=${(v) => v.toFixed(2) + 'x'} refLine=${bev.roas ? { value: bev.roas, label: 'Store break-even ' + R.xroas(bev.roas) + (bev.estimated ? ' (est.)' : '') } : null} series=${[{ name: 'MER', color: '#3D8BFF', values: merS }]} /></section>
    </div>
    <section class="panel">
      <div class="row"><h2>Breakdown</h2><span class="spacer"></span><div class="seg wide">${[['ads', 'By ad'], ['angle', 'By angle'], ['camp', 'By campaign']].map(([k, l]) => html`<button class=${tab === k ? 'on' : ''} onClick=${() => setTab(k)}>${l}</button>`)}</div></div>
      ${!inRange.length ? html`<div class="empty">No Meta rows in this range.</div>` : html`<div class="tscroll"><table class="t stats">
        <thead><tr><th>${tab === 'ads' ? 'Ad' : tab === 'angle' ? 'Angle' : 'Campaign'}</th><th>Spend</th><th>Buys</th><th>ROAS</th><th>CPA</th><th>CTR</th></tr></thead>
        <tbody>${(tab === 'ads' ? shown.map((r) => ({ k: r.name, t: r.t, ad: r.ad })) : tab === 'angle' ? angleRows : campRows).map((r) => html`<tr class=${r.ad ? 'click' : ''} onClick=${() => r.ad && setModal({ type: AdDetail, props: { adId: r.ad.id } })}>
          <td><span class="cellname">${r.ad && html`<${Media} path=${r.ad.media_path} type=${r.ad.media_type} />`}<span>${r.k}${r.ad ? html`<br/><span class="tiny muted">${R.stageLabel(r.ad.stage)}${r.ad.angle ? ' · ' + r.ad.angle : ''}</span>` : ''}</span></span></td>
          <td>${R.money0(r.t.spend)}</td><td>${Math.round(r.t.purchases)}</td><td class=${tone(r.t, r.ad)}>${R.xroas(r.t.roas)}</td><td>${R.money(r.t.cpa)}</td><td>${R.pct(r.t.ctr)}</td></tr>`)}</tbody></table></div>
        ${tab === 'ads' && adRows.length > 10 && html`<button class="link small" onClick=${() => setAll(!all)}>${all ? 'Show top 10' : `Show all ${adRows.length}`}</button>`}`}
      <p class="tiny muted" style="margin:0">ROAS and buys here are what Meta reports. MER uses real Shopify revenue. ROAS color: each ad vs. break-even at its own average order.</p>
    </section>`}`;
}

// ---------- goal ----------
// $12,000/month profit by September 2027 (the stretch). Profit = all online sales (ads, organic, email) minus product,
// shipping, fees, ads, apps and other costs, BEFORE owner and family pay (family pay isn't subtracted).
const GOAL = { profit: 12000, by: '2027-09-30' };
const PROFIT_DEF = 'Profit before owner and family pay';
// Each month's baseline and stretch. October and November keep the targets they were graded on.
// January onward is reviewed after every finished month (change it here and note why).
const MONTH_TARGETS = {
  '2026-10': [300, 1000], '2026-11': [300, 1000], '2026-12': [1500, 2500],
  '2027-01': [1800, 3000], '2027-02': [2000, 3200], '2027-03': [2300, 3800], '2027-04': [2500, 4500], '2027-05': [3500, 5500],
  '2027-06': [4500, 7000], '2027-07': [5500, 8000], '2027-08': [6500, 10000], '2027-09': [7500, 12000],
};
const PROVE_MIN = 2000;
// Phases are the planned calendar. Whether you're actually ready is shown separately (the readiness checks):
// reaching a phase's date never means you're ready for it. ms: [key, label, 'auto'|'manual', optional?]
const STAGES_GOAL = [
  { key: 'q4', name: 'Rebuild', months: 'Oct to Nov 2026', from: '2026-10-01', to: '2026-11-30', roas: [3.0, 3.3], margin: 35, past: true,
    goal: 'Get back to steady profit.',
    ms: [['mainBE', 'Every Main above break-even', 'auto'], ['bench2', 'A tested backup for every product in Main', 'auto'], ['bf', 'Get through Black Friday without losing money', 'manual']] },
  { key: 'p1', name: 'Prove', months: 'Dec 2026 to Feb 2027', from: '2026-12-01', to: '2027-02-28', roas: [3.3, 3.6], margin: 36,
    goal: 'Steady profit without a big sale: two months in a row at $2,000+ that had no major promotion.',
    ms: [['prove2', `Two months in a row at ${'$'}2,000+ without a major sale`, 'auto'], ['mainBE', 'Every Main above break-even', 'auto'], ['bench2', 'A tested backup for every product in Main', 'auto']] },
  { key: 'p2', name: 'Transition', months: 'Mar to May 2027', from: '2027-03-01', to: '2027-05-31', roas: [3.3, 3.6], margin: 36,
    goal: 'Move from winter products to year-round ones (Crew Neck, V-Neck, Tank Top) and keep profit while doing it.',
    ms: [['winter50', 'Winter products under half of ad spend', 'auto'], ['crewBE', 'Crew Neck Main above break-even', 'auto'], ['vtMain', 'V-Neck or Tank Top in Main', 'auto'], ['held', 'No finished Transition month under its baseline', 'auto']] },
  { key: 'p3', name: 'Scale', months: 'Jun to Jul 2027', from: '2027-06-01', to: '2027-07-31', roas: [3.4, 3.8], margin: 37,
    goal: 'More profitable ad volume, better margins, bigger orders and more repeat buyers.',
    ms: [['mainBE', 'Every Main above break-even', 'auto'], ['margin13', 'Profit margin 13%+ last full month (nice to have, not required)', 'auto', true], ['ff', 'Fulfillment ready for 40+ orders a day', 'manual']] },
  { key: 'p4', name: 'Target', months: 'Aug to Sep 2027', from: '2027-08-01', to: '2027-09-30', roas: [3.5, 4.0], margin: 38,
    goal: `Steady ${'$'}7,500–${'$'}12,000 months, with ${'$'}12,000 as the stretch.`,
    ms: [['all', 'Every main product has a working Main', 'manual'], ['twelve', 'A $12,000 month', 'auto', true]] },
];
// A phase's range: its first month's baseline to its last month's stretch.
for (const g of STAGES_GOAL) { const ks = Object.keys(MONTH_TARGETS).filter((k) => k >= g.from.slice(0, 7) && k <= g.to.slice(0, 7)); g.profit = ks.length ? [Math.min(...ks.map((k) => MONTH_TARGETS[k][0])), Math.max(...ks.map((k) => MONTH_TARGETS[k][1]))] : [0, 0]; }
const monthTarget = (ym) => MONTH_TARGETS[ym] || stageFor(ym + '-01').profit;
const stageNow = () => { const t = R.today(); return STAGES_GOAL.find((g) => t <= g.to) || STAGES_GOAL[STAGES_GOAL.length - 1]; };
const lastSunday = () => { const d = R.parseDay(R.today()); d.setDate(d.getDate() - ((d.getDay() + 7) % 7 || 7)); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
// ---- numbers you enter for any date range (a week, a month, custom dates) ----
// Older "week" entries are read as Mon–Sun periods ending on that Sunday.
function goalPeriods(data) {
  return data.learnings.filter((l) => l.kind === 'period' || l.kind === 'week').map((l) => {
    let v = {}; try { v = JSON.parse(l.text); } catch (e) {}
    const to = String(l.day).slice(0, 10), from = v.from || R.addDays(to, -6);
    return { id: l.id, kind: l.kind, from, to, days: R.daysBetween(from, to) + 1, created: l.created_at || '',
      rev: R.num(v.rev) || 0, revType: v.revType || 'tw', spend: R.num(v.spend) || (v.revType === 'net' && !R.num(v.spend) ? Math.round(sumRows((data.meta_days || []).filter((r) => r.day >= from && r.day <= to)).spend * 100) / 100 : 0), orders: R.num(v.orders) || 0,
      profit: R.num(v.profit), refunds: R.num(v.refunds) || 0, other: R.num(v.other) || 0, exact: R.num(v.exact),
      shipIn: R.num(v.shipIn), retFees: R.num(v.retFees), cogs: R.num(v.cogs), packs: R.num(v.packs), labels: R.num(v.labels), packaging: R.num(v.packaging), fees: R.num(v.fees), fixedCost: R.num(v.fixedCost), costFinal: !!v.costFinal };
  }).sort((x, y) => x.from.localeCompare(y.from));
}
// Profit for a period. Exact profit (if you know it) wins. Otherwise Triple Whale's net profit, else an estimate from
// your margin; then returns (only if revenue is Triple Whale's, which ignores them), other costs and fixed costs come off.
// Crew's costs, used to estimate any cost line you leave blank. Set when the Goal tab or the form renders.
let goalCE = null;
// Full profit for a period. Exact profit (if you know it) wins. Shopify numbers get a full breakdown:
// net sales + shipping charged + return fees − product cost − shipping labels − packaging − payment fees − ads − other − apps.
// Any cost left blank is estimated (and listed as an estimate). Apps come from your monthly apps list. Triple Whale entries keep the simpler method.
function periodProfit(x, st, ce = goalCE) {
  const fixedEst = (R.num(st.fixedMonthly) || 0) * 12 / 365 * x.days;
  if (x.exact != null) return { value: x.exact, how: 'exact', before: x.exact + (x.fixedCost ?? fixedEst), lines: null, est: [] };
  if (x.revType === 'net') {
    const ord = x.orders || 0, ratio = ce && ce.set ? ce.packCost / ce.price : 15 / 36;
    const shipCost = R.num(st.ship) || 7.6, packCost = R.num(st.pack) || 0.6, feePct = (R.num(st.feePct) || 2.9) / 100, feeFix = R.num(st.feeFixed) || 0.3;
    const sales = x.rev + (x.shipIn || 0) + (x.retFees || 0);
    const est = [];
    const pick = (v, guess, label) => { if (v != null) return v; est.push(label); return guess; };
    const lines = [
      ['Product cost', pick(x.cogs != null ? x.cogs : x.packs != null && ce && ce.set ? x.packs * ce.packCost : null, x.rev * ratio, 'product cost')],
      ['Shipping labels', pick(x.labels, ord * shipCost, 'shipping labels')],
      ['Packaging', pick(x.packaging, ord * packCost, 'packaging')],
      ['Payment fees', pick(x.fees, sales * feePct + ord * feeFix, 'payment fees')],
      ['Ad spend', x.spend],
      ['Other costs', x.other || 0],
      ['Apps and subscriptions', x.fixedCost ?? fixedEst], // your monthly apps list, spread over these days, unless you typed a number
    ];
    const costs = lines.reduce((t, l) => t + l[1], 0);
    const value = sales - costs;
    return { value, how: est.length ? (est.length >= 3 ? 'est' : 'mixed') : 'full', before: value + (x.fixedCost ?? fixedEst), lines, sales, est }; // 'before' = profit after ads, before apps (ads get added back for margin)
  }
  const base = x.profit != null ? x.profit : x.rev * (R.num(st.margin) || 35) / 100 - x.spend;
  const value = base - (x.refunds || 0) - x.other - fixedEst;
  return { value, how: x.profit != null ? 'tw' : 'est', before: base - (x.refunds || 0) - x.other, lines: null, est: [] };
}
// Spread every period evenly over its days. Where two overlap, the one you saved last wins.
// Which entry a day uses. Totals: the longest entry covering it (so a whole-month entry with exact shipping and fees wins), newest if equal.
// fine = true is for day-by-day views (calendar, best and worst day, records): the shortest entry covering it, so the
// numbers you typed for that day stay, even after a whole-month entry is added on top.
function dayMap(periods, st, fine = false) {
  const m = new Map();
  for (const x of periods) {
    const pr = periodProfit(x, st), per = { profit: pr.value / x.days, before: pr.before / x.days, rev: entrySales(x) / x.days, spend: x.spend / x.days, orders: x.orders / x.days, how: pr.how, est: pr.how === 'est' && !pr.est.length ? ['profit (from your margin)'] : pr.est, len: x.days, created: x.created, lines: pr.lines ? pr.lines.map(([k, v]) => [k, v / x.days]) : null, lineEst: pr.est || [] };
    for (let k = 0; k < x.days; k++) { const d = R.addDays(x.from, k), cur = m.get(d); if (!cur || (fine ? per.len < cur.len || (per.len === cur.len && per.created >= cur.created) : per.len > cur.len || (per.len === cur.len && per.created >= cur.created))) m.set(d, per); }
  }
  return m;
}
function sumRange(m, a, b) {
  const o = { profit: 0, before: 0, rev: 0, spend: 0, orders: 0, days: 0, measured: 0, missing: [], est: new Set() };
  for (let d = a; d <= b; d = R.addDays(d, 1)) { const v = m.get(d); if (!v) { o.missing.push(d); continue; } o.profit += v.profit; o.before += v.before; o.rev += v.rev; o.spend += v.spend; o.orders += v.orders; o.days++; for (const e of v.est || []) o.est.add(e); if (v.how !== 'est') o.measured++; }
  return o;
}
const monthKey = (d) => d.slice(0, 7);
const monthEnd = (ym) => { const [y, m] = ym.split('-').map(Number); return `${ym}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`; };
const MON_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const stageFor = (d) => STAGES_GOAL.find((g) => d >= g.from && d <= g.to) || (d < STAGES_GOAL[0].from ? STAGES_GOAL[0] : STAGES_GOAL[STAGES_GOAL.length - 1]);
const ranges = (days) => { const out = []; let s0 = null, prev = null; for (const d of days) { if (s0 && R.addDays(prev, 1) === d) { prev = d; continue; } if (s0) out.push([s0, prev]); s0 = prev = d; } if (s0) out.push([s0, prev]); return out; };
function GoalBar({ label, now, lo, hi, fmt, sub }) {
  const tone = now == null ? '' : now >= lo ? 'good' : now >= lo * 0.9 ? 'warn' : 'bad';
  const max = hi * 1.15, pct = now == null ? 0 : Math.max(2, Math.min(100, now / max * 100));
  return html`<div class="goalrow"><div class="row small" style="gap:6px"><b>${label}</b><span class="spacer"></span><span class="mono">${now == null ? '—' : fmt(now)}</span><span class="muted tiny">goal ${fmt(lo)}–${fmt(hi)}</span></div>
    <div class="gbar"><i class=${tone} style=${`width:${pct}%`}></i><b style=${`left:${lo / max * 100}%`}></b></div>${sub && html`<div class="tiny muted">${sub}</div>`}</div>`;
}
// A small confetti burst, once per goal per month.
function confetti() {
  const c = document.createElement('canvas'); c.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:99'; c.width = innerWidth; c.height = innerHeight; document.body.appendChild(c);
  const g = c.getContext('2d'), cols = ['#3D8BFF', '#22C55E', '#F5B841', '#C2669E', '#E8EEF8'];
  const ps = Array.from({ length: 140 }, () => ({ x: innerWidth / 2 + (Math.random() - 0.5) * 200, y: innerHeight / 3, vx: (Math.random() - 0.5) * 12, vy: -Math.random() * 12 - 4, s: 4 + Math.random() * 5, c: cols[Math.floor(Math.random() * cols.length)], r: Math.random() * 6 }));
  const t0 = performance.now();
  const step = (t) => { g.clearRect(0, 0, c.width, c.height); for (const p of ps) { p.vy += 0.35; p.x += p.vx; p.y += p.vy; p.r += 0.2; g.save(); g.translate(p.x, p.y); g.rotate(p.r); g.fillStyle = p.c; g.fillRect(-p.s / 2, -p.s / 2, p.s, p.s * 0.6); g.restore(); } if (t - t0 < 2600) requestAnimationFrame(step); else c.remove(); };
  requestAnimationFrame(step);
}
// Month grade: profit against that month's goal (lo) and stretch (hi).
function monthGrade(p, lo, hi) {
  if (p == null || !lo) return null;
  if (p < 0) return 'F'; if (p >= hi) return 'A+'; if (p >= (lo + hi) / 2) return 'A'; if (p >= lo) return 'A−';
  const r = p / lo; return r >= 0.9 ? 'B+' : r >= 0.8 ? 'B' : r >= 0.7 ? 'B−' : r >= 0.5 ? 'C' : 'D';
}
const gradeTone = (g) => (!g ? 'muted' : g[0] === 'A' ? 'pass' : g[0] === 'B' ? 'live' : g === 'C' ? 'mid' : 'fail');
// Month by month toward $12k: actual profit bars against each month's target range.
function RoadChart({ months: plan, before = [] }) {
  const [box, W] = useWidth(); const [hi, setHi] = useState(null);
  const months = [...before, ...plan], nb = before.length;
  const [note, setNote] = useState(false);
  const H = 190, L = 46, Rt = 8, T = 10, B = 24, n = months.length, step = (W - L - Rt) / n;
  const max = Math.max(GOAL.profit * 1.05, ...months.map((m) => m.actual || 0));
  const minV = Math.min(0, ...months.map((m) => m.actual || 0));
  const y = (v) => T + (H - T - B) * (1 - (v - minV) / (max - minV));
  const bw = Math.max(8, Math.min(34, step * 0.55)), x = (i) => L + step * (i + 0.5);
  const col = (m) => (m.status === 'hit' || m.status === 'crushed' ? 'var(--pass)' : m.status === 'close' ? 'var(--mid)' : m.status === 'missed' ? 'var(--fail)' : 'var(--accent)');
  const h = hi != null ? months[hi] : null;
  return html`<div class="chart" ref=${box}>
    <svg width=${W} height=${H} style=${`height:${H}px`} onPointerMove=${(e) => { const r = e.currentTarget.getBoundingClientRect(); const i = Math.floor((e.clientX - r.left - L) / step); setHi(i >= 0 && i < n ? i : null); }} role="img" aria-label="Monthly profit toward the goal">
      ${[0, 6000, 12000].map((v) => html`<line x1=${L} x2=${W - Rt} y1=${y(v)} y2=${y(v)} class="grid" /><text x=${L - 6} y=${y(v) + 4} class="ax" text-anchor="end">${v ? '$' + v / 1000 + 'k' : '$0'}</text>`)}
      ${nb > 0 && html`<line x1=${L + step * nb} x2=${L + step * nb} y1=${T} y2=${H - B} stroke="var(--line2)" stroke-dasharray="3 3" /><text x=${L + step * nb + 4} y=${T + 10} class="ax">Plan starts</text>`}
      ${months.map((m, i) => !m.pre && html`<rect x=${x(i) - step * 0.42} y=${y(m.hi)} width=${step * 0.84} height=${Math.max(1, y(m.lo) - y(m.hi))} rx="3" fill="var(--line2)" opacity=${m.future ? 0.35 : 0.55} />`)}
      ${months.map((m, i) => m.actual != null && html`<rect x=${x(i) - bw / 2} y=${Math.min(y(m.actual), y(0))} width=${bw} height=${Math.max(2, Math.abs(y(0) - y(m.actual)))} rx="3" fill=${m.pre ? 'var(--muted)' : col(m)} opacity=${hi == null || hi === i ? 1 : 0.6} />`)}
      ${months.map((m, i) => !m.pre && m.done && m.actual != null && html`<text x=${x(i)} y=${Math.min(y(m.actual), m.pre ? y(m.actual) : y(m.hi)) - 5} text-anchor="middle" style=${'font:700 12px var(--body);fill:var(--' + gradeTone(monthGrade(m.actual, m.pre ? STAGES_GOAL[0].profit[0] : m.lo, m.pre ? STAGES_GOAL[0].profit[1] : m.hi)) + ')'}>${monthGrade(m.actual, m.pre ? STAGES_GOAL[0].profit[0] : m.lo, m.pre ? STAGES_GOAL[0].profit[1] : m.hi)}</text>`)}
      ${months.map((m, i) => (step >= 26 || i % 2 === (n - 1) % 2) && html`<text x=${x(i)} y=${H - 6} class="ax" text-anchor="middle" style=${m.current ? 'fill:var(--ink);font-weight:600' : ''}>${m.block ? m.label : MON_LONG[+m.ym.slice(5) - 1].slice(0, step >= 26 ? 3 : 1)}</text>`)}
    </svg>
    ${h && html`<div class="tip" style=${`left:${Math.min(W - 160, Math.max(160, x(hi)))}px;top:8px;max-width:300px`}><b>${h.block ? h.title : `${MON_LONG[+h.ym.slice(5) - 1]} ${h.ym.slice(0, 4)}`}</b><div>${h.pre ? 'Before the plan' : `Goal ${R.money0(h.lo)}–${R.money0(h.hi)}`}${!h.pre && h.done && h.actual != null ? ` · Grade ${monthGrade(h.actual, h.lo, h.hi)}` : h.pre && !h.block && !h.partial && h.actual != null ? ` · Grade ${monthGrade(h.actual, STAGES_GOAL[0].profit[0], STAGES_GOAL[0].profit[1])} vs Rebuild goal` : ''}</div>${h.block ? html`<div>Profit ${R.money0(h.total)} total, about ${R.money0(h.actual)} a month</div>` : h.actual != null ? html`<div>Profit ${R.money0(h.actual)}${h.partial ? ` (${h.days} of ${h.dim} days)` : ''}</div>` : html`<div>${h.future ? 'Not started' : 'No numbers yet'}</div>`}${h.actual != null && h.est && h.est.length ? html`<div class="tiny muted">Estimated: ${h.est.join(', ')}</div>` : ''}</div>`}
    <div class="legend">${nb > 0 && html`<span><i style="background:var(--muted)"></i>Before the plan</span>`}<span><i style="background:var(--line2)"></i>Goal range</span><span><i style="background:var(--pass)"></i>Hit</span><span><i style="background:var(--mid)"></i>Close</span><span><i style="background:var(--fail)"></i>Missed</span></div>
    <div class="tiny" style="color:var(--dim);font-size:10.5px;cursor:pointer" title="Online-sales profit with some costs estimated. Many business costs (gas, travel, one-off expenses) aren't included." onClick=${() => setNote(!note)}>Estimates, not for taxes ${note ? '· Online-sales profit with some costs estimated. Many business costs (gas, travel, one-offs) aren\'t included.' : 'ⓘ'}</div>
  </div>`;
}
function Goal(ctx) {
  const { data, products, reload, say, setModal, setView, setPid } = ctx;
  const [whatif, setWhatif] = useState(false); const [moreChecks, setMoreChecks] = useState(false); const [showNums, setShowNums] = useState(false);
  const st = R.storeEcon(), stage = stageNow(), t = R.today(), y = R.addDays(t, -1);
  goalCE = R.econOf(products.find((p) => p.kind === 'crew') || products[0]);
  const periods = goalPeriods(data), dm = dayMap(periods, st);
  const stock = data.learnings.filter((l) => l.kind === 'stock').map((l) => { let v = {}; try { v = JSON.parse(l.text); } catch (e) {} return { id: l.id, day: String(l.day).slice(0, 10), amount: R.num(v.amount) || 0, note: v.note || '' }; }).sort((a, b) => b.day.localeCompare(a.day));
  const crew = products.find((p) => p.kind === 'crew') || products[0];
  const crewE = R.econOf(crew), be = crewE.opBE || 2.85, fixed = R.num(st.fixedMonthly) || 0;
  goalCE = crewE;
  // Months from Oct 2026 to Sep 2027
  const yms = []; for (let d = '2026-10-01'; d <= GOAL.by; d = R.addDays(monthEnd(monthKey(d)), 1)) yms.push(monthKey(d));
  const curYm = monthKey(t);
  const months = yms.map((ym) => {
    const g = { profit: monthTarget(ym) }, start = ym + '-01', end = monthEnd(ym), dim = R.daysBetween(start, end) + 1;
    const last = end < y ? end : y, future = start > y;
    const s0 = future ? null : sumRange(dm, start, last);
    const actual = s0 && s0.days ? s0.profit : null, partial = s0 ? s0.days < dim : false;
    const done = end <= y && s0 && s0.days === dim;
    const proj = actual != null ? actual / s0.days * dim : null;
    const judge = done ? actual : null;
    // Finished months are judged; the current month shows green as soon as it reaches its goal.
    const status = judge == null ? (future ? 'future' : actual != null && actual >= g.profit[1] ? 'crushed' : actual != null && actual >= g.profit[0] ? 'hit' : 'open') : judge >= g.profit[1] ? 'crushed' : judge >= g.profit[0] ? 'hit' : judge >= g.profit[0] * 0.8 ? 'close' : 'missed';
    return { ym, lo: g.profit[0], hi: g.profit[1], actual, partial, done, proj, status, future, current: ym === curYm, days: s0 ? s0.days : 0, dim, missing: s0 ? s0.missing : [], s: s0, est: s0 ? [...s0.est] : [] };
  });
  // Months before the plan (before Oct 2026) that have numbers: shown grey on the road chart as your baseline.
  // A long entry (like all of 2025 in one) shows as one bar: its average month, with the total in the tooltip.
  const prePer = periods.filter((x) => x.from < '2026-10-01'), longPre = prePer.filter((x) => x.days > 62), shortPre = prePer.filter((x) => x.days <= 62);
  const before = longPre.map((x) => { const pr = periodProfit(x, st), mo = x.days / 30.44, y1 = x.from.slice(0, 4), y2 = x.to.slice(0, 4);
    return { pre: true, block: true, label: y1 === y2 ? y1 : `${y1.slice(2)}–${y2.slice(2)}`, title: `${MON_LONG[+x.from.slice(5, 7) - 1].slice(0, 3)} ${y1} to ${MON_LONG[+x.to.slice(5, 7) - 1].slice(0, 3)} ${y2}`, actual: pr.value / mo, total: pr.value, est: pr.how === 'est' && !pr.est.length ? ['profit (from your margin)'] : pr.est, lo: 0, hi: 0 }; });
  const firstPre = shortPre.length ? monthKey(shortPre[0].from) : null;
  if (firstPre) for (let ym = firstPre; ym < '2026-10'; ym = monthKey(R.addDays(monthEnd(ym), 1))) {
    const s0 = sumRange(dm, ym + '-01', monthEnd(ym)), dim = R.daysBetween(ym + '-01', monthEnd(ym)) + 1;
    before.push({ ym, pre: true, actual: s0.days ? s0.profit : null, partial: s0.days > 0 && s0.days < dim, days: s0.days, dim, lo: 0, hi: 0, est: [...s0.est] });
  }
  const [showPast, setShowPast] = useState(() => { try { return localStorage.getItem('adlab-showpast') === '1'; } catch (e) { return false; } });
  const togglePast = () => { const v = !showPast; setShowPast(v); try { localStorage.setItem('adlab-showpast', v ? '1' : '0'); } catch (e) {} };
  const cm = months.find((m) => m.current) || { lo: monthTarget(curYm)[0], hi: monthTarget(curYm)[1], actual: null, days: 0, dim: 30, missing: [] };
  const dimNow = cm.dim, elapsed = R.daysBetween(curYm + '-01', y) + 1;
  const paceLo = cm.lo * elapsed / dimNow;
  const hitNow = cm.actual != null && cm.actual >= cm.lo, crushNow = cm.actual != null && cm.actual >= cm.hi;
  let streak = 0; for (const m of months.filter((m) => m.done).reverse()) { if (m.status === 'hit' || m.status === 'crushed') streak++; else break; }
  useEffect(() => { if (!hitNow) return; const k = `adlab-goalhit-${curYm}-${crushNow ? 'hi' : 'lo'}`; try { if (localStorage.getItem(k)) return; localStorage.setItem(k, '1'); } catch (e) {} confetti(); }, [hitNow, crushNow]);
  const lastMonth = [...months].reverse().find((m) => m.done);
  // Product cost is only final once the month's Sada bill is in.
  const provisional = (ym) => periods.some((x) => x.revType === 'net' && x.exact == null && !x.costFinal && x.from <= monthEnd(ym) && x.to >= ym + '-01');
  // Stage goals: last 28 days with numbers
  const s28 = sumRange(dm, R.addDays(y, -27), y);
  const mer = s28.spend ? s28.rev / s28.spend : null, spendDay = s28.days ? s28.spend / s28.days : null;
  const margin = s28.measured === s28.days && s28.days && s28.rev ? (s28.before + s28.spend) / s28.rev * 100 : null;
  const aov = s28.orders ? s28.rev / s28.orders : null;
  const checks = st.goalChecks || {}, mp = crew ? mainPlan(data, crew) : null;
  const kindOf = (a) => (products.find((p) => p.id === a.product_id) || {}).kind;
  // Every product that has an ad in Main: its Main campaign vs its own break-even, and its tested backups on the Bench.
  const inMain = products.filter((p) => !p.archived && data.ads.some((a) => a.product_id === p.id && a.stage === 'main')).map((p) => {
    const pl = mainPlan(data, p), pbe = R.econOf(p).opBE;
    return { p, roas: pl && pl.cur.spend ? pl.cur.roas : null, be: pbe, ok: !!(pl && pl.cur.spend && pbe && pl.cur.roas >= pbe), bench: data.ads.filter((a) => a.product_id === p.id && a.stage === 'bench') };
  });
  const auto = {
    mainBE: inMain.length > 0 && inMain.every((x) => x.ok),
    bench2: inMain.length > 0 && inMain.every((x) => x.bench.length >= 1),
    ls: data.ads.some((a) => a.stage === 'main' && kindOf(a) === 'long'),
    mains3: crew ? data.ads.filter((a) => a.product_id === crew.id && a.stage === 'main').filter((a) => { const h = mainHealth(a, data, crew); return !h || h.money !== 'below'; }).length >= 3 : false,
    vneck: data.ads.some((a) => a.stage === 'main' && kindOf(a) === 'vneck'),
    tank: data.ads.some((a) => a.stage === 'main' && kindOf(a) === 'tank'),
    ...(() => {
      // Prove: two finished months in a row (from December 2026) at $2,000+ with no major sale in them.
      let run = 0, best = 0; for (const m of months.filter((x) => x.ym >= '2026-12' && x.done)) { if (m.actual >= PROVE_MIN && !majorSaleIn(data, m.ym)) { run++; best = Math.max(best, run); } else run = 0; }
      const ws = winterShare(data, R.addDays(y, -27), y), crewPl = crew ? mainPlan(data, crew) : null, crewBe = crew ? R.econOf(crew).opBE : null;
      const tr = months.filter((m) => m.ym >= '2027-03' && m.ym <= '2027-05' && m.done);
      const lastFull = months.filter((m) => m.done && m.s && m.s.rev).pop();
      return { prove2: best >= 2, proveRun: run, winter50: !!(ws && ws.spend < 0.5), winterNow: ws, crewBE: !!(crewPl && crewPl.cur.spend && crewBe && crewPl.cur.roas >= crewBe), crewNow: crewPl && crewPl.cur.spend ? crewPl.cur.roas : null, crewBe,
        vtMain: data.ads.some((a) => a.stage === 'main' && ['vneck', 'tank'].includes(kindOf(a))), held: tr.length > 0 && tr.every((m) => m.actual >= m.lo), trDone: tr,
        margin13: !!(lastFull && lastFull.actual / lastFull.s.rev >= 0.13), lastFull, twelve: months.some((m) => m.done && m.actual >= 12000) };
    })(),
  };
  const msDone = stage.ms.map(([k, , how]) => (how === 'auto' ? !!auto[k] : !!checks[k]));
  // Ready for the next phase: every required check done (optional ones are nice to have). The calendar alone never makes you ready.
  const msReq = stage.ms.map((m, i) => (m[3] ? null : msDone[i])).filter((v) => v != null), ready = msReq.every(Boolean);
  // What each check is looking at, in plain words, so you can see why it is or isn't ticked.
  const shortAd = (a) => String(a.base_name || '').replace(/^(IMG|VID)\s*\|\s*/i, '').split(/\s*\|\s*/).slice(0, 3).join(' | ');
  const pNm = (k) => (products.find((p) => p.kind === k) || {}).name || k;
  const mainsOf = (k) => data.ads.filter((a) => a.stage === 'main' && kindOf(a) === k);
  const hw = healthWindow(data);
  const autoInfo = {
    mainBE: !inMain.length ? 'No product has an ad in Main yet' : (hw ? `${mdLabel(hw.a)}–${mdLabel(hw.end)}: ` : '') + inMain.map((x) => `${x.p.name} ${x.roas == null ? 'no numbers' : !x.be ? 'set costs in Rules' : `${R.xroas(x.roas)} of ${R.xroas(x.be)} ${x.ok ? '✓' : '✗'}`}`).join(' · '),
    bench2: !inMain.length ? 'No product has an ad in Main yet' : inMain.map((x) => `${x.p.name} ${x.bench.length} ${x.bench.length ? '✓' : '✗'}${x.bench.length ? ` (${x.bench.map(shortAd).join(', ')})` : ''}`).join(' · '),
    ls: mainsOf('long').length ? `In Main: ${mainsOf('long').map(shortAd).join(', ')}` : `No ${pNm('long')} ad in Main yet`,
    mains3: crew ? `${data.ads.filter((a) => a.product_id === crew.id && a.stage === 'main').length} Crew ads in Main · working = not losing money` : '',
    vneck: mainsOf('vneck').length ? `In Main: ${mainsOf('vneck').map(shortAd).join(', ')}` : `No ${pNm('vneck')} ad in Main yet`,
    tank: mainsOf('tank').length ? `In Main: ${mainsOf('tank').map(shortAd).join(', ')}` : `No ${pNm('tank')} ad in Main yet`,
    bf: `Sale runs ${mdLabel(BF_DAY)}–Dec 1 · tick it after if the sale made money`,
    prove2: (() => { const fin = months.filter((m) => m.ym >= '2026-12' && m.done); return fin.length ? fin.map((m) => `${MON_LONG[+m.ym.slice(5) - 1].slice(0, 3)} ${signMoney(m.actual)}${majorSaleIn(data, m.ym) ? ' (major sale, doesn\'t count)' : m.actual >= PROVE_MIN ? ' ✓' : ' ✗'}`).join(' · ') : 'No finished month yet since December'; })(),
    winter50: auto.winterNow ? `Long Sleeve + Thermal: ${Math.round(auto.winterNow.spend * 100)}% of ad spend, last 28 days` : 'No ad spend in your files for the last 28 days',
    crewBE: auto.crewNow != null ? `Crew Main ${R.xroas(auto.crewNow)} vs ${R.xroas(auto.crewBe)} break-even, last 7 days` : 'No Crew Neck Main spend in the last 7 days',
    vtMain: auto.vtMain ? 'In Main ✓' : 'Neither is in Main yet',
    held: auto.trDone.length ? auto.trDone.map((m) => `${MON_LONG[+m.ym.slice(5) - 1].slice(0, 3)} ${signMoney(m.actual)} of ${R.money0(m.lo)} ${m.actual >= m.lo ? '✓' : '✗'}`).join(' · ') : 'No Transition month finished yet',
    margin13: auto.lastFull ? `${MON_LONG[+auto.lastFull.ym.slice(5) - 1]}: ${(auto.lastFull.actual / auto.lastFull.s.rev * 100).toFixed(1)}% profit margin` : 'No finished month yet',
    twelve: 'Any finished month at $12,000+',
    ff: 'Staff, packing and shipping can handle 40+ orders a day · you tick this',
  };
  const stageOk = ready;
  const nextStage = STAGES_GOAL[STAGES_GOAL.indexOf(stage) + 1];
  const toggleCheck = async (k) => { const next = { ...st, goalChecks: { ...checks, [k]: !checks[k] } }; await be_.saveStore(next); R.setStoreEcon(next); await reload(); };
  const editFixed = () => setModal({ type: AppsForm, props: {} });
  // Check together
  const items = [];
  const gaps = cm.missing ? ranges(cm.missing) : [];
  const prevYm = monthKey(R.addDays(curYm + '-01', -1));
  if (provisional(prevYm)) items.push({ tone: 'live', text: `${MON_LONG[+prevYm.slice(5) - 1]}'s profit still uses Shopify's estimated product cost. Once you've worked out the Sada bill, put it in that month's numbers and tick "final Sada bill".`, act: ['Open numbers', () => setShowNums(true)] });
  if (!periods.length) items.push({ tone: 'live', text: 'Add your numbers to start: this week, last week, a whole month or custom dates.', act: ['Add numbers', () => setModal({ type: PeriodForm, props: {} })] });
  else if (gaps.length) items.push({ tone: 'live', text: `No numbers yet for ${gaps.map(([a, b]) => (a === b ? R.shortDate(a) : `${R.shortDate(a)} to ${R.shortDate(b)}`)).join(', ')}.`, act: ['Add numbers', () => setModal({ type: PeriodForm, props: { from: gaps[0][0], to: gaps[gaps.length - 1][1] } })] });
  const w7 = sumRange(dm, R.addDays(y, -6), y), w7p = sumRange(dm, R.addDays(y, -13), R.addDays(y, -7));
  if (w7.days >= 4 && w7.spend && w7.rev / w7.spend < be) items.push({ tone: 'bad', text: `Your ads aren't paying for themselves: the last 7 days the store took in ${R.xroas(w7.rev / w7.spend)} of what you spent on ads. Break-even is ${R.xroas(be)}.` });
  if (w7.days >= 4 && w7p.days >= 4 && w7p.spend && w7.spend >= w7p.spend * 1.2 && w7.profit <= w7p.profit) items.push({ tone: 'warn', text: `Something's eating your cash: ad spend went up ${Math.round((w7.spend / w7p.spend - 1) * 100)}% but profit didn't (${R.money0(w7p.profit)} → ${R.money0(w7.profit)}).` });
  if (w7.orders && aov && w7.rev / w7.orders <= aov * 0.9) items.push({ tone: 'warn', text: `Orders got smaller: ${R.money(w7.rev / w7.orders)} average the last 7 days vs ${R.money(aov)} over 4 weeks.` });
  const recentStock = stock.find((x) => R.daysBetween(x.day, t) <= 30);
  if (recentStock) items.push({ tone: 'live', text: `You paid ${R.money0(recentStock.amount)} for stock on ${R.shortDate(recentStock.day)}. Cash is tighter this month even if profit looks fine.` });
  if (mp && mp.budget.tone !== 'good') items.push({ tone: mp.budget.tone, text: `Main: ${mp.head}`, act: ['Open Board', () => { setPid(crew.id); setView('board'); }] });
  if (crew) { const benchN = data.ads.filter((a) => a.product_id === crew.id && a.stage === 'bench').length; if (benchN < 2) items.push({ tone: 'warn', text: benchN ? `Only ${benchN} tested backup on the Crew Bench. Keep testing.` : 'No tested backups on the Crew Bench. Keep testing.' }); }
  const bfLeft = R.daysBetween(t, BF_DAY); if (bfLeft >= 0 && bfLeft <= 45) items.push({ tone: 'live', text: `Black Friday sale starts in ${bfLeft} days (Nov 25 to Dec 1). Last regular test batch by ${R.shortDate(R.addDays(BF_DAY, -16))}; sale ads go live on the 25th.` });
  // What-ifs
  // Your real margin before ads = (profit + ad spend) ÷ sales, all products together. Only from days with real profit (not estimates).
  const mgOf = (a, b) => { const o = sumRange(dm, a, b); return o.days && o.rev && o.measured === o.days ? { v: (o.before + o.spend) / o.rev * 100, days: o.days } : null; };
  const lmEnd = R.addDays(curYm + '-01', -1), lmStart = monthKey(lmEnd) + '-01', l3Start = R.addDays(monthKey(R.addDays(monthKey(R.addDays(lmStart, -1)) + '-01', -1)) + '-01', 0);
  const mgMarks = [['Last 28 days', mgOf(R.addDays(y, -27), y)], [MON_LONG[+lmEnd.slice(5, 7) - 1], mgOf(lmStart, lmEnd)], ['Last 3 months', mgOf(l3Start, lmEnd)], ['This year', mgOf(y.slice(0, 4) + '-01-01', y)]].filter((x) => x[1]);
  const mgDefault = (mgMarks.find((x) => x[0] === 'Last 3 months') || mgMarks[0] || [null, null])[1];
  const calcBase = { spend: spendDay ? String(Math.round(spendDay)) : '100', roas: mer ? mer.toFixed(2) : '3.0', margin: String(mgDefault ? Math.round(mgDefault.v) : margin ? Math.round(margin) : (R.num(st.margin) || 35)) };
  const [calcEdit, setCalc] = useState(null); const calc = calcEdit || calcBase;
  // Read the box itself on every kind of change (typing, paste, autofill, leaving the box) so the math always matches what you see.
  const calcIn = (k) => { const h = (e) => { const v = e.target.value; setCalc((c) => { const cur = c || calcBase; return cur[k] === v ? c : { ...cur, [k]: v }; }); }; return { onInput: h, onChange: h, onKeyUp: h, onBlur: h, autocomplete: 'off' }; };
  const cs = R.num(calc.spend) || 0, cr = R.num(calc.roas) || 0, cmg = (R.num(calc.margin) || 0) / 100;
  const perDollar = cmg * cr - 1, monthProfit = cs * 30.4 * perDollar - fixed;
  const needSpend = perDollar > 0 ? (GOAL.profit + fixed) / (30.4 * perDollar) : null;
  const needRoas = cs > 0 && cmg > 0 ? ((GOAL.profit + fixed) / (30.4 * cs) + 1) / cmg : null;
  const aovNow = aov || st.aov || 47.54, dM = (8.5 / aovNow - 8.5 / (aovNow + 5));
  const pct = cm.actual == null ? 0 : Math.max(0, Math.min(100, cm.actual / (cm.hi * 1.1) * 100));
  const heroTone = cm.actual == null ? 'live' : crushNow ? 'good' : hitNow ? 'good' : cm.actual >= paceLo ? 'good' : cm.actual >= paceLo * 0.8 ? 'warn' : 'bad';
  const heroHead = cm.actual == null ? `${MON_LONG[+curYm.slice(5) - 1]}: no numbers yet` : crushNow ? 'Crushed it 🎉' : hitNow ? 'Goal hit 🎉' : cm.actual >= paceLo ? 'On track' : cm.actual >= paceLo * 0.8 ? 'Slightly behind' : 'Behind';
  const classicBody = html`
    ${LOOK !== 'stocks' && html`<div class="row"><h1 style="font-size:30px">Goal</h1><span class="spacer"></span><button class="btn primary" onClick=${() => setModal({ type: PeriodForm, props: {} })}>Add numbers</button></div>`}
    ${LOOK !== 'stocks' && html`<section class=${'panel goalhero g-' + heroTone}>
      <div class="row" style="gap:10px;flex-wrap:wrap"><span class="tiny muted" style="letter-spacing:.12em">${MON_LONG[+curYm.slice(5) - 1].toUpperCase()} · ${stage.name.toUpperCase()} STAGE</span><span class="spacer"></span>${streak > 0 && html`<span class="chip t-pass">${streak} month${streak > 1 ? 's' : ''} in a row on target</span>`}</div>
      <div class="gh-head row" style="gap:10px">${heroHead}${cm.actual != null && (hitNow || cm.days >= 3) && (() => { const g = monthGrade(Math.max(cm.actual, cm.proj || 0), cm.lo, cm.hi); return html`<span class=${'chip t-' + gradeTone(g)} style="font-size:13px">On pace for ${g}</span>`; })()}</div>
      <div class="gh-num"><b>${cm.actual == null ? '—' : R.money0(cm.actual)}</b> <span>of ${R.money0(cm.lo)} goal this month${cm.hi > cm.lo ? ` · stretch ${R.money0(cm.hi)}` : ''}</span></div>
      <div class="gh-bar"><i style=${`width:${pct}%`}></i><b title="Goal" style=${`left:${cm.lo / (cm.hi * 1.1) * 100}%`}></b><b class="s" title="Stretch" style=${`left:${cm.hi / (cm.hi * 1.1) * 100}%`}></b>${cm.actual != null && !hitNow && html`<em title="Where you should be by now" style=${`left:${Math.min(100, paceLo / (cm.hi * 1.1) * 100)}%`}></em>`}</div>
      <div class="small muted">${cm.actual == null ? 'Add numbers for this month to see your progress.' : hitNow ? `${crushNow ? 'Past your stretch goal' : 'Goal reached'} with ${dimNow - elapsed} day${dimNow - elapsed === 1 ? '' : 's'} left.` : `By today you'd want about ${R.money0(paceLo)}. At this pace the month ends near ${R.money0(cm.proj)}.`}${cm.actual != null && cm.days < elapsed ? ` Counted ${cm.days} of ${elapsed} days so far.` : ''}${lastMonth ? ` Last month (${MON_LONG[+lastMonth.ym.slice(5) - 1]}): ${R.money0(lastMonth.actual)}${lastMonth.status === 'hit' || lastMonth.status === 'crushed' ? ', goal hit.' : '.'}` : ''}${cm.actual != null && provisional(curYm) ? ' Product cost is still an estimate until the Sada bill at month end.' : ''}</div>
    </section>`}
    <section class="panel"><div class="row"><h2 style="margin:0">Road to $12,000 a month</h2><span class="spacer"></span>${before.length > 0 && html`<button class="link small" onClick=${togglePast}>${showPast ? 'Hide before the plan' : 'Show before the plan'}</button>`}<span class="tiny muted">Oct 2026 to Sep 2027</span></div>
      <${RoadChart} months=${months} before=${showPast ? before : []} />
      ${!before.length && html`<div class="tiny muted">Want your months before October as a baseline? <button class="link tiny" onClick=${() => setModal({ type: PastMonthsForm, props: {} })}>Add past months</button></div>`}
      <div class="stages">${STAGES_GOAL.map((g) => html`<div class=${(g === stage ? 'on' : '') + (g.past ? ' past' : '')} title=${g.goal}><b>${g.name}${g.past ? ' ✓' : ''}</b>${g.months}<br/>${R.money0(g.profit[0])}–${R.money0(g.profit[1])}/mo${g === stage ? html`<br/><span class=${'tiny ' + (ready ? 'pos' : 'muted')}>${ready ? 'Ready for the next phase' : `Ready: ${msReq.filter(Boolean).length} of ${msReq.length} checks`}</span>` : ''}</div>`)}</div>
      <div class="tiny muted">${PROFIT_DEF}. Phases are the planned calendar; the checks say whether you're actually ready. January onward is reviewed after each finished month.</div>
    </section>
    <${ReportCard} data=${data} dm=${dm} months=${months} before=${before} />
    <div class="grid2">
      <section class="panel"><div class="row"><h2 style="margin:0">${stage.name} stage</h2><span class="spacer"></span><span class="tiny muted">${R.daysBetween(t, stage.to)} days left</span></div>
        <div class="small">${stage.goal}</div>
        ${stageOk ? html`<div class="status good small"><b>Ready.</b> ${nextStage ? `Every required check is done, so you're ready for ${nextStage.name} whenever its dates come.` : ''}</div>` : html`<div class="tiny muted">Planned until ${mdLabel(stage.to)}. The date moving on doesn't make you ready: the checks below do.</div>`}
        ${stage.key !== 'p1' && !stage.past && !auto.prove2 && html`<div class="status warn small"><b>Prove isn't done yet.</b> Still need two months in a row at ${R.money0(PROVE_MIN)}+ without a major sale.</div>`}
        <${GoalBar} label="Blended ROAS" now=${mer} lo=${stage.roas[0]} hi=${stage.roas[1]} fmt=${(v) => v.toFixed(2) + 'x'} sub=${s28.days ? `Store sales ÷ ad spend, last ${s28.days} days with numbers. Break-even ${R.xroas(be)}.` : ''} />
        <div class="small muted">Ad spend: ${spendDay == null ? '—' : R.money0(spendDay) + '/day'} over the last 28 days with numbers. Not a goal: budgets follow your scaling rules, not these targets.</div>
        <${GoalBar} label="Margin before ads" now=${margin} lo=${stage.margin} hi=${stage.margin + 5} fmt=${(v) => v.toFixed(0) + '%'} sub=${margin == null && s28.days ? 'Needs real profit (Triple Whale or exact) for these days.' : ''} />
        <div class="list">${stage.ms.map(([k, l, how, opt], i) => html`<div class="li"><span class=${'chip t-' + (msDone[i] ? 'pass' : 'muted')}>${msDone[i] ? 'Done' : opt ? 'Optional' : 'Not yet'}</span><span class="grow small">${l}${autoInfo[k] ? html`<br/><span class="tiny muted">${autoInfo[k]}</span>` : ''}</span>${how === 'manual' ? html`<button class="link small" onClick=${() => toggleCheck(k)}>${msDone[i] ? 'Undo' : 'Mark done'}</button>` : html`<span class="tiny muted">auto</span>`}</div>`)}</div>
      </section>
      <div class="gcol">
        <section class="panel"><h2>Let's check together</h2>
          ${items.length ? html`<ol style="margin:0;padding-left:20px" class="small">${(moreChecks ? items : items.slice(0, 3)).map((it) => html`<li style="margin:6px 0"><span class=${'dot ' + it.tone}></span>${it.text}${it.act && html` <button class="link small" onClick=${it.act[1]}>${it.act[0]}</button>`}</li>`)}</ol>
            ${items.length > 3 && html`<button class="link small" style="align-self:flex-start" onClick=${() => setMoreChecks(!moreChecks)}>${moreChecks ? 'Show less' : `Show ${items.length - 3} more`}</button>`}` : html`<div class="status good small">Nothing needs attention right now.</div>`}
        </section>
        <${ProductGrowth} data=${data} />
      </div>
    </div>
    <section class="panel"><div class="row"><h2 style="margin:0">Your numbers</h2><span class="spacer"></span><button class="btn sm" onClick=${() => setModal({ type: PastMonthsForm, props: {} })}>Past months</button><button class="btn sm" onClick=${editFixed}>Apps ${R.money(fixed)}/mo</button><button class="btn sm" onClick=${() => setModal({ type: StockForm, props: {} })}>Log a stock order</button><button class="link small" onClick=${() => setShowNums(!showNums)}>${showNums ? 'Hide' : `Show all (${periods.length})`}</button></div>
      <div class="tiny muted">Profit = online sales minus product, shipping, fees, ads, other costs and apps. Family pay isn't subtracted.</div>
      ${showNums && (periods.length ? html`<div class="tscroll"><table class="t"><thead><tr><th>Dates</th><th>Revenue</th><th>Ad spend</th><th>Blended</th><th>Orders</th><th>Profit</th><th></th></tr></thead><tbody>
        ${periods.slice().reverse().map((x) => { const pr = periodProfit(x, st); return html`<tr><td class="mono">${R.shortDate(x.from)} to ${R.shortDate(x.to)}</td><td>${R.money0(x.rev)}<br/><span class="tiny muted">${x.revType === 'net' ? 'Shopify net' : 'Triple Whale'}</span></td><td>${R.money0(x.spend)}</td><td>${x.spend ? R.xroas(x.rev / x.spend) : '—'}</td><td>${x.orders || '—'}</td><td>${R.money0(pr.value)}<br/><span class="tiny muted">${pr.how === 'exact' ? 'exact' : pr.how === 'full' ? (x.costFinal ? 'final' : 'cost not final yet') : pr.how === 'mixed' ? 'some costs estimated' : pr.how === 'tw' ? 'Triple Whale' : 'estimate'}</span></td><td><button class="link small" onClick=${() => setModal({ type: PeriodForm, props: { id: x.id } })}>Edit</button></td></tr>`; })}</tbody></table></div>` : html`<div class="empty">No numbers yet.</div>`)}
      ${stock.length > 0 && html`<div class="tiny muted">Stock orders: ${stock.slice(0, 4).map((x) => `${R.shortDate(x.day)} ${R.money0(x.amount)}${x.note ? ' (' + x.note + ')' : ''}`).join(' · ')}</div>`}
    </section>
    <${CostTrend} periods=${periods} reload=${reload} say=${say} products=${data.products} />
    <section class="panel"><div class="row"><h2 style="margin:0">Plan and what-ifs</h2><span class="spacer"></span><button class="link small" onClick=${() => setWhatif(!whatif)}>${whatif ? 'Hide' : 'Show'}</button></div>
      ${!whatif ? html`<div class="small muted">Calculator, profit per pack and what moves the needle.</div>` : html`<div class="grid2">
        <div class="stack">
          <div class="rulerow"><label for="c-s">Ad spend per day</label><input id="c-s" inputmode="decimal" value=${calc.spend} ...${calcIn('spend')} /><span class="tiny muted">$</span></div>
          <div class="rulerow"><label for="c-r">Blended ROAS</label><input id="c-r" inputmode="decimal" value=${calc.roas} ...${calcIn('roas')} /><span class="tiny muted">x</span></div>
          <div class="rulerow"><label for="c-m">Margin before ads</label><input id="c-m" inputmode="decimal" value=${calc.margin} ...${calcIn('margin')} /><span class="tiny muted">%</span></div>
          <div class="tiny muted" style="margin-top:-4px">${mgMarks.length ? html`Your real margin, all products together: ${mgMarks.map(([l, m], j) => html`${j ? ' · ' : ''}<button class="link tiny" title="Use this" onClick=${() => setCalc((c) => ({ ...(c || calcBase), margin: m.v.toFixed(1) }))}>${l} <b>${m.v.toFixed(1)}%</b></button>`)}. Tap one to use it.` : `No real profit entered yet, so this starts at your Rules guess (${R.num(st.margin) || 35}%).`}</div>
          <div class=${'status ' + (monthProfit >= GOAL.profit ? 'good' : monthProfit > 0 ? 'live' : 'bad')}><b>${R.money0(monthProfit)} profit a month</b> (after ${R.money0(fixed)} fixed costs)</div>
          <div class="small">${perDollar <= 0 ? `At ${cr.toFixed(2)}x and ${Math.round(cmg * 100)}% margin every ad dollar loses money. Break-even here is ${(1 / cmg).toFixed(2)}x.` : `To reach ${R.money0(GOAL.profit)} a month: about ${R.money0(needSpend)}/day at this ROAS${needRoas != null && needRoas <= 15 ? `, or ${needRoas.toFixed(2)}x at this spend` : ''}.${monthProfit >= GOAL.profit ? ' You’re already there at these numbers.' : ''}`}</div>
          ${calcEdit && html`<button class="link small" style="align-self:flex-start" onClick=${() => setCalc(null)}>Reset to my numbers</button>`}
        </div>
        <div class="stack">
          ${(() => { const ao = aov || R.num(st.aov) || 47.54; const packs = products.map((p) => ({ p, e: R.econOf(p) })).filter((x) => x.e.set).map((x) => ({ ...x, one: R.beOrder(x.e, 1) })); const missing = products.filter((p) => !R.econOf(p).set).map((p) => p.name);
            const row = (label, price, before) => { const ad = cr > 0 ? price / cr : null, left = ad == null ? null : before - ad; return html`<tr><td>${label}</td><td>${R.money(price)}</td><td>${R.money(ad)}</td><td class=${left == null ? '' : left >= 0 ? 'good' : 'bad'}><b>${left == null ? '—' : (left < 0 ? '−' : '') + R.money(Math.abs(left))}</b></td></tr>`; };
            return html`<div class="tscroll"><table class="t"><thead><tr><th>Profit per order</th><th>Price</th><th>Ad cost at ${cr ? cr.toFixed(2) + 'x' : '—'}</th><th>Profit</th></tr></thead><tbody>${packs.map((x) => row(`One ${x.p.name} pack`, x.e.price, x.one.contrib))}${row('Your average order', ao, ao * cmg)}</tbody></table></div>${missing.length ? html`<div class="tiny muted">Add costs in Rules to see ${missing.join(', ')}.</div>` : ''}`; })()}
          <div class="list">
            <div class="li"><span class="grow small">ROAS +0.5x</span><b class="mono">${R.money0(cs * 30.4 * cmg * 0.5)}/month</b></div>
            <div class="li"><span class="grow small">Margin +5 points</span><b class="mono">${R.money0(cs * 30.4 * 0.05 * cr)}/month</b></div>
            <div class="li"><span class="grow small">Average order +$5</span><b class="mono">${R.money0(cs * 30.4 * dM * cr)}/month</b></div>
          </div>
        </div></div>`}
    </section>`;
  if (LOOK === 'stocks') return html`<${StocksGoal} data=${data} products=${products} cm=${cm} dm=${dm} months=${months} periods=${periods} st=${st} stage=${stage} msDone=${msDone} auto=${auto} ready=${ready} msReq=${msReq} setModal=${setModal} curYm=${curYm} dimNow=${dimNow} elapsed=${elapsed} classicBody=${classicBody} crew=${crew} be=${be} reload=${reload} say=${say} toggleCheck=${toggleCheck} autoInfo=${autoInfo} />`;
  return classicBody;
}
// Add numbers for any dates: this week, last week, a month or custom.
// Monthly report card: one finished month at a glance, with the month before for comparison.
function monthReport(data, dm, ym) {
  const a = ym + '-01', b = monthEnd(ym), pym = monthKey(R.addDays(a, -1));
  const s0 = sumRange(dm, a, b), p0 = sumRange(dm, pym + '-01', monthEnd(pym));
  const rows = data.meta_days.filter((r) => r.day >= a && r.day <= b);
  const byAd = new Map();
  for (const r of rows) { const a0 = adForName(data, r.ad_name), k = a0 ? 'id:' + a0.id : normName(r.ad_name); const g = byAd.get(k) || { name: a0 ? a0.base_name : r.ad_name, rows: [] }; g.rows.push(r); byAd.set(k, g); }
  const ads = [...byAd.values()].map((g) => { const t = sumRows(g.rows); const ad = adForName(data, g.name); return { name: ad ? displayName(ad) : g.name, ad, spend: t.spend, roas: t.spend ? t.revenue / t.spend : 0, buys: t.purchases, angle: ad && ad.angle }; }).filter((x) => x.spend >= 50).sort((x, y) => y.roas - x.roas);
  const meta = sumRows(rows);
  const tests = data.tests.filter((t) => t.stage === 1 && t.start_date >= a && t.start_date <= b);
  const passed = tests.filter((t) => ['pass', 'strong_pass'].includes(t.result)).length, failed = tests.filter((t) => t.result === 'fail').length;
  const dIn = (d) => { const x = String(d.day || d.created_at || '').slice(0, 10); return x >= a && x <= b; };
  // What changed, summarized: big shifts the app can see in your numbers first, then short labels for what you logged.
  const changes = [];
  const pa = pym + '-01', pb = monthEnd(pym);
  const spendBy = (from, to) => { const m = {}; let tot = 0; for (const p of data.products) { const v = sumRows(data.ads.filter((x) => x.product_id === p.id).flatMap((x) => rowsForAd(x, data.meta_days).filter((r) => r.day >= from && r.day <= to))).spend; m[p.id] = v; tot += v; } return { m, tot }; };
  const now = spendBy(a, b), was = spendBy(pa, pb);
  if (now.tot && was.tot) { const sh = data.products.map((p) => ({ p, s1: now.m[p.id] / now.tot * 100, s0: was.m[p.id] / was.tot * 100 })).filter((x) => Math.abs(x.s1 - x.s0) >= 10); const ups = sh.filter((x) => x.s1 > x.s0); for (const x of ups.length ? ups : sh) changes.push(`${x.p.name} ${x.s1 > x.s0 ? 'push' : 'pulled back'}: ${Math.round(x.s0)}% → ${Math.round(x.s1)}% of ad spend`); }
  const testsPrev = data.tests.filter((t) => t.stage === 1 && t.start_date >= pa && t.start_date <= pb && !isDupTest(t)).length;
  const ruleCh = data.learnings.filter((l) => l.kind === 'rule_change' && dIn(l)).flatMap((l) => String(l.text || '').replace(/^Rules changed:\s*/, '').split(/;\s*/))
    .filter((x) => x && !/undefined|economics|extraAngles|extraConcepts|mainBudget/i.test(x)).map((x) => x.replace(/^(\w+):/, (m, k) => ruleLabel(k) + ':'));
  if (tests.length || ruleCh.length) changes.push(`Testing: ${tests.length} test${tests.length === 1 ? '' : 's'} launched${pa ? ` (${testsPrev} the month before)` : ''}${ruleCh.length ? ' · ' + ruleCh.slice(0, 2).join(' · ') : ''}`);
  const ins = data.decisions.filter((d) => dIn(d) && d.kind === 'move' && /Main/.test(d.choice || '') && !/Turned off/.test(d.choice || '')).map((d) => data.ads.find((x) => x.id === d.ad_id)).filter(Boolean);
  const outs = data.decisions.filter((d) => dIn(d) && d.kind === 'kill' && /Main/.test(d.choice || '')).map((d) => data.ads.find((x) => x.id === d.ad_id)).filter(Boolean);
  if (ins.length || outs.length) changes.push(`Main: ${[ins.length ? `in ${ins.map(hookOf).join(', ')}` : '', outs.length ? `out ${outs.map(hookOf).join(', ')}` : ''].filter(Boolean).join(' · ')}`);
  const budg = data.decisions.filter((d) => dIn(d) && d.kind === 'budget').map((d) => String(d.choice || '').replace(/^Main budget /, ''));
  if (budg.length) changes.push(`Main budget: ${budg.join(', ')}`);
  const evs = data.events.filter(dIn), order = (k) => (/Meta changed/.test(k) ? 2 : /Other/.test(k) ? 1 : 0), byKind = new Map();
  for (const e of evs) { const g = byKind.get(e.kind) || []; g.push(e); byKind.set(e.kind, g); }
  for (const [k, list] of [...byKind.entries()].sort((x, y) => order(x[0]) - order(y[0]))) changes.push(`${k}${list.length > 1 ? ` ×${list.length}` : ''} (${[...new Set(list.map((e) => R.shortDate(e.day)))].join(', ')})`);
  // Angles with real spend this month
  const ang = {}; for (const x of ads) if (x.angle) { const g = ang[x.angle] || (ang[x.angle] = { spend: 0, rev: 0 }); g.spend += x.spend; g.rev += x.roas * x.spend; }
  const angles = Object.entries(ang).filter(([, g]) => g.spend >= 100).map(([k, g]) => ({ k, roas: g.rev / g.spend, spend: g.spend })).sort((x, y) => y.roas - x.roas);
  const be0 = R.econOf(data.products.find((p) => p.kind === 'crew') || data.products[0]).opBE || 2.85;
  // What to do next: up to 4 concrete moves, most important first.
  const acts = [];
  const blended = s0.days && s0.spend ? s0.rev / s0.spend : meta.spend ? meta.revenue / meta.spend : null;
  const worst = ads.length > 1 ? ads[ads.length - 1] : null, best = ads[0];
  if (worst && worst.roas < be0) {
    const st = worst.ad && worst.ad.stage;
    if (!worst.ad) acts.push(`Check "${worst.name}": ${R.xroas(worst.roas)} on ${R.money0(worst.spend)}. If it's still on, turn it off.`);
    else if (st === 'main') acts.push(`Swap out ${worst.name} (${R.xroas(worst.roas)} on ${R.money0(worst.spend)}) for your best Bench ad.`);
    else if (st === 'testing') acts.push(`${worst.name} is losing (${R.xroas(worst.roas)}). Stop it early if it's under your fail line.`);
  }
  if (blended != null && blended < be0) acts.push(`Ads didn't pay overall (${R.xroas(blended)} vs ${R.xroas(be0)} break-even). Don't raise budgets until a week is back above break-even.`);
  if (best && best.roas >= be0) acts.push(`Make 2 new versions of ${best.name} (${R.xroas(best.roas)}): same hook, new picture or video. Test them.`);
  if (angles.length && angles[0].roas >= be0 && angles.length >= 2 && angles[0].roas >= angles[angles.length - 1].roas * 1.3) acts.push(`Lead next month's tests with "${angles[0].k}" (${R.xroas(angles[0].roas)}). "${angles[angles.length - 1].k}" was weakest (${R.xroas(angles[angles.length - 1].roas)}).`);
  else if (angles.length >= 2 && angles[0].roas < be0) acts.push(`No angle beat break-even this month (best: "${angles[0].k}" at ${R.xroas(angles[0].roas)}). Try a new angle, not more of the same.`);
  if (!tests.length) acts.push('No tests launched. Launch at least 2 next month so the Bench stays full.');
  else if (tests.length >= 3 && !passed) acts.push(`${tests.length} tests, none passed. Change the angle or concept before testing more.`);
  if (s0.days && p0.days && s0.profit < p0.profit && s0.spend > p0.spend * 1.15) acts.push(`You spent ${Math.round((s0.spend / p0.spend - 1) * 100)}% more on ads than the month before but made less. Scale slower: one 20% raise, then wait 3 days.`);
  const lesson = null;
  return { ym, s0, p0, meta, ads, best: ads[0], worst: ads.length > 1 ? ads[ads.length - 1] : null, tests: tests.length, passed, failed, changes, lesson, acts: acts.slice(0, 4) };
}
// Growth scorecard for one month. Everything comes from your Ads Manager files and the tests you've logged; anything the
// files can't support is left out rather than guessed.
function monthScorecard(data, ym) {
  const a = ym + '-01', b = monthEnd(ym), pb = R.addDays(a, -1), pa = monthKey(pb) + '-01';
  const rows = data.meta_days.filter((r) => r.day >= a && r.day <= b), prow = data.meta_days.filter((r) => r.day >= pa && r.day <= pb);
  const days = new Set(rows.map((r) => r.day)).size, pdays = new Set(prow.map((r) => r.day)).size;
  if (!days) return null;
  const isTest = (c) => /test/i.test(c || '');
  const perDay = (rs, n) => { const m = new Map(); for (const r of rs) { const k = r.campaign || '—'; m.set(k, (m.get(k) || 0) + (+r.spend || 0)); } for (const [k, v] of m) m.set(k, v / n); return m; };
  const cur = perDay(rows, days), prev = pdays >= 20 ? perDay(prow, pdays) : null;
  const total = rows.reduce((t, r) => t + (+r.spend || 0), 0), testSp = rows.filter((r) => isTest(r.campaign)).reduce((t, r) => t + (+r.spend || 0), 0);
  let growth = null;
  if (prev) { let vert = 0, fresh = 0, test = 0, stopped = 0;
    for (const [k, v] of cur) { const pv = prev.get(k) || 0; if (isTest(k)) test += v - pv; else if (pv > 0) vert += v - pv; else fresh += v; }
    for (const [k, pv] of prev) if (!cur.has(k)) { if (isTest(k)) test -= pv; else stopped -= pv; }
    growth = { vert, fresh, test, stopped, change: total / days - [...prev.values()].reduce((t, v) => t + v, 0) }; }
  // Stage 1 and Stage 2 results that finished this month. "Not enough delivery" is kept apart from fails.
  const t1 = data.tests.filter((t) => t.stage === 1 && t.status === 'complete' && t.start_date && !isDupTest(t) && testEnd(t, data) >= a && testEnd(t, data) <= b);
  const s1 = { n: t1.length, pass: t1.filter((t) => ['pass', 'strong_pass'].includes(t.result)).length, mid: t1.filter((t) => t.result === 'mid').length, fail: t1.filter((t) => t.result === 'fail').length, thin: t1.filter((t) => ['insufficient', 'unfair'].includes(t.result)).length };
  const t2 = data.tests.filter((t) => t.stage === 2 && t.status === 'complete' && t.start_date && testEnd(t, data) >= a && testEnd(t, data) <= b);
  const s2 = { n: t2.length, held: t2.filter((t) => ['held', 'winner'].includes(t.result)).length };
  // Durability: ads that went into Main in the 90 days before the month ended. Did their first 14 and 30 days in Main make money?
  const dur = { 14: [0, 0], 30: [0, 0] };
  for (const ad of data.ads) {
    const p = data.products.find((x) => x.id === ad.product_id), be = p && R.econOf(p).opBE; if (!be) continue;
    const starts = [...new Set([...mainStints(ad).map((m) => m.from), ...data.tests.filter((t) => t.ad_id === ad.id && t.stage === 2 && t.start_date).map((t) => t.start_date)])].filter((d) => d && d <= b && d >= R.addDays(b, -89));
    const all = rowsForAd(ad, data.meta_days);
    for (const f of starts) for (const n of [14, 30]) { const e = R.addDays(f, n - 1); if (e > b) continue; const q = sumRows(all.filter((r) => r.day >= f && r.day <= e && !/test/i.test(r.campaign || ''))); if (!q.spend) continue; dur[n][1]++; if (q.roas >= be) dur[n][0]++; }
  }
  return { days, spendDay: total / days, testShare: total ? testSp / total : null, growth, s1, s2, dur, winter: winterShare(data, a, b) };
}
function ReportCard({ data, dm, months, before }) {
  const t = R.today(), cur = monthKey(t);
  const opts = [...before.filter((m) => !m.block).map((m) => m.ym), ...months.map((m) => m.ym)].filter((ym) => ym < cur && (sumRange(dm, ym + '-01', monthEnd(ym)).days || data.meta_days.some((r) => r.day.startsWith(ym))));
  const [sel, setSel] = useState(null);
  const [open, setOpen] = useState(() => { try { return localStorage.getItem('adlab-report') !== '0'; } catch (e) { return true; } });
  if (!opts.length) return null;
  const ym = sel && opts.includes(sel) ? sel : opts[opts.length - 1];
  const r = monthReport(data, dm, ym), g0 = months.find((m) => m.ym === ym);
  const g = g0 || { lo: STAGES_GOAL[0].profit[0], hi: STAGES_GOAL[0].profit[1], pre: true };
  const name = (k) => `${MON_LONG[+k.slice(5) - 1]} ${k.slice(0, 4)}`;
  const flip = () => { setOpen(!open); try { localStorage.setItem('adlab-report', open ? '0' : '1'); } catch (e) {} };
  const pm = MON_LONG[+monthKey(R.addDays(ym + '-01', -1)).slice(5) - 1].slice(0, 3);
  const D = (now, prev, fmt, goodUp = true) => { if (!prev) return ''; const pct = Math.round(Math.abs(now / prev - 1) * 100); return html` <span class=${(now >= prev) === goodUp ? 'good' : 'bad'}>${now >= prev ? 'up' : 'down'} ${pct}% vs ${pm} (${fmt(prev)})</span>`; };
  const grade = !g0 || g0.actual == null ? null : g0.status;
  return html`<section class="panel"><div class="row" style="gap:8px;flex-wrap:wrap"><h2 style="margin:0">Report card</h2><select value=${ym} onChange=${(e) => setSel(e.target.value)}>${opts.slice().reverse().map((k) => html`<option value=${k}>${name(k)}</option>`)}</select><span class="tiny muted" title="Family pay isn't subtracted">${PROFIT_DEF.toLowerCase()}</span><span class="spacer"></span><button class="link small" onClick=${flip}>${open ? 'Hide details' : 'Show details'}</button></div>
    <div class="mp-tiles">
      <div class="mp-tile"><small class="row" style="gap:6px">Profit${g && r.s0.days ? html`<span class=${'gbadge t-' + gradeTone(monthGrade(r.s0.profit, g.lo, g.hi))} style="position:static;height:20px">${monthGrade(r.s0.profit, g.lo, g.hi)}</span>` : ''}</small><b class=${grade === 'hit' || grade === 'crushed' ? 'good' : grade === 'missed' ? 'bad' : ''}>${r.s0.days ? R.money0(r.s0.profit) : '—'}</b><span>${!g.pre ? `Goal ${R.money0(g.lo)}–${R.money0(g.hi)}${grade ? ' · ' + ({ hit: 'Hit', crushed: 'Crushed it', close: 'Close', missed: 'Missed' }[grade] || '') : ''}` : `Before the plan · graded vs the Rebuild goal (${R.money0(g.lo)}–${R.money0(g.hi)})`}${r.s0.days && r.p0.days ? html` · ${D(r.s0.profit, r.p0.profit, R.money0)}` : ''}</span>${r.s0.days && r.s0.days < R.daysBetween(ym + '-01', monthEnd(ym)) + 1 ? html`<span>Numbers for ${r.s0.days} days only</span>` : ''}${(() => { const m = (o) => (o && o.days && o.rev ? { net: o.profit / o.rev * 100, pre: (o.before + o.spend) / o.rev * 100 } : null), a = m(r.s0), b = m(r.p0);
          if (!a) return ''; const dp = (x, y) => (y == null ? '' : html` <span class=${x >= y ? 'good' : 'bad'}>${x >= y ? '↑' : '↓'} ${Math.abs(x - y).toFixed(1)} pts</span>`);
          return html`<span><b style="font-size:inherit;color:var(--ink)">${a.net.toFixed(1)}%</b> profit margin${dp(a.net, b && b.net)} · <b style="font-size:inherit;color:var(--ink)">${a.pre.toFixed(1)}%</b> before ads${dp(a.pre, b && b.pre)}</span>`; })()}</div>
      <div class="mp-tile"><small>Sales · ads</small><b>${r.s0.days ? R.money0(r.s0.rev) : '—'}</b><span>${r.s0.days ? html`Ads ${R.money0(r.s0.spend)} · ${r.s0.spend ? R.xroas(r.s0.rev / r.s0.spend) : '—'} blended ·${D(r.s0.spend ? r.s0.rev / r.s0.spend : 0, r.p0.spend ? r.p0.rev / r.p0.spend : 0, (v) => R.xroas(v))}` : r.meta.spend ? `Meta: ${R.money0(r.meta.spend)} spent, ${R.xroas(r.meta.revenue / r.meta.spend)}` : 'No numbers'}</span><span>${r.s0.orders ? `${Math.round(r.s0.orders)} orders · ${(r.s0.orders / r.s0.days).toFixed(1)}/day${r.p0.orders && r.p0.days ? ` (${(r.p0.orders / r.p0.days).toFixed(1)} the month before)` : ''} · ${R.money(r.s0.rev / r.s0.orders)} average` : ''}</span></div>
      <div class="mp-tile"><small>Best ad</small>${r.best ? html`<b class="good">${R.xroas(r.best.roas)}</b><span>${r.best.name.slice(0, 40)}</span><span>${R.money0(r.best.spend)} spent · ${r.best.buys} buy${r.best.buys === 1 ? '' : 's'}</span>` : html`<span>Not enough spend</span>`}</div>
      <div class="mp-tile"><small>Worst ad</small>${r.worst ? html`<b class="bad">${R.xroas(r.worst.roas)}</b><span>${r.worst.name.slice(0, 40)}</span><span>${R.money0(r.worst.spend)} spent · ${r.worst.buys} buy${r.worst.buys === 1 ? '' : 's'}</span>` : html`<span>Only one ad with $50+ spend</span>`}</div>
    </div>
    ${open && (() => { const sc = monthScorecard(data, ym); if (!sc) return ''; const pc = (v) => Math.round(v * 100) + '%', sg = (v) => (v >= 0 ? '+' : '−') + R.money0(Math.abs(v));
      const rows2 = [
        ['Ad spend per day', `${R.money0(sc.spendDay)}/day over ${sc.days} days in your files`],
        sc.growth && ['Where the change came from', `${sg(sc.growth.change)}/day vs the month before: ${sg(sc.growth.vert)} existing campaigns (budget changes) · ${sg(sc.growth.fresh)} new campaigns · ${sg(sc.growth.test)} testing${sc.growth.stopped ? ` · ${sg(sc.growth.stopped)} campaigns stopped` : ''}`],
        sc.testShare != null && ['Testing share', `${pc(sc.testShare)} of ad spend (guideline about 20%)`],
        (sc.s1.n || sc.s2.n) && ['Graduation', `${sc.s1.n ? `Stage 1: ${sc.s1.pass} of ${sc.s1.n - sc.s1.thin} passed${sc.s1.mid ? ` · ${sc.s1.mid} mid` : ''}${sc.s1.thin ? ` · ${sc.s1.thin} didn't get enough delivery to judge` : ''}` : 'Stage 1: none finished'}${sc.s2.n ? ` · Stage 2: ${sc.s2.held} of ${sc.s2.n} held in Main` : ''}`],
        (sc.dur[14][1] || sc.dur[30][1]) && ['Durability in Main', `${sc.dur[14][1] ? `first 14 days: ${sc.dur[14][0]} of ${sc.dur[14][1]} made money` : ''}${sc.dur[14][1] && sc.dur[30][1] ? ' · ' : ''}${sc.dur[30][1] ? `first 30 days: ${sc.dur[30][0]} of ${sc.dur[30][1]}` : ''} (ads that went into Main in the last 90 days)`],
        sc.winter && ['Winter products', `Long Sleeve + Thermal: ${pc(sc.winter.spend)} of ad spend${sc.winter.rev != null ? ` · ${pc(sc.winter.rev)} of Meta-reported sales` : ''}`],
        r.s0.days && r.s0.rev && ['Margin before ads', `${((r.s0.before + r.s0.spend) / r.s0.rev * 100).toFixed(1)}% · after ads ${(r.s0.profit / r.s0.rev * 100).toFixed(1)}%`],
        r.s0.days && r.s0.orders && ['Average order', R.money(r.s0.rev / r.s0.orders)],
      ].filter(Boolean);
      return html`<div class="scorecard"><div class="tiny muted" style="letter-spacing:.08em;font-weight:800">GROWTH SCORECARD</div>${rows2.map(([k, v]) => html`<div class="scr"><span>${k}</span><b>${v}</b></div>`)}<div class="tiny muted">From your Ads Manager files, logged tests and Goals numbers. For understanding, not automatic changes. Campaigns with "test" in the name count as testing.</div></div>`; })()}
    ${!open ? '' : html`<div class="small"><b>Tests:</b> ${r.tests ? `${r.tests} launched · ${r.passed} passed · ${r.failed} failed` : 'none launched'}</div>
    <div class="small"><b>What changed</b>${r.changes.length ? html`<ul style="margin:2px 0 0;padding-left:18px">${r.changes.slice(0, 6).map((c) => html`<li>${c}</li>`)}</ul>` : ' · nothing logged'}<div class="tiny muted">Full notes are in Learnings → History.</div></div>
    ${r.acts.length > 0 && html`<div class="status live small"><b>What to do next</b><ol style="margin:4px 0 0;padding-left:18px">${r.acts.map((x) => html`<li style="margin:2px 0">${x}</li>`)}</ol></div>`}`}
  </section>`;
}
// Month by month: your sales, orders and real costs per order, one row per month (entries in the same month added together).
// Up/down compares each month's daily rate with the month before, so a month in progress compares fairly.
// One row per month from the numbers you entered (a multi-month entry stays one row). Used by Goals and Market data.
// Sales from a Goals entry: Shopify net sales + shipping charges + return fees (Shopify's sales before tax). Triple Whale: its revenue.
function entrySales(x) { return x.revType === 'net' ? (x.rev || 0) + (x.shipIn || 0) + (x.retFees || 0) : x.rev || 0; }
function costRows(periods, st) {
  const groups = new Map(), dmAll = dayMap(periods, st);
  // Entries inside a longer one (daily numbers under a whole-month entry) are left out, so nothing is counted twice.
  const inLonger = (x) => periods.some((y) => y !== x && y.days > x.days && y.from <= x.from && y.to >= x.to);
  for (const x of periods.filter((p) => p.revType === 'net' && p.orders > 0 && p.exact == null && !inLonger(p))) {
    const same = monthKey(x.from) === monthKey(x.to), key = same ? monthKey(x.from) : `${x.from}..${x.to}`;
    const g = groups.get(key) || { key, month: same, from: x.from, to: x.to, days: 0, rev: 0, net: 0, orders: 0, shipLab: 0, shipOrd: 0, fees: 0, feeSales: 0, feeOrd: 0 };
    g.from = x.from < g.from ? x.from : g.from; g.to = x.to > g.to ? x.to : g.to; g.days += x.days; g.rev += entrySales(x); g.net += x.rev; g.orders += x.orders;
    if (x.labels != null) { g.shipLab += x.labels; g.shipOrd += x.orders; }
    if (x.fees != null) { g.fees += x.fees; g.feeSales += x.rev + (x.shipIn || 0) + (x.retFees || 0); g.feeOrd += x.orders; }
    groups.set(key, g);
  }
  const rows = [...groups.values()].sort((a, b) => a.from.localeCompare(b.from)).map((g) => {
    const dim = g.month ? R.daysBetween(g.key + '-01', monthEnd(g.key)) + 1 : g.days;
    const label = g.month ? `${MON_LONG[+g.key.slice(5) - 1].slice(0, 3)} ${g.key.slice(0, 4)}${g.days < dim ? ` (${g.days} days)` : ''}` : `${MON_LONG[+g.from.slice(5, 7) - 1].slice(0, 3)}–${MON_LONG[+g.to.slice(5, 7) - 1].slice(0, 3)} ${g.to.slice(0, 4)}`;
    // Profit: from every entry you made for those days (exact profits included), same as Goals.
    const pr = sumRange(dmAll, g.from, g.to), profit = pr.days ? pr.profit : null;
    return { ...g, label, profit, mer: pr.days && pr.spend > 0 ? pr.rev / pr.spend : null, spend: pr.days ? pr.spend : null, spendDay: pr.days ? pr.spend / pr.days : null, profDay: profit != null ? profit / pr.days : null, perDay: g.rev / g.days, ordDay: g.orders / g.days, aov: g.net / g.orders, ship: g.shipOrd ? g.shipLab / g.shipOrd : null, fee: g.feeSales ? (g.fees - g.feeOrd * (R.num(st.feeFixed) || 0.3)) / g.feeSales * 100 : null };
  });
  return rows;
}
function CostTrend({ periods, reload, say, products }) {
  const st = R.storeEcon();
  const merBE = (() => { try { const c = (products || []).find((p) => p.kind === 'crew') || (products || [])[0]; return c ? R.storeBE(R.econOf(c)).roas : null; } catch (e) { return null; } })();
  const [open, setOpen] = useState(() => { try { return localStorage.getItem('adlab-costs') !== '0'; } catch (e) { return true; } });
  const flip = () => { setOpen(!open); try { localStorage.setItem('adlab-costs', open ? '0' : '1'); } catch (e) {} };
  const rows = costRows(periods, st);
  if (!rows.length) return null;
  const avg = (k, wk) => { const r = rows.filter((z) => z[k] != null).slice(-3); if (!r.length) return null; const w = r.reduce((t, z) => t + z[wk], 0); return { v: r.reduce((t, z) => t + z[k] * z[wk], 0) / w, n: r.length }; };
  const sug = [];
  const a = avg('ship', 'shipOrd'), f = avg('fee', 'feeOrd');
  if (a && Math.abs(a.v - (R.num(st.ship) || 7.6)) / (R.num(st.ship) || 7.6) > 0.03) sug.push({ k: 'ship', v: Math.round(a.v * 100) / 100, text: `Shipping labels averaged ${R.money(a.v)} per order over your last ${a.n === 1 ? 'month' : a.n + ' months'}. Rules says ${R.money(R.num(st.ship) || 7.6)}.` });
  if (f && f.v > 0 && Math.abs(f.v - (R.num(st.feePct) || 2.9)) > 0.15) sug.push({ k: 'feePct', v: Math.round(f.v * 100) / 100, text: `Payment fees came to ${f.v.toFixed(2)}% + 30¢ over your last ${f.n === 1 ? 'month' : f.n + ' months'}. Rules says ${(R.num(st.feePct) || 2.9).toFixed(2)}%.` });
  const apply = async (x) => { const next = { ...st, [x.k]: x.v }; await be.saveStore(next); R.setStoreEcon(next); await reload(); say('Rules updated'); };
  const prevOf = (i, k) => { for (let j = i - 1; j >= 0; j--) if (rows[j][k] != null) return rows[j][k]; return null; };
  // goodUp: true when up is good (sales), false when up is bad (costs)
  const chg = (now, prev, goodUp, pts = false) => { if (now == null || prev == null || !prev) return ''; const d = (now - prev) / Math.abs(prev); if (Math.abs(d) < 0.01) return html` <span class="tiny muted">same</span>`; const tone = goodUp == null ? 'muted' : (d > 0) === goodUp ? 'good' : 'bad'; return html` <span class=${'tiny ' + tone}>${d > 0 ? '↑' : '↓'} ${pts ? Math.abs(now - prev).toFixed(2) + ' pts' : Math.round(Math.abs(d) * 100) + '%'}</span>`; };
  const last = rows[rows.length - 1], prev = rows.length > 1 ? rows[rows.length - 2] : null;
  return html`<section class="panel"><div class="row"><h2 style="margin:0">Month by month</h2><span class="spacer"></span><button class="link small" onClick=${flip}>${open ? 'Hide' : 'Show'}</button></div>
    ${prev && html`<div class="small">${last.label}: sales ${last.perDay >= prev.perDay ? html`<b class="good">up ${Math.round((last.perDay / prev.perDay - 1) * 100)}%</b>` : html`<b class="bad">down ${Math.round((1 - last.perDay / prev.perDay) * 100)}%</b>`} vs ${prev.label.replace(/ \(.*\)$/, '')} (${R.money0(last.perDay)}/day vs ${R.money0(prev.perDay)}/day), orders ${last.ordDay >= prev.ordDay ? 'up' : 'down'} ${Math.round(Math.abs(last.ordDay / prev.ordDay - 1) * 100)}%, average order ${R.money(last.aov)}${last.profDay != null ? html`, profit <b class=${last.profit >= 0 ? 'good' : 'bad'}>${signMoney(last.profit)}</b> (${signMoney(last.profDay)}/day${prev.profDay != null ? ` vs ${signMoney(prev.profDay)}/day` : ''})` : ''}.</div>`}
    ${!open ? '' : html`
      ${sug.map((x) => html`<div class="status live small row" style="gap:8px;flex-wrap:wrap"><span class="grow">${x.text}</span><button class="btn sm" onClick=${() => apply(x)}>Update Rules to ${x.k === 'feePct' ? x.v + '%' : R.money(x.v)}</button></div>`)}
      <div class="tiny muted">↑ ↓ = change vs the month before · <span style="cursor:help;text-decoration:underline dotted" title="Same = moved less than 1% from the month before (up or down). That's normal noise, so it gets no arrow." onClick=${() => say('Same = moved less than 1% from the month before (up or down). That is normal noise, so it gets no arrow.')}>same*</span></div>
      <div class="tscroll"><table class="t"><thead><tr><th>Month</th><th>Sales</th><th>Profit</th><th>MER</th><th>Ad spend</th><th>Orders</th><th>Avg order</th><th>Shipping / order</th><th>Fees</th></tr></thead><tbody>
        ${rows.slice().reverse().map((r) => { const i = rows.indexOf(r); return html`<tr><td class="mono">${r.label}</td>
          <td class="mono">${R.money0(r.rev)}${chg(r.perDay, i ? rows[i - 1].perDay : null, true)}</td>
          <td class="mono">${r.profit == null ? html`<span class="muted">—</span>` : html`<span class=${r.profit >= 0 ? 'good' : 'bad'}>${signMoney(r.profit)}</span>`}${chg(r.profDay, i ? rows[i - 1].profDay : null, true)}</td>
          <td class="mono">${r.mer == null ? html`<span class="muted">—</span>` : html`<span class=${merBE ? (r.mer >= merBE ? 'good' : 'bad') : ''}>${r.mer.toFixed(2)}x</span>`}${chg(r.mer, i ? rows[i - 1].mer : null, true)}</td>
          <td class="mono">${r.spend == null ? html`<span class="muted">—</span>` : R.money0(r.spend)}${chg(r.spendDay, i ? rows[i - 1].spendDay : null, null)}</td>
          <td class="mono">${r.orders}${chg(r.ordDay, i ? rows[i - 1].ordDay : null, true)}</td>
          <td class="mono">${R.money(r.aov)}${chg(r.aov, i ? rows[i - 1].aov : null, true)}</td>
          <td class="mono">${r.ship == null ? html`<span class="muted">—</span>` : R.money(r.ship)}${chg(r.ship, prevOf(i, 'ship'), false)}</td>
          <td class="mono">${r.fee == null ? html`<span class="muted">—</span>` : r.fee.toFixed(2) + '%'}${chg(r.fee, prevOf(i, 'fee'), false, true)}</td></tr>`; })}
        <tr><td class="muted">Rules use</td><td></td><td></td><td class="mono muted">${merBE ? 'BE ' + merBE.toFixed(2) + 'x' : ''}</td><td></td><td></td><td></td><td class="mono muted">${R.money(R.num(st.ship) || 7.6)}</td><td class="mono muted">${(R.num(st.feePct) || 2.9).toFixed(2)}%</td></tr>
      </tbody></table></div>
      <div class="tiny muted">Shopify net sales. Profit is after ads and every cost, from the numbers you entered (same as Goals). ↑/↓ compares with the row below it, per day, so a month in progress compares fairly. Green = good direction, grey = neither (ad spend). Fees change is in percentage points. MER = all sales ÷ all Meta ad spend that month; green when it's above the store break-even. Fees: the % part after 30¢ an order.</div>`}
  </section>`;
}
function PeriodForm(ctx) {
  const { data, id, from: f0, to: t0, close, reload, say, setModal } = ctx;
  goalCE = R.econOf(data.products.find((p) => p.kind === 'crew') || data.products[0]);
  const ex = id ? goalPeriods(data).find((x) => x.id === id) : null;
  const t = R.today(), y = R.addDays(t, -1), td = R.parseDay(t), mon = R.addDays(t, -((td.getDay() + 6) % 7));
  const lm = R.addDays(t.slice(0, 8) + '01', -1);
  const presets = [['yesterday', 'Yesterday', y, y], ['thisweek', 'This week', mon <= y ? mon : R.addDays(mon, -7), y], ['lastweek', 'Last week', R.addDays(mon, -7), R.addDays(mon, -1)], ['thismonth', 'This month', t.slice(0, 8) + '01' <= y ? t.slice(0, 8) + '01' : lm.slice(0, 8) + '01', y], ['lastmonth', 'Last month', lm.slice(0, 8) + '01', lm], ['custom', 'Custom dates', null, null]];
  const [f, setF] = useState(() => ex ? { from: ex.from, to: ex.to, rev: String(ex.rev || ''), revType: ex.revType, spend: String(ex.spend || ''), orders: ex.orders ? String(ex.orders) : '', profit: ex.profit != null ? String(ex.profit) : '', refunds: ex.refunds ? String(ex.refunds) : '', other: ex.other ? String(ex.other) : '', exact: ex.exact != null ? String(ex.exact) : '', preset: 'custom', costFinal: !!ex.costFinal, ...Object.fromEntries(['shipIn', 'retFees', 'cogs', 'packs', 'labels', 'packaging', 'fees', 'fixedCost'].map((k) => [k, ex[k] != null ? String(ex[k]) : ''])) }
    : { from: f0 || y, to: t0 || y, rev: '', revType: 'net', spend: '', orders: '', profit: '', refunds: '', other: '', exact: '', shipIn: '', retFees: '', cogs: '', packs: '', labels: '', packaging: '', fees: '', fixedCost: '', costFinal: false, preset: f0 ? 'custom' : 'yesterday' });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const pick = (k) => { const pr = presets.find((x) => x[0] === k); setF({ ...f, preset: k, ...(pr[2] ? { from: pr[2], to: pr[3] } : {}) }); };
  const days = f.from && f.to && f.to >= f.from ? R.daysBetween(f.from, f.to) + 1 : 0;
  const metaSpend = sumRows((data.meta_days || []).filter((r) => r.day >= f.from && r.day <= f.to)).spend;
  // Ad spend left blank = what your Meta files say for these dates (like apps fill in by themselves).
  const autoSpend = String(f.spend || '').trim() === '' && metaSpend > 0, spendVal = autoSpend ? Math.round(metaSpend * 100) / 100 : R.num(f.spend) || 0;
  // Packaging fills in by itself like apps: orders × your packaging cost per order (Rules), unless you type a number.
  const packPer = R.num(R.storeEcon().pack) || 0.6, packAuto = R.num(f.orders) ? Math.round(R.num(f.orders) * packPer * 100) / 100 : null;
  const optPack = () => (String(f.packaging || '').trim() === '' ? packAuto : R.num(f.packaging));
  const overlap = goalPeriods(data).filter((x) => x.id !== id && x.from <= f.to && x.to >= f.from);
  // Only an entry for exactly the same dates gets replaced. Shorter entries inside (your daily numbers) are kept: day views use them,
  // totals use the longer entry.
  const inside = overlap.filter((x) => x.from === f.from && x.to === f.to), partial = overlap.filter((x) => !inside.includes(x) && !(x.from >= f.from && x.to <= f.to));
  const save = async () => {
    if (!days) { say('Pick the dates.'); return; }
    if (!R.num(f.rev) && R.num(f.exact) == null) { say('Add revenue (or the exact profit).'); return; }
    const opt = (k) => (f[k] === '' ? null : R.num(f[k]));
    const text = JSON.stringify({ from: f.from, rev: R.num(f.rev) || 0, revType: f.revType, spend: spendVal, orders: R.num(f.orders) || 0, profit: opt('profit'), refunds: R.num(f.refunds) || 0, other: R.num(f.other) || 0, exact: opt('exact'),
      shipIn: opt('shipIn'), retFees: opt('retFees'), cogs: opt('cogs'), packs: opt('packs'), labels: opt('labels'), packaging: optPack(), fees: opt('fees'), fixedCost: opt('fixedCost') ?? Math.round(appsFor(days || 1) * 100) / 100, costFinal: !!f.costFinal }); // apps locked in at save, so changing the list later doesn't rewrite past months
    for (const x of inside) await be_.remove('learnings', x.id); // the new dates cover these completely
    if (ex) await be_.remove('learnings', ex.id); // re-saved as new, so it counts as the latest
    await be_.insert('learnings', { kind: 'period', day: f.to, text, source: f.revType === 'net' ? 'Shopify' : 'Triple Whale' });
    await reload(); close(); say('Numbers saved');
  };
  const del = async () => { if (!ex || !confirm('Delete these numbers?')) return; await be_.remove('learnings', ex.id); await reload(); close(); say('Deleted'); };
  return html`<${Modal} title=${ex ? 'Edit numbers' : 'Add numbers'} sub=${days ? `${R.shortDate(f.from)} to ${R.shortDate(f.to)} · ${days} day${days === 1 ? '' : 's'}` : 'Pick the dates'} onClose=${close}>
    ${!ex && html`<div class="seg wide" role="group" aria-label="Dates" style="flex-wrap:wrap">${presets.map(([k, l]) => html`<button class=${f.preset === k ? 'on' : ''} onClick=${() => pick(k)}>${l}</button>`)}</div>`}
    <div class="form">
      <${Field} label="From"><input type="date" value=${f.from} onInput=${(e) => setF({ ...f, from: e.target.value, preset: 'custom' })} /><//>
      <${Field} label="To"><input type="date" value=${f.to} onInput=${(e) => setF({ ...f, to: e.target.value, preset: 'custom' })} /><//>
      ${inside.length > 0 && html`<div class="status warn small full">Saving replaces what you added for ${inside.map((x) => `${R.shortDate(x.from)} to ${R.shortDate(x.to)}`).join(', ')}, since these dates cover ${inside.length === 1 ? 'it' : 'them'}.</div>`}
      ${partial.length > 0 && html`<div class="status live small full">Partly overlaps ${partial.map((x) => `${R.shortDate(x.from)} to ${R.shortDate(x.to)}`).join(', ')}. On the days they share, totals use the longer entry and day views use the shorter one.</div>`}
      ${overlap.some((x) => x.from >= f.from && x.to <= f.to && !(x.from === f.from && x.to === f.to)) && html`<div class="status live small full">Your shorter entries inside these dates (like daily numbers) are kept: day views and day records keep using them, and totals use this one.</div>`}
      <${Field} full label="Where are the numbers from?"><select value=${f.revType} onChange=${set('revType')}><option value="net">Shopify (exact: Analytics → Reports → Finance summary)</option><option value="tw">Triple Whale (quick, ignores returns)</option></select><//>
      ${f.revType === 'net' ? html`
        <div class="fsec full">Sales · Shopify → Analytics → Reports → Finance summary</div>
        <${Field} label="Net sales"><input inputmode="decimal" value=${f.rev} onInput=${set('rev')} placeholder="$ (returns and discounts already out)" /><//>
        <${Field} label="Shipping charges"><input inputmode="decimal" value=${f.shipIn} onInput=${set('shipIn')} placeholder="$ customers paid" /><//>
        <${Field} label="Return fees"><input inputmode="decimal" value=${f.retFees} onInput=${set('retFees')} placeholder="$" /><//>
        <${Field} label="Orders"><input inputmode="decimal" value=${f.orders} onInput=${set('orders')} placeholder="used for estimates" /><//>
        <div class="fsec full">Costs · leave any blank and the app estimates it</div>
        <${Field} label="Product cost"><input inputmode="decimal" value=${f.cogs} onInput=${set('cogs')} placeholder=${'$ or fill packs sold →'} /><//>
        <${Field} label="…or 6-packs sold"><input inputmode="decimal" value=${f.packs} onInput=${set('packs')} placeholder=${goalCE && goalCE.set ? `× $${goalCE.packCost} each` : 'packs'} /><//>
        <label class="chk full"><input type="checkbox" checked=${f.costFinal} onChange=${(e) => setF({ ...f, costFinal: e.target.checked })} /> Product cost is the final Sada bill for these dates (leave unticked while it's still Shopify's estimate)</label>
        <${Field} label="Shipping labels"><input inputmode="decimal" value=${f.labels} onInput=${set('labels')} placeholder="$ Shipping labels report" /><//>
        <${Field} label="Packaging"><input inputmode="decimal" value=${f.packaging} onInput=${set('packaging')} placeholder=${packAuto != null ? `auto ${R.money(packAuto)} (${R.money(packPer)}/order)` : `auto ${R.money(packPer)}/order`} /><//>
        <${Field} label="Payment fees"><input inputmode="decimal" value=${f.fees} onInput=${set('fees')} placeholder="$ Shopify Payments fees" /><//>
        <${Field} label="Ad spend (all ads)"><input inputmode="decimal" value=${f.spend} onInput=${set('spend')} placeholder=${metaSpend ? `auto ${R.money0(metaSpend)} (Meta files)` : '$'} /><//>
        <${Field} label="Apps and subscriptions"><input inputmode="decimal" value=${f.fixedCost} onInput=${set('fixedCost')} placeholder=${`auto ${R.money(appsFor(days || 1))}`} /><//>
        <${Field} label="Other costs"><input inputmode="decimal" value=${f.other} onInput=${set('other')} placeholder="$ chargebacks, extra shipping…" /><//>
        <div class="tiny muted full">Apps, packaging and ad spend fill in by themselves: packaging ${R.money(packPer)} per order${packAuto != null ? ` (${R.money(packAuto)} here)` : ''}, apps ${R.money(appsFor(days || 1))} for these ${days || 1} days (your ${R.money(R.num(R.storeEcon().fixedMonthly) || 0)}/month list, <button class="link small" onClick=${() => setModal({ type: AppsForm, props: {} })}>change it</button>)${metaSpend ? `, ad spend ${R.money(metaSpend)} from your Meta files for ${f.from === f.to ? R.parseDay(f.from).toLocaleDateString('en-US', { weekday: 'short' }) + ' ' + mdLabel(f.from) : mdLabel(f.from) + '–' + mdLabel(f.to)}` : ''}. Only type a number if it was different.</div>
        <div class="fsec full">Optional</div>
        <${Field} full label="Exact profit, if you already know it (overrides everything above)"><input inputmode="decimal" value=${f.exact} onInput=${set('exact')} placeholder="$" /><//>
        ${(() => { // live profit for these dates
          const opt = (k) => (f[k] === '' ? null : R.num(f[k]));
          const x = { from: f.from, to: f.to, days: days || 1, rev: R.num(f.rev) || 0, revType: 'net', spend: spendVal, orders: R.num(f.orders) || 0, other: R.num(f.other) || 0, exact: opt('exact'), shipIn: opt('shipIn'), retFees: opt('retFees'), cogs: opt('cogs'), packs: opt('packs'), labels: opt('labels'), packaging: optPack(), fees: opt('fees'), fixedCost: opt('fixedCost') };
          const pr = periodProfit(x, R.storeEcon());
          if (!x.rev && x.exact == null) return null;
          return html`<div class="full stack" style="gap:4px"><div class="tscroll"><table class="t"><tbody>
            ${pr.lines ? html`<tr><td>Sales (net + shipping charged + return fees)</td><td class="mono">${R.money(pr.sales)}</td></tr>
              ${pr.lines.map(([l, v]) => html`<tr><td>${l}${pr.est.includes(l.toLowerCase()) ? html` <span class="tiny muted">estimate</span>` : l === 'Ad spend' && autoSpend ? html` <span class="tiny muted">from your Meta files</span>` : ''}</td><td class="mono">−${R.money(v)}</td></tr>`)}` : ''}
            <tr><td><b>Profit for these dates</b></td><td class=${'mono ' + (pr.value >= 0 ? 'good' : 'bad')}><b>${(pr.value < 0 ? '−' : '') + R.money(Math.abs(pr.value))}</b></td></tr>
          </tbody></table></div>${pr.est.length ? html`<div class="tiny muted">Estimated: ${pr.est.join(', ')}. Fill those in for an exact number.</div>` : ''}</div>`; })()}`
      : html`
        <${Field} label="Revenue"><input inputmode="decimal" value=${f.rev} onInput=${set('rev')} placeholder="$" /><//>
        <${Field} label="Ad spend (all ads)"><input inputmode="decimal" value=${f.spend} onInput=${set('spend')} placeholder=${metaSpend ? `auto ${R.money0(metaSpend)} (Meta files)` : '$'} /><//>
        <${Field} label="Orders"><input inputmode="decimal" value=${f.orders} onInput=${set('orders')} /><//>
        <${Field} label="Returns, refunds and cancels"><input inputmode="decimal" value=${f.refunds} onInput=${set('refunds')} placeholder="$ from Shopify" /><//>
        <${Field} label="Other costs"><input inputmode="decimal" value=${f.other} onInput=${set('other')} placeholder="$" /><//>
        <${Field} label="Triple Whale net profit (optional)"><input inputmode="decimal" value=${f.profit} onInput=${set('profit')} placeholder="blank = app estimates" /><//>
        <${Field} full label="Exact profit, if you know it (optional)"><input inputmode="decimal" value=${f.exact} onInput=${set('exact')} placeholder="overrides everything" /><//>
        <div class="tiny muted full">Triple Whale doesn't take out returns, refunds or cancels; add them in the box above. For exact numbers, switch to Shopify.</div>`}
    </div>
    <div class="row"><button class="btn primary" onClick=${save}>Save</button><button class="btn ghost" onClick=${close}>Cancel</button><span class="spacer"></span>${ex && html`<button class="link small" style="color:var(--fail)" onClick=${del}>Delete</button>`}</div>
  <//>`;
}
// Past months in one go: one row per month, 4 numbers each (or read from a Shopify report). Costs are estimated.
function shopifyMonths(rows) {
  const hi = rows.findIndex((r) => r.some((c) => /net sales/i.test(String(c))));
  if (hi < 0) return null;
  const head = rows[hi].map((c) => String(c).trim().toLowerCase());
  const col = (re) => head.findIndex((h) => re.test(h));
  const cD = col(/^(month|day|date|week|order date|month of)/), cN = col(/^net sales/), cS = col(/^shipping( charges)?$/), cO = col(/^orders$/);
  const cR = col(/^return fees/), cC = col(/^(cost of goods sold|cost of goods|product cost|cost)$/), cL = col(/shipping labels?/), cF = col(/(payment|transaction|processing) fees/);
  if (cD < 0 || cN < 0) return null;
  const num = (v) => { if (typeof v === 'number') return v; const s = String(v).replace(/[$,\s]/g, ''); const neg = /^\(.*\)$/.test(s); const n = parseFloat(s.replace(/[()]/g, '')); return isNaN(n) ? 0 : neg ? -n : n; };
  const ymOf = (v) => {
    if (v instanceof Date) return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}`;
    const s = String(v).trim(); let m = s.match(/^(\d{4})-(\d{1,2})/); if (m) return `${m[1]}-${m[2].padStart(2, '0')}`;
    m = s.match(/^(\d{1,2})\/\d{1,2}\/(\d{4})/); if (m) return `${m[2]}-${m[1].padStart(2, '0')}`;
    m = s.match(/([A-Za-z]{3})[a-z]*\.?\s+(?:\d{1,2},?\s+)?(\d{4})/); if (m) { const i = ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'].indexOf(m[1].toLowerCase()); if (i >= 0) return `${m[2]}-${String(i + 1).padStart(2, '0')}`; }
    return null;
  };
  const out = {};
  for (const r of rows.slice(hi + 1)) { const ym = ymOf(r[cD]); if (!ym) continue; const o = out[ym] || (out[ym] = { rev: 0, shipIn: 0, orders: 0 }); o.rev += num(r[cN]); if (cS >= 0) o.shipIn += num(r[cS]); if (cO >= 0) o.orders += num(r[cO]);
    for (const [c, k] of [[cR, 'retFees'], [cC, 'cogs'], [cL, 'labels'], [cF, 'fees']]) if (c >= 0) o[k] = (o[k] || 0) + Math.abs(num(r[c])); }
  return out;
}
const COST_KEYS = [['cogs', 'Product cost'], ['labels', 'Shipping labels'], ['fees', 'Payment fees']];
function PastMonthsForm(ctx) {
  const { data, close, reload, say } = ctx;
  goalCE = R.econOf(data.products.find((p) => p.kind === 'crew') || data.products[0]);
  const periods = goalPeriods(data);
  const metaFirst = (data.meta_days || []).reduce((a, r) => (r.day < a ? r.day : a), '9999');
  const start0 = periods.length && periods[0].from < '2026-10-01' ? periods[0].from.slice(0, 7) : metaFirst < '2026-10' ? metaFirst.slice(0, 7) : '2026-01';
  const [first, setFirst] = useState(start0);
  const yms = []; for (let ym = first; ym <= '2026-09'; ym = monthKey(R.addDays(monthEnd(ym), 1))) yms.push(ym);
  const metaMonth = (ym) => sumRows((data.meta_days || []).filter((r) => r.day >= ym + '-01' && r.day <= monthEnd(ym))).spend;
  const exFor = (ym) => periods.find((x) => x.from === ym + '-01' && x.to === monthEnd(ym));
  const [rows, setRows] = useState(() => { const o = {}; for (let ym = '2025-01'; ym <= '2026-09'; ym = monthKey(R.addDays(monthEnd(ym), 1))) { const e = exFor(ym), ms = metaMonth(ym); o[ym] = { rev: e ? String(e.rev) : '', shipIn: e && e.shipIn != null ? String(e.shipIn) : '', orders: e && e.orders ? String(e.orders) : '', spend: e ? String(e.spend) : ms ? String(Math.round(ms * 100) / 100) : '', ...Object.fromEntries([...COST_KEYS, ['retFees']].map(([k]) => [k, e && e[k] != null ? String(e[k]) : ''])) }; } return o; });
  const [busy, setBusy] = useState(false);
  const [costs, setCosts] = useState(true);
  const set = (ym, k) => (e) => setRows({ ...rows, [ym]: { ...rows[ym], [k]: e.target.value } });
  const upload = async (e) => {
    const file = e.target.files[0]; e.target.value = ''; if (!file) return;
    try {
      const got = shopifyMonths(await readTable(file));
      if (!got || !Object.keys(got).length) { say("Couldn't find months and Net sales in that file."); return; }
      const next = { ...rows }; let n = 0;
      for (const [ym, v] of Object.entries(got)) { if (!next[ym]) continue; next[ym] = { ...next[ym], rev: String(Math.round(v.rev * 100) / 100), shipIn: v.shipIn ? String(Math.round(v.shipIn * 100) / 100) : next[ym].shipIn, orders: v.orders ? String(v.orders) : next[ym].orders,
        ...Object.fromEntries([...COST_KEYS, ['retFees']].filter(([k]) => v[k]).map(([k]) => [k, String(Math.round(v[k] * 100) / 100)])) }; n++; }
      const firstGot = Object.keys(got).filter((k) => next[k]).sort()[0]; if (firstGot && firstGot < first) setFirst(firstGot);
      setRows(next); say(`Filled ${n} month${n === 1 ? '' : 's'} from the report`);
    } catch (err) { say(err.message || 'Could not read that file.'); }
  };
  const save = async () => {
    // Months you already entered stay as they are (with all their detail) unless you changed a number here.
    const changed = (ym) => { const e = exFor(ym); if (!e) return true; const r = rows[ym]; return R.num(r.rev) !== e.rev || (R.num(r.spend) || 0) !== e.spend || (R.num(r.orders) || 0) !== e.orders || ['shipIn', 'retFees', ...COST_KEYS.map(([k]) => k)].some((k) => (r[k] === '' ? null : R.num(r[k])) !== e[k]); };
    const todo = yms.filter((ym) => R.num(rows[ym].rev) && changed(ym));
    if (!todo.length) { say(yms.some((ym) => exFor(ym)) ? 'Nothing new to save.' : 'Add net sales for at least one month.'); return; }
    setBusy(true);
    try {
      for (const ym of todo) {
        const r = rows[ym], from = ym + '-01', to = monthEnd(ym), days = R.daysBetween(from, to) + 1, opt = (k) => (r[k] === '' ? null : R.num(r[k]));
        for (const x of periods.filter((x) => x.from === from && x.to === to)) await be_.remove('learnings', x.id); // daily entries inside stay
        const text = JSON.stringify({ from, rev: R.num(r.rev) || 0, revType: 'net', spend: R.num(r.spend) || 0, orders: R.num(r.orders) || 0, other: 0, exact: null, shipIn: opt('shipIn'), retFees: opt('retFees'), cogs: opt('cogs'), labels: opt('labels'), fees: opt('fees'), fixedCost: Math.round(appsFor(days) * 100) / 100, costFinal: true, past: true });
        await be_.insert('learnings', { kind: 'period', day: to, text, source: 'Shopify' });
      }
      await reload(); close(); say(`Saved ${todo.length} month${todo.length === 1 ? '' : 's'}`);
    } finally { setBusy(false); }
  };
  const starts = []; for (let ym = '2025-01'; ym <= '2026-09'; ym = monthKey(R.addDays(monthEnd(ym), 1))) starts.push(ym);
  const mname = (ym) => `${MON_LONG[+ym.slice(5) - 1].slice(0, 3)} ${ym.slice(0, 4)}`;
  return html`<${Modal} wide title="Past months" sub="Your months before the plan, as a baseline. Shown grey on the road chart." onClose=${close}>
    <div class="stack" style="gap:8px">
      <div class="status live small"><b>Fastest:</b> Shopify → Analytics → Reports → <b>Finance summary</b>, your first month to Sep 30, grouped by <b>Month</b>. Export and upload it here. Ad spend fills in from your Meta files.<br/><b>Labels:</b> Settings → Billing → Bills. <b>Payment fees:</b> Finance → Payouts (or leave blank).</div>
      <div class="row" style="gap:8px;flex-wrap:wrap"><label class="btn sm">Upload Shopify report<input type="file" accept=".csv,.xlsx,.xls" style="display:none" onChange=${upload} /></label>
        <span class="spacer"></span><span class="tiny muted">Start from</span><select value=${first} onChange=${(e) => setFirst(e.target.value)}>${starts.map((ym) => html`<option value=${ym}>${mname(ym)}</option>`)}</select></div>
      <div class="tscroll"><table class="t"><thead><tr><th>Month</th><th>Net sales</th><th>Shipping charges</th><th>Return fees</th><th>Orders</th><th>Ad spend</th>${costs && COST_KEYS.map(([, l]) => html`<th>${l}</th>`)}</tr></thead><tbody>
        ${yms.map((ym) => html`<tr key=${ym}><td class="mono">${mname(ym)}${exFor(ym) && html`<div class="tiny muted">saved</div>`}</td>${['rev', 'shipIn', 'retFees', 'orders', 'spend', ...(costs ? COST_KEYS.map(([k]) => k) : [])].map((k) => html`<td><input class="inp" style="width:100%;min-width:74px" inputmode="decimal" value=${rows[ym][k]} onInput=${set(ym, k)} placeholder=${k === 'orders' ? '#' : COST_KEYS.some(([c]) => c === k) ? 'est.' : '$'} /></td>`)}</tr>`)}
      </tbody></table></div>
      <div class="row tiny" style="gap:8px"><label class="chk" style="margin:0"><input type="checkbox" checked=${costs} onChange=${(e) => setCosts(e.target.checked)} /> Show cost columns</label></div>
      <div class="tiny muted">Blank costs are estimated. Product cost and shipping labels matter most. Months without net sales are skipped; months marked saved keep their detail unless you change a number.</div>
    </div>
    <div class="row"><button class="btn primary" disabled=${busy} onClick=${save}>${busy ? 'Saving…' : 'Save months'}</button><button class="btn ghost" onClick=${close}>Cancel</button></div><//>`;
}
// Monthly apps and subscriptions. Pretty stable, so you set them once and change the list when something changes.
const APPS_DEFAULT = [['Shopify plan', 39], ['AOV.ai', 12.79], ['Trustoo', 11.99], ['Blockify', 19.99]];
function appsList(st) { return Array.isArray(st.fixedItems) && st.fixedItems.length ? st.fixedItems : APPS_DEFAULT.map(([name, amt]) => ({ name, amt })); }
function appsFor(days) { return (R.num(R.storeEcon().fixedMonthly) || 0) * 12 / 365 * days; }
function AppsForm(ctx) {
  const { close, reload, say } = ctx;
  const st = R.storeEcon();
  const [rows, setRows] = useState(() => appsList(st).map((r, i) => ({ k: i, name: r.name, amt: String(r.amt) })));
  const total = rows.reduce((t, r) => t + (R.num(r.amt) || 0), 0);
  const upd = (k, key) => (e) => setRows(rows.map((r) => (r.k === k ? { ...r, [key]: e.target.value } : r)));
  const save = async () => {
    const items = rows.filter((r) => r.name.trim() && R.num(r.amt)).map((r) => ({ name: r.name.trim(), amt: R.num(r.amt) }));
    const next = { ...st, fixedItems: items, fixedMonthly: Math.round(items.reduce((t, r) => t + r.amt, 0) * 100) / 100 };
    await be.saveStore(next); R.setStoreEcon(next); await reload(); close(); say('Apps saved');
  };
  return html`<${Modal} title="Apps and subscriptions" sub="Monthly. Counted in your profit automatically, spread over each day." onClose=${close}>
    <div class="stack" style="gap:6px">
      ${rows.map((r) => html`<div class="row" key=${r.k} style="gap:6px"><input style="flex:2" value=${r.name} onInput=${upd(r.k, 'name')} placeholder="App name" /><input style="flex:1" inputmode="decimal" value=${r.amt} onInput=${upd(r.k, 'amt')} placeholder="$/month" /><button class="link small" style="color:var(--fail)" onClick=${() => setRows(rows.filter((x) => x.k !== r.k))}>Remove</button></div>`)}
      <div class="row"><button class="link small" onClick=${() => setRows([...rows, { k: Date.now(), name: '', amt: '' }])}>+ Add an app</button><span class="spacer"></span><b class="mono">${R.money(total)}/month</b></div>
      <div class="tiny muted">Changes count from now on. Numbers you already saved keep the apps cost they had.</div>
    </div>
    <div class="row"><button class="btn primary" onClick=${save}>Save</button><button class="btn ghost" onClick=${close}>Cancel</button></div><//>`;
}
function StockForm(ctx) {
  const { close, reload, say } = ctx;
  const [f, setF] = useState({ day: R.today(), amount: '', note: '' });
  const save = async () => { if (!R.num(f.amount)) { say('Add the amount.'); return; } await be.insert('learnings', { kind: 'stock', day: f.day, text: JSON.stringify({ amount: R.num(f.amount), note: f.note }), source: 'stock' }); await reload(); close(); say('Stock order logged'); };
  return html`<${Modal} title="Log a stock order" sub="So the Goal page can tell cash apart from profit" onClose=${close}>
    <div class="form"><${Field} label="Date paid"><input type="date" value=${f.day} onInput=${(e) => setF({ ...f, day: e.target.value })} /><//><${Field} label="Amount"><input inputmode="decimal" value=${f.amount} onInput=${(e) => setF({ ...f, amount: e.target.value })} placeholder="$" /><//>
      <${Field} full label="Note (optional)"><input value=${f.note} onInput=${(e) => setF({ ...f, note: e.target.value })} placeholder="Crew restock" /><//></div>
    <div class="row"><button class="btn primary" onClick=${save}>Save</button><button class="btn ghost" onClick=${close}>Cancel</button></div><//>`;
}

// ---------- rules ----------
// Internal settings that aren't rules you'd want in a change log.
const RULE_SKIP = ['extraAngles', 'extraConcepts', 'mainBudget', 'mainBudgetSince'];
const ruleLabel = (k) => { for (const [sec, rows] of RULE_ROWS) for (const r of rows) if (r[0] === k) return /^Early stop/.test(sec) ? 'Pause? alert ' + r[1].toLowerCase() : r[1]; return k; };
const RULE_ROWS = [
  ['Budgets', [['stage1Budget', 'Stage 1 budget per ad set', '$/day'], ['boostedBudget', 'Boosted budget', '$/day'], ['boostAt', 'Boost when 30-day blended ROAS is at least', 'x']]],
  ['Test window', [['plannedDays', 'Test window', 'days'], ['checkins', 'Check-in days', 'day']]],
  ['Testing target (your rule, not break-even)', [['minPurchases', 'Minimum purchases', 'buys'], ['passARoas', 'Pass A: ROAS at least', 'x'], ['passACpa', 'Pass A: CPA at most', '$'], ['passBRoas', 'Pass B: ROAS at least', 'x'], ['passBCpa', 'Pass B: CPA at most', '$'], ['failRoas', 'Fail below ROAS', 'x'], ['strongPct', 'Strong pass: CPA at most', '% of line'], ['collapseDays', 'Back-half collapse window', 'days']]],
  ['Early stop (Pause? alerts)', [['earlyDay', 'Full days before the check (the check is the next morning: 3 = day-4 check)', 'days'], ['earlySpend', '0–1 sales: spend at least', '$'], ['earlyMaxPurchases', '0–1 sales: purchases at most', 'buys'], ['underSpend', 'Under the fail line: spend at least', '$']]],
  ['Capacity & timing', [['slots', 'Test slots at once', 'slots'], ['testingCap', 'Testing cap, all products', '$/day'], ['stage2Min', 'Stage 2 minimum', 'days'], ['stage2Max', 'Stage 2 maximum', 'days'], ['raiseStep', 'Budget raise step', '%'], ['budgetWait', 'Wait after a Main budget change', 'days'], ['mainAdWait', 'Wait after adding an ad to Main', 'days'], ['benchTarget', 'Tested backups to keep on the Bench', 'ads']]],
];

function Rules(ctx) {
  const { product, reload, say } = ctx;
  const [rules, setRules] = useState(() => { const r = R.rulesOf(product); const o = {}; Object.keys(r).forEach((k) => { o[k] = String(r[k]); }); o.weekendLock = !!r.weekendLock; return o; });
  const str = (v) => (v == null ? '' : String(v));
  const [pe, setPe] = useState(() => { const e = R.econOf(product); const o = { price: str(e.price), packCost: str(e.packCost), aov: str(e.ownAov), opBE: str(e.opBEOwn), shipCharge: e.shipCharge ? String(e.shipCharge) : '' }; R.SHARED_COSTS.forEach(([k]) => { o[k] = str(e.own[k]); }); return o; });
  const [st, setSt] = useState(() => { const s0 = R.storeEcon(); const o = {}; Object.keys(R.STORE_DEFAULTS).forEach((k) => { o[k] = str(s0[k]); }); return o; });
  const [busy, setBusy] = useState(false);
  const toNum = (o) => { const r = {}; Object.keys(o).forEach((k) => { r[k] = o[k] === '' ? null : R.num(o[k]); }); return r; };
  const storeNow = toNum(st);
  const peRaw = { v: 2, ...toNum(pe) };
  const pv = R.econOf({ ...product, economics: peRaw }, storeNow);
  const crewP = ctx.data.products.find((p) => p.kind === 'crew');
  const crewE = product.kind === 'crew' ? pv : R.econOf(crewP, storeNow);
  const sb = R.storeBE(crewE, storeNow);
  const d2 = R.num(st.bundle2) || 0, d3 = R.num(st.bundle3) || 0;
  const b1 = R.beOrder(pv, 1), b2 = R.beOrder(pv, 2, d2), b3 = R.beOrder(pv, 3, d3), bA = pv.ownAov ? R.beAt(pv, pv.ownAov) : null;
  // Margin before ads: what's left of each sale after product, postage, packaging and card fees.
  const mgP = (b) => (b && b.V ? b.contrib / b.V * 100 : null), mgTxt = (b) => { const v = mgP(b); return v == null ? '—' : v.toFixed(1) + '%'; };
  const allMg = ctx.data.products.filter((p) => !p.archived).map((p) => { const e = p.id === product.id ? pv : R.econOf(p); return { p, e, one: R.beOrder(e, 1), three: R.beOrder(e, 3, d3), cur: p.id === product.id }; });
  const setP = (k) => (e) => setPe({ ...pe, [k]: e.target.value });
  const setS = (k) => (e) => setSt({ ...st, [k]: e.target.value });
  const unit = (u) => html`<span class="tiny muted">${u}</span>`;
  const save = async () => {
    setBusy(true);
    // Start from everything already saved (Main budget, its date, added angles and concepts), then apply the rule fields.
    const old = R.rulesOf(product); const nr = { ...(product.rules || {}) };
    Object.keys(R.DEFAULT_RULES).forEach((k) => { nr[k] = k === 'checkins' ? rules[k] : k === 'weekendLock' ? !!rules.weekendLock : (R.num(rules[k]) ?? R.DEFAULT_RULES[k]); });
    nr.extraAngles = (product.rules || {}).extraAngles || [];
    nr.extraConcepts = (product.rules || {}).extraConcepts || [];
    const ne = peRaw;
    const changes = Object.keys(nr).filter((k) => !RULE_SKIP.includes(k) && String(nr[k] ?? '') !== String(old[k] ?? '') && !(Array.isArray(nr[k]) && !nr[k].length && old[k] == null)).map((k) => `${ruleLabel(k)}: ${old[k] ?? '—'} → ${nr[k]}`);
    const oe = R.econOf(product), os = R.storeEcon();
    const ob1 = R.beOrder(oe, 1);
    if (String(oe.price) !== String(pv.price) || String(oe.packCost) !== String(pv.packCost) || R.SHARED_COSTS.some(([k]) => String(oe.own[k]) !== String(pv.own[k])) || String(oe.ownAov) !== String(pv.ownAov) || String(oe.opBEOwn) !== String(pv.opBEOwn) || String(oe.shipCharge) !== String(pv.shipCharge))
      changes.push(`${product.name} economics: break-even used for ads ${oe.opBE ? R.xroas(oe.opBE) : 'not set'} → ${pv.opBE ? R.xroas(pv.opBE) : 'not set'}`);
    const storeChanged = Object.keys(R.STORE_DEFAULTS).some((k) => String(os[k] ?? '') !== String(storeNow[k] ?? ''));
    if (storeChanged) changes.push(`Store economics: avg order $${storeNow.aov}, break-even ${sb.roas ? R.xroas(sb.roas) : 'not set'}${sb.estimated ? ' (est.)' : ''}`);
    try {
      if (storeChanged) { const merged = { ...R.storeEcon(), ...storeNow }; await be.saveStore(merged); R.setStoreEcon(merged); }
      await be.update('products', product.id, { rules: nr, economics: ne });
      if (changes.length) await be.insert('learnings', { product_id: product.id, kind: 'rule_change', text: 'Rules changed: ' + changes.join('; ') });
      await reload(); say(changes.length ? 'Saved · logged in Learnings' : 'Saved');
    } catch (e) { say('Could not save: ' + e.message); }
    setBusy(false);
  };
  return html`
    <div class="row"><h1 style="font-size:30px">Rules · ${product.name}</h1><span class="spacer"></span><button class="btn primary" disabled=${busy} onClick=${save}>${busy ? 'Saving…' : 'Save changes'}</button></div>
    <p class="muted small" style="margin:-8px 0 0">Every product keeps its own copy. Every number is yours to change.</p>
    <details class="panel"><summary><b>How grades work</b> <span class="small muted">· what A+ to F means and how each ad is graded</span></summary><div style="margin-top:10px"><${GradeGuideBody} /></div></details>
    <section class="panel"><div class="row"><h2 style="margin:0">Margin before ads · all products</h2></div>
      <div class="tscroll"><table class="t"><thead><tr><th>Product</th><th>Pack price</th><th>Cost</th><th>Left per pack</th><th>Margin · 1 pack</th><th>Margin · 3 packs</th><th>Break-even</th></tr></thead><tbody>
        ${allMg.map((x) => html`<tr class=${x.cur ? 'on' : ''}><td>${x.cur ? html`<b>${x.p.name}</b>` : x.p.name}${x.cur && html` <span class="tiny muted">(editing)</span>`}</td>${x.one ? html`<td class="mono">${R.money(x.e.price)}</td><td class="mono">${R.money(x.e.packCost)}</td><td class="mono">${R.money(x.one.contrib)}</td><td class="mono"><b>${mgTxt(x.one)}</b></td><td class="mono">${mgTxt(x.three)}</td><td class="mono">${R.xroas(x.one.roas)}</td>` : html`<td colspan="6" class="muted small">Costs not set</td>`}</tr>`)}
      </tbody></table></div>
      <div class="tiny muted">Margin before ads = what's left of the sale after product cost, postage, packaging and card fees, before any ad spend. Break-even ROAS is 1 ÷ margin. Type a new pack price below to try it: these numbers update as you type and nothing changes until you press Save. Your store-wide margin on Goals is lower because it also takes out returns, apps and other costs.</div>
    </section>
    <div class=${LOOK === 'stocks' ? 'skrules' : 'grid2'}>
      <section class="panel accent"><h2>${product.name} economics</h2>
        ${pv.opBE && html`<div class="tiles"><div class="tile"><div class="k">Break-even used to judge ads</div><div class="v" style="color:var(--accent2)">${R.xroas(pv.opBE)}</div><div class="s">${pv.opBEOwn ? 'Set by you' : product.kind === 'crew' ? 'Estimate: store average order with your bundle discounts' : 'Single-pack estimate until you set it'}</div></div></div>`}
        <div class="rulerow" key="e-opbe"><label for="e-opbe">Break-even ROAS used to judge ads (blank = estimate)</label><input id="e-opbe" inputmode="decimal" value=${pe.opBE} placeholder=${product.kind === 'crew' ? '2.85' : '—'} onInput=${setP('opBE')} />${unit('x')}</div>
        <div key="econ-ref" class="stack" style="gap:8px">${pv.set ? html`<div class="fsec">For reference</div><div class="tiles">
          <div class="tile"><div class="k">Break-even · 1 pack</div><div class="v" style="color:var(--accent2)">${R.xroas(b1 && b1.roas)}</div><div class="s"><b style="color:var(--ink)">${mgTxt(b1)} margin</b> · ${R.money(b1 && b1.cpa)} CPA at ${R.money(pv.price)}${pv.shipCharge ? ` + ${R.money(pv.shipCharge)} shipping paid` : ''}</div></div>
          <div class="tile"><div class="k">Break-even · 2 packs</div><div class="v" style="color:var(--accent2)">${R.xroas(b2 && b2.roas)}</div><div class="s"><b style="color:var(--ink)">${mgTxt(b2)} margin</b> · ${R.money(b2 && b2.cpa)} CPA at ${R.money(b2 && b2.V)} (${d2}% off)</div></div>
          <div class="tile"><div class="k">Break-even · 3 packs</div><div class="v" style="color:var(--accent2)">${R.xroas(b3 && b3.roas)}</div><div class="s"><b style="color:var(--ink)">${mgTxt(b3)} margin</b> · ${R.money(b3 && b3.cpa)} CPA at ${R.money(b3 && b3.V)} (${d3}% off)</div></div>
          ${bA && html`<div class="tile"><div class="k">At its avg order</div><div class="v" style="color:var(--accent2)">${R.xroas(bA.roas)}</div><div class="s"><b style="color:var(--ink)">${mgTxt(bA)} margin</b> · ${R.money(bA.cpa)} CPA at ${R.money(pv.ownAov)} · estimate</div></div>`}
          <div class="tile"><div class="k">Testing pass line</div><div class="v">${R.xroas(R.num(rules.passARoas))}</div><div class="s">Your rule, not break-even</div></div></div>
          <p class="tiny muted" style="margin:0">Every ad is judged against the one break-even above, so the line doesn't move with each order. These two are context only.</p>
          ${b1 && html`<div class="fsec">Profit per pack sold</div>
            <div class="tscroll"><table class="t"><thead><tr><th>At ROAS</th>${[2.5, 3, 3.5, 4, 4.5].map((r) => html`<th>${r.toFixed(1)}x</th>`)}</tr></thead><tbody>
              <tr><td>Ad cost</td>${[2.5, 3, 3.5, 4, 4.5].map((r) => html`<td>${R.money(pv.price / r)}</td>`)}</tr>
              <tr><td><b>Profit</b></td>${[2.5, 3, 3.5, 4, 4.5].map((r) => { const v = b1.contrib - pv.price / r; return html`<td class=${v >= 0 ? 'good' : 'bad'}><b>${(v < 0 ? '−' : '') + R.money(Math.abs(v))}</b></td>`; })}</tr>
            </tbody></table></div>
            <div class="tiny muted">One ${R.money(pv.price)} pack leaves ${R.money(b1.contrib)} after product (${R.money(pv.packCost)}), shipping and packaging (${R.money((b1.ship || 0) + (pv.pack || 0))}${pv.shipCharge ? `, after the ${R.money(pv.shipCharge)} the customer pays` : ''}) and card fees (${R.money(b1.fees)}). The ad cost per sale is the price ÷ ROAS.</div>`}`
        : html`<div class="status warn small">Costs not set. Enter the pack price and product cost to see break-even. Nothing is guessed.</div>`}</div>
        <div class="rulerow" key="e-price"><label for="e-price">Pack price</label><input id="e-price" inputmode="decimal" value=${pe.price} onInput=${setP('price')} />${unit('$')}</div>
        <div class="rulerow" key="e-cost"><label for="e-cost">Product cost per pack</label><input id="e-cost" inputmode="decimal" value=${pe.packCost} onInput=${setP('packCost')} />${unit('$')}</div>
        <div class="rulerow" key="e-shipc"><label for="e-shipc">Shipping the customer pays on 1 pack (blank = free shipping)</label><input id="e-shipc" inputmode="decimal" value=${pe.shipCharge} placeholder="0" onInput=${setP('shipCharge')} />${unit('$')}</div>
        <div class="rulerow" key="e-aov"><label for="e-aov">This product's average order (optional)</label><input id="e-aov" inputmode="decimal" value=${pe.aov} onInput=${setP('aov')} placeholder="—" />${unit('$')}</div>
        <div class="fsec">Shared costs · blank uses the store's</div>
        ${R.SHARED_COSTS.map(([k, l, u]) => html`<div class="rulerow" key=${'e-' + k}><label for=${'e-' + k}>${l}${pe[k] === '' ? html` <span class="tiny muted">(store)</span>` : html` <button class="link tiny" onClick=${() => setPe({ ...pe, [k]: '' })}>use store</button>`}</label><input id=${'e-' + k} inputmode="decimal" value=${pe[k]} placeholder=${st[k] || '0'} onInput=${setP(k)} />${unit(u)}</div>`)}
      </section>
      <section class="panel"><h2>Store economics</h2>
        <p class="small muted" style="margin:0">The whole shop, blended. Shared by every product. Used for MER and profit on Stats.</p>
        <div class="tiles"><div class="tile"><div class="k">Store break-even</div><div class="v">${sb.missing ? '—' : R.xroas(sb.roas)}</div><div class="s">${sb.missing ? 'Needs average order and product cost' : R.money(sb.cpa) + ' CPA at ' + R.money(sb.V)}</div></div></div>
        ${sb.estimated && html`<div class="status warn small"><b>Estimate.</b> Uses Crew's product cost ratio (${sb.pct.toFixed(0)}% of sales) until you enter the store's own average below.</div>`}
        <div class="rulerow"><label for="s-aov">Store average order</label><input id="s-aov" inputmode="decimal" value=${st.aov} onInput=${setS('aov')} />${unit('$')}</div>
        <div class="rulerow"><label for="s-b2">Bundle discount, 2 packs</label><input id="s-b2" inputmode="decimal" value=${st.bundle2} onInput=${setS('bundle2')} />${unit('%')}</div>
        <div class="rulerow"><label for="s-b3">Bundle discount, 3 packs</label><input id="s-b3" inputmode="decimal" value=${st.bundle3} onInput=${setS('bundle3')} />${unit('%')}</div>
        <div class="rulerow"><label for="s-cogs">Product cost, % of sales (all products)</label><input id="s-cogs" inputmode="decimal" value=${st.cogsPct} placeholder="not known yet" onInput=${setS('cogsPct')} />${unit('%')}</div>
        ${R.SHARED_COSTS.map(([k, l, u]) => html`<div class="rulerow"><label for=${'s-' + k}>${l}</label><input id=${'s-' + k} inputmode="decimal" value=${st[k]} onInput=${setS(k)} />${unit(u)}</div>`)}
      </section>
      <section class="panel"><h2>Angles</h2><p class="small muted" style="margin:0">The main message each ad leads with. A short fixed list keeps results comparable.</p>
        <div class="list">${R.ANGLES.map((x) => html`<div class="li"><span class="grow small"><b>${x.name}</b><br/><span class="muted">${x.hint} Examples: ${x.examples.join(' · ')}</span></span></div>`)}
          ${((product.rules || {}).extraAngles || []).map((x) => html`<div class="li"><span class="grow small"><b>${x}</b><br/><span class="muted">Added by you</span></span><button class="link small" style="color:var(--fail)" onClick=${async () => { if (!confirm('Remove the angle "' + x + '"? Ads keep it until you change them.')) return; await be.update('products', product.id, { rules: { ...(product.rules || {}), extraAngles: ((product.rules || {}).extraAngles || []).filter((y) => y !== x) } }); await reload(); say('Angle removed'); }}>Remove</button></div>`)}</div>
        <div class="row"><button class="btn sm" onClick=${() => addAngle(product, reload, say)}>+ Add angle</button></div></section>
      <section class="panel"><h2>Concepts</h2><p class="small muted" style="margin:0">What the picture or video shows. A short fixed list keeps results comparable.</p>
        <div class="list">${R.CONCEPTS.map((x) => html`<div class="li"><span class="grow small"><b>${x.name}</b><br/><span class="muted">${x.hint} Your ads: ${x.examples.join(' · ')}</span></span></div>`)}
          ${((product.rules || {}).extraConcepts || []).map((x) => html`<div class="li"><span class="grow small"><b>${x}</b><br/><span class="muted">Added by you</span></span><button class="link small" style="color:var(--fail)" onClick=${async () => { if (!confirm('Remove the concept "' + x + '"?')) return; await be.update('products', product.id, { rules: { ...(product.rules || {}), extraConcepts: ((product.rules || {}).extraConcepts || []).filter((y) => y !== x) } }); await reload(); say('Concept removed'); }}>Remove</button></div>`)}</div>
        <div class="row"><button class="btn sm" onClick=${() => addConcept(product, reload, say)}>+ Add concept</button></div></section>
      ${RULE_ROWS.map(([title, rows]) => html`<section class="panel"><h2>${title}</h2>${rows.map(([k, l, u]) => html`<div class="rulerow"><label for=${'r-' + k}>${l}</label><input id=${'r-' + k} inputmode=${k === 'checkins' ? 'text' : 'decimal'} value=${rules[k]} onInput=${(e) => setRules({ ...rules, [k]: e.target.value })} /><span class="tiny muted">${u}</span></div>`)}
        ${title === 'Capacity & timing' && html`<label class="chk"><input type="checkbox" checked=${rules.weekendLock} onChange=${(e) => setRules({ ...rules, weekendLock: e.target.checked })} /> Weekend lock warnings (Friday night to Sunday)</label>`}</section>`)}
    </div>`;
}

// ---------- learnings ----------
// One History line. Changes and learnings can be edited or deleted; decisions are edited on the ad page.
// Tick the ads a change touched: live ones first (Main, Testing, Bench), the rest behind "Show all".
function AdPicks({ data, pid, value, onChange }) {
  const [all, setAll] = useState(false);
  const order = { main: 0, testing: 1, bench: 2, next: 3 };
  const list = data.ads.filter((a) => a.product_id === pid && (all || a.stage in order || value.includes(a.id))).sort((a, b) => (order[a.stage] ?? 9) - (order[b.stage] ?? 9));
  const flip = (id) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);
  return html`<div class="full stack" style="gap:4px"><span class="tiny muted">Which ads</span>
    ${list.map((a) => html`<label class="chk" style="margin:0"><input type="checkbox" checked=${value.includes(a.id)} onChange=${() => flip(a.id)} /> ${displayName(a)} <span class="tiny muted">${R.stageLabel(a.stage)}</span></label>`)}
    <button type="button" class="link small" style="align-self:flex-start" onClick=${() => setAll(!all)}>${all ? 'Only live ads' : 'Show all ads'}</button></div>`;
}
const CHANGE_KINDS = ['Website change', 'Meta changed settings', 'Sale or promo', 'Offer or price change', 'Stock problem', 'Tracking problem', 'Email sent', 'Other'];
function HistoryRow({ it, data, reload, say }) {
  const [ed, setEd] = useState(null);
  const canEdit = it.raw && (it.t === 'events' || it.t === 'learnings');
  const start = () => setEd(it.t === 'events' ? { day: String(it.raw.day).slice(0, 10), kind: it.raw.kind, note: evInfo(it.raw).text, part: evInfo(it.raw).part, ads: evInfo(it.raw).ads, pid: it.raw.product_id || '' } : { text: it.raw.text || '' });
  const save = async () => { if (it.t === 'events') await be.update('events', it.id, { day: ed.day, kind: ed.kind, note: evNote(ed.note, ed.pid ? ed.part : 'all', ed.ads), product_id: ed.pid || null }); else await be.update('learnings', it.id, { text: ed.text }); setEd(null); await reload(); say('Saved'); };
  const del = async () => { if (!confirm('Delete this?')) return; await be.remove(it.t, it.id); await reload(); say('Deleted'); };
  if (ed) return html`<div class="li" style="flex-wrap:wrap;gap:8px">${it.t === 'events' ? html`<div class="form" style="width:100%">
      <${Field} label="Date"><input type="date" value=${ed.day} onInput=${(e) => setEd({ ...ed, day: e.target.value })} /><//>
      <${Field} label="Type"><select value=${ed.kind} onChange=${(e) => setEd({ ...ed, kind: e.target.value })}>${[...new Set([...CHANGE_KINDS, ed.kind])].map((k) => html`<option>${k}</option>`)}</select><//>
      <${Field} label="Product"><select value=${ed.pid} onChange=${(e) => setEd({ ...ed, pid: e.target.value })}><option value="">Every product</option>${data.products.filter((p) => !p.archived).map((p) => html`<option value=${p.id}>${p.name}</option>`)}</select><//>
      ${ed.pid && html`<${Field} label="Which part"><select value=${ed.part} onChange=${(e) => setEd({ ...ed, part: e.target.value })}>${Object.entries(PARTS).map(([k, l]) => html`<option value=${k}>${l}</option>`)}</select><//>`}
      ${ed.pid && ed.part === 'ads' && html`<${AdPicks} data=${data} pid=${ed.pid} value=${ed.ads || []} onChange=${(ads) => setEd({ ...ed, ads })} />`}
      <${Field} full label="What happened"><textarea value=${ed.note} onInput=${(e) => setEd({ ...ed, note: e.target.value })}></textarea><//></div>`
    : html`<textarea class="inp" style="width:100%;min-height:70px" value=${ed.text} onInput=${(e) => setEd({ ...ed, text: e.target.value })}></textarea>`}
    <div class="row"><button class="btn sm primary" onClick=${save}>Save</button><button class="btn sm ghost" onClick=${() => setEd(null)}>Cancel</button></div></div>`;
  if (LOOK === 'stocks') { const d = String(it.day || '').slice(0, 10), txt = String(it.text || '').replace(/\s*[\w ]+: undefined → ;?/g, '').replace(/;\s*$/, '');
    return html`<div class="skh"><span class="skhd"><b>${d ? mdLabel(d) : '—'}</b><span class="tiny muted">${d ? R.parseDay(d).toLocaleDateString('en-US', { weekday: 'short' }) : ''}</span></span><span class=${'skhk k-' + it.tone}>${it.tag}</span><span class="skht">${txt}${it.src ? html` <span class="muted">· ${it.src}</span>` : ''}</span>${canEdit && html`<span class="skhx"><button class="link tiny" onClick=${start}>Edit</button><button class="link tiny" style="color:var(--fail)" onClick=${del}>Delete</button></span>`}</div>`; }
  return html`<div class="li"><span class="mono small muted" style="width:52px">${R.shortDate(it.day)}</span><span class=${'chip t-' + it.tone}>${it.tag}</span><span class="grow small">${it.text}${it.src ? html` <span class="muted">· ${it.src}</span>` : ''}</span>${canEdit && html`<button class="link small" onClick=${start}>Edit</button><button class="link small" style="color:var(--fail)" onClick=${del}>Delete</button>`}</div>`;
}
function Learn(ctx) {
  const { data, product, reload, say } = ctx;
  const [text, setText] = useState(''); const [kind, setKind] = useState('learning');
  const [ev, setEv] = useState({ day: R.today(), kind: 'Website change', note: '', all: true, pid: product.id, t1: '', t2: '', part: 'all', ads: [] });
  const hm = (t) => { if (!t) return ''; const [h, m] = t.split(':').map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };
  const timeText = ev.t1 && ev.t2 ? `${hm(ev.t1)} to ${hm(ev.t2)}` : ev.t1 ? `from ${hm(ev.t1)}` : ev.t2 ? `fixed ${hm(ev.t2)}` : '';
  const items = [
    ...data.learnings.filter((l) => !['week', 'stock', 'period'].includes(l.kind) && (!l.product_id || l.product_id === product.id)).map((l) => ({ day: l.day, tag: l.kind === 'rule_change' ? 'Rule change' : l.kind === 'hypothesis' ? 'Hypothesis' : 'Learning', tone: l.kind === 'rule_change' ? 'mid' : l.kind === 'hypothesis' ? 'muted' : 'pass', text: l.text, src: l.source, id: l.id, t: 'learnings', raw: l })),
    ...data.events.filter((e) => !e.product_id || e.product_id === product.id).map((e) => ({ day: e.day, tag: 'Change', tone: 'ins', text: evText(e, data), id: e.id, t: 'events', raw: e })),
    ...data.decisions.filter((d) => d.product_id === product.id).map((d) => { const ad = data.ads.find((a) => a.id === d.ad_id); return { day: d.day || String(d.created_at || '').slice(0, 10), tag: 'Decision', tone: 'live', text: `${d.choice}${ad ? ' · ' + ad.base_name : ''}${d.reason ? ' · ' + d.reason : ''}` }; }),
  ].sort((a, b) => String(b.day).localeCompare(String(a.day)));
  const addL = async () => { if (!text.trim()) return; await be.insert('learnings', { product_id: product.id, kind, text: text.trim() }); setText(''); await reload(); say('Saved'); };
  const addE = async () => { if (!ev.all && ev.part === 'ads' && !ev.ads.length) { say('Pick at least one ad.'); return; }
    await be.insert('events', { product_id: ev.all ? null : (ev.pid || product.id), day: ev.day, kind: ev.kind, note: evNote([timeText, ev.note].filter(Boolean).join(' · '), ev.all ? 'all' : ev.part, ev.ads) }); setEv({ ...ev, note: '', t1: '', t2: '', part: 'all', ads: [] }); await reload(); say('Change logged'); };
  return html`
    <h1 style="font-size:30px">${LOOK === 'stocks' ? 'Journal' : 'Learnings'} · ${product.name}</h1>
    ${LOOK !== 'stocks' && html`<${Scoreboard} data=${data} />`}
    <div class=${LOOK === 'stocks' ? 'skjournal' : 'jwrap'}><div class="jmain">
    <div class="grid2">
      <section class="panel"><h2>Add a learning</h2><div class="form">
        <${Field} full label="One statement you can test"><textarea value=${text} onInput=${(e) => setText(e.target.value)} placeholder="Person wearing it in the first frame beat packaging-first"></textarea><//>
        <${Field} label="Type"><select value=${kind} onChange=${(e) => setKind(e.target.value)}><option value="learning">Learning (proven)</option><option value="hypothesis">Hypothesis (not proven)</option></select><//></div>
        <div class="row"><button class="btn primary" onClick=${addL}>Save</button></div></section>
      <section class="panel"><h2>Log a change</h2><p class="small muted" style="margin:0">Site, offer, stock, tracking or Meta changes. Tests running then get flagged.</p><div class="form">
        <${Field} label="Date"><input type="date" value=${ev.day} onInput=${(e) => setEv({ ...ev, day: e.target.value })} /><//>
        <${Field} label="Type"><select value=${ev.kind} onChange=${(e) => setEv({ ...ev, kind: e.target.value })}>${CHANGE_KINDS.map((k) => html`<option>${k}</option>`)}</select><//>
        <${Field} label="Started (time, optional)"><input type="time" value=${ev.t1} onInput=${(e) => setEv({ ...ev, t1: e.target.value })} /><//>
        <${Field} label="Fixed (time, optional)"><input type="time" value=${ev.t2} onInput=${(e) => setEv({ ...ev, t2: e.target.value })} /><//>
        <${Field} full label="What happened"><input value=${ev.note} onInput=${(e) => setEv({ ...ev, note: e.target.value })} /><//>
        <label class="chk full"><input type="checkbox" checked=${ev.all} onChange=${(e) => setEv({ ...ev, all: e.target.checked, pid: ev.pid || product.id })} /> Affects every product</label>
        ${!ev.all && html`<${Field} label="Which product"><select value=${ev.pid || product.id} onChange=${(e) => setEv({ ...ev, pid: e.target.value, ads: [] })}>${data.products.filter((p) => !p.archived).map((p) => html`<option value=${p.id}>${p.name}</option>`)}</select><//>
        <${Field} label="Which part"><select value=${ev.part} onChange=${(e) => setEv({ ...ev, part: e.target.value })}>${Object.entries(PARTS).map(([k, l]) => html`<option value=${k}>${l}</option>`)}</select><//>
        ${ev.part === 'ads' && html`<${AdPicks} data=${data} pid=${ev.pid || product.id} value=${ev.ads} onChange=${(ads) => setEv({ ...ev, ads })} />`}`}</div>
        <div class="row"><button class="btn" onClick=${addE}>Log change</button></div></section>
    </div>
    ${LOOK === 'stocks' ? html`<${StockHistory} items=${items} data=${data} reload=${reload} say=${say} />` : html`<section class="panel"><h2>History</h2>${items.length ? html`<div class="list">${items.map((it) => html`<${HistoryRow} key=${(it.t || 'd') + (it.id || it.day + it.text)} it=${it} data=${data} reload=${reload} say=${say} />`)}</div>` : html`<div class="empty">Nothing yet</div>`}</section>`}
    </div>${LOOK === 'stocks' && html`<div class="stack skjrail"><${StockScore} data=${data} /></div>`}</div>`;
}

// ---------- more ----------
function ZipAll({ data }) {
  const [st, setSt] = useState(null);
  const go = async () => {
    if (!window.JSZip) { setSt('The zip tool did not load. Refresh and try again.'); return; }
    const zip = new window.JSZip(); const used = new Set();
    const jobs = [];
    for (const ad of data.ads) {
      const prod = (data.products.find((p) => p.id === ad.product_id) || {}).name || 'Other';
      const files = [ad.media_path ? { path: ad.media_path, label: '' } : null, ...(((ad.tags || {}).files) || []).map((x) => ({ path: x.path, label: x.label || 'extra' }))].filter(Boolean);
      files.forEach((x) => jobs.push({ ad, prod, ...x }));
    }
    let n = 0;
    for (const j of jobs) {
      n++; setSt(`Downloading ${n} of ${jobs.length}…`);
      try {
        const url = await be.mediaUrl(j.path); const blob = await (await fetch(url)).blob();
        let name = `${safeName(j.prod)}/${R.stageLabel(j.ad.stage)}/${safeName(j.ad.base_name)}${j.label ? ' - ' + safeName(j.label) : ''}.${j.path.split('.').pop()}`;
        while (used.has(name)) name = name.replace(/(\.[^.]+)$/, ' (2)$1'); used.add(name);
        zip.file(name, blob);
      } catch (e) { /* skip missing files */ }
    }
    setSt('Making the zip…');
    const out = await zip.generateAsync({ type: 'blob' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(out); a.download = `bureen-ad-media-${R.today()}.zip`; document.body.appendChild(a); a.click(); a.remove();
    setSt(`Done: ${jobs.length} files.`);
  };
  return html`<section class="panel"><h2>Download all media</h2><p class="small muted" style="margin:0">Every image and video, in folders by product and stage. A backup like your OneDrive.</p>
    <div class="row"><button class="btn" onClick=${go}>Download zip</button></div>${st && html`<div class="status live small">${st}</div>`}</section>`;
}

// =================== Plan: which product gets the test slots, and when ===================
// Saved with your store settings (no new tables). Suggestions only: nothing launches by itself.
const PLAN_COL = { crew: '#4A8CFF', long: '#A78BFA', thermal: '#E8EEF8', vneck: '#FF8A3D', tank: '#FF5000', sale: '#FFD25A' };
const NEED_DEFAULT = { mainX: 1.1, lowShare: 0.5, benchMin: 'B', min: 2 };
const pk = (data, kind) => data.products.find((p) => p.kind === kind);
function planDefault(data) {
  const id = (k) => (pk(data, k) || {}).id;
  const steps = [];
  if (id('long')) steps.push({ id: 'p1', pid: id('long'), kind: 'test', start: '2026-11-06', days: 7, slots: 3 });
  if (id('thermal')) steps.push({ id: 'p2', pid: id('thermal'), kind: 'test', start: '2026-11-16', days: 7, slots: 3 });
  if (id('crew')) steps.push({ id: 'p2c', pid: id('crew'), kind: 'test', start: '2026-11-16', days: 7, slots: 1 });
  steps.push({ id: 'p3', kind: 'sale', name: 'Black Friday', start: '2026-11-25', end: '2026-12-01' });
  if (id('crew')) steps.push({ id: 'p4', pid: id('crew'), kind: 'test', start: '2026-12-02', days: 7, slots: 3 });
  if (id('vneck') && id('thermal')) steps.push({ id: 'p5', pid: id('vneck'), kind: 'test', when: { type: 'stable', pid: id('thermal') }, days: 7, slots: 3 });
  return { steps, need: { ...NEED_DEFAULT }, snooze: {}, isDefault: true };
}
function planOf(data) { const p = R.storeEcon().plan; return p && p.steps ? { need: { ...NEED_DEFAULT }, snooze: {}, ...p } : planDefault(data); }
async function savePlan(plan, reload) { const { isDefault, ...p } = plan; const next = { ...R.storeEcon(), plan: p }; await be.saveStore(next); R.setStoreEcon(next); await reload(); }
const pName = (data, pid) => (data.products.find((p) => p.id === pid) || {}).name || '—';
const pKind = (data, pid) => (data.products.find((p) => p.id === pid) || {}).kind;
// Stable: its Main ads above break-even in each of the last 2 weeks.
function productStable(data, product) {
  const w = healthWindow(data), be = R.econOf(product).opBE; if (!w || !be) return { stable: false, weeks: [] };
  const main = data.ads.filter((a) => a.product_id === product.id && a.stage === 'main');
  const wk = (a, b) => sumRows(main.flatMap((ad) => rowsForAd(ad, data.meta_days).filter((r) => r.day >= a && r.day <= b)));
  const weeks = [wk(w.pb, w.pe), wk(w.a, w.end)].map((t) => ({ t, ok: t.spend >= 20 && t.roas >= be }));
  return { stable: main.length > 0 && weeks.every((x) => x.ok), weeks, be };
}
// Start and end of a step: fixed dates, or an estimate when it waits for a product to be stable.
function stepDates(step, plan, data) {
  if (step.kind === 'sale' || step.kind === 'task') return { a: step.start, b: step.end || step.start, est: false };
  if (step.start) return { a: step.start, b: R.addDays(step.start, (step.days || 7) - 1), est: false };
  if (step.when && step.when.type === 'stable') {
    const prod = data.products.find((p) => p.id === step.when.pid); const st = prod ? productStable(data, prod) : { stable: false };
    if (st.stable) return { a: R.today(), b: R.addDays(R.today(), (step.days || 7) - 1), est: true, ready: true };
    const prevT = plan.steps.filter((s) => s.pid === step.when.pid && s.kind === 'test' && s.start).map((s) => R.addDays(s.start, (s.days || 7) + 1 + 14)).sort().pop();
    const a = prevT && prevT > R.today() ? prevT : R.addDays(R.today(), 14);
    return { a, b: R.addDays(a, (step.days || 7) - 1), est: true };
  }
  return { a: R.today(), b: R.addDays(R.today(), 6), est: true };
}
// Does this product need new ads? Flag it when enough of the checks are true (yours to change in Edit plan).
function needCheck(data, product, plan) {
  const nr = { ...NEED_DEFAULT, ...((plan || {}).need || {}) }, be = R.econOf(product).opBE;
  const main = data.ads.filter((a) => a.product_id === product.id && a.stage === 'main');
  if (!be || !main.length) return null;
  const w = healthWindow(data); if (!w) return null;
  const t = sumRows(main.flatMap((ad) => rowsForAd(ad, data.meta_days).filter((r) => r.day >= w.a && r.day <= w.end)));
  if (t.spend < 20) return null;
  const short = (a) => displayName(a).replace(/^(IMG|VID|Image|Video)\s*[|–-]\s*/i, '').replace(/^(Long|Crew|Thermal|V-?Neck|Tank)\s*[|–-]\s*/i, '').split(/\s*\|\s*/).slice(0, 2).join(' | ');
  // An ad that went into Main in the last 7 days is the fix in progress: give it a week before saying the product needs new ads.
  const fresh = main.filter((a) => (mainSinceOf(a, data) || '') >= R.addDays(R.today(), -6)), freshFrom = fresh.map((a) => mainSinceOf(a, data)).sort().pop();
  const gr = main.filter((a) => !fresh.includes(a)).map((a) => ({ a, g: (adGrade(a, data, product) || {}).g })).filter((x) => x.g);
  const low = gr.filter((x) => 'CDF'.includes(x.g[0]));
  const bench = data.ads.filter((a) => a.product_id === product.id && a.stage === 'bench').map((a) => ({ a, g: (adGrade(a, data, product) || {}).g })).filter((x) => x.g).sort((x, y) => GRADES.indexOf(y.g) - GRADES.indexOf(x.g));
  const bb = bench[0], benchN = data.ads.filter((a) => a.product_id === product.id && a.stage === 'bench').length;
  const tired = main.filter((a) => (a.tags || {}).fatiguing || ((mainHealth(a, data, product) || {}).creative === 'fatigue'));
  const checks = [
    [t.roas < be * nr.mainX, `Main under ${nr.mainX}× break-even`, `${R.xroas(t.roas)} vs ${R.xroas(be)}, last 7 days`],
    [gr.length > 0 && low.length >= Math.max(1, gr.length * nr.lowShare), `${Math.round(nr.lowShare * 100) === 50 ? 'Half' : Math.round(nr.lowShare * 100) + '%'} or more of Main ads at C or lower`, gr.map((x) => `${short(x.a)} ${x.g}`).join(' · ')],
    [!bb || GRADES.indexOf(bb.g) < GRADES.indexOf(nr.benchMin), !benchN ? 'No backup on the Bench' : `Best backup under ${nr.benchMin}`, bb ? `${short(bb.a)} · ${bb.g}` : benchN ? 'not graded yet' : 'Bench is empty'],
    [tired.length > 0, 'A Main ad is wearing out', tired.length ? tired.map(short).join(', ') : 'none flagged']];
  const hits = checks.filter((c) => c[0]).length;
  const wait = fresh.length ? { names: fresh.map(short), from: freshFrom, until: R.addDays(freshFrom, 7) } : null;
  return { checks, hits, need: hits >= nr.min && !wait, wait, min: nr.min, t, be };
}
// One line per product: what's happening now.
function productStatus(data, product, plan) {
  const live = data.tests.filter((t) => t.product_id === product.id && t.status === 'active' && t.stage === 1);
  const nc = needCheck(data, product, plan);
  const upcoming = plan.steps.filter((s) => s.pid === product.id && s.kind === 'test').map((s) => ({ s, d: stepDates(s, plan, data) })).filter((x) => x.d.b >= R.today()).sort((x, y) => x.d.a.localeCompare(y.d.a));
  const next = upcoming.find((x) => x.d.a > R.today()) || null, now = upcoming.find((x) => x.d.a <= R.today()) || null;
  let flag;
  if (live.length) flag = ['TESTING NOW', 'live'];
  else if (nc && nc.need) flag = ['NEEDS NEW ADS', 'fail'];
  else if (now) flag = ['IN THE PLAN NOW', 'live'];
  else if (next) flag = next.s.when ? ['WAITING', 'muted'] : ['NEXT · ' + mdLabel(next.d.a).toUpperCase(), 'ins'];
  else if (nc) flag = ['OK', 'pass'];
  else flag = ['NOT IN THE PLAN', 'muted'];
  return { live, nc, next, now, flag };
}
// To-dos that come from the plan and the live tests, in date order.
const saleLast = (s) => s.lastLaunch || R.addDays(s.start, -8);
// To-dos that come from the plan and the live tests, in date order. Every one can be ticked off;
// some tick themselves (tests launched, ready checks met, tests decided).
function planTodos(data, plan) {
  const out = [], td = R.today(), dk = plan.doneKeys || {};
  // doneOn: the day it was done (your tick, or when the app saw it). Done items sit in Completed for 14 days.
  const sk = plan.skipKeys || {};
  const push = (x) => { x.done = !!(x.auto || dk[x.key]); x.byApp = !!x.auto && !dk[x.key]; x.doneOn = dk[x.key] || x.autoOn || td; x.skipped = !x.byApp && !!sk[x.key]; out.push(x); };
  const tDone = (t) => String((t.conditions || {}).stoppedOn || t.updated_at || '').slice(0, 10) || [td, R.addDays(t.start_date, (t.planned_days || 7) + 1)].sort()[0];
  data.tests.filter((t) => t.stage === 1 && t.start_date >= R.addDays(td, -45)).forEach((t) => {
    const ad = data.ads.find((a) => a.id === t.ad_id); if (!ad) return;
    // Decided = the test isn't live any more, or you moved the ad out of Testing (Bench, Failed, Main…).
    const decided = t.status !== 'active' || ad.stage !== 'testing';
    const sg = decided ? null : adSignal(ad, data);
    const d = decided ? R.addDays(t.start_date, t.planned_days || 7) : sg && sg.date ? sg.date : sg && sg.k === 'dec' ? td : null;
    if (d) push({ key: 'decide:' + t.id, d, t: `Decide ${displayName(ad).replace(/^(IMG|VID)\s*\|\s*/i, '').split(/\s*\|\s*/).slice(1, 3).join(' | ') || displayName(ad)} (${pName(data, t.product_id)})${decided ? ` → ${R.stageLabel(ad.stage)}` : ''}`, c: 'mid', auto: decided, autoOn: decided ? (t.status !== 'active' ? tDone(t) : td) : null });
  });
  plan.steps.forEach((s) => {
    const dd = stepDates(s, plan, data);
    if (s.kind === 'task') { if (s.start) out.push({ key: 'task:' + s.id, d: s.start, end: s.end, t: s.name || 'To-do', c: 'task', task: s.id, done: !!s.done, skipped: !!s.done && !!s.skipped, doneOn: s.doneOn || td, late: !s.done && (s.end || s.start) < td }); return; }
    if (s.kind === 'sale') {
      const ll = saleLast(s), lt = data.tests.filter((t) => t.stage === 1 && t.start_date >= R.addDays(ll, -3) && t.start_date <= ll).map((t) => t.start_date).sort();
      push({ key: 'last:' + s.id, d: ll, t: `Last day to launch a normal test before ${s.name || 'the sale'}`, c: 'sale', auto: lt.length > 0, autoOn: lt[0] });
      push({ key: 'start:' + s.id, d: dd.a, t: `${s.name || 'Sale'} starts${s.offer ? ' · ' + s.offer : ''} · tests paused`, c: 'sale' });
      push({ key: 'end:' + s.id, d: dd.b, t: `${s.name || 'Sale'} ends (morning) · tests resume`, c: 'pass' });
      return;
    }
    const prod = data.products.find((p) => p.id === s.pid); if (!prod) return;
    if (s.when) { if (dd.a <= td) return; const st2 = productStable(data, data.products.find((p) => p.id === s.when.pid) || prod); out.push({ key: 'when:' + s.id, d: dd.a, t: `${prod.name} starts when ${pName(data, s.when.pid)} is stable${st2.stable ? ' · it is now' : ` · not yet (${st2.weeks.filter((w) => w.ok).length} of 2 weeks)`}`, c: 'muted', est: true, noTick: true }); return; }
    const n = s.slots || 3, ready = data.ads.filter((a) => a.product_id === prod.id && a.stage === 'next').length, cost = !!R.econOf(prod).opBE;
    const lts = data.tests.filter((t) => t.product_id === prod.id && t.stage === 1 && t.start_date >= R.addDays(dd.a, -3) && t.start_date <= R.addDays(dd.a, 6)).map((t) => t.start_date).sort(), launched = lts.length;
    push({ key: 'ready:' + s.id, d: R.addDays(dd.a, -1), t: `${prod.name} ready: ${cost ? 'costs set ✓' : 'set costs in Rules'} · ${Math.min(ready, n)} of ${n} ads made (in Up next)`, c: 'mid', auto: (cost && ready >= n) || launched >= n, autoOn: launched >= n ? lts[0] : td });
    push({ key: 'launch:' + s.id, d: dd.a, t: `Launch ${prod.name} tests (${launched ? `${Math.min(launched, n)} of ${n} launched` : `${n} slot${n === 1 ? '' : 's'}`})`, c: 'pass', auto: launched >= n, autoOn: lts[n - 1] || lts[lts.length - 1] });
  });
  // To do: anything not done (late ones too, for a week). Completed: done in the last 14 days, then it's gone.
  return out.filter((x) => (x.done ? x.doneOn >= R.addDays(td, -14) : x.task || x.d >= R.addDays(td, -7))).map((x) => ({ ...x, late: x.late || (!x.done && !x.noTick && (x.end || x.d) < td) })).sort((a, b) => a.d.localeCompare(b.d));
}
// The suggestion: a product needs new ads but its next test is far away. Offer one slot from the next batch.
function planSuggest(data, product, plan, st) {
  if (!st.nc || !st.nc.need || st.live.length) return null;
  const sn = (plan.snooze || {})[product.id]; if (sn && sn > R.today()) return null;
  const own = st.next && st.next.d.a, far = !own || R.daysBetween(R.today(), own) > 14;
  if (!far) return null;
  const batch = plan.steps.filter((s) => s.kind === 'test' && s.pid !== product.id && s.start && s.start > R.today() && (s.slots || 3) >= 2).sort((a, b) => a.start.localeCompare(b.start))[0];
  return { own, batch };
}
// "Nov 13 → decide 20" (short when it's the same month, so it fits small blocks)
const spanTxt = (a, dec) => `${mdLabel(a)} → decide ${a.slice(0, 7) === dec.slice(0, 7) ? +dec.slice(8) : mdLabel(dec)}`;
function PlanBar({ data, plan, w0, days, onTick, onTickTodo, onEdit }) {
  const td = R.today(), pct = (d) => Math.max(0, Math.min(100, R.daysBetween(w0, d) / days * 100));
  const weeks = Array.from({ length: Math.ceil(days / 7) }, (_, i) => R.addDays(w0, i * 7));
  const lanes = data.products.filter((p) => !p.archived).sort((a, b) => a.sort - b.sort).map((p) => ({ key: p.id, name: p.name, col: PLAN_COL[p.kind] || '#8A939C', p }));
  const sales = plan.steps.filter((s) => s.kind === 'sale');
  if (sales.length) lanes.splice(0, 0, ...sales.map((s) => ({ key: s.id, name: s.name || 'Sale', col: PLAN_COL.sale, sale: s })));
  const tasks = plan.steps.filter((s) => s.kind === 'task' && s.start);
  const laneKey = (ln) => (ln.todo ? 'todo' : ln.sale ? 'sale:' + ln.sale.id : ln.p.id);
  const colOf = (key) => { const l = lanes.find((x) => laneKey(x) === key); return l ? l.col : '#8A939C'; };
  if (tasks.length || sales.length) lanes.push({ key: 'todo', name: 'To-dos', col: '#8A939C', todo: true });
  const taskBlocks = (ln) => !ln.todo ? [] : [
    // Same done state as the to-do list (ticked by you, or by the app when a test launched in the last few days before it); tap to tick.
    ...sales.map((sl) => { const last = saleLast(sl), it = planTodos(data, plan).find((x) => x.key === 'last:' + sl.id); return { a: last, b: last, t: `${it && it.done ? '✓' : '☐'} Last test launch`, sub: mdLabel(last), task: true, done: !!(it && it.done), todo: it, col: PLAN_COL.sale }; }),
    ...tasks.map((t) => ({ a: t.start, b: t.end || t.start, t: `${t.done ? '✓' : '☐'} ${t.name || 'To-do'}`, sub: t.end ? `${mdLabel(t.start)} – ${mdLabel(t.end)}` : mdLabel(t.start), task: true, done: t.done, tid: t.id, col: colOf(t.lane) }))];
  const blocks = (ln) => {
    const out = [];
    if (ln.p) {
      const live = data.tests.filter((t) => t.product_id === ln.p.id && t.status === 'active' && t.stage === 1);
      const covered = plan.steps.some((s) => s.pid === ln.p.id && s.kind === 'test' && s.start && s.start <= td && R.addDays(s.start, (s.days || 7) - 1) >= td);
      if (live.length && !covered) { const a = live.map((t) => t.start_date).sort()[0], b = live.map((t) => R.addDays(t.start_date, (t.planned_days || 7))).sort().pop(); out.push({ a, b, t: `Testing now · ${live.length} live`, sub: spanTxt(a, b), solid: true }); }
      plan.steps.filter((s) => s.pid === ln.p.id).forEach((s) => { const d = stepDates(s, plan, data);
        const live2 = data.tests.filter((t) => t.product_id === ln.p.id && t.status === 'active' && t.stage === 1).length;
        out.push({ a: d.a, b: d.b, t: d.a <= td && d.b >= td && live2 ? `Testing · ${live2} live` : `Testing · ${s.slots || 3} ad${(s.slots || 3) === 1 ? '' : 's'}`, sub: s.when ? `when ${pName(data, s.when.pid)} is stable · est. ${mdLabel(d.a)}` : spanTxt(d.a, R.addDays(d.b, 1)), solid: !d.est }); });
    } else if (ln.sale) { out.push({ a: ln.sale.start, b: ln.sale.end || ln.sale.start, t: ln.sale.name || 'Sale', sub: `${mdLabel(ln.sale.start)} – ${mdLabel(ln.sale.end || ln.sale.start)}${ln.sale.offer ? ' · ' + ln.sale.offer : ''} · tests paused`, solid: true });
    }
    out.push(...taskBlocks(ln));
    return out.filter((x) => x.b >= w0 && x.a <= R.addDays(w0, days));
  };
  return html`<div class="plg">
    <div class="plg-h"><span></span><div class="plg-axis">${weeks.map((d) => html`<span style=${`left:${pct(d)}%`}>${mdLabel(d)}</span>`)}</div></div>
    <div class="plg-h"><span></span><div class="plg-days">${Array.from({ length: days }, (_, i) => R.addDays(w0, i)).map((d) => html`<span class=${d === td ? 'today' : ''} style=${`left:${pct(d)}%;width:${100 / days}%`} title=${longDate(d)}>${+d.slice(8)}</span>`)}</div></div>
    ${lanes.map((ln) => html`<div class="plg-l"><b><i style=${`background:${ln.col}`}></i>${ln.name}</b><div class="plg-k" style=${`height:${(ln.todo ? 14 : 56) + (() => { const ends = []; blocks(ln).filter((x) => x.task).sort((x, y) => x.a.localeCompare(y.a)).forEach((x) => { const e = R.addDays(x.a, Math.max(R.daysBetween(x.a, x.b) + 2, Math.ceil((String(x.t).length + String(x.sub).length + 3) * 7 / 30) + 1)); const r = ends.findIndex((d) => d <= x.a); if (r < 0) ends.push(e); else ends[r] = e; }); return ends.length * (ln.todo ? 38 : 40); })()}px`}>
      ${weeks.map((d) => html`<span class="plg-g" style=${`left:${pct(d)}%`}></span>`)}
      ${(() => { const bs = blocks(ln); const ends = []; bs.filter((x) => x.task).sort((x, y) => x.a.localeCompare(y.a)).forEach((x) => { const e = R.addDays(x.a, Math.max(R.daysBetween(x.a, x.b) + 2, Math.ceil((String(x.t).length + String(x.sub).length + 3) * 7 / 30) + 1)); let r = ends.findIndex((d) => d <= x.a); if (r < 0) { r = ends.length; ends.push(e); } else ends[r] = e; x.row = r; });
        ln.h = 56 + ends.length * 40; return bs.length ? bs.map((x) => x.task ? (() => { const L = pct(x.a), Rr = pct(R.addDays(x.b, 1)), flip = L > 70, top = 8 + x.row * 38, c = x.col || ln.col, click = x.tid ? () => onTick && onTick(x.tid) : x.todo && !x.todo.byApp ? () => onTickTodo && onTickTodo(x.todo) : x.edit ? () => onEdit && onEdit() : null, tip = x.todo && x.todo.byApp ? 'Ticked by the app: you launched a test in the days before it' : x.edit ? 'Change it in Edit plan' : x.tid || x.todo ? 'Tap to tick it off (change the date in Edit plan)' : '';
          return html`<div class=${'plg-tlab' + (x.done ? ' done' : '')} style=${`top:${top}px;${flip ? `right:calc(${100 - Rr}% + 3px);text-align:right` : `left:${L}%`};color:${c}`} title=${tip} onClick=${click}><b>${x.t}</b> <span>${x.sub}</span></div>
            <div class=${'plg-tbar' + (x.done ? ' done' : '')} style=${`top:${top + 19}px;left:${L}%;width:calc(${Rr - L}% - 3px);background:${c}`} title=${tip} onClick=${click}></div>`; })() : html`<div class=${'plg-b' + (x.task ? ' task' + (x.done ? ' done' : '') : x.solid ? '' : ' est')} style=${`${x.task ? `top:${54 + x.row * 40}px;` : ''}left:${pct(x.a)}%;${x.task ? `min-width:calc(${pct(R.addDays(x.b, 1)) - pct(x.a)}% - 3px);width:max-content;max-width:${100 - pct(x.a)}%` : `width:calc(${pct(R.addDays(x.b, 1)) - pct(x.a)}% - 3px)`};${x.solid ? `background:${ln.col};color:${ln.col === '#4A8CFF' ? '#fff' : '#000'}` : `border-color:${ln.col};color:${ln.col}`}${x.task ? ';cursor:pointer' : ''}`} title=${x.edit ? 'Change it in Edit plan' : x.tid ? 'Tap to tick it off' : `${x.t} · ${mdLabel(x.a)} – ${mdLabel(x.b)}`} onClick=${x.tid ? () => onTick && onTick(x.tid) : x.edit ? () => onEdit && onEdit() : null}><b>${x.t}</b><span>${x.sub}</span></div>`) : html`<span class="tiny muted plg-none">not in the plan</span>`; })()}
      <span class="plg-today" style=${`left:${pct(td) + 50 / days}%`}></span></div></div>`)}
  </div>`;
}
function PlanPage(ctx) {
  const { data, reload, say, setModal, setView } = ctx;
  const plan = planOf(data), td = R.today();
  const dow = (R.parseDay(td).getDay() + 6) % 7, w0 = R.addDays(td, -dow), days = 42;
  const prods = data.products.filter((p) => !p.archived).sort((a, b) => a.sort - b.sort).map((p) => ({ p, st: productStatus(data, p, plan) }));
  const allTodos = planTodos(data, plan), todos = allTodos.filter((x) => !x.done), doneList = allTodos.filter((x) => x.done).sort((a, b) => b.doneOn.localeCompare(a.doneOn));
  const [showDone, setShowDone] = useState(false), [openP, setOpenP] = useState(null);
  const phone = useNarrow(700);
  const todoRow = (x) => html`<div class=${'li small pltodo' + (x.done ? ' done' : '')}>${x.noTick ? html`<i class=${'dot t-' + x.c}></i>` : html`<button class=${'pltick' + (x.done ? ' on' : '')} disabled=${x.byApp} title=${x.byApp ? 'Ticked by the app' : x.done ? 'Untick' : 'Tick it off'} onClick=${() => tick(x)}>${x.skipped ? '–' : x.done ? '✓' : ''}</button>`}<b class=${x.late ? 'bad' : ''}>${x.late ? 'Late · ' : ''}${x.d === td ? 'Today' : R.parseDay(x.d).toLocaleDateString('en-US', { weekday: 'short' }) + ' ' + mdLabel(x.d)}${x.end ? ' – ' + mdLabel(x.end) : ''}${x.est ? ' (est.)' : ''}</b><span>${x.t}${x.done ? html` <span class="tiny muted">· ${x.byApp ? 'the app saw it' : x.skipped ? 'skipped' : 'done'} ${mdLabel(x.doneOn)}</span>` : ''}</span></div>`;
  const tick = (x) => act((p2) => { if (x.task) { const t = p2.steps.find((y) => y.id === x.task); if (t) { t.done = !t.done; t.doneOn = t.done ? td : null; delete t.skipped; } return; } const dk = { ...(p2.doneKeys || {}) }; if (dk[x.key]) delete dk[x.key]; else dk[x.key] = td; p2.doneKeys = dk; if (p2.skipKeys) delete p2.skipKeys[x.key]; }, x.done ? 'Unticked' : 'Done ✓');
  const act = async (fn, msg) => { const p2 = JSON.parse(JSON.stringify(plan)); fn(p2); await savePlan(p2, reload); say(msg); };
  const card = ({ p, st }) => {
    const sug = planSuggest(data, p, plan, st);
    return html`<section class="panel plc" style=${`border-top:3px solid ${PLAN_COL[p.kind] || '#8A939C'}`}>
      <div class="row"><h2 style="margin:0">${p.name}</h2><span class="spacer"></span><span class=${'chip t-' + st.flag[1]}>${st.flag[0]}</span></div>
      ${st.live.length > 0 && html`<div class="small">${st.live.length} test${st.live.length === 1 ? '' : 's'} live: ${st.live.map((t) => { const ad = data.ads.find((a) => a.id === t.ad_id); const lv = ad && liveFor(t, ad, data); return ad ? `${displayName(ad).split(/\s*\|\s*/).slice(-3, -2)[0] || displayName(ad)} ${lv && lv.m.spend ? R.xroas(lv.m.roas) : '—'}` : ''; }).filter(Boolean).join(' · ')}</div>`}
      ${st.nc ? html`<div class="small"><b>${st.nc.hits} of ${st.nc.checks.length} checks</b> ${st.nc.need ? 'say it needs new tests' : `(needs ${st.nc.min} to flag it)`}:</div>
        ${st.nc.wait && html`<div class="small muted">Not flagging yet: ${st.nc.wait.names.join(', ')} went into Main ${mdLabel(st.nc.wait.from)}. It gets 7 days first, so this checks again ${mdLabel(st.nc.wait.until)}.</div>`}
        <div class="plchk">${st.nc.checks.map(([ok, t, s]) => html`<div><i class=${ok ? 'on' : ''}>${ok ? '✓' : '·'}</i><span><b>${t}</b> <span class="muted">${s}</span></span></div>`)}</div>`
        : html`<div class="small muted">${R.econOf(p).opBE ? 'Nothing in Main yet, so there’s nothing to check.' : 'Set its costs in Rules first: the app can’t work out break-even without them.'}</div>`}
      ${st.now && !st.live.length && html`<div class="small">Plan: testing now, until ${mdLabel(st.now.d.b)}. No tests are live for it in the app yet.</div>`}
      ${st.next && html`<div class="small">${st.next.s.when ? `Next test: when ${pName(data, st.next.s.when.pid)} is stable (est. ${mdLabel(st.next.d.a)})` : `Next test: ${mdLabel(st.next.d.a)} · ${st.next.s.slots || 3} slot${(st.next.s.slots || 3) === 1 ? '' : 's'}`}</div>`}
      ${sug && html`<div class="plsug"><b>Suggestion</b><div class="small">${sug.own ? `Your plan tests ${p.name} on ${mdLabel(sug.own)}. That’s ${R.daysBetween(td, sug.own)} more days with Main around break-even.` : `${p.name} isn’t in the plan for testing.`}${sug.batch ? ` Option: give ${p.name} 1 of the ${sug.batch.slots || 3} slots on ${mdLabel(sug.batch.start)} (${pName(data, sug.batch.pid)} ${(sug.batch.slots || 3) - 1} + ${p.name} 1).` : ' Add a test step for it in Edit plan.'}</div>
        <div class="row" style="gap:6px;flex-wrap:wrap">
          <button class="btn sm" onClick=${() => act((p2) => { p2.snooze = { ...(p2.snooze || {}), [p.id]: R.addDays(td, 7) }; }, 'Kept the plan. I’ll ask again in a week.')}>Keep the plan</button>
          ${sug.batch && html`<button class="btn sm primary" onClick=${() => act((p2) => { const s = p2.steps.find((x) => x.id === sug.batch.id); s.slots = (s.slots || 3) - 1; p2.steps.splice(p2.steps.indexOf(s) + 1, 0, { id: 'p' + Date.now(), pid: p.id, kind: 'test', start: s.start, days: 7, slots: 1 }); }, `Plan: ${p.name} gets 1 slot on ${mdLabel(sug.batch.start)}`)}>Move 1 slot to ${p.name}</button>
            <button class="btn sm" onClick=${() => act((p2) => { p2.snooze = { ...(p2.snooze || {}), [p.id]: R.addDays(sug.batch.start, -1) }; }, `I’ll ask again ${mdLabel(R.addDays(sug.batch.start, -1))}`)}>Ask me again ${mdLabel(R.addDays(sug.batch.start, -1))}</button>`}</div></div>`}
    </section>`;
  };
  if (phone) {
    // Phone: an agenda, week by week, instead of the 6-week timeline.
    const wkOf = (d) => R.addDays(d, -((R.parseDay(d).getDay() + 6) % 7));
    const thisWk = wkOf(td), groups = [];
    for (const x of todos.slice().sort((a, b) => (a.d || '').localeCompare(b.d || ''))) {
      const k = x.late ? 'late' : wkOf(x.d), lbl = k === 'late' ? 'Late' : k === thisWk ? 'This week' : k === R.addDays(thisWk, 7) ? 'Next week' : 'Week of ' + mdLabel(k);
      let g = groups.find((y) => y.k === k); if (!g) { g = { k, lbl, items: [] }; groups.push(g); } g.items.push(x); }
    groups.sort((a, b) => (a.k === 'late' ? -1 : b.k === 'late' ? 1 : a.k.localeCompare(b.k)));
    const sales = plan.steps.filter((x) => x.kind === 'sale' && x.end >= td).sort((a, b) => a.start.localeCompare(b.start));
    const arow = (x) => { const dd = R.parseDay(x.d);
      return html`<div class=${'phag' + (x.done ? ' done' : '')}><div class=${'phdate' + (x.late ? ' late' : x.d === td ? ' today' : '')}><b>${dd.getDate()}</b><span>${dd.toLocaleDateString('en-US', { weekday: 'short' })}</span></div>
        <div class="phagt"><b>${x.t}</b><span class="tiny muted">${x.end && x.end !== x.d ? `until ${mdLabel(x.end)}` : x.d === td ? 'today' : mdLabel(x.d)}${x.est ? ' · estimated' : ''}${x.byApp ? ' · the app ticks this' : ''}</span></div>
        ${x.noTick ? html`<i class=${'dot t-' + x.c}></i>` : html`<button class=${'pltick' + (x.done ? ' on' : '')} disabled=${x.byApp} onClick=${() => tick(x)}>${x.skipped ? '–' : x.done ? '✓' : ''}</button>`}</div>`; };
    return html`<div class="phplan">
      <div class="row"><h1 style="font-size:26px;margin:0">Plan</h1><span class="spacer"></span><button class="btn sm" onClick=${() => setModal({ type: PlanEdit, props: {} })}>Edit</button><button class="btn sm primary" onClick=${() => setModal({ type: PlanTask, props: {} })}>+ To-do</button></div>
      ${sales.map((x) => html`<${SaleAds} data=${data} sale=${x} setModal=${setModal} compact=${true} canHide=${true} />`)}
      <${TodoCheckins} data=${data} reload=${reload} say=${say} />
      <${StrategicObjectives} reload=${reload} say=${say} />
      <section class="panel phlist"><h2>Coming up</h2>${groups.length ? groups.map((g) => html`<div class=${'phwkl' + (g.k === 'late' ? ' late' : '')}>${g.lbl}</div>${g.items.map(arow)}`) : html`<div class="empty">Nothing planned. Tap + To-do to add something.</div>`}
        ${doneList.length > 0 && html`<button class="link small" style="align-self:flex-start;margin-top:8px" onClick=${() => setShowDone(!showDone)}>${showDone ? 'Hide completed' : `Completed (${doneList.length})`}</button>`}
        ${showDone && doneList.map(arow)}</section>
      <section class="panel phlist"><h2>Products</h2>${prods.map((x) => { const f = x.st.flag, short = { 'TESTING NOW': 'Testing', 'NEEDS NEW ADS': 'Needs ads', 'IN THE PLAN NOW': 'In plan', OK: 'OK', 'NOT IN THE PLAN': 'Not planned', WAITING: 'Waiting' }[f[0]] || (f[0].startsWith('NEXT') ? 'Next' : f[0]);
        return html`<button class=${'phprod' + (openP === x.p.id ? ' open' : '')} onClick=${() => setOpenP(openP === x.p.id ? null : x.p.id)}><i class=${'tdot k-' + x.p.kind}></i><span class="phtx"><b>${x.p.name}</b><span class="tiny muted">${x.st.live.length ? `${x.st.live.length} test${x.st.live.length === 1 ? '' : 's'} live` : x.st.next ? `next test ${mdLabel(x.st.next.d.a)}${x.st.next.s.when ? ' (est.)' : ''}` : x.st.nc ? `${x.st.nc.hits} of ${x.st.nc.checks.length} checks say it needs ads` : 'nothing planned'}</span></span><span class=${'phflag t-' + f[1]}>${short}</span><span class="phchev">${openP === x.p.id ? '▴' : '▾'}</span></button>${openP === x.p.id && html`<div class="phprodcard">${card(x)}</div>`}`; })}</section>
    </div>`;
  }
  return html`
    <div class="row" style="flex-wrap:wrap;gap:10px"><h1 style="font-size:30px">Plan</h1><span class="small muted">which product gets the test slots, and when</span><span class="spacer"></span><button class="btn" onClick=${() => setModal({ type: PlanTask, props: {} })}>+ Add to-do</button><button class="btn" onClick=${() => setModal({ type: PlanEdit, props: {} })}>Edit plan</button></div>
    ${plan.isDefault && html`<div class="status live small">This is the plan you described: Long Sleeve now, Thermal (3) + Crew (1) Nov 16, Black Friday, Crew Dec 2, then V-Neck once Thermal is stable. Change anything in Edit plan.</div>`}
    <${SaleAds} data=${data} sale=${saleOn(data)} setModal=${setModal} canHide=${true} />
    <${TodoCheckins} data=${data} reload=${reload} say=${say} />
    <${StrategicObjectives} reload=${reload} say=${say} />
    <section class="panel"><div class="row"><h2 style="margin:0">Next 6 weeks</h2><span class="spacer"></span><span class="tiny muted">your test slots are shared by all products · dashed = estimated</span></div>
      <${PlanBar} data=${data} plan=${plan} w0=${w0} days=${days} onTickTodo=${(x) => tick(x)} onTick=${(id) => act((p2) => { const t = p2.steps.find((x) => x.id === id); if (t) { t.done = !t.done; t.doneOn = t.done ? td : null; } }, 'Updated')} onEdit=${() => setModal({ type: PlanEdit, props: {} })} /></section>
    <div class="plgrid">
      <div class="stack" style="gap:14px"><h2 style="margin:4px 0 0">Does each product need new ads?</h2>${prods.filter((x) => x.st.nc || x.st.live.length || x.st.next || x.st.now).map(card)}
        ${prods.filter((x) => !(x.st.nc || x.st.live.length || x.st.next || x.st.now)).length > 0 && html`<div class="small muted">Not in the plan: ${prods.filter((x) => !(x.st.nc || x.st.live.length || x.st.next || x.st.now)).map((x) => x.p.name).join(', ')}.</div>`}</div>
      <div class="stack" style="gap:14px"><section class="panel"><h2>What needs to be done</h2>
        ${todos.length ? todos.map((x) => todoRow(x)) : html`<div class="small muted">Nothing to do right now.</div>`}
        <div class="row" style="margin-top:6px"><button class="btn sm" onClick=${() => setModal({ type: PlanTask, props: {} })}>+ Add to-do</button><span class="spacer"></span>${doneList.length > 0 && html`<button class="link small" onClick=${() => setShowDone(!showDone)}>${showDone ? 'Hide' : 'Show'} completed (${doneList.length})</button>`}</div>
        ${showDone && doneList.length > 0 && html`<div class="plcomp"><div class="tiny muted" style="margin:8px 0 2px">Completed · cleared 14 days after they’re done</div>${doneList.map((x) => todoRow(x))}</div>`}</section>
        <section class="panel"><h2>How “needs new ads” works</h2><div class="small">A product is flagged when <b>${plan.need.min || 2} or more</b> of the checks are true: Main under ${plan.need.mainX}× break-even (last 7 days), half or more Main ads at C or lower, best Bench backup under ${plan.need.benchMin}, or a Main ad wearing out. You can change these in Edit plan.</div></section></div>
    </div>`;
}
// Strategic objectives: the bigger moves agreed for the road to $12k. You set each one's status; the app doesn't act on them.
const OBJECTIVES = [
  ['crew', 'Rebuild Crew Neck', 'New Crew creatives through testing so Crew Main is back above break-even before winter demand fades.'],
  ['spring', 'Prepare spring products (V-Neck, Tank Top)', 'Start testing year-round products now: about a third of test slots at first, more as spring gets close. Tank Top has year-round angles too (undershirt, layering, at home).'],
  ['repeat', 'Returning customers and repurchase timing', "Look up Shopify's returning-customer rate and how long people wait to buy again. Don't assume a number until it's measured."],
  ['email', 'Email and retention', 'Grow repeat orders with email.'],
  ['price', 'Pricing and product margins', 'Review prices and margins with real data before changing any price.'],
  ['promo', 'Spring and summer promotions', "Plan the occasions ahead (Memorial Day, Father's Day, back-to-school) the way Black Friday was planned."],
  ['sada', 'Organic sales through Sada’s website', "Grow sales that don't need Meta."],
  ['channels', 'Other ad channels', 'Lower the dependence on one Meta account (Google Shopping or others).'],
  ['ops', 'Staffing, inventory and fulfillment for more orders', 'Be ready for 40–70 orders a day before the volume arrives.'],
];
const OBJ_STATES = [['todo', 'Not started', 'muted'], ['doing', 'In progress', 'live'], ['done', 'Done', 'pass']];
function StrategicObjectives({ reload, say }) {
  const st = R.storeEcon(), cur = st.objectives || {};
  const [open, setOpen] = useState(() => { try { return localStorage.getItem('adlab-obj-open') === '1'; } catch (e) { return false; } });
  const flip = () => { setOpen(!open); try { localStorage.setItem('adlab-obj-open', open ? '0' : '1'); } catch (e) {} };
  const set = async (k, status) => { const next = { ...R.storeEcon(), objectives: { ...cur, [k]: { ...(cur[k] || {}), status, on: R.today() } } }; await be.saveStore(next); R.setStoreEcon(next); await reload(); say('Updated'); };
  const n = OBJECTIVES.filter(([k]) => (cur[k] || {}).status === 'done').length, doing = OBJECTIVES.filter(([k]) => (cur[k] || {}).status === 'doing').length;
  return html`<section class="panel"><div class="row"><h2 style="margin:0">Strategic objectives</h2><span class="tiny muted">${doing} in progress · ${n} of ${OBJECTIVES.length} done</span><span class="spacer"></span><button class="link small" onClick=${flip}>${open ? 'Hide' : 'Show'}</button></div>
    ${open && html`<div class="tiny muted">The bigger moves for the road to $12k. You set the status; nothing here changes ads or budgets.</div>
      ${OBJECTIVES.map(([k, t, d]) => { const v = (cur[k] || {}).status || 'todo'; return html`<div class="objrow"><div class="grow"><b class="small">${t}</b><div class="tiny muted">${d}</div></div>
        <div class="objseg">${OBJ_STATES.map(([sk, sl]) => html`<button class=${v === sk ? 'on o-' + sk : ''} onClick=${() => v !== sk && set(k, sk)}>${sl}</button>`)}</div></div>`; })}`}
  </section>`;
}
// A to-do on the plan: a name, a day (or from–to), and which row it sits on (a sale or a product).
function PlanTask({ data, close, reload, say }) {
  const plan = planOf(data), sale = plan.steps.find((s) => s.kind === 'sale');
  const [f, setF] = useState({ name: '', start: R.today(), end: '', lane: sale ? 'sale:' + sale.id : '' }); const [busy, setBusy] = useState(false);
  const prods = data.products.filter((x) => !x.archived).sort((a, b) => a.sort - b.sort);
  const save = async () => { if (!f.name.trim()) return; setBusy(true); const p2 = JSON.parse(JSON.stringify(plan)); p2.steps.push({ id: 'p' + Date.now(), kind: 'task', name: f.name.trim(), start: f.start, end: f.end && f.end > f.start ? f.end : null, lane: f.lane || null, done: false }); await savePlan(p2, reload); setBusy(false); close(); say('Added to the plan'); };
  const quick = sale ? [`Make the ${sale.name || 'sale'} ads`, `Decide the ${sale.name || 'sale'} offer`, 'Set up the sale in Shopify (prices, free shipping, no stacking)', 'Place a test order'] : [];
  return html`<${Modal} title="Add a to-do" sub="Shows on the timeline and in What needs to be done" onClose=${close}>
    <div class="form">
      <${Field} label="What" full><input value=${f.name} placeholder="e.g. Make the Black Friday ads" onInput=${(e) => setF({ ...f, name: e.target.value })} /><//>
      ${quick.length > 0 && html`<div class="row full" style="gap:6px;flex-wrap:wrap">${quick.map((q) => html`<button class="btn sm" onClick=${() => setF({ ...f, name: q })}>${q}</button>`)}</div>`}
      <${Field} label="Day (or from)"><input type="date" value=${f.start} onInput=${(e) => setF({ ...f, start: e.target.value })} /><//>
      <${Field} label="To (optional)"><input type="date" value=${f.end} onInput=${(e) => setF({ ...f, end: e.target.value })} /><//>
      <${Field} label="Which row" full><select value=${f.lane} onChange=${(e) => setF({ ...f, lane: e.target.value })}>
        ${plan.steps.filter((s) => s.kind === 'sale').map((s) => html`<option value=${'sale:' + s.id}>${s.name || 'Sale'}</option>`)}
        ${prods.map((x) => html`<option value=${x.id}>${x.name}</option>`)}<option value="">To-dos (own row)</option></select><//>
      <div class="row full"><span class="spacer"></span><button class="btn" onClick=${close}>Cancel</button><button class="btn primary" disabled=${busy || !f.name.trim()} onClick=${save}>${busy ? 'Saving…' : 'Add'}</button></div>
    </div><//>`;
}
function PlanEdit({ data, close, reload, say }) {
  const [p, setP] = useState(() => JSON.parse(JSON.stringify(planOf(data)))); const [busy, setBusy] = useState(false);
  const prods = data.products.filter((x) => !x.archived).sort((a, b) => a.sort - b.sort);
  const up = (i, f) => { const s = [...p.steps]; s[i] = { ...s[i], ...f }; setP({ ...p, steps: s }); };
  const move = (i, d) => { const s = [...p.steps]; const j = i + d; if (j < 0 || j >= s.length) return; [s[i], s[j]] = [s[j], s[i]]; setP({ ...p, steps: s }); };
  const del = (i) => setP({ ...p, steps: p.steps.filter((_, k) => k !== i) });
  const add = () => setP({ ...p, steps: [...p.steps, { id: 'p' + Date.now(), pid: prods[0].id, kind: 'test', start: R.addDays(R.today(), 7), days: 7, slots: 3 }] });
  const save = async () => { setBusy(true); await savePlan({ ...p, steps: [...p.steps].sort((a, b) => (a.start || '9').localeCompare(b.start || '9')) }, reload); setBusy(false); close(); say('Plan saved'); };
  const nd = { ...NEED_DEFAULT, ...(p.need || {}) }, setN = (k, v) => setP({ ...p, need: { ...nd, [k]: v } });
  // Finished steps fold away: done to-dos, sales that are over, and test launches more than 2 weeks ago. They're kept, just out of the way.
  const td = R.today(), [showPast, setShowPast] = useState(false);
  const isPast = (s) => (s.kind === 'task' ? !!s.done && (s.end || s.start || td) < td : s.kind === 'sale' ? !!s.end && saleLastDay(s) < td : !!s.start && !s.when && R.addDays(s.start, 14) < td);
  const nPast = p.steps.filter(isPast).length;
  return html`<${Modal} wide title="Edit plan" sub="Steps in any order; they’re sorted by date when you save" onClose=${close}>
    <div class="stack" style="gap:8px">
      ${nPast > 0 && html`<button class="link small" style="align-self:flex-start" onClick=${() => setShowPast(!showPast)}>${showPast ? 'Hide' : 'Show'} ${nPast} finished step${nPast === 1 ? '' : 's'}</button>`}
      ${p.steps.map((s, i) => { if (!showPast && isPast(s)) return null;
        const pr = s.kind === 'test' || (!s.kind && s.pid) ? prods.find((x) => x.id === s.pid) : null, dot = s.kind === 'sale' ? 'sale' : s.kind === 'task' ? 'task' : 'k-' + ((pr || {}).kind || 'other');
        const F = (label, el, wide) => html`<label class=${'f' + (wide === true ? ' wide' : wide ? ' ' + wide : '')}><span>${label}</span>${el}</label>`;
        return html`<div class=${'pled' + (isPast(s) ? ' past' : '')}>
        <div class="pledtop"><i class=${'tdot ' + dot}></i><select class="inp pledkind" value=${s.kind === 'sale' ? 'sale' : s.kind === 'task' ? 'task' : s.pid} onChange=${(e) => (e.target.value === 'sale' ? up(i, { kind: 'sale', pid: null, name: s.name || 'Black Friday', start: s.start || R.today(), end: s.end || R.addDays(s.start || R.today(), 6), when: null }) : e.target.value === 'task' ? up(i, { kind: 'task', pid: null, when: null, name: s.name || '', start: s.start || R.today(), end: null, lane: s.lane || null, done: false }) : up(i, { kind: 'test', pid: e.target.value, days: s.days || 7, slots: s.slots || 3 }))}>
          ${prods.map((x) => html`<option value=${x.id}>${x.name} · test</option>`)}<option value="sale">Sale (tests paused)</option><option value="task">To-do</option></select>${isPast(s) && html`<span class="tiny muted">finished</span>`}<span class="spacer"></span>
          <button class="iconbtn" onClick=${() => move(i, -1)} aria-label="Move up" title="Move up">↑</button><button class="iconbtn" onClick=${() => move(i, 1)} aria-label="Move down" title="Move down">↓</button><button class="iconbtn danger" onClick=${() => del(i)} aria-label="Delete" title="Delete">✕</button></div>
        <div class="pledbody">${s.kind === 'task' ? html`
            ${F('To-do', html`<input class="inp" value=${s.name || ''} placeholder="What needs doing" onInput=${(e) => up(i, { name: e.target.value })} />`, true)}
            ${F('Day / from', html`<input class="inp" type="date" value=${s.start} onInput=${(e) => up(i, { start: e.target.value })} />`)}
            ${F('To (optional)', html`<input class="inp" type="date" value=${s.end || ''} onInput=${(e) => up(i, { end: e.target.value || null })} />`)}
            ${F('Shows on the row', html`<select class="inp" value=${s.lane || ''} onChange=${(e) => up(i, { lane: e.target.value || null })}>${p.steps.filter((x) => x.kind === 'sale').map((x) => html`<option value=${'sale:' + x.id}>${x.name || 'Sale'}</option>`)}${prods.map((x) => html`<option value=${x.id}>${x.name}</option>`)}<option value="">To-dos</option></select>`)}
            <label class="chk pledchk"><input type="checkbox" checked=${!!s.done} onChange=${(e) => up(i, { done: e.target.checked })} /> Done</label>`
        : s.kind === 'sale' ? html`
            ${F('Sale name', html`<input class="inp" value=${s.name || ''} placeholder="Sale name" onInput=${(e) => up(i, { name: e.target.value })} />`)}
            ${F('Offer', html`<input class="inp" value=${s.offer || ''} placeholder="e.g. 15% off 2+ packs" onInput=${(e) => up(i, { offer: e.target.value })} />`, true)}
            ${F('Last test launch', html`<input class="inp" type="date" value=${s.lastLaunch || (s.start ? R.addDays(s.start, -8) : '')} onInput=${(e) => up(i, { lastLaunch: e.target.value || null })} />`)}
            ${F('Starts', html`<input class="inp" type="date" value=${s.start} onInput=${(e) => up(i, { start: e.target.value })} />`)}
            ${F('Off the morning of', html`<input class="inp" type="date" value=${s.end} onInput=${(e) => up(i, { end: e.target.value })} />`)}
            <label class="chk pledchk" title="A major promotion's month doesn't count toward Prove (two normal months at $2,000+)."><input type="checkbox" checked=${s.major !== false} onChange=${(e) => up(i, { major: e.target.checked })} /> Major promotion</label>`
          : html`
            ${F('When', html`<select class="inp" value=${s.when ? 'stable:' + s.when.pid : 'date'} onChange=${(e) => (e.target.value === 'date' ? up(i, { when: null, start: s.start || R.addDays(R.today(), 7) }) : up(i, { when: { type: 'stable', pid: e.target.value.slice(7) }, start: null }))}>
              <option value="date">On a date</option>${prods.filter((x) => x.id !== s.pid).map((x) => html`<option value=${'stable:' + x.id}>When ${x.name} is stable</option>`)}</select>`, 'when')}
            ${s.when ? html`<span class="tiny muted pledhint">stable = 2 weeks in Main above break-even</span>` : F('Starts', html`<input class="inp" type="date" value=${s.start} onInput=${(e) => up(i, { start: e.target.value })} />`)}
            ${F('Test slots', html`<select class="inp" value=${String(s.slots || 3)} onChange=${(e) => up(i, { slots: +e.target.value })}>${[1, 2, 3, 4, 5, 6].map((n2) => html`<option value=${String(n2)}>${n2}</option>`)}</select>`)}`}
        </div></div>`; })}
      <div class="row"><button class="btn sm" onClick=${add}>+ Add step</button><button class="btn sm" onClick=${() => setP({ ...p, steps: [...p.steps, { id: 'p' + Date.now(), kind: 'task', name: '', start: R.today(), end: null, lane: (p.steps.find((x) => x.kind === 'sale') ? 'sale:' + p.steps.find((x) => x.kind === 'sale').id : null), done: false }] })}>+ Add to-do</button><span class="spacer"></span><button class="link small" onClick=${() => setP({ ...planDefault(data), isDefault: false })}>Reset to the original plan</button></div>
      <section class="panel"><h2>When does a product need new ads?</h2>
        <div class="rulerow"><label>Flag it when this many checks are true</label><select class="inp" value=${String(nd.min)} onChange=${(e) => setN('min', +e.target.value)}>${[1, 2, 3, 4].map((n2) => html`<option value=${String(n2)}>${n2}</option>`)}</select><span class="tiny muted">of 4</span></div>
        <div class="rulerow"><label>Main last 7 days under</label><select class="inp" value=${String(nd.mainX)} onChange=${(e) => setN('mainX', +e.target.value)}>${[...new Set([0.9, 1, 1.1, 1.2, 1.3, 1.5, +nd.mainX])].sort((a, b2) => a - b2).map((v) => html`<option value=${String(v)}>${v}</option>`)}</select><span class="tiny muted">× break-even</span></div>
        <div class="rulerow"><label>Main ads at C or lower, at least</label><select class="inp" value=${String(Math.round(nd.lowShare * 100))} onChange=${(e) => setN('lowShare', +e.target.value / 100)}>${[...new Set([25, 33, 50, 67, 75, 100, Math.round(nd.lowShare * 100)])].sort((a, b2) => a - b2).map((v) => html`<option value=${String(v)}>${v}</option>`)}</select><span class="tiny muted">% of them</span></div>
        <div class="rulerow"><label>Best Bench backup under grade</label><select class="inp" value=${nd.benchMin} onChange=${(e) => setN('benchMin', e.target.value)}>${['A', 'A−', 'B+', 'B', 'B−', 'C'].map((g) => html`<option>${g}</option>`)}</select><span class="tiny muted"></span></div>
        <div class="tiny muted">The 4th check is any Main ad marked or flagged as wearing out.</div></section>
      <div class="row"><span class="spacer"></span><button class="btn" onClick=${close}>Cancel</button><button class="btn primary" disabled=${busy} onClick=${save}>${busy ? 'Saving…' : 'Save plan'}</button></div>
    </div><//>`;
}
// Overview strip: the plan in one line, and any product that needs new ads.
// A sale's own ads: added from the sale, kept out of tests and Main, with their numbers since the sale started.
// Product order for the tabs: products running ads now first, the longest-running first; then the rest in their usual order.
// "Running" = its ads spent in the last 7 days of your Meta files; a run counts as unbroken unless it stopped for 14+ days.
const runOrderCache = new WeakMap();
function runningOrder(data, products) {
  let m = runOrderCache.get(data);
  if (!m) { m = new Map(); const last = lastMetaDay(data);
    for (const p of data.products) { const days = [...new Set(data.ads.filter((a) => a.product_id === p.id && a.stage !== 'seasonal').flatMap((a) => rowsForAd(a, data.meta_days)).filter((r) => +r.spend > 0).map((r) => r.day))].sort().reverse();
      if (!last || !days.length || days[0] < R.addDays(last, -6)) continue;
      let since = days[0]; for (let i = 0; i + 1 < days.length && R.daysBetween(days[i + 1], days[i]) <= 14; i++) since = days[i + 1];
      m.set(p.id, since); }
    runOrderCache.set(data, m); }
  return products.slice().sort((a, b) => { const x = m.get(a.id), y = m.get(b.id); if (x && y) return x.localeCompare(y) || a.sort - b.sort; if (x) return -1; if (y) return 1; return a.sort - b.sort; });
}
// A sale's "To" date is the morning you turn it off, so its last full selling day is the day before.
// A month "had a major sale" when any sale on your Plan marked as a major promotion has a day in it.
// You mark it in Edit plan (on by default for a new sale).
function majorSaleIn(data, ym) { const a = ym + '-01', b = monthEnd(ym); return planOf(data).steps.some((x) => x.kind === 'sale' && x.major !== false && x.start && x.start <= b && (saleLastDay(x) || x.start) >= a); }
// Winter products: Long Sleeve and Thermal. Their share of Meta ad spend and Meta-reported sales over a date range.
const WINTER_KINDS = ['long', 'thermal'];
function winterShare(data, a, b) {
  const kindOf = new Map(data.products.map((p) => [p.id, p.kind])); let sp = 0, rv = 0, wsp = 0, wrv = 0;
  for (const r of data.meta_days) { if (r.day < a || r.day > b) continue; const ad = adForName(data, r.ad_name); if (ad && ad.stage === 'seasonal') continue; const k = ad ? kindOf.get(ad.product_id) : null; const s1 = +r.spend || 0, r1 = +r.revenue || 0; sp += s1; rv += r1; if (k && WINTER_KINDS.includes(k)) { wsp += s1; wrv += r1; } }
  return sp ? { spend: wsp / sp, rev: rv ? wrv / rv : null, total: sp } : null;
}
const saleLastDay = (s) => (s.end && s.start && s.end > s.start ? R.addDays(s.end, -1) : s.end);
// A sale ad is "done" (goes to History) once you turn it off, or once its sale is over.
function saleAdDone(data, a) { const t = a.tags || {}; if (t.off || !t.sale) return true; const st = planOf(data).steps.find((x) => x.id === t.sale); return !st || saleLastDay(st) < R.today(); }
function saleTabSale(data) { const td = R.today(); return planOf(data).steps.filter((x) => x.kind === 'sale' && x.end && R.addDays(x.end, 7) >= td && x.start <= R.addDays(td, 14)).sort((a, b) => a.start.localeCompare(b.start))[0] || null; }
function saleOn(data) { const td = R.today(); return planOf(data).steps.filter((x) => x.kind === 'sale' && x.end && x.end >= R.addDays(td, -2) && x.start <= R.addDays(td, 14)).sort((a, b) => a.start.localeCompare(b.start))[0] || null; }
// Hide = fold the card down to its header (Show opens it again). The card leaves by itself 2 days after the sale.
const SALE_FOLD = 'adlab-sale-folded';
const saleFolded = (id) => { try { return JSON.parse(localStorage.getItem(SALE_FOLD) || '[]').includes(id); } catch (e) { return false; } };
function SaleAds({ data, sale, setModal, compact, noList, canHide }) {
  const [, bump] = useState(0);
  if (!sale) return null;
  const folded = canHide && saleFolded(sale.id);
  const fold = () => { try { const l = JSON.parse(localStorage.getItem(SALE_FOLD) || '[]').filter((x) => x !== sale.id); localStorage.setItem(SALE_FOLD, JSON.stringify(folded ? l : [...l, sale.id].slice(-30))); } catch (e) {} bump((x) => x + 1); };
  const td = R.today(), ads = data.ads.filter((a) => a.stage === 'seasonal' && (a.tags || {}).sale === sale.id);
  const pOf = (a) => data.products.find((x) => x.id === a.product_id) || {};
  const rows = ads.map((a) => ({ a, t: sumRows(rowsForAd(a, data.meta_days).filter((r) => r.day >= sale.start && r.day <= sale.end)) })).sort((x, y) => (!!(x.a.tags || {}).off - !!(y.a.tags || {}).off) || y.t.spend - x.t.spend);
  const tot = rows.reduce((m, x) => ({ spend: m.spend + x.t.spend, revenue: m.revenue + x.t.revenue, purchases: m.purchases + x.t.purchases }), { spend: 0, revenue: 0, purchases: 0 });
  const left = R.daysBetween(td, sale.start), on = td >= sale.start && td <= saleLastDay(sale);
  const nm = (a) => a.base_name.replace(/^(IMG|VID|CAR|Image|Video|Carousel)\s*[|–-]\s*/i, '');
  return html`<section class="panel saleads"><div class="row" style="gap:8px;flex-wrap:wrap"><span class="sig sig-hold">SALE</span><h2 style="margin:0">${sale.name || 'Sale'} ads</h2><span class="spacer"></span><span class="small muted">${on ? 'on now' : left > 0 ? `starts in ${left} day${left === 1 ? '' : 's'}` : 'ended'} · ${mdLabel(sale.start)}–${mdLabel(saleLastDay(sale))}</span>${canHide && html`<button class="link small" style="margin-left:10px" onClick=${fold}>${folded ? 'Show' : 'Hide'}</button>`}</div>
    ${rows.length > 0 && tot.spend > 0 && html`<div class="saletot"><div><span class="tiny muted">Spent</span><b>${R.money0(tot.spend)}</b></div><div><span class="tiny muted">Purchases</span><b>${Math.round(tot.purchases)}</b></div><div><span class="tiny muted">ROAS</span><b class=${tot.revenue / tot.spend >= 2.85 ? 'pos' : 'neg'}>${R.xroas(tot.revenue / tot.spend)}</b></div><div><span class="tiny muted">CPA</span><b>${tot.purchases ? R.money(tot.spend / tot.purchases) : '—'}</b></div></div>`}
    ${folded ? '' : html`
    ${rows.length ? html`
      ${!noList && rows.filter((x) => !(x.a.tags || {}).off).map(({ a, t }) => html`<button class=${'phad' + ((a.tags || {}).off ? ' saleoff' : '')} onClick=${() => setModal({ type: AdDetail, props: { adId: a.id } })}><${Media} path=${a.media_path} type=${a.media_type} poster=${a.tags && a.tags.poster} cls="sm" />
        <span class="phadn"><b>${nm(a)}</b><span class="tiny muted">${(a.tags || {}).off ? html`<b class="neg">Off ${mdLabel(a.tags.off)}</b> · ` : ''}${a.format === 'carousel' ? 'Carousel' : a.format === 'video' ? 'Video' : 'Image'}${t.spend ? ` · ${R.money0(t.spend)} · ${Math.round(t.purchases)} buys` : ' · no spend yet'}</span></span>${t.spend ? roasPill(t.revenue / t.spend) : html`<span class="muted">›</span>`}</button>`)}
    ${rows.some((x) => (x.a.tags || {}).off) && html`<div class="tiny muted" style="margin-top:4px">${rows.filter((x) => (x.a.tags || {}).off).length} turned off: ${rows.filter((x) => (x.a.tags || {}).off).map((x) => nm(x.a)).join(', ')} · in History → Seasonal (still counted in the totals above)</div>`}`
    : html`<div class="small muted">Add the ads you made for this sale. They're kept out of your tests and Main, so they don't mess up those numbers.</div>`}
    <div class="row" style="gap:8px;margin-top:8px">${td <= saleLastDay(sale) && html`<button class="btn sm primary" onClick=${() => setModal({ type: AdForm, props: { mode: 'new', saleId: sale.id } })}>+ Add ${sale.name || 'sale'} ad</button>`}${!compact && rows.length > 0 && html`<span class="tiny muted">Numbers come from your Meta files, ${mdLabel(sale.start)} on. Copies in Ads Manager ("… | Nov 26", "- Copy") count for the same ad.</span>`}</div>`}</section>`;
}

// The sale's own page in Portfolio: the store during the sale vs before it, the sale ads, and day by day.
function SalePage(ctx) {
  const { data, sale, setModal, reload, say } = ctx;
  const [mv, setMv] = useState('');
  if (!sale) return null;
  // Ads added the normal way (they land under a product's Ideas or Up Next): bring them onto the sale.
  const strays = data.ads.filter((a) => ['ideas', 'next'].includes(a.stage) && (Date.parse(a.created_at) || 0) >= Date.parse(R.addDays(sale.start, -21) + 'T00:00:00')).sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
  const moveIn = async () => { const a = data.ads.find((x) => x.id === mv); if (!a) return; await be.update('ads', a.id, { stage: 'seasonal', tags: { ...(a.tags || {}), season: sale.name || 'Sale', sale: sale.id } }); setMv(''); await reload(); say(`Moved to ${sale.name || 'the sale'}`); };
  const td = R.today(), yd = R.addDays(td, -1), sEnd = saleLastDay(sale), last = [yd, sEnd].sort()[0];
  const days = []; for (let d = sale.start; d <= last; d = R.addDays(d, 1)) days.push(d);
  const n = days.length, before = Array.from({ length: Math.max(n, 7) }, (_, i) => R.addDays(sale.start, -(i + 1)));
  const shop = new Map(data.shop_days.map((r) => [r.day, r])), sales = (d) => { const r = shop.get(d); return r ? (+r.gross || 0) - (+r.refunds || 0) : null; };
  const metaDay = new Map(); for (const r of data.meta_days || []) { const x = metaDay.get(r.day) || 0; metaDay.set(r.day, x + (+r.spend || 0)); }
  const saleAds = data.ads.filter((a) => a.stage === 'seasonal' && (a.tags || {}).sale === sale.id);
  const saleRows = saleAds.flatMap((a) => rowsForAd(a, data.meta_days)).filter((r) => r.day >= sale.start && r.day <= sale.end);
  const sum = (ds) => { const o = { sales: 0, orders: 0, spend: 0, got: 0 }; for (const d of ds) { const r = shop.get(d); if (r) { o.sales += sales(d); o.orders += +r.orders || 0; o.got++; o.spend += metaDay.get(d) || 0; } } return o; };
  const S = sum(days), B = sum(before), per = (o, k) => (o.got ? o[k] / o.got : null);
  const chg = (a, b) => (a == null || !b ? null : (a - b) / b * 100);
  const tile = (k, v, sub, c) => html`<div class="tile"><div class="k">${k}</div><div class=${'v ' + (c || '')}>${v}</div><div class="s">${sub}</div></div>`;
  const pct = (x) => (x == null ? '' : html`<span class=${x >= 0 ? 'pos' : 'neg'}>${x >= 0 ? '▲' : '▼'} ${Math.abs(Math.round(x))}%</span> vs before`);
  const on = td >= sale.start && td <= sEnd, left = R.daysBetween(td, sale.start);
  const byDay = days.map((d) => { const sr = sumRows(saleRows.filter((r) => r.day === d)), sp = metaDay.get(d) || 0, sl = sales(d), o = shop.get(d); return { d, sl, orders: o ? +o.orders || 0 : null, sp, saleSp: sr.spend, saleRoas: sr.spend ? sr.revenue / sr.spend : null, mer: sl != null && sp ? sl / sp : null }; });
  return html`<div class="stack" style="gap:16px">
    <section class="panel saleshead"><div class="row" style="gap:10px;flex-wrap:wrap"><span class="salechip big">SALE</span><h1 style="margin:0;font-size:30px">${sale.name || 'Sale'}</h1><span class="spacer"></span>
      <span class="small">${on ? `on now · day ${R.daysBetween(sale.start, td) + 1} of ${R.daysBetween(sale.start, sEnd) + 1}` : left > 0 ? `starts in ${left} day${left === 1 ? '' : 's'}` : 'ended'} · ${mdLabel(sale.start)}–${mdLabel(sEnd)} · off the morning of ${mdLabel(sale.end)}</span></div>
      ${sale.offer && html`<div class="small" style="margin-top:6px"><b>Offer:</b> ${sale.offer}</div>`}</section>
    ${n > 0 && S.got > 0 ? html`<section class="tiles">
      ${tile('Sales during the sale', R.money0(S.sales), html`${S.got} day${S.got === 1 ? '' : 's'} · ${R.money0(per(S, 'sales'))}/day ${pct(chg(per(S, 'sales'), per(B, 'sales')))}`)}
      ${tile('Orders', Math.round(S.orders), html`${per(S, 'orders') == null ? '' : per(S, 'orders').toFixed(1) + '/day'} ${pct(chg(per(S, 'orders'), per(B, 'orders')))}`)}
      ${tile('Average order', S.orders ? R.money(S.sales / S.orders) : '—', html`before: ${B.orders ? R.money(B.sales / B.orders) : '—'}`)}
      ${tile('MER (all ads)', S.spend ? R.xroas(S.sales / S.spend) : '—', html`${R.money0(S.spend)} spent · before ${B.spend ? R.xroas(B.sales / B.spend) : '—'}`)}
    </section>` : html`<section class="panel"><div class="small muted">${n > 0 ? 'No Shopify numbers for the sale days yet. Press Sync Shopify on Stats (it also syncs when you open the app).' : 'Store numbers show here from the first day of the sale.'} They'll be compared with the ${before.length} days just before it.</div></section>`}
    <${SaleAds} data=${data} sale=${sale} setModal=${setModal} noList=${true} />
    ${strays.length > 0 && td <= sEnd && html`<section class="panel"><div class="row" style="gap:8px;flex-wrap:wrap"><span class="small">Added a ${sale.name || 'sale'} ad the normal way and it landed under a product? Move it here:</span>
      <select class="inp" style="max-width:360px" value=${mv} onChange=${(e) => setMv(e.target.value)}><option value="">Pick the ad…</option>${strays.map((a) => html`<option value=${a.id}>${a.base_name} (${(data.products.find((p) => p.id === a.product_id) || {}).name} · ${skName(a.stage)})</option>`)}</select>
      <button class="btn sm primary" disabled=${!mv} onClick=${moveIn}>Move to ${sale.name || 'sale'}</button></div></section>`}
    ${saleAds.some((a) => td > sEnd || !(a.tags || {}).off) && html`<section class="panel"><h2>The ads</h2><div class="skgrid">${saleAds.filter((a) => td > sEnd || !(a.tags || {}).off).map((ad) => html`<${Card} key=${ad.id} ad=${ad} ...${ctx} />`)}</div></section>`}
    ${n > 0 && html`<section class="panel"><h2>Day by day</h2><div class="tablewrap"><table class="sktable"><thead><tr><th>Day</th><th>Sales</th><th>Orders</th><th>All ad spend</th><th>MER</th><th>Sale ads spend</th><th>Sale ads ROAS</th></tr></thead>
      <tbody>${byDay.map((x) => html`<tr><td>${R.parseDay(x.d).toLocaleDateString('en-US', { weekday: 'short' })} ${mdLabel(x.d)}</td><td>${x.sl == null ? '—' : R.money0(x.sl)}</td><td>${x.orders == null ? '—' : x.orders}</td><td>${R.money0(x.sp)}</td><td>${x.mer == null ? '—' : R.xroas(x.mer)}</td><td>${x.saleSp ? R.money0(x.saleSp) : '—'}</td><td>${x.saleRoas == null ? '—' : roasPill(x.saleRoas)}</td></tr>`)}</tbody></table></div>
      <div class="tiny muted">Sales and orders from Shopify (tax included, refunds out). Ad spend from your Meta files, so it needs the file for that day.</div></section>`}
  </div>`;
}

// Every sale in your Plan that has ended, with its totals; opens the full sale page. Kept forever in History → Seasonal.
function PastSales({ data, setModal }) {
  const td = R.today(), sales = planOf(data).steps.filter((x) => x.kind === 'sale' && x.start && x.end && saleLastDay(x) < td).sort((a, b) => b.start.localeCompare(a.start));
  if (!sales.length) return null;
  return html`<section class="panel phlist"><h2>Past sales</h2>${sales.map((sl) => { const ads = data.ads.filter((a) => a.stage === 'seasonal' && (a.tags || {}).sale === sl.id);
      const t = sumRows(ads.flatMap((a) => rowsForAd(a, data.meta_days)).filter((r) => r.day >= sl.start && r.day <= sl.end));
      const shop = data.shop_days.filter((r) => r.day >= sl.start && r.day <= saleLastDay(sl)), sales2 = shop.reduce((m, r) => m + (+r.gross || 0) - (+r.refunds || 0), 0), orders = shop.reduce((m, r) => m + (+r.orders || 0), 0);
      return html`<button class="phli" onClick=${() => setModal({ type: SaleModal, props: { saleId: sl.id } })}><span class="phic">%</span><span><b>${sl.name || 'Sale'} · ${mdLabel(sl.start)}–${mdLabel(saleLastDay(sl))} ${sl.start.slice(0, 4)}</b>
        <span class="tiny muted">${shop.length ? `${R.money0(sales2)} sales · ${orders} orders · ` : ''}${ads.length} ad${ads.length === 1 ? '' : 's'}${t.spend ? ` · ${R.money0(t.spend)} spent · ${R.xroas(t.revenue / t.spend)} ROAS` : ''}</span></span><span class="spacer"></span><span class="muted">›</span></button>`; })}</section>`;
}
function SaleModal(ctx) {
  const sale = planOf(ctx.data).steps.find((x) => x.id === ctx.saleId);
  return html`<${Modal} wide title=${sale ? `${sale.name || 'Sale'} ${sale.start.slice(0, 4)}` : 'Sale'} sub=${sale ? `${mdLabel(sale.start)}–${mdLabel(saleLastDay(sale))}` : ''} onClose=${ctx.close}><${SalePage} ...${ctx} sale=${sale} /><//>`;
}

// Check-ins: once a to-do's day comes (its end day, if it spans days) and it isn't ticked, ask about it
// on Overview and on Plan: done, give it more time, or drop it. Keyed plan items (like the last test launch) get done / not needed / ask tomorrow.
const CHECKIN_KEYS = /^(last|ready|launch):/;
function checkinsDue(data, plan) {
  const td = R.today(), later = plan.askLater || {};
  return planTodos(data, plan).filter((x) => !x.done && !x.noTick && (x.task || CHECKIN_KEYS.test(x.key)) && (x.end || x.d) <= td && !(later[x.key] > td))
    .sort((a, b) => (a.end || a.d).localeCompare(b.end || b.d));
}
function TodoCheckins({ data, reload, say, compact }) {
  const plan = planOf(data), td = R.today();
  const [open, setOpen] = useState(null), [pick, setPick] = useState('');
  const due = checkinsDue(data, plan);
  if (!due.length) return null;
  const act = async (fn, msg) => { const p2 = JSON.parse(JSON.stringify(plan)); fn(p2); setOpen(null); await savePlan(p2, reload); say(msg); };
  const task = (p2, x) => p2.steps.find((y) => y.id === x.task);
  const done = (x) => act((p2) => { if (x.task) { const t = task(p2, x); if (t) { t.done = true; t.doneOn = td; delete t.skipped; } } else { p2.doneKeys = { ...(p2.doneKeys || {}), [x.key]: td }; } }, 'Done ✓');
  const skip = (x) => act((p2) => { if (x.task) { const t = task(p2, x); if (t) { t.done = true; t.skipped = true; t.doneOn = td; } } else { p2.doneKeys = { ...(p2.doneKeys || {}), [x.key]: td }; p2.skipKeys = { ...(p2.skipKeys || {}), [x.key]: true }; } }, x.task ? 'Dropped it. It’s in Completed as skipped.' : 'Got it, not needed.');
  const extend = (x, day) => { if (!day || day <= td) return say('Pick a day after today.'); act((p2) => { const t = task(p2, x); if (t) t.end = day; }, `Moved to ${mdLabel(day)}`); };
  const tomorrow = (x) => act((p2) => { p2.askLater = { ...(p2.askLater || {}), [x.key]: R.addDays(td, 1) }; }, 'I’ll ask again tomorrow.');
  const dayName = (d) => R.parseDay(d).toLocaleDateString('en-US', { weekday: 'short' }) + ' ' + mdLabel(d);
  const show = compact ? due.slice(0, 3) : due;
  return html`<section class="panel checkins">
    <div class="row"><h2 style="margin:0">Did you finish ${due.length === 1 ? 'this' : 'these'}?</h2><span class="spacer"></span><span class="tiny muted">${due.length} to check in on</span></div>
    ${show.map((x) => { const dueOn = x.end || x.d, late = R.daysBetween(dueOn, td); return html`<div class="ckrow">
      <div class="cktext"><b>${x.t}</b><span class=${'tiny ' + (late > 0 ? 'bad' : 'muted')}>${late > 0 ? `was due ${dayName(dueOn)} · ${late} day${late === 1 ? '' : 's'} ago` : 'due today'}</span></div>
      ${open === x.key ? html`<div class="ckbtns">
          <button class="btn sm" onClick=${() => extend(x, R.addDays(td, 1))}>+1 day · ${dayName(R.addDays(td, 1))}</button>
          <button class="btn sm" onClick=${() => extend(x, R.addDays(td, 3))}>+3 days · ${dayName(R.addDays(td, 3))}</button>
          <input type="date" class="ckdate" min=${R.addDays(td, 1)} value=${pick} onInput=${(e) => setPick(e.target.value)} />
          <button class="btn sm primary" disabled=${!pick} onClick=${() => extend(x, pick)}>Move</button>
          <button class="link small" onClick=${() => setOpen(null)}>Cancel</button></div>`
      : html`<div class="ckbtns">
          <button class="btn sm primary" onClick=${() => done(x)}>${x.task ? 'Done' : 'Yes, done'}</button>
          ${x.task ? html`<button class="btn sm" onClick=${() => { setPick(''); setOpen(x.key); }}>Need more time</button>` : html`<button class="btn sm" onClick=${() => tomorrow(x)}>Ask me tomorrow</button>`}
          <button class="btn sm ghost" onClick=${() => skip(x)}>${x.task ? 'Not doing it' : 'Not needed'}</button></div>`}
    </div>`; })}
    ${compact && due.length > show.length && html`<div class="tiny muted">+ ${due.length - show.length} more on the Plan page</div>`}
  </section>`;
}

function PlanStrip({ data, setView }) {
  const plan = planOf(data), td = R.today();
  const needs = data.products.filter((p) => !p.archived).map((p) => ({ p, st: productStatus(data, p, plan) })).filter((x) => x.st.flag[0] === 'NEEDS NEW ADS');
  const live = data.products.filter((p) => data.tests.some((t) => t.product_id === p.id && t.status === 'active' && t.stage === 1));
  const items = plan.steps.filter((s) => s.kind !== 'task').map((s) => ({ s, d: stepDates(s, plan, data) })).filter((x) => x.d.b >= td && !(x.d.a <= td && x.s.pid && live.some((p) => p.id === x.s.pid))).sort((a, b) => a.d.a.localeCompare(b.d.a)).slice(0, 4);
  return html`<section class="panel plstrip">
    ${needs.map((x) => html`<div class="plneed"><span class="chip t-fail">NEEDS NEW ADS</span><span class="small"><b>${x.p.name} needs new tests.</b> ${x.st.nc.checks.filter((c) => c[0]).map((c) => c[1].toLowerCase()).join(', ')}.${x.st.next ? ` Your plan tests it ${x.st.next.s.when ? 'later' : 'on ' + mdLabel(x.st.next.d.a)}.` : ' It isn’t in the plan for testing.'}</span></div>`)}
    <div class="row small" style="gap:8px;flex-wrap:wrap"><span class="tiny muted" style="letter-spacing:.08em">PLAN</span>
      ${live.length > 0 && html`<b style=${`color:${PLAN_COL[live[0].kind] || ''}`}>Now: ${live.map((p) => p.name).join(' + ')} testing</b><span class="muted">→</span>`}
      ${items.map((x, i) => html`<b style=${`color:${x.s.kind === 'sale' ? PLAN_COL.sale : PLAN_COL[pKind(data, x.s.pid)] || ''}`}>${x.s.kind === 'sale' ? x.s.name || 'Sale' : pName(data, x.s.pid)} ${x.s.when ? 'when ' + pName(data, x.s.when.pid) + ' is stable' : x.d.a <= td ? 'now' : mdLabel(x.d.a)}</b>${i < items.length - 1 ? html`<span class="muted">→</span>` : ''}`)}
      <span class="spacer"></span><button class="link small" onClick=${() => setView('plan')}>Open plan ›</button></div></section>`;
}

function More(ctx) {
  const { data, reload, say, setView, look, setLook } = ctx;
  const [prog, setProg] = useState(null);
  const already = data.ads.some((a) => a.history && a.history.importId);
  const exportAll = async () => {
    const all = await be.loadAll();
    const blob = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), ...all }, null, 1)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `bureen-ad-lab-${R.today()}.json`; document.body.appendChild(a); a.click(); a.remove();
  };
  const runImport = async (file) => {
    if (!file) return;
    setProg({ done: 0, total: 0, msg: 'Opening file…' });
    try { const r = await importHistory(file, be, data, (p) => setProg(p)); await reload(); setProg({ msg: `Imported ${r.added} new ad${r.added === 1 ? '' : 's'}${r.resorted ? `, re-sorted ${r.resorted}` : ''}.` }); say('History imported'); }
    catch (e) { setProg({ msg: 'Import failed: ' + e.message, error: true }); }
  };
  return html`
    <h1 style="font-size:30px">More</h1>
    ${STOCKS_READY && html`<section class="panel"><h2>Look</h2><p class="small muted" style="margin:0">Same pages, same numbers, same buttons. Only the style and some names change. Saved on this device.</p>
      <div class="looks">${[['classic', 'Classic', 'The look you have now'], ['stocks', 'Stocks', 'Portfolio, watchlist and a signal on every ad']].map(([k, l, d]) => html`<button type="button" class=${'lookopt lk-' + k + (look === k ? ' on' : '')} onClick=${() => setLook(k)}><span class="lookprev"></span><b>${l}${look === k ? ' ✓' : ''}</b><span class="small muted">${d}</span></button>`)}</div></section>`}
    <div class="grid2">
      <section class="panel"><h2>Angles</h2><p class="small muted" style="margin:0">How each angle and concept has done, with every ad that ran it.</p><div class="row"><button class="btn" onClick=${() => setView('angles')}>Open Angles</button></div></section>
      <${ZipAll} data=${data} />
      <section class="panel"><h2>Plan</h2><p class="small muted" style="margin:0">Which product gets the test slots and when, and which products need new ads.</p><div class="row"><button class="btn" onClick=${() => setView('plan')}>Open Plan</button></div></section>
      <section class="panel"><h2>Rules</h2><p class="small muted" style="margin:0">Testing rules, break-even and costs per product.</p><div class="row"><button class="btn" onClick=${() => setView('rules')}>Open Rules</button></div></section>
      <section class="panel"><h2>${navName('learn', 'Learnings')}</h2><p class="small muted" style="margin:0">Learnings, changes and every decision, per product.</p><div class="row"><button class="btn" onClick=${() => setView('learn')}>Open ${navName('learn', 'Learnings')}</button></div></section>
      <section class="panel"><h2>Import your ad history</h2>
        <p class="small muted" style="margin:0">Load the history file from Claude once: your past ads, images, verdicts and notes.</p>
        ${already && html`<div class="status good">History is imported. Importing a newer history file re-sorts ads you have not moved yourself.</div>`}
        <input type="file" accept=".zip" class="inp" onChange=${(e) => runImport(e.target.files[0])} />
        ${prog && html`<div class=${'status ' + (prog.error ? 'bad' : 'live')}>${prog.msg}${prog.total ? ` (${prog.done}/${prog.total})` : ''}</div>`}
      </section>
      <section class="panel"><h2>Backup</h2><p class="small muted" style="margin:0">Download everything as one file. Images stay in your storage.</p><div class="row"><button class="btn" onClick=${exportAll}>Export everything</button></div></section>
      <section class="panel"><h2>Install on your phone</h2><p class="small muted" style="margin:0">iPhone: open this page in Safari, tap Share, then Add to Home Screen. Android: Chrome menu, then Add to Home screen.</p></section>
      ${be.mock && html`<section class="panel"><h2>Test mode</h2><p class="small muted" style="margin:0">Test data lives only in this browser. Clearing it does not touch your real database.</p><div class="row"><button class="btn danger" onClick=${async () => { if (!confirm('Clear all test data in this browser?')) return; await be.reset(); location.reload(); }}>Clear test data</button></div></section>`}
      <section class="panel"><h2>Account</h2><div class="row"><button class="btn" onClick=${() => be.signOut()}>Sign out</button></div></section>
    </div>
    ${look === 'stocks' && html`<${SignalGlossary} />`}`;
}

render(html`<${App} />`, document.getElementById('app'));
