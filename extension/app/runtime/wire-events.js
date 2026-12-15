import { bulkDownloader } from '../../data/acquire/bulk.js';
import { fileStore } from '../../core/fsdir.js';
import { setManualOrigin } from '../../data/origin.js';
import { playerState } from './player-state.js';
import { rememberRosterPref, setRosterQuery } from './roster-prefs.js';
import { getById } from '../../core/dom.js';
import { getPanel } from './panel-state.js';
import { parseRoute, isTargetRoute } from './router.js';
import { setStageMax, updateCdnReset } from '../views/shell-ui.js';
import { navTo } from './router-controller.js';
import { navChar } from '../views/route-view.js';
import { renderRoster } from '../views/roster-ui.js';
import { runLineSearch } from '../views/line-search.js';
import { openBulk, closeBulk, startBulk, stopBulk, renderBulkCard, renderBulkBanner, refreshBulkTarget } from '../views/bulk-ui.js';
import { pickFolder } from '../views/fs-ui.js';
import { refreshLists } from './state-refresh.js';
import { toast, flashText } from '../ui/notifier.js';
import { runSharedDownload, sharedDlToast } from '../views/shared-notice.js';
import { networkClient } from '../../data/network.js';
import { settings } from '../../core/settings.js';
import { assetUrlOn } from '../../core/assetpath/paths.js';
import { ensureIndexes } from '../../data/index-store.js';

const probeRel = async () => {
  try {
    const idx = await ensureIndexes();
    const rel = Object.values(idx.assets.chibiIndex || {})[0] || (Object.values(idx.assets.assetIndex || {})[0] || {}).icon;
    if (rel) return rel;
  } catch (e) {}
  return 'base_catalog.json';
};

let lineSearchTimer = null;
let rosterSearchSaveTimer = null;
let bound = false;

const on = (id, type, fn) => getById(id).addEventListener(type, fn);
const onClick = (id, fn) => on(id, 'click', fn);
const eachIn = (id, sel, fn) => getById(id).querySelectorAll(sel).forEach(fn);

function bindNavigation() {
  document.querySelectorAll('.tab').forEach((t) =>
    t.addEventListener('click', () => {
      const id = playerState.viewKey();
      if (!id || t.classList.contains('active')) return;
      const name = t.dataset.tab;
      navTo(playerState.rosterKind || 'character', id, { section: name, epId: name === 'story' ? parseRoute().epId : null, replace: true });
    }),
  );
  const step = (d) => () => {
    const p = getPanel('story');
    if (p) p.go(d);
  };
  onClick('next', step(1));
  onClick('prev', step(-1));
  const backToRoster = () => navTo(playerState.rosterKind || 'character');
  onClick('homeTitle', backToRoster);
  onClick('backToRoster', backToRoster);
  onClick('prevChar', () => navChar(-1));
  onClick('nextChar', () => navChar(1));
  onClick('sidebarToggle', () => {
    const collapsed = !document.body.classList.contains('sbcollapsed');
    document.body.classList.toggle('sbcollapsed', collapsed);
    settings.set('sidebarCollapsed', collapsed);
  });
  onClick('scrollTopBtn', () => {
    const m = getById('main');
    if (m) m.scrollTo({ top: 0, behavior: 'smooth' });
    const sb = document.querySelector('.sidebar');
    if (sb) sb.scrollTo({ top: 0, behavior: 'smooth' });
    const r = parseRoute();
    if (!r.id || !isTargetRoute(r.rosterKind)) return;
    navTo(r.rosterKind, null, { replace: true });
  });
}

function bindRosterFilters() {
  on('rosterSearch', 'input', () => {
    setRosterQuery(getById('rosterSearch').value);
    clearTimeout(rosterSearchSaveTimer);
    rosterSearchSaveTimer = setTimeout(() => settings.set('rosterSearch', playerState.rosterSearch), 400);
    const panel = getPanel(playerState.rosterKind);
    if (panel && panel.applySearch) panel.applySearch();
    else renderRoster();
  });
  onClick('rosterSearchClear', () => {
    const input = getById('rosterSearch');
    input.value = '';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.focus();
  });
  on('lineSearch', 'input', () => {
    clearTimeout(lineSearchTimer);
    lineSearchTimer = setTimeout(runLineSearch, 200);
  });
  eachIn('rosterType', '.rf[data-roster-type]', (b) => b.addEventListener('click', () => navTo(b.dataset.rosterType)));
  for (const id of ['rosterAffiliation', 'rosterRarity']) {
    on(id, 'change', () => {
      playerState[id] = getById(id).value;
      settings.set(id, playerState[id]);
      renderRoster();
    });
  }
  eachIn('rosterOwn', '.rf', (b) =>
    b.addEventListener('click', () => {
      eachIn('rosterOwn', '.rf', (x) => x.classList.remove('active'));
      b.classList.add('active');
      rememberRosterPref('rosterOwn', b.dataset.rosterOwn);
      renderRoster();
    }),
  );
}

function bindBulk() {
  onClick('bulkOpen', openBulk);
  onClick('bulkClose', closeBulk);
  onClick('bulkStart', startBulk);
  onClick('bulkStop', stopBulk);
  onClick('bulkModal', (e) => {
    if (e.target === getById('bulkModal')) closeBulk();
  });
  onClick('bulkClear', async () => {
    await bulkDownloader.clear();
    await renderBulkCard();
    await renderBulkBanner();
    await refreshBulkTarget();
  });
}

function bindStage() {
  onClick('stageMax', () => setStageMax(!getById('stage').classList.contains('max')));
  onClick('storyProgBar', (e) => {
    const bar = getById('storyProgBar');
    const p = getPanel('story');
    if (!bar || !p || !p.jumpFrac) return;
    const rect = bar.getBoundingClientRect();
    if (rect.width <= 0) return;
    p.jumpFrac((e.clientX - rect.left) / rect.width);
  });
  onClick('stageZoomReset', () => {
    const p = getPanel('story');
    if (p && p.resetView) p.resetView();
  });
  onClick('stageMove', () => {
    const btn = getById('stageMove');
    const on = !btn.classList.contains('active');
    btn.classList.toggle('active', on);
    const p = getPanel('story');
    if (p && p.setMoveMode) p.setMoveMode(on);
  });
  onClick('storyReplay', () => {
    const p = getPanel('story');
    if (p && p.replayVoice) p.replayVoice();
  });
  onClick('stillToggle', () => {
    const p = getPanel('story');
    if (p && p.toggleStill) p.toggleStill();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && getById('stage').classList.contains('max')) setStageMax(false);
  });
}

function bindFolder() {
  onClick('fsPick', () => {
    pickFolder();
  });
  onClick('fsGrant', async () => {
    playerState.fsGranted = (await fileStore.permission({ request: true })) === 'granted';
    await refreshLists();
  });
}

async function probeCdn(base) {
  try {
    const r = await fetch(assetUrlOn(base, 'web', await probeRel()), { method: 'HEAD' });
    return { ok: r.ok, text: `HTTP ${r.status} ${r.ok ? 'OK（配信中）' : 'NG'}` };
  } catch (e) {
    return { ok: false, text: 'error: ' + (e && e.message ? e.message : e) };
  }
}

function bindCdnSettings() {
  on('cdnBase', 'input', updateCdnReset);
  onClick('cdnSave', async () => {
    const btn = getById('cdnSave');
    const out = getById('cdnOut');
    const v = (getById('cdnBase').value || '').trim().replace(/\/+$/, '');
    if (!v) {
      await setManualOrigin(null);
      out.textContent = '';
      flashText('cdnSaved', '自動に戻しました', 2500);
      updateCdnReset();
      return;
    }
    btn.disabled = true;
    out.textContent = '接続を確認中…';
    const r = await probeCdn(v);
    btn.disabled = false;
    out.textContent = `${v}\n${r.text}`;
    if (!r.ok) {
      toast('その配信元からは取得できなかったので保存しませんでした。自動取得のままです。', 'err');
      return;
    }
    await setManualOrigin(v);
    flashText('cdnSaved', '更新');
    updateCdnReset();
  });
  onClick('cdnReset', async () => {
    getById('cdnBase').value = '';
    await setManualOrigin(null);
    getById('cdnOut').textContent = '';
    updateCdnReset();
  });
  onClick('cdnTest', async () => {
    const out = getById('cdnOut');
    const base = (getById('cdnBase').value || '').trim().replace(/\/+$/, '') || (await networkClient.assetRootAuto());
    out.textContent = 'テスト中…';
    const r = await probeCdn(base);
    out.textContent = `${base}\n${r.text}`;
  });
}

function bindMaintenance() {
  onClick('sharedDl', async () => {
    const out = getById('sharedOut');
    out.style.display = '';
    getById('sharedDl').disabled = true;
    const o = await runSharedDownload((m) => {
      out.textContent = m;
    });
    sharedDlToast(o);
    if (!o.ok) out.textContent = o.message;
    getById('sharedDl').disabled = false;
  });
}

export function bind() {
  if (bound) return;
  bound = true;
  bindNavigation();
  bindRosterFilters();
  bindBulk();
  bindStage();
  bindFolder();
  bindCdnSettings();
  bindMaintenance();
}
