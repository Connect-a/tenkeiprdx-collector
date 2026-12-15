import { collectionRepository } from '../../data/collection.js';
import { rosterState } from '../../data/roster-state.js';
import { XPOS_CATEGORIES } from '../../data/master-labels.js';
import { settings } from '../../core/settings.js';
import { getById, el, append } from '../../core/dom.js';
import { createRevealer } from '../../core/visibility.js';
import { playerState } from '../runtime/player-state.js';
import { loadRosterPrefs, rememberRosterPref as remember, characterComparer, rosterQuery } from '../runtime/roster-prefs.js';
import { TYPE_LABEL, REVISION_LABEL, spinnerHtml, kanaKey } from '../ui/ui-format.js';
import { toast } from '../ui/notifier.js';
import { navTo } from '../runtime/router-controller.js';
import { buildOnboard } from './onboarding-ui.js';
import { getPanel, focusPanelTarget } from '../runtime/panel-state.js';
import { hideRosterControls, groupHeading } from '../ui/panel-shell.js';
import { renderExScenes, resetExScenes, setThumbCache } from './exscene-view.js';
import { indexReady } from '../../data/index-store.js';
import { compareOfflineScripts } from '../../data/offline-revisions.js';
import { noteFailure } from '../../core/failures.js';

const AFFILIATION_ORDER = ['リーニャ', 'テーセツ', 'ジャハラ', 'クォンツィ', 'ジェネラス', 'ペイシェ', 'ヒューム', 'アンノウン'];
const RARITY_ORDER = ['UR', 'S', 'A', 'B'];
let filterMeta = {};
let renderSeq = 0;

const VERIFY_CONC = 8;
const verified = new Set();
const queue = [];
let draining = false;

async function verifyOne(folderKey) {
  const arr = playerState.dl;
  const i = arr.findIndex((x) => String(x.folderKey) === folderKey);
  if (i < 0 || !arr[i].handle) return;
  let fresh = null;
  try {
    fresh = await collectionRepository.scanFolderHandle(arr[i].handle, folderKey);
  } catch (e) {
    noteFailure('ロスター', 'カード再スキャンの1件', e);
  }
  if (!fresh) return;
  const old = arr[i].counts || {};
  arr[i] = { ...fresh, at: Date.now() };
  if (old.have !== fresh.counts.have || old.partial !== fresh.counts.partial) await updateCard(folderKey);
}

async function drainQueue() {
  if (draining) return;
  draining = true;
  while (queue.length) await Promise.all(queue.splice(0, VERIFY_CONC).map(verifyOne));
  draining = false;
}

const cardReveal = createRevealer({
  onReveal: (node) => {
    const fk = node.dataset.fk;
    if (!fk || verified.has(fk)) return;
    verified.add(fk);
    queue.push(fk);
  },
  onBatch: () => {
    if (queue.length) drainQueue();
  },
});

function watchCards(grid) {
  cardReveal.reset();
  cardReveal.watchAll([...grid.querySelectorAll('.rcard')].filter((card) => !verified.has(card.dataset.fk)));
}

function fillSelect({ selId, field, order, allLabel, current, onChange }) {
  const sel = getById(selId);
  if (!sel) return;
  sel.style.display = playerState.rosterKind === 'character' ? '' : 'none';
  const present = new Set(
    Object.values(filterMeta || {})
      .filter((m) => m.rosterKind === 'character' && m[field])
      .map((m) => m[field]),
  );
  const opts = order.filter((v) => present.has(v)).concat([...present].filter((v) => !order.includes(v)));
  sel.innerHTML = '';
  append(sel, [el('option', { value: '', text: allLabel }), ...opts.map((v) => el('option', { value: v, text: v }))]);
  sel.value = opts.includes(current) ? current : '';
  if (sel.value !== current) onChange(sel.value);
}

export function restoreRosterPrefs() {
  loadRosterPrefs();
  const search = getById('rosterSearch');
  if (search) search.value = playerState.rosterSearch || '';
  const own = getById('rosterOwn');
  if (own) own.querySelectorAll('.rf').forEach((b) => b.classList.toggle('active', b.dataset.rosterOwn === playerState.rosterOwn));
  setThumbCache(settings.get('exThumbCache'));
}

function buildExModeControls() {
  const cb = getById('exMode');
  const lbl = getById('exModeLabel');
  const row = getById('exFilterRow');
  const isChar = playerState.rosterKind === 'character';
  if (lbl) lbl.style.display = isChar ? '' : 'none';
  if (row) row.style.display = isChar && playerState.exMode ? '' : 'none';
  if (!cb || cb.dataset.bound) return;
  cb.dataset.bound = '1';
  cb.checked = !!playerState.exMode;
  const f0 = getById('exFavOnly');
  if (f0) f0.checked = !!playerState.exFavOnly;
  const c0 = getById('exCache');
  if (c0) c0.checked = !!settings.get('exThumbCache');
  cb.addEventListener('change', () => {
    remember('exMode', cb.checked);
    renderRoster();
  });
  const fav = getById('exFavOnly');
  if (fav)
    fav.addEventListener('change', () => {
      remember('exFavOnly', fav.checked);
      renderRoster();
    });
  const cache = getById('exCache');
  if (cache)
    cache.addEventListener('change', () => {
      settings.set('exThumbCache', cache.checked);
      setThumbCache(cache.checked);
      renderRoster();
    });
}

function buildSortControls() {
  const sel = getById('rosterSort');
  const descLbl = getById('rosterSortDescLabel');
  const show = playerState.rosterKind === 'character' ? '' : 'none';
  if (sel) sel.style.display = show;
  if (descLbl) descLbl.style.display = show;
  if (!sel || sel.dataset.bound) return;
  sel.dataset.bound = '1';
  sel.value = playerState.rosterSort;
  const d0 = getById('rosterSortDesc');
  if (d0) d0.checked = !playerState.rosterSortAsc;
  sel.addEventListener('change', () => {
    remember('rosterSort', sel.value);
    renderRoster();
  });
  const desc = getById('rosterSortDesc');
  if (desc)
    desc.addEventListener('change', () => {
      remember('rosterSortAsc', !desc.checked);
      renderRoster();
    });
}

function buildXposFilter() {
  const sel = getById('rosterXpos');
  if (!sel) return;
  sel.style.display = playerState.rosterKind === 'character' ? '' : 'none';
  if (sel.children.length > 1) return;
  append(
    sel,
    XPOS_CATEGORIES.map(([bit, name]) => el('option', { value: String(bit), text: name })),
  );
  sel.value = String(playerState.rosterXpos || 0);
  sel.addEventListener('change', () => {
    remember('rosterXpos', Number(sel.value) || 0);
    renderRoster();
  });
}

function populateFilterSelects(folderMeta) {
  filterMeta = folderMeta || {};
  fillSelect({ selId: 'rosterAffiliation', field: 'affiliation', order: AFFILIATION_ORDER, allLabel: '所属すべて', current: playerState.rosterAffiliation, onChange: (v) => remember('rosterAffiliation', v) });
  fillSelect({ selId: 'rosterRarity', field: 'rarity', order: RARITY_ORDER, allLabel: 'レアリティすべて', current: playerState.rosterRarity, onChange: (v) => remember('rosterRarity', v) });
}

const KIND_DEPS = {
  other: ['index'],
  other2d: ['index'],
  monster: ['index'],
  home: ['fs', 'index'],
  character: ['fs', 'owned', 'binlist', 'index'],
  main: ['fs', 'owned', 'binlist', 'index'],
  event: ['fs', 'owned', 'binlist', 'index'],
  special: ['fs', 'owned', 'binlist', 'index'],
  offline: ['fs', 'index'],
};

export async function renderRoster(opts) {
  const changed = opts && opts.changed;
  const target = (opts && opts.target) || null;
  if (changed) {
    const deps = KIND_DEPS[playerState.rosterKind] || KIND_DEPS.character;
    if (!changed.some((p) => deps.includes(p))) return;
  }
  const seq = ++renderSeq;
  const stale = () => seq !== renderSeq;
  const otherPanel = getPanel('other');
  const homePanel = getPanel('home');

  if (playerState.rosterKind !== 'character' || !playerState.exMode) {
    resetExScenes();
    getById('rosterGrid').className = 'rostergrid';
  }

  if (otherPanel && playerState.rosterKind !== 'other') otherPanel.reset();
  const o2 = getPanel('other2d');
  if (o2 && playerState.rosterKind !== 'other2d') o2.reset();
  const ep = getPanel('monster');
  if (ep && playerState.rosterKind !== 'monster') ep.reset();
  if (playerState.rosterKind === 'home') {
    if (homePanel) {
      await homePanel.render();
      if (stale()) return;
      focusPanelTarget(homePanel, target);
    }
    return;
  }
  if (playerState.rosterKind === 'item') {
    const itemPanel = getPanel('item');
    if (itemPanel) await itemPanel.render();
    return;
  }
  if (playerState.rosterKind === 'monster') {
    if (ep) {
      await ep.render();
      if (stale()) return;
      focusPanelTarget(ep, target);
    }
    return;
  }
  if (playerState.rosterKind === 'other2d') {
    if (o2) await o2.render();
    return;
  }
  if (playerState.rosterKind === 'other') {
    hideRosterControls();
    if (otherPanel) {
      await otherPanel.render(getById('rosterGrid'));
      if (stale()) return;
      focusPanelTarget(otherPanel, target);
    } else {
      getById('rosterGrid').innerHTML = '';
    }
    return;
  }

  const bulkBtn = getById('bulkOpen');
  if (bulkBtn) bulkBtn.textContent = `一括ダウンロード（${TYPE_LABEL[playerState.rosterKind] || ''}）`;
  const grid = getById('rosterGrid');
  if (!grid.children.length) grid.innerHTML = spinnerHtml();

  let folderMeta = {};
  try {
    ({ folderMeta } = await collectionRepository.folderModel());
  } catch (e) {
    noteFailure('ロスター', '描画', e);
    grid.innerHTML = '<div class="emptyrow">ロスターの描画に失敗しました</div>';
    getById('rostercount').textContent = '';
    return;
  }
  if (stale()) return;
  grid.innerHTML = '';
  populateFilterSelects(folderMeta);
  buildXposFilter();
  buildSortControls();
  buildExModeControls();

  let hasIndex = false;
  try {
    hasIndex = await indexReady();
  } catch (e) {
    noteFailure('ロスター', '描画', e);
    grid.innerHTML = '<div class="emptyrow">ロスターの描画に失敗しました</div>';
    getById('rostercount').textContent = '';
    return;
  }
  if (stale()) return;

  const showControls = playerState.fsGranted && hasIndex;
  const setD = (id, v) => {
    const node = getById(id);
    if (node) node.style.display = v;
  };

  if (!showControls) {
    for (const id of [
      'rosterSearchBox',
      'rosterType',
      'rosterOwn',
      'rosterAffiliation',
      'rosterRarity',
      'bulkOpen',
      'sharedDl',
      'rostercount',
      'rosterSortLbl',
      'rosterSort',
      'rosterSortDescLabel',
      'exModeLabel',
      'exFilterRow',
    ])
      setD(id, 'none');
  } else {
    for (const id of ['rosterSearchBox', 'rosterType', 'bulkOpen', 'sharedDl', 'rostercount']) setD(id, '');
    setD('rosterOwn', playerState.rosterKind === 'character' ? '' : 'none');
    for (const id of ['rosterSortLbl', 'rosterSort', 'rosterSortDescLabel', 'exModeLabel']) setD(id, playerState.rosterKind === 'character' ? '' : 'none');
  }

  if (!showControls) grid.appendChild(buildOnboard({ fsGranted: playerState.fsGranted, hasIndex }));
  if (!playerState.fsGranted) {
    getById('rostercount').textContent = '';
    return;
  }

  if (playerState.exMode && playerState.rosterKind === 'character') {
    await renderExScenes(grid);
    return;
  }

  const model = await rosterModel();
  if (stale()) return;
  const frag = document.createDocumentFragment();
  if (model.note) frag.appendChild(el('div', 'rnote', model.note));
  for (const g of model.groups) {
    const sections = g.sections || [{ title: '', items: g.items }];
    const n = sections.reduce((a, s) => a + s.items.length, 0);
    if (!n) continue;
    groupHeading(frag, `${g.title}（${n}）`);
    for (const s of sections) {
      if (!s.items.length) continue;
      if (s.title) frag.appendChild(el('div', 'rsub', `${s.title}（${s.items.length}）`));
      frag.appendChild(el('div', 'rostercards', cardVMs(s.items, { trim: s.trim }).map(rcard)));
    }
  }
  if (model.empty) frag.appendChild(el('div', 'emptyrow', model.empty));
  grid.appendChild(frag);
  getById('rostercount').textContent = model.summary;
  watchCards(grid);
}

export async function rosterModel() {
  const rosterKind = playerState.rosterKind;
  let items = [];
  try {
    items = await collectionRepository.rosterItems(rosterKind, { dl: playerState.dl, distSet: playerState.binlistScenes || new Set() });
  } catch (e) {
    items = [];
  }
  const f = rosterQuery();
  const fk = kanaKey(f);
  const byName = (a, b) => (a.displayName > b.displayName ? 1 : -1);
  const matchSearch = (it) => !f || kanaKey(it.displayName).includes(fk) || String(it.folderKey).includes(f);

  const summaryOf = (all) => `${all.filter((x) => rosterState.availableCount(x) > 0).length} / ${all.length}`;

  if (rosterKind === 'character') {
    const full = [];
    const partial = [];
    const unowned = [];
    for (const it of items) {
      if (playerState.rosterAffiliation && (it.affiliation || '') !== playerState.rosterAffiliation) continue;
      if (playerState.rosterRarity && (it.rarity || '') !== playerState.rosterRarity) continue;
      if (playerState.rosterOwn === 'owned' && !it.owned) continue;
      if (playerState.rosterOwn === 'unowned' && it.owned) continue;
      if (!matchSearch(it)) continue;
      if (!it.owned) (rosterState.distOnly(it) ? full : unowned).push(it);
      else if (rosterState.storyFull(it)) full.push(it);
      else partial.push(it);
    }
    const cmp = characterComparer(byName);
    full.sort(cmp);
    partial.sort(cmp);
    unowned.sort(cmp);
    return {
      rosterKind,
      groups: [
        { title: '★ 全ストーリー解放', items: full },
        { title: '解放途中', items: partial },
        { title: '未所持', items: unowned },
      ],
      summary: summaryOf([...full, ...partial, ...unowned]),
    };
  }

  if (rosterKind === 'offline') return buildOfflineRosterModel(items, matchSearch, summaryOf);

  if (rosterKind === 'special') {
    const bySub = {};
    for (const it of items) {
      if (!matchSearch(it)) continue;
      const sub = it.subType || '特別エピソード';
      (bySub[sub] = bySub[sub] || []).push(it);
    }
    const order = ['スペシャルエピソード', 'イベントエピソード', 'エクストラエピソード', '特別エピソード'];
    const subs = Object.keys(bySub).sort((a, b) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99));
    return {
      rosterKind,
      groups: subs.map((s) => ({ title: s, items: bySub[s].sort(byName) })),
      summary: summaryOf(Object.values(bySub).flat()),
    };
  }

  const byOrder = rosterState.byQuestId((x) => x.folderKey);
  const done = [];
  const progress = [];
  const locked = [];
  for (const it of items) {
    if (!matchSearch(it)) continue;
    const avail = rosterState.availableCount(it);
    (rosterState.storyFull(it) ? done : avail > 0 ? progress : locked).push(it);
  }
  done.sort(byOrder);
  progress.sort(byOrder);
  locked.sort(byOrder);
  return {
    rosterKind,
    groups: [
      { title: '★ 全クリア', sections: questSections(rosterKind, done) },
      { title: '進行中（クリア途中）', sections: questSections(rosterKind, progress) },
      { title: '未クリア', sections: questSections(rosterKind, locked) },
    ],
    summary: summaryOf([...done, ...progress, ...locked]),
  };
}

const OFFLINE_EMPTY = 'オフライン版のデータを取得できませんでした。サイドバーの「ダウンロード」から「索引を作り直す」を実行してください。';

async function buildOfflineRosterModel(items, matchSearch, summaryOf) {
  const compare = await compareOfflineScripts();
  const sorted = items.filter(matchSearch).sort((a, b) => a.sectionOrder - b.sectionOrder || a.chapterOrder - b.chapterOrder);
  const groups = new Map();
  for (const it of sorted) {
    const g = groups.get(it.group) || groups.set(it.group, new Map()).get(it.group);
    const s = g.get(it.section) || g.set(it.section, { title: it.section, items: [], trim: it.name }).get(it.section);
    s.items.push(it);
  }
  return {
    rosterKind: 'offline',
    groups: [...groups].map(([title, sections]) => ({ title, sections: [...sections.values()] })),
    summary: summaryOf(sorted),
    note: compare.uncompared ? `WebGL版の台本が保存先に無い ${compare.uncompared}話は、変更の有無を判定していません。` : '',
    empty: items.length ? '' : OFFLINE_EMPTY,
  };
}

const MINERVA = 'ミネルヴァのパワーアップロード';

function questSections(rosterKind, arr) {
  if (rosterKind === 'main') {
    const main = [],
      side = [],
      etc = [];
    for (const it of arr) (String(it.name).startsWith('メインシナリオ') ? main : String(it.name).startsWith('サイドストーリー') ? side : etc).push(it);
    return [
      { title: 'メインストーリー', items: main, trim: 'メインシナリオ' },
      { title: 'サイドストーリー', items: side, trim: 'サイドストーリー' },
      { title: 'その他', items: etc },
    ];
  }
  const mine = [],
    rest = [];
  for (const it of arr) (it.name === MINERVA ? mine : rest).push(it);
  return [
    { title: '', items: rest },
    { title: MINERVA, items: mine, trim: MINERVA },
  ];
}

function formatRevisionText(revisions) {
  return Object.keys(REVISION_LABEL)
    .filter((k) => revisions && revisions[k])
    .map((k) => REVISION_LABEL[k] + revisions[k])
    .join('・');
}

function buildOfflineCardVM(it, name) {
  return {
    folderKey: String(it.folderKey),
    rosterKind: it.rosterKind,
    name,
    active: true,
    full: false,
    byDist: false,
    hasDownload: !!it.hasDownload,
    partial: !!it.hasDownload && (it.counts.have || 0) < (it.counts.total || 0),
    status: formatRevisionText(it.revisions),
    shown: it.hasDownload ? it.counts.have : 0,
    total: it.counts.total || 0,
    locked: false,
  };
}

function formatCardName(it, opts) {
  let name = it.displayName;
  if (opts.trim && name.startsWith(opts.trim)) name = name.slice(opts.trim.length).trim();
  if (opts.suffix) name += '　' + opts.suffix;
  return name;
}

function cardVM(it, opts) {
  const kind = it.rosterKind;
  const name = formatCardName(it, opts);
  if (kind === 'offline') return buildOfflineCardVM(it, name);
  const isCharacter = kind === 'character';
  const isQuest = kind === 'main' || kind === 'event';
  const isSpecial = kind === 'special';
  const c = it.counts;
  const avail = rosterState.availableCount(it);
  const storyFull = rosterState.storyFull(it);
  return {
    folderKey: String(it.folderKey),
    rosterKind: kind,
    name,
    active: isCharacter ? !!it.owned : isSpecial ? !!it.hasDownload || avail > 0 : avail > 0,
    full: (isCharacter || isQuest) && storyFull,
    byDist: !rosterState.allOpen(it) && rosterState.distFull(it),
    hasDownload: !!it.hasDownload,
    partial: !!it.hasDownload && (c.have || 0) < (c.open || 0),
    status: isCharacter ? (it.level != null ? `Lv${it.level}` : '未所持') : isQuest ? (storyFull ? '全クリア' : c.open > 0 ? `${c.open}話クリア` : '未クリア') : avail > 0 ? '解放済み' : '未解放',
    shown: Math.max(avail, it.hasDownload ? c.have : 0),
    total: c.total || 0,
    locked: isSpecial && !avail,
  };
}

function cardVMs(items, opts) {
  const dup = new Map();
  for (const it of items) dup.set(it.displayName, (dup.get(it.displayName) || 0) + 1);
  return items.map((it) => cardVM(it, { trim: (opts || {}).trim, suffix: (dup.get(it.displayName) || 0) > 1 ? it.firstEpisodeTitle : '' }));
}

function rcard(vm) {
  const badge = !vm.hasDownload ? '' : vm.partial ? '<span class="rst part">一部DL済み</span>' : '<span class="rst dl">DL済</span>';
  const card = el('div', {
    class: 'rcard' + (vm.active ? '' : ' un') + (vm.hasDownload ? ' dl' : '') + (vm.full ? ' full' : '') + (vm.byDist ? ' distfull' : ''),
    html: `<span class="rdot ${vm.active ? 'own' : 'noown'}"></span><span class="rnm"></span><span class="rlv">${vm.status}</span><span class="rprog">${vm.shown}/${vm.total}</span>${badge}`,
    on: {
      click: () => {
        if (vm.locked) {
          toast('特別エピソードは解放制（購入/アイテム）です。未解放は取得できません（ゲームで解放済みの分のみDL可）。', 'err');
          return;
        }
        navTo(vm.rosterKind, vm.folderKey);
      },
    },
  });
  card.querySelector('.rnm').textContent = vm.name;
  card.dataset.fk = String(vm.folderKey);
  return card;
}

export async function updateCard(folderKey) {
  if (!playerState.rosterOpen) return;
  const grid = getById('rosterGrid');
  if (!grid) return;
  const old = grid.querySelector(`.rcard[data-fk="${CSS.escape(String(folderKey))}"]`);
  if (!old) return;
  let item = null;
  try {
    item = await collectionRepository.buildRosterItemFor(String(folderKey), { dl: playerState.dl, distSet: playerState.binlistScenes });
  } catch (e) {
    console.warn('[tp] カードを更新できませんでした', folderKey, e);
    return;
  }
  if (!item || item.rosterKind !== playerState.rosterKind) return;
  old.replaceWith(rcard(cardVM(item, {})));
}
