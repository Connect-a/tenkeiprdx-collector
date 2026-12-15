import { unityMesh as MESH_MOD } from '../../unity/mesh.js';
import { assetStore, AREA } from '../../data/asset-store.js';
import { loadModel3d, disposeModel3d } from '../../engine/render/lazy.js';
import { makeRebuildLimiter } from '../../engine/render/gl-manager.js';
import { charAssets } from '../../data/char-assets.js';
import { DIRS } from '../../core/dirs.js';
import { assetAcquirer } from '../../data/acquire/acquire-assemble.js';
import { errText } from '../../core/messages.js';
import { splitLayout, clearView, entryCard, viewHeader, acquireBar, noteRow } from '../ui/panel-shell.js';
import { el } from '../../core/dom.js';
import { noteFailure } from '../../core/failures.js';
import { ensureIndexes } from '../../data/index-store.js';
import { buildIndexes } from '../../data/build-indexes.js';
import { createSkillFxView } from '../views/skillfx-view.js';

const CATEGORY = [
  { key: 'monster', label: 'モンスター' },
  { key: 'boss', label: 'ボス・敵キャラ' },
  { key: 'weapon', label: '武器' },
  { key: 'ally', label: '未分類' },
  { key: 'misc', label: '演出・その他' },
];

export function createOtherPanel(deps) {
  const { getById, collectionRepository, fileStore, escapeHtml, navTo, spinnerHtml, toast } = deps;
  let _model3d = null;
  const _glRebuildOk = makeRebuildLimiter(8000, 2);
  let _headers = {};
  let _listSig = '';
  let _ordered = [];
  let _have = new Set();
  let _fx = [];
  let _fxHave = new Set();
  const _skillFx = createSkillFxView();
  const _mouthCache = new Map();

  async function loadSharedFx() {
    const seen = new Map();
    let idx = null;
    try {
      idx = await ensureIndexes();
    } catch (e) {
      noteFailure('その他3D', '共通スキル索引', e);
      console.warn('[tp] 索引を読めませんでした', e);
    }
    for (const id of Object.keys((idx && idx.master.charSkills) || {})) {
      for (const e of buildIndexes.charSkillEffects(idx.master, idx.assets, id).shared) {
        if (e.vfxRel && !seen.has(e.effect)) seen.set(e.effect, e);
      }
    }
    _fx = [...seen.values()].sort((a, b) => (a.effect > b.effect ? 1 : -1));
    _fxHave = new Set();
    if (_fx.length) {
      try {
        const have = await assetStore.presentIds(
          DIRS.shared,
          _fx.map((e) => e.vfxRel),
        );
        _fxHave = new Set(have.keys());
      } catch (e) {}
    }
  }

  const fxReady = (e) => _fxHave.has(assetStore.idOf(e.vfxRel));

  async function openSharedFx(e) {
    const host = getById('otherView');
    if (!host) return;
    host.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    _model3d = disposeModel3d(_model3d);
    host.innerHTML = '';
    host.appendChild(viewHeader(`${e.effect}　[共通エフェクト]`, _fx, e, openSharedFx));
    const body = el('div');
    host.appendChild(body);
    if (!fxReady(e)) {
      noteRow(body, 'このエフェクトはまだダウンロードされていません。サイドバーの「共有リソースDL」から取得してください。');
      return;
    }
    try {
      await _skillFx.render([e], body, { dir: DIRS.shared, loadFbx });
    } catch (er) {
      noteRow(body, 'エフェクトを表示できませんでした。' + errText(er));
    }
  }
  function scrollToSection(name) {
    const h = _headers && _headers[name];
    if (h && h.scrollIntoView) setTimeout(() => h.scrollIntoView({ behavior: 'smooth', block: 'start' }), 0);
  }

  async function render(grid) {
    let list = await collectionRepository.otherList();
    let status = await collectionRepository.other3dStatus(list);
    _have = (status && status.have) || new Set();
    await loadSharedFx();
    const sig = list.length + ':' + (status ? status.ready + '/' + status.total : '') + ':' + _fx.length + '/' + _fxHave.size + ':' + list.map((e) => e.id).join(',');
    if (_listSig === sig && grid.querySelector('.otherlayout')) return;
    _listSig = sig;
    _model3d = disposeModel3d(_model3d);
    _skillFx.reset();
    grid.innerHTML = '';
    if (!list.length) {
      grid.appendChild(el('div', 'emptyrow', 'その他の3Dデータがありません。「索引を作り直す」を実行してからやり直してください。'));
      return;
    }
    const byCat = {};
    for (const c of CATEGORY) byCat[c.key] = [];
    for (const e of list) (byCat[e.category] || byCat.misc).push(e);
    const present = CATEGORY.filter((c) => byCat[c.key].length);
    getById('rostercount').textContent = `${(status && status.ready) || 0} / ${list.length}`;

    if (status && status.missing.length) grid.appendChild(dlBar(status));

    const { listCol } = splitLayout(grid, 'otherView', 'カードを選ぶとここに3D表示');

    const goto = (key) => () => {
      if (typeof navTo === 'function') navTo('other', key);
    };
    const navBtns = present.map((c) => el('button', { class: 'homenavlink', text: `${c.label} ${byCat[c.key].length}`, on: { click: goto(c.key) } }));
    if (_fx.length) navBtns.push(el('button', { class: 'homenavlink', text: `共通エフェクト ${_fx.length}`, on: { click: () => scrollToSection('skillfx') } }));
    listCol.appendChild(el('div', 'homenav', navBtns));

    _headers = {};
    _ordered = present.flatMap((c) => byCat[c.key]);
    for (const c of present) {
      const arr = byCat[c.key];
      const h = el('div', {
        class: 'rgroup',
        text: `${c.label}（${arr.length}）`,
        title: 'このセクションへ移動（リンク）',
        style: { cursor: 'pointer' },
        on: { click: goto(c.key) },
      });
      _headers[c.key] = h;
      listCol.appendChild(h);
      listCol.appendChild(el('div', 'rostercards', arr.map(card)));
    }
    if (_fx.length) {
      const h = el('div', 'rgroup', `共通エフェクト（${_fx.length}）`);
      _headers.skillfx = h;
      listCol.appendChild(h);
      listCol.appendChild(el('div', 'note dim', '複数のキャラが使うスキルエフェクトです。キャラ固有のものは、そのキャラの「イメージ」タブにあります。'));
      listCol.appendChild(
        el(
          'div',
          'rostercards',
          _fx.map((e) => entryCard({ name: e.effect, note: e.skillName || '', ready: fxReady(e), onClick: () => openSharedFx(e) })),
        ),
      );
    }
  }

  function dlBar(status) {
    return acquireBar({
      text: `3Dデータ未取得 ${status.missing.length}件（表示できるのは ${status.ready}/${status.models}体）`,
      label: 'その他3Dをダウンロード',
      acquire: (onProgress) => assetAcquirer.runOther3dDownload(onProgress),
      done: async (r) => {
        toast(`その他3Dを取得しました（新規${r.got}件・失敗${r.failed}件／全${r.total}件）`, r.failed ? 'err' : 'ok');
        _listSig = '';
        const grid = getById('rosterGrid');
        if (grid) await render(grid);
      },
    });
  }

  const card = (e) =>
    entryCard({
      name: e.name || '#' + e.id,
      note: e.name ? '#' + e.id : e.variation,
      ready: collectionRepository.other3dReady(e, _have),
      onClick: () => openModel(e),
    });

  async function openModel(e) {
    const host = getById('otherView');
    if (!host) return;
    _skillFx.reset();
    host.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    if (!collectionRepository.other3dReady(e, _have)) {
      host.innerHTML = '<div class="note" style="padding:8px">この3Dデータはまだダウンロードされていません。上の「その他3Dをダウンロード」から取得してください。</div>';
      return;
    }
    host.innerHTML = spinnerHtml('3Dを読み込み中…');
    try {
      _model3d = disposeModel3d(_model3d);
      const matRel = e.material;
      const model = await charAssets.loadModelBundle(grab, e.model, e.meshDeps);
      if (!model) {
        host.innerHTML = '<div class="note" style="padding:8px">3Dモデルのデータを読み込めませんでした。「その他3Dをダウンロード」でやり直してください。</div>';
        return;
      }
      let matBundle = await charAssets.loadMaterialBundle(grab, matRel, e.materials);
      const weapons = await charAssets.buildWeapons(grab, e.weapons);
      const mouthAtlas = e.mouth ? await grabMouth(e.mouth) : null;
      host.innerHTML = '';
      const catLabel = (CATEGORY.find((c) => c.key === e.category) || {}).label || '';
      host.appendChild(viewHeader(`${e.name || '#' + e.id}　#${e.id}　[${catLabel}]`, _ordered, e, openModel));
      const variants = (e.materialVariants || []).filter((mv) => _have.has(assetStore.idOf(mv.material)));
      if (variants.length > 1) {
        const sel = el(
          'select',
          {
            class: 'rgsel',
            on: {
              change: async () => {
                matBundle = await charAssets.loadMaterialBundle(grab, sel.value, e.materials);
                paint();
              },
            },
          },
          variants.map((mv) => el('option', { value: mv.material, text: mv.label })),
        );
        if (matRel) sel.value = matRel;
        host.appendChild(el('div', 'enemyvarrow', [el('span', 'note dim', `見た目（${variants.length}種）`), sel]));
      }
      const canvasHost = el('div');
      host.appendChild(canvasHost);
      const renderer = await loadModel3d();
      const paint = () => {
        _model3d = disposeModel3d(_model3d);
        const opts = charAssets.build3dOptions({ mouthAtlas, weapons }, e, { height: 440 });
        opts.onContextLost = () => (_glRebuildOk() ? (paint(), true) : false);
        opts.canFitOversize = true;
        const r = renderer.render(canvasHost, model, matBundle, opts);
        _model3d = r && r.dispose ? r : null;
        if (r && r.ok === false) {
          const reason = r.reason === 'no-meshes' || r.reason === 'no-renderable-unityMesh' ? `このモデル(#${e.id})は表示できる形状データを持っていません。` : '3Dを表示できませんでした。';
          noteRow(canvasHost, '⚠ ' + reason);
        }
      };
      paint();
    } catch (er) {
      host.innerHTML = '<div class="note" style="padding:8px">3D表示失敗: ' + escapeHtml(er && er.message ? er.message : String(er)) + '</div>';
    }
  }

  async function grab(rel) {
    if (!rel || !fileStore) return null;
    return assetStore.readIn(AREA.other, rel);
  }

  async function loadFbx(slot) {
    const s = await collectionRepository.fbxSlotAssets(slot);
    if (!s) return null;
    const model = await charAssets.loadModelBundle(s.read, s.model, s.meshDeps);
    if (!model) return null;
    const matBundle = await charAssets.loadMaterialBundle(s.read, s.material, s.materials);
    const weapons = s.weapons.length ? await charAssets.buildWeapons(s.read, s.weapons) : null;
    const renderer = await loadModel3d();
    const opts = charAssets.build3dOptions({ mouthAtlas: null, weapons: weapons && weapons.length ? weapons : null }, { attachments: s.attachments, attachmentColors: s.attachmentColors }, { mainLight: charAssets.BATTLE_MAIN_LIGHT });
    const built = renderer.buildInstance(model, matBundle, opts);
    if (!built || !built.ok) return null;
    if (built.update)
      try {
        built.update(0);
      } catch (e) {
        noteFailure('スキル演出', 'VFX付属モデルの初期姿勢', e);
      }
    built.cfgScale = s.scale;
    const rawSetClip = built.setClip;
    if (rawSetClip) built.setClip = (nm) => rawSetClip.call(built, nm, true);
    return built;
  }

  async function grabMouth(rel) {
    if (!rel) return null;
    if (_mouthCache.get(rel)) return _mouthCache.get(rel);
    let atlas = null;
    try {
      const b = await grab(rel);
      if (b) atlas = MESH_MOD.parseMouthAtlas(b);
    } catch (e) {
      noteFailure('その他3D', '口アトラスの解析', e);
    }
    if (atlas) _mouthCache.set(rel, atlas);
    return atlas;
  }

  function reset() {
    clearView('otherView', 'カードを選ぶとここに3D表示');
    _model3d = disposeModel3d(_model3d);
    _skillFx.reset();
    _listSig = '';
  }

  return { render, reset, scrollToSection };
}
