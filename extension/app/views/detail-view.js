import { collectionRepository } from '../../data/collection.js';
import { assetAcquirer } from '../../data/acquire/acquire-assemble.js';
import { episodeIdOf } from '../../data/character-meta.js';
import { characterMeta } from '../../data/character-meta.js';
import { getById, el } from '../../core/dom.js';
import { appendDetailInfo } from './detail-info.js';
import { xposNames } from '../../data/master-labels.js';
import { playerState } from '../runtime/player-state.js';
import { nameFix, chip, html, raw, spinnerHtml, REVISION_LABEL } from '../ui/ui-format.js';
import { closeRoster } from './roster-view.js';
import { folderHandle } from '../runtime/state-refresh.js';
import { getPanel } from '../runtime/panel-state.js';
import { revokeUrlMap } from '../../core/audio-url.js';
import { voiceOut } from '../panels/voice-out.js';
import { runDownload } from './download-ui.js';
import { resetLineSearch } from './line-search.js';
import { renderVoiceGallery } from './voice-gallery.js';
import { applyKindTabs, resetVisualPanel, switchTab } from './shell-ui.js';
import { toast } from '../ui/notifier.js';
import { navTo } from '../runtime/router-controller.js';
import { migrateR18Episodes } from '../../data/acquire/r18-migrate.js';
import { noteFailure } from '../../core/failures.js';
import { getVisibleSections } from '../runtime/router.js';

const ROUTING_KINDS = [
  ['', '背景'],
  ['bgm:', 'BGM'],
  ['se:', 'SE'],
  ['vfx:', 'VFX'],
];

function splitRoutingEntry(u) {
  const hit = ROUTING_KINDS.find(([prefix]) => prefix && u.startsWith(prefix));
  if (!hit) return [ROUTING_KINDS[0][1], u];
  return [hit[1], u.slice(hit[0].length)];
}

function renderEpisodes(m) {
  const box = getById('eplist');
  box.innerHTML = '';
  const eps = m.episodes || [];
  if (!eps.some((e) => e.have !== 'none')) {
    box.innerHTML = '<div class="emptyrow">取得済みの話がありません。「再DL」で取得してください。</div>';
    return;
  }

  let curChapter = m.chapter || null;
  for (const ep of eps) {
    if (ep.chapter && ep.chapter !== curChapter) {
      curChapter = ep.chapter;
      box.appendChild(el('div', 'epchapter', ep.chapter));
    }
    const naLabel = ep.gate === 'locked' ? (m.rosterKind === 'main' || m.rosterKind === 'event' ? '未クリア' : '未解放') : '未取得';
    const playable = ep.have !== 'none' || !!ep.linkTo;
    const row = el('div', {
      class: 'eprow' + (playable ? '' : ' na'),
      data: { epid: String(episodeIdOf(ep)) },
      html: html`<span class="lbl">${ep.label || ''}</span><span class="ti"></span><span class="cats"></span><span class="epid">#${episodeIdOf(ep)}</span
        ><span class="vc"
          >${ep.linkTo ? 'R18版' : ep.have !== 'none' ? ep.lineCount + '行' + (ep.voiced ? ' / 音声' + ep.voiced : '') + (ep.have === 'partial' ? ' / 続き未取得' : '') : naLabel}</span
        >`,
    });
    row.querySelector('.ti').textContent = ep.title || '';
    if (REVISION_LABEL[ep.revision]) row.querySelector('.cats').appendChild(el('span', 'eprev ' + ep.revision, REVISION_LABEL[ep.revision]));
    for (const n of xposNames(ep.xpos)) row.querySelector('.cats').appendChild(el('span', 'epcat', n));
    if (playable) {
      row.addEventListener('click', () => {
        const sp = getPanel('story');
        if (sp && sp.cancelAutoNext) sp.cancelAutoNext();
        navTo(playerState.rosterKind || 'character', String(m.id || playerState.viewKey()), { section: 'story', epId: String(episodeIdOf(ep)), replace: true });
      });
    }
    box.appendChild(row);
  }
}

function formatDownloadCount(m) {
  const eps = (m.episodes || []).filter((e) => !e.linkTo);
  const avail = eps.filter((e) => e.have !== 'none').length;
  return `取得 ${avail}/${eps.length}話${m.builtAt ? '・DL ' + new Date(m.builtAt).toLocaleString('ja-JP') : ''}`;
}

export function hasPlayableEpisodes(m) {
  return !!(m && (m.episodes || []).some((e) => e.have !== 'none'));
}

export function refreshOpenEpisodes(folderKey) {
  const cur = playerState.cur;
  if (!cur || cur.folderKey !== String(folderKey)) return null;
  const pending = cur.epLoad || Promise.resolve();
  cur.epLoad = pending.then(() => loadEpisodes(cur, { keepView: true }));
  return cur.epLoad;
}

function renderEpisodesKeepingView(full) {
  const box = getById('eplist');
  const selected = box.querySelector('.eprow.sel');
  const selectedId = selected ? selected.dataset.epid : null;
  const scrollTop = box.scrollTop;
  renderRoutingWarning(full);
  renderEpisodes(full);
  const storyPanel = getPanel('story');
  if (selectedId && storyPanel) storyPanel.selectEpisodeRow({ episodeId: selectedId });
  box.scrollTop = scrollTop;
  const count = getById('charHead').querySelector('.note .dim');
  if (count) count.textContent = formatDownloadCount(full);
}

export async function openCharacter(folderKey) {
  const gen = playerState.setNav(folderKey);
  closeRoster();
  const storyPanel = getPanel('story');
  if (storyPanel) storyPanel.reset();
  resetVisualPanel();
  voiceOut.stop();
  if (playerState.cur && playerState.cur.voiceUrls) revokeUrlMap(playerState.cur.voiceUrls);

  const imagePanel = getPanel('image');
  if (imagePanel && imagePanel.resetForCharacter) imagePanel.resetForCharacter();
  const handle = folderHandle(folderKey);
  if (!handle) return;

  try {
    const { folderMeta } = await collectionRepository.folderModel();
    await migrateR18Episodes(folderKey, (folderMeta[String(folderKey)] || {}).episodes);
  } catch (e) {
    noteFailure('キャラ詳細', 'R18エピソード移行', e);
  }

  let m = null;
  try {
    m = await assetAcquirer.charMeta(folderKey);
  } catch (e) {
    noteFailure('キャラ詳細', 'メタ読み込み', e);
    getById('empty').style.display = '';
    getById('detail').style.display = 'none';
    toast('キャラ詳細の読み込みに失敗しました', 'err');
    return;
  }
  if (playerState.isStale(gen)) return;
  if (!m) m = { name: folderKey, episodes: [] };

  playerState.cur = { folderKey: String(folderKey), handle, meta: m, voiceUrls: new Map() };

  getById('empty').style.display = 'none';
  getById('detail').style.display = '';
  getById('dlbar').style.display = 'none';
  getById('playwrap').style.display = '';

  getById('charHead').innerHTML = html`<div class="charhead-top">
    <h2>${raw(chip(m.rosterKind))} ${nameFix(characterMeta.displayName(m) || folderKey)} <span class="hint">#${folderKey}</span></h2>
    <button class="btn xs" id="reDl">再DL</button>
    <span class="note"><span class="dim">${formatDownloadCount(m)}</span></span>
  </div>`;

  getById('reDl').addEventListener('click', () => runDownload(String(folderKey), getById('reDl')));

  await appendDetailInfo(folderKey, m.rosterKind);
  if (playerState.isStale(gen)) return;
  resetLineSearch();
  renderVoiceGallery();
  applyKindTabs(m.rosterKind);
  return true;
}

function ensureEpisodes(folderKey) {
  const cur = playerState.cur;
  if (!cur) return null;
  const key = String(folderKey || cur.folderKey || '');
  if (!key || key !== String(cur.folderKey)) return null;
  if (!cur.epLoad) cur.epLoad = loadEpisodes(cur, { keepView: false });
  return cur.epLoad;
}

function reloadEpisodes() {
  if (!playerState.cur) return null;
  playerState.cur.epLoad = null;
  return ensureEpisodes();
}

export async function showSection(folderKey, section, epId) {
  const key = String(folderKey);
  if (playerState.viewKey() !== key) return;
  switchTab(section);
  if (!getVisibleSections(playerState.rosterKind, section).includes('story')) {
    const imagePanel = getPanel('image');
    if (imagePanel && imagePanel.visualsReady) await imagePanel.visualsReady();
    if (playerState.viewKey() === key) ensureEpisodes(key);
    return;
  }
  await ensureEpisodes(key);
  if (playerState.viewKey() !== key || !epId) return;
  const eps = (playerState.cur.meta && playerState.cur.meta.episodes) || [];
  const ep = eps.find((e) => String(episodeIdOf(e)) === String(epId));
  if (!ep || (ep.have === 'none' && !ep.linkTo)) return;
  const row = getById('eplist').querySelector(`.eprow[data-epid="${CSS.escape(String(epId))}"]`);
  if (row) row.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  const storyPanel = getPanel('story');
  if (storyPanel) storyPanel.playEpisode(ep);
}

function renderRoutingWarning(m) {
  const head = getById('charHead');
  const old = head.querySelector('.routewarn');
  if (old) old.remove();
  const cp = m && m.completeness;
  if (!cp) return;
  const unresolved = (cp.sceneUnresolved || 0) + (cp.castUnresolved || 0) + (cp.sceneDlFailed || 0);
  if (!unresolved) return;
  const routing = m.routing || {};
  const counts = new Map(ROUTING_KINDS.map(([, label]) => [label, 0]));
  const items = [];
  for (const u of routing.unresolved || []) {
    const [k, name] = splitRoutingEntry(u);
    counts.set(k, counts.get(k) + 1);
    items.push([k, name]);
  }
  for (const u of routing.dlFailed || []) {
    const [k, name] = splitRoutingEntry(u);
    items.push([k + '（取得失敗）', name]);
  }
  for (const id of routing.unresolvedCast || []) items.push(['cast', String(id)]);
  const parts = [];
  for (const [label, n] of counts) if (n) parts.push(`${label}${n}`);
  if (cp.castUnresolved) parts.push(`cast${cp.castUnresolved}`);
  if (cp.sceneDlFailed) parts.push(`取得失敗${cp.sceneDlFailed}`);

  const detail = el(
    'div',
    { class: 'rw-detail', style: { display: 'none' } },
    items.map(([k, name]) => el('div', 'rw-item', [el('span', 'rw-kind', k), el('span', null, name)])),
  );
  const label = (open) => `⚠ 不足しているデータ ${unresolved}件（${parts.join('・')}） ${open ? '▼' : '▶'}`;
  const headEl = el('div', {
    class: 'rw-head',
    text: label(false),
    on: {
      click: () => {
        const open = detail.style.display === 'none';
        detail.style.display = open ? '' : 'none';
        headEl.textContent = label(open);
      },
    },
  });
  const castIds = routing.unresolvedCast || [];
  if (castIds.length) detail.appendChild(castRepairRow(castIds));
  head.appendChild(el('div', 'routewarn', [headEl, detail]));
}

function castRepairRow(ids) {
  const note = el('span', 'note dim');
  const btn = el('button', {
    class: 'btn xs primary',
    text: `不足している立ち絵を取得（${ids.length}体）`,
    on: {
      click: async () => {
        btn.disabled = true;
        try {
          const r = await assetAcquirer.runCastRepair(ids, (msg) => {
            note.textContent = msg;
          });
          if (r.noAsset.length) note.textContent += `／ゲーム側に立ち絵が無い ${r.noAsset.length}体（${r.noAsset.join(',')}）`;
          await reloadEpisodes();
        } catch (e) {
          note.textContent = e && e.message ? e.message : String(e);
          btn.disabled = false;
        }
      },
    },
  });
  return el('div', 'rw-fix', [btn, note]);
}

async function loadEpisodes(cur, { keepView }) {
  const seq = (cur.epSeq || 0) + 1;
  cur.epSeq = seq;
  const viewKey = playerState.viewKey();
  const box = getById('eplist');
  if (!keepView) {
    if (box) box.innerHTML = spinnerHtml('エピソードを読み込み中…');
    getById('stage').style.display = 'none';
  }
  let full = null;
  try {
    full = await assetAcquirer.charMetaFull(cur.folderKey);
  } catch (e) {
    noteFailure('キャラ詳細', '遅延エピソード読み込み', e);
  }
  if (playerState.viewKey() !== viewKey || playerState.cur !== cur || cur.epSeq !== seq) return;
  if (!full) {
    if (!keepView && box) box.innerHTML = '<div class="emptyrow">エピソードの読み込みに失敗しました</div>';
    return;
  }
  cur.meta = full;
  if (keepView) {
    renderEpisodesKeepingView(full);
    return;
  }
  renderRoutingWarning(full);
  renderEpisodes(full);
  getById('stage').style.display = 'none';
  getById('controls').style.display = 'none';
}
