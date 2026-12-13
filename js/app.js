// 라우터와 목록·상세·설정 화면
import { db, requestPersist } from './db.js';
import {
  normalize, isHidden, title, colorLabel, styleLabel, satLines, blindScore, BLIND_KEYS, blindKeyLabel, bandLabel,
} from './model.js';
import { renderForm } from './form.js';
import { renderStats, renderCompare } from './stats.js';
import {
  exportJSON, importJSON, exportCSV, exportMarkdown, lastBackup, needsBackupReminder,
} from './backup.js';
import {
  getBudget, setMonthlyBudget, budgetFor, thisMonth, monthLabel, monthOf,
} from './budget.js';
import { causeEffectHTML, renderGlossary, typicalityHTML } from './study.js';
import { renderQuiz } from './quiz.js';
import { LABEL_TERMS, termNote } from '../data/label-terms.js';
import { t, hint, getLang, setLang, locale, LANGS } from './i18n.js';
import { formatKRW } from './money.js';
import { COLOR_KEYS, SAT } from '../data/wset-l2-sat.js';
import { esc, $, $$, toast } from './util.js';

const view = $('#view');
let leaveGuard = null; // 수정 중 이탈 확인
let lastHash = location.hash;

// 목록 필터 상태 (화면을 오가도 유지)
const filter = { q: '', color: '', blind: '', compare: false, picked: new Set() };

// 첫 화면 보기 방식: 'grid'(갤러리) 또는 'list'. 기기마다 기억
let layout = 'grid';
try { layout = localStorage.getItem('wine-layout') === 'list' ? 'list' : 'grid'; } catch { /* 무시 */ }

// 상세 화면 스와이프 순서 (갤러리에 보이던 순서) · 갤러리로 돌아올 때 스크롤 위치
let galleryOrder = [];
let galleryScroll = 0;

// 갤러리 타일: 사진이 없으면 와인 색 타일 위에 내가 적은 이름
function tileHTML(r) {
  const hidden = isHidden(r);
  const name = hidden ? title(r) : (r.info.name || title(r));
  return `<a class="tile ${r.info.color}${filter.picked.has(r.id) ? ' picked' : ''}" href="#/view/${r.id}" data-id="${r.id}" aria-label="${esc(title(r))}">
    ${r.photo ? `<img src="${r.photo}" alt="" loading="lazy" decoding="async">`
      : `<span class="tile-name">${hidden ? '🕵️<br>' : ''}${esc(name)}${!hidden && r.info.vintage ? `<small>${esc(r.info.vintage)}</small>` : ''}</span>`}
    ${r.photo && hidden ? '<span class="tile-badge left">🕵️</span>' : ''}
    ${r.personal.rating ? `<span class="tile-badge">★${r.personal.rating}</span>` : ''}
  </a>`;
}

// 월별로 묶은 갤러리 (최신이 위)
function galleryHTML(rows) {
  const groups = [];
  for (const r of rows) {
    const m = monthOf(r.info.date);
    if (!groups.length || groups.at(-1).m !== m) groups.push({ m, rows: [] });
    groups.at(-1).rows.push(r);
  }
  return groups.map((g) => `<section class="month">
    <h2 class="month-head">${esc(/^\d{4}-\d{2}$/.test(g.m) ? monthLabel(g.m) : t('gallery.noDate'))} <span class="muted">${g.rows.length}</span></h2>
    <div class="gallery">${g.rows.map(tileHTML).join('')}</div></section>`).join('');
}

function cardsHTML(rows) {
  return `<ul class="cards">${rows.map((r) => {
    const hidden = isHidden(r);
    const sc = r.blind.enabled && r.blind.revealed ? blindScore(r) : null;
    return `<li><a class="wine-card ${r.info.color}${filter.picked.has(r.id) ? ' picked' : ''}" href="#/view/${r.id}" data-id="${r.id}">
      ${r.photo ? `<img src="${r.photo}" alt="" loading="lazy">` : `<div class="swatch"></div>`}
      <div class="wc-body">
        <div class="wc-title">${esc(title(r))} ${!hidden && r.info.vintage ? `<span class="muted">${esc(r.info.vintage)}</span>` : ''}</div>
        <div class="wc-sub">${hidden ? esc(t('list.unrevealed')) : esc([r.info.grapes.join(', '), r.info.region || r.info.country].filter(Boolean).join(' · '))}</div>
        <div class="wc-meta">${esc(r.info.date)} · ${esc(colorLabel(r.info.color))}
          ${r.sat.conclusion.quality ? ` · ${esc(r.sat.conclusion.quality)}` : ''}
          ${r.personal.rating ? ` · ${'★'.repeat(r.personal.rating)}` : ''}
          ${sc ? ` · <span class="badge">${esc(t('list.blindScore', `${sc.correct}/${sc.total}`))}</span>` : ''}</div>
      </div></a></li>`;
  }).join('')}</ul>`;
}

async function renderList() {
  const all = (await db.all()).map(normalize);
  const q = filter.q.toLowerCase();
  const rows = all.filter((r) => {
    if (filter.color && r.info.color !== filter.color) return false;
    if (filter.blind === 'only' && !r.blind.enabled) return false;
    if (filter.blind === 'pending' && !isHidden(r)) return false;
    if (!q) return true;
    const hay = isHidden(r) ? [r.info.place, r.personal.notes] : [
      r.info.name, r.info.producer, r.info.region, r.info.country, r.info.vintage, ...r.info.grapes,
      ...r.sat.nose.aromas, r.personal.notes, r.info.place,
    ];
    return hay.join(' ').toLowerCase().includes(q);
  });

  galleryOrder = rows.map((r) => r.id);

  const banner = needsBackupReminder(all.length)
    ? `<div class="banner">💾 ${esc(t(lastBackup() ? 'backup.overdue' : 'backup.never'))} ${esc(t('backup.onlyHere'))}
        <button class="btn small" id="quick-backup">${esc(t('backup.now'))}</button></div>` : '';

  view.innerHTML = `
    ${banner}
    <div class="list-head">
      <div class="search-row">
        <input type="search" id="q" placeholder="${esc(t('search.ph'))}" value="${esc(filter.q)}">
        <button class="btn small ghost" id="layout-toggle" aria-label="${esc(t(layout === 'grid' ? 'gallery.toList' : 'gallery.toGrid'))}">${layout === 'grid' ? '☰' : '▦'}</button>
      </div>
      <div class="chips filters">
        ${[['', t('filter.all')], ...COLOR_KEYS.map((k) => [k, colorLabel(k)])].map(([k, l]) => `
          <button class="chip small${filter.color === k ? ' on' : ''}" data-color="${k}">${esc(l)}</button>`).join('')}
        <button class="chip small${filter.blind === 'only' ? ' on' : ''}" data-blind="only">${esc(t('filter.blind'))}</button>
        <button class="chip small${filter.blind === 'pending' ? ' on' : ''}" data-blind="pending">${esc(t('filter.pending'))}</button>
        <button class="chip small${filter.compare ? ' on' : ''}" id="compare-toggle">${esc(t('filter.compare'))}</button>
      </div>
    </div>
    ${filter.compare ? `<div class="compare-bar">${esc(t('compare.pick', filter.picked.size))}
      <button class="btn small primary" id="compare-go" ${filter.picked.size < 2 ? 'disabled' : ''}>${esc(t('compare.go'))}</button></div>` : ''}
    ${rows.length ? (layout === 'grid' ? galleryHTML(rows) : cardsHTML(rows))
      : `<div class="empty">${all.length ? esc(t('list.noMatch'))
        : `🍷<br>${esc(t('list.emptyTitle'))}<br><small>${esc(t('list.emptyHint'))}</small>`}</div>`}`;

  $('#q').oninput = (e) => {
    filter.q = e.target.value;
    clearTimeout(renderList.t);
    renderList.t = setTimeout(async () => { await renderList(); const el = $('#q'); el.focus(); el.setSelectionRange(el.value.length, el.value.length); }, 250);
  };
  view.onclick = async (e) => {
    const el = e.target.closest('button, a');
    if (!el) return;
    if (el.dataset.color !== undefined) { filter.color = el.dataset.color; renderList(); }
    else if (el.dataset.blind) { filter.blind = filter.blind === el.dataset.blind ? '' : el.dataset.blind; renderList(); }
    else if (el.id === 'layout-toggle') {
      layout = layout === 'grid' ? 'list' : 'grid';
      try { localStorage.setItem('wine-layout', layout); } catch { /* 무시 */ }
      renderList();
    }
    else if (el.id === 'compare-toggle') { filter.compare = !filter.compare; filter.picked.clear(); renderList(); }
    else if (el.id === 'compare-go') { location.hash = `#/compare?ids=${[...filter.picked].join(',')}`; }
    else if (el.id === 'quick-backup') { await doBackup(); renderList(); }
    else if (filter.compare && el.dataset.id) {
      e.preventDefault();
      if (filter.picked.has(el.dataset.id)) filter.picked.delete(el.dataset.id);
      else if (filter.picked.size < 4) filter.picked.add(el.dataset.id);
      else toast(t('compare.max'));
      renderList();
    }
  };
}

// 상세 맨 위 "한눈에 보기": 평점·가격·아로마·맛·구조감·후기
function summaryHTML(r) {
  if (isHidden(r)) return '';
  const p = r.personal;
  const i = r.info;
  const chips = (arr) => `<div class="chips">${arr.map((a) => `<span class="chip small static">${esc(a)}</span>`).join('')}</div>`;
  const structure = ['sweetness', 'acidity', 'tannin', 'body', 'finish']
    .filter((k) => r.sat.palate[k])
    .map((k) => { const f = SAT.palate.fields[k]; return `<span><small>${esc(hint(f) || f.label)}</small>${esc(r.sat.palate[k])}</span>`; });
  const rows = [
    p.rating && `<div class="sum-top"><div class="stars static">${'★'.repeat(p.rating)}${'☆'.repeat(5 - p.rating)}</div>
      ${p.verdict ? `<span class="verdict ${p.verdict}">${esc(t(`verdict.${p.verdict}`))}</span>` : ''}</div>`,
    !p.rating && p.verdict && `<p><span class="verdict ${p.verdict}">${esc(t(`verdict.${p.verdict}`))}</span></p>`,
    (i.price || i.shop) && `<p class="sum-price">💰 <b>${esc(formatKRW(i.price) || '')}</b> ${i.shop ? `<span class="muted">· ${esc(i.shop)}</span>` : ''}</p>`,
    r.sat.nose.aromas.length && `<h3>👃 ${esc(t('sum.aromas'))}</h3>${chips(r.sat.nose.aromas)}`,
    r.sat.palate.flavours.length && `<h3>👅 ${esc(t('sum.flavours'))}</h3>${chips(r.sat.palate.flavours)}`,
    structure.length && `<h3>⚖️ ${esc(t('sum.structure'))}</h3><div class="structure">${structure.join('')}</div>`,
    p.notes && `<h3>📝 ${esc(t('sum.review'))}</h3><p class="note">${esc(p.notes)}</p>`,
    p.learning && `<p class="learning">💡 ${esc(p.learning)}</p>`,
    p.rebuy && `<p class="small">${esc(t('note.rebuy', t(`rebuy.${p.rebuy}`)))}</p>`,
  ].filter(Boolean);
  return rows.length ? `<section class="card summary"><h2>${esc(t('sum.title'))}</h2>${rows.join('')}</section>` : '';
}

async function renderView(id) {
  const raw = await db.get(id);
  if (!raw) { view.innerHTML = `<p class="empty">${esc(t('notFound'))}</p>`; return; }
  const r = normalize(raw);
  const hidden = isHidden(r);
  const i = r.info;
  const sc = r.blind.enabled && r.blind.revealed ? blindScore(r) : null;
  const info = hidden ? [] : [
    [t('f.grapes'), i.grapes.join(', ')], [t('f.region'), [i.region, i.country].filter(Boolean).join(', ')],
    [t('f.spent'), formatKRW(i.spent)], [t('f.gi'), i.gi],
  ];
  if (!hidden) {
    info.push([t('f.climate'), i.climate && t(`climate.${i.climate}`)],
      [t('f.winemaking'), i.winemaking.map((k) => t(`wm.${k}`)).join(', ')], [t('f.ageing'), i.ageing && t(`ag.${i.ageing}`)]);
  }
  const terms = hidden ? [] : LABEL_TERMS.filter((row) => i.labelTerms.includes(row[0]));
  info.push([t('f.style'), [colorLabel(i.color), styleLabel(i.style), i.method && t(`method.${i.method}`)].filter(Boolean).join(' · ')], [t('f.date'), i.date],
    [t('f.place'), i.place], [t('f.companions'), i.companions]);

  // 스와이프 순서: 갤러리에서 왔으면 그 순서, 바로 들어왔으면 전체 기록 순서
  if (!galleryOrder.includes(id)) galleryOrder = (await db.all()).map((x) => x.id);
  const pos = galleryOrder.indexOf(id);
  const prev = galleryOrder[pos - 1];
  const next = galleryOrder[pos + 1];

  view.innerHTML = `
    <article class="detail">
      <div class="pager">
        <a class="btn small ghost" href="#/">‹ ${esc(t('gallery.back'))}</a>
        <span class="muted small">${pos + 1} / ${galleryOrder.length}</span>
        <span class="pager-arrows">
          <button class="btn small ghost" data-go="${prev || ''}" ${prev ? '' : 'disabled'} aria-label="${esc(t('gallery.prev'))}">‹</button>
          <button class="btn small ghost" data-go="${next || ''}" ${next ? '' : 'disabled'} aria-label="${esc(t('gallery.next'))}">›</button>
        </span>
      </div>
      ${r.photo ? `<img class="hero" src="${r.photo}" alt="${esc(t('photo.alt'))}">`
        : `<div class="hero-tile ${i.color}"><span>${esc(hidden ? title(r) : (i.name || title(r)))}</span></div>`}
      <h1>${esc(title(r))} ${!hidden && i.vintage ? `<span class="muted">${esc(i.vintage)}</span>` : ''}</h1>
      ${summaryHTML(r)}
      <dl class="info">${info.filter(([, v]) => v).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>

      ${hidden ? `<div class="banner">${esc(t('blind.inProgress'))}
        <a class="btn small primary" href="#/edit/${r.id}?reveal=1">${esc(t('blind.reveal'))}</a></div>` : ''}
      ${sc ? `<section class="card"><h2>${esc(t('blind.result', `${sc.correct}/${sc.total}`))}</h2>
        <ul class="score-summary">${BLIND_KEYS.map((k) => {
          const v = r.blind.result[k];
          const g = k.endsWith('Band') ? (r.blind.guess[k] && bandLabel(r.blind.guess[k])) : r.blind.guess[k];
          return `<li class="${v === true ? 'ok' : v === false ? 'ng' : 'na'}">${v === true ? '✓' : v === false ? '✗' : '–'} ${esc(blindKeyLabel(k))}: ${esc(g || '—')}</li>`;
        }).join('')}</ul></section>` : ''}

      ${terms.length ? `<section class="card"><h2>${esc(t('f.labelTerms'))}</h2><dl class="glossary">${terms.map((row) => `
        <dt>${esc(row[0])}</dt><dd>${esc(termNote(row, getLang()))}</dd>`).join('')}</dl></section>` : ''}
      ${hidden ? '' : causeEffectHTML(r)}
      ${hidden ? '' : typicalityHTML(r)}

      <section class="card sat"><h2>${esc(t('sat.note'))} <button class="btn small ghost" id="copy-sat">${esc(t('btn.copy'))}</button></h2>
        ${satLines(r).map((s) => `<h3>${s.label}${s.hint ? ` <span class="ko">${esc(s.hint)}</span>` : ''}</h3>
          ${s.rows.length ? `<dl>${s.rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>` : `<p class="muted small">${esc(t('notEntered'))}</p>`}`).join('')}
        ${r.sat.nose.notes ? `<p class="note">${esc(t('note.nose', r.sat.nose.notes))}</p>` : ''}
        ${r.sat.palate.notes ? `<p class="note">${esc(t('note.palate', r.sat.palate.notes))}</p>` : ''}
        ${r.sat.conclusion.reason ? `<p class="note">${esc(t('note.reason', r.sat.conclusion.reason))}</p>` : ''}
      </section>

      <div class="actions">
        ${!hidden && i.grapes[0] ? `<a class="btn ghost" href="#/compare?grape=${encodeURIComponent(i.grapes[0])}">${esc(t('compareSameGrape'))}</a>` : ''}
        <a class="btn primary" href="#/edit/${r.id}">${esc(t('btn.edit'))}</a>
      </div>
    </article>`;

  const art = $('.detail', view);
  const go = (to, dir) => {
    if (!to) return;
    art.classList.add(dir < 0 ? 'out-right' : 'out-left');
    // 뒤로 가기는 갤러리로 돌아가도록 기록을 쌓지 않고 바꿈
    setTimeout(() => location.replace(`#/view/${to}`), 120);
  };
  $('.pager-arrows', view).onclick = (e) => {
    const b = e.target.closest('[data-go]');
    if (b?.dataset.go) go(b.dataset.go, b.dataset.go === prev ? -1 : 1);
  };
  // 좌우 스와이프: 가로로 충분히 밀었을 때만 (세로 스크롤·가로 스크롤 표는 제외)
  let sx = null; let sy = 0;
  art.addEventListener('touchstart', (e) => {
    sx = e.target.closest('.table-wrap, .chips, input, textarea') || e.touches.length > 1 ? null : e.touches[0].clientX;
    sy = e.touches[0].clientY;
  }, { passive: true });
  art.addEventListener('touchend', (e) => {
    if (sx === null) return;
    const dx = e.changedTouches[0].clientX - sx;
    const dy = e.changedTouches[0].clientY - sy;
    sx = null;
    if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    if (dx < 0) go(next, 1); else go(prev, -1);
  }, { passive: true });

  $('#copy-sat').onclick = async () => {
    const text = [title(r), ...satLines(r).map((s) => `${s.label}: ${s.rows.map(([k, v]) => `${k} ${v}`).join('; ')}`)].join('\n');
    try { await navigator.clipboard.writeText(text); toast(t('toast.copied')); } catch { toast(t('toast.copyFail')); }
  };
}

async function doBackup() {
  try {
    const n = await exportJSON();
    if (n !== false) toast(t('toast.backedUp', n));
  } catch (e) { toast(t('toast.backupFail', e.message)); }
}

async function doMarkdown() {
  try {
    const n = await exportMarkdown();
    if (n !== false) toast(t('toast.md', n));
  } catch (e) { toast(t('toast.backupFail', e.message)); }
}

async function renderSettings() {
  const count = (await db.all()).length;
  const last = lastBackup();
  let persisted = null;
  try { persisted = await navigator.storage?.persisted?.(); } catch { /* 무시 */ }
  const est = await navigator.storage?.estimate?.().catch(() => null);
  if (!location.hash.startsWith('#/settings')) return; // 기다리는 사이 다른 화면으로 이동함
  const budget = getBudget();
  const storage = t(persisted ? 'storage.on' : persisted === false ? 'storage.off' : 'storage.unknown');

  view.innerHTML = `
    <h1>${esc(t('settings.title'))}</h1>
    <section class="card"><h2>${esc(t('settings.lang'))}</h2>
      <div class="chips" id="lang-chips">${LANGS.map(([k, l]) => `
        <button class="chip${getLang() === k ? ' on' : ''}" data-lang="${k}">${esc(l)}</button>`).join('')}</div>
    </section>
    <section class="card"><h2>${esc(t('settings.backup'))}</h2>
      <p>${t('backup.summary', { n: count, d: esc(last ? new Date(last).toLocaleDateString(locale()) : t('backup.none')) })}</p>
      <p class="muted small">${esc(t('backup.explain'))}</p>
      <div class="stack">
        <button class="btn primary" id="backup">${esc(t('backup.save'))}</button>
        <label class="btn"><input type="file" accept="application/json,.json" id="restore" hidden>${esc(t('backup.restore'))}</label>
        <button class="btn" id="csv">${esc(t('backup.csv'))}</button>
      </div>
    </section>
    <section class="card"><h2>${esc(t('md.section'))}</h2>
      <p class="muted small">${esc(t('md.explain'))}</p>
      <button class="btn primary" id="md">${esc(t('md.export'))}</button>
    </section>
    <section class="card"><h2>${esc(t('budget.settings'))}</h2>
      <p class="muted small">${esc(t('budget.explain'))}</p>
      <form id="budget-form" class="budget-form" onsubmit="return false">
        <label>${esc(t('budget.amount'))}<input type="number" inputmode="numeric" min="0" name="amount" value="${budgetFor(thisMonth(), budget) || ''}" placeholder="₩"></label>
        <button class="btn" id="budget-save">${esc(t('btn.save'))}</button>
      </form>
      <p class="muted small">${esc(t('budget.zeroHint'))}</p>
      ${budget.history.length ? `<h3>${esc(t('budget.history'))}</h3><ul class="plain small">${budget.history.map((h) => `
        <li>${esc(t('budget.from', { m: monthLabel(h.from), a: h.amount ? formatKRW(h.amount) : '—' }))}</li>`).join('')}</ul>` : ''}
    </section>
    <section class="card"><h2>${esc(t('install.title'))}</h2>
      <p class="small">${t('install.how')}</p>
      <p class="muted small">${esc(t('install.note'))}</p>
      <p class="small">${esc(t('storage.label'))}: <b>${esc(storage)}</b>
        ${est ? ` · ${esc(t('storage.usage', (est.usage / 1048576).toFixed(1)))}` : ''}</p>
    </section>
    <section class="card"><h2>${esc(t('danger.title'))}</h2>
      <button class="btn danger" id="wipe">${esc(t('danger.wipe'))}</button>
    </section>
    <p class="muted small center">${esc(t('footer'))}</p>`;

  $('#lang-chips').onclick = (e) => { const b = e.target.closest('[data-lang]'); if (b) changeLang(b.dataset.lang); };
  $('#backup').onclick = async () => { await doBackup(); renderSettings(); };
  $('#csv').onclick = async () => { const n = await exportCSV(); toast(t('toast.csv', n)); };
  $('#md').onclick = () => doMarkdown();
  $('#budget-save').onclick = () => {
    setMonthlyBudget($('#budget-form [name="amount"]').value);
    toast(t('budget.saved'));
    renderSettings();
  };
  $('#restore').onchange = async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try {
      const { added, updated, skipped } = await importJSON(f);
      toast(t('toast.restored', { a: added, u: updated, s: skipped }), 4000);
      renderSettings();
    } catch (err) { toast(t('toast.restoreFail', err.message), 4000); }
  };
  $('#wipe').onclick = async () => {
    if (!confirm(t('confirm.wipe', count))) return;
    const word = t('wipe.word');
    if (prompt(t('prompt.wipe', word)) !== word) return;
    await db.clear();
    toast(t('toast.wiped'));
    renderSettings();
  };
}

// index.html의 고정 문구 (탭바, 새 기록 메뉴 등)
function applyStaticText() {
  document.documentElement.lang = getLang();
  document.title = t('app.title');
  $$('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n); });
  $$('[data-i18n-aria]').forEach((el) => { el.setAttribute('aria-label', t(el.dataset.i18nAria)); });
  $('#lang-select').value = getLang();
}

function changeLang(l) {
  setLang(l);
  applyStaticText();
  // 작성 중인 기록은 입력 내용을 유지한 채 다시 그림
  if (leaveGuard?.rerender) leaveGuard.rerender();
  else route({ keepScroll: true });
}

async function route({ keepScroll = false } = {}) {
  if (leaveGuard && !keepScroll && !leaveGuard()) {
    history.replaceState(null, '', lastHash || '#/');
    return;
  }
  leaveGuard = null;
  const fromList = (lastHash || '#/').split('?')[0] === '#/' || lastHash === '';
  if (fromList) galleryScroll = window.scrollY;
  const fromView = lastHash.startsWith('#/view/');
  lastHash = location.hash;
  view.onclick = null; view.oninput = null; view.onchange = null; view.onkeydown = null;

  const [path, query = ''] = (location.hash.slice(1) || '/').split('?');
  const params = new URLSearchParams(query);
  const parts = path.split('/').filter(Boolean);

  $$('.tabbar a').forEach((a) => a.classList.toggle('on', a.getAttribute('href') === `#/${parts[0] || ''}`));
  const y = window.scrollY;

  try {
    switch (parts[0]) {
      case undefined: await renderList(); break;
      case 'new': leaveGuard = await renderForm(view, { blind: params.get('blind') === '1' }); break;
      case 'edit': leaveGuard = await renderForm(view, { id: parts[1], reveal: params.get('reveal') === '1' }); break;
      case 'view': await renderView(parts[1]); break;
      case 'stats': await renderStats(view); break;
      case 'compare': await renderCompare(view, params); break;
      case 'settings': await renderSettings(); break;
      case 'glossary': renderGlossary(view, params); break;
      case 'quiz': await renderQuiz(view); break;
      default: location.hash = '#/';
    }
  } catch (err) {
    console.error(err);
    view.innerHTML = `<p class="empty">${esc(t('error.generic', err.message))}</p>`;
  }
  window.scrollTo(0, keepScroll ? y : (parts[0] === undefined && fromView ? galleryScroll : 0));
}

window.addEventListener('hashchange', () => route());

$('#fab').onclick = (e) => {
  e.preventDefault();
  $('#new-menu').hidden = !$('#new-menu').hidden;
};
$('#new-menu').onclick = () => { $('#new-menu').hidden = true; };
// 상단은 좁아서 짧은 코드(KO/EN/RU)로, 설정 화면에는 전체 이름으로 표시
$('#lang-select').innerHTML = LANGS.map(([k, l]) => `<option value="${k}" aria-label="${esc(l)}">${k.toUpperCase()}</option>`).join('');
$('#lang-select').onchange = (e) => changeLang(e.target.value);

applyStaticText();
requestPersist();
route();

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}
