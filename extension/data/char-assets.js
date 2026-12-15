import { fileStore } from '../core/fsdir.js';
import { assetStore } from './asset-store.js';
import { ensureIndexes } from './index-store.js';
import { unityMesh } from '../unity/mesh.js';
import { unityDecode } from '../unity/decode.js';
import { DIRS } from '../core/dirs.js';
import { noteFailure } from '../core/failures.js';
const EMPTY_MAT = { materials: [], textures: [] };
const MAT_OPT = { keepCompressed: unityMesh.KEEP_DXT };

async function readBundle(handle, rel) {
  if (!rel || !handle) return null;
  return fileStore.readBytesUnder(handle, rel);
}

async function buildWeapons(read, list) {
  if (!unityMesh || !read) return [];
  const out = [];
  for (const w of list || []) {
    try {
      const mb = w.model ? await read(w.model) : null;
      if (!mb) continue;
      const matB = w.materials ? await read(w.materials) : null;
      const model = unityMesh.parseModelBundle(mb);
      if ((w.deps || []).length) await mergeMeshDeps(model, read, w.deps);
      out.push({ id: w.id, model, materials: matB ? unityMesh.parseMaterialBundle(matB, MAT_OPT) : EMPTY_MAT, slot: w.slot || 'wp_2', scale: w.scale || 1 });
    } catch (e) {
      noteFailure('キャラ資産', '武器モデルの1件', e);
    }
  }
  return out;
}

async function mergeMeshDeps(model, read, deps) {
  const has = (list, pathID) => (list || []).some((x) => String(x.pathID) === String(pathID));
  for (const rel of deps || []) {
    let dep = null;
    try {
      const bytes = await read(rel);
      if (bytes) dep = unityMesh.parseModelBundle(bytes);
    } catch (e) {
      noteFailure('キャラ資産', '武器依存の1件', e);
    }
    if (!dep) continue;
    for (const mesh of dep.meshes || []) if (!has(model.meshes, mesh.pathID)) model.meshes.push(mesh);
    for (const mat of dep.materials || []) if (!has(model.materials, mat.pathID)) model.materials.push(mat);
    if (!model.avatar && dep.avatar) model.avatar = dep.avatar;
    if (!(model.clips || []).length && (dep.clips || []).length) model.clips = dep.clips;
  }
  return model;
}

async function loadModelBundle(read, modelRel, meshDeps, opts = {}) {
  const mb = modelRel ? await read(modelRel) : null;
  if (!mb) return null;
  try {
    const model = unityMesh.parseModelBundle(mb);
    const missing = (model.renderers || []).some((r) => !model.meshes.find((m) => String(m.pathID) === String(r.meshPathID)));
    const depRead = opts.depRead ? async (rel) => (await read(rel)) || (await opts.depRead(rel)) : read;
    if (opts.always || missing || !(model.clips || []).length) await mergeMeshDeps(model, depRead, meshDeps);
    return model;
  } catch (e) {
    noteFailure('キャラ資産', 'モデル構築', e);
    return null;
  }
}

function missingTexPathIDs(mb) {
  const have = new Set((mb.textures || []).map((t) => t.pathID));
  const missing = new Set();
  for (const m of mb.materials || []) for (const pid of Object.values(m.texByName || {})) if (pid && !have.has(pid)) missing.add(pid);
  return missing;
}

async function fillMissingTextures(mb, read, matRel, siblingRels) {
  const missing = missingTexPathIDs(mb);
  if (!missing.size) return mb;
  for (const rel of siblingRels) {
    if (!rel || rel === matRel) continue;
    let extra = null;
    try {
      const bytes = await read(rel);
      if (!bytes) continue;
      extra = unityMesh.parseMaterialBundle(bytes, MAT_OPT);
    } catch (e) {
      noteFailure('キャラ資産', '材質の補完', e);
      continue;
    }
    for (const t of extra.textures || []) {
      if (!missing.has(t.pathID)) continue;
      mb.textures.push(t);
      missing.delete(t.pathID);
    }
    if (!missing.size) break;
  }
  return mb;
}

async function loadMaterialBundle(read, matRel, siblingRels) {
  const b = matRel ? await read(matRel) : null;
  if (!b) return EMPTY_MAT;
  try {
    const mb = unityMesh.parseMaterialBundle(b, MAT_OPT);
    return siblingRels && siblingRels.length ? await fillMissingTextures(mb, read, matRel, siblingRels) : mb;
  } catch (e) {
    noteFailure('キャラ資産', '材質の構築', e);
    return EMPTY_MAT;
  }
}

async function resolveWeaponList(folderKey, wmap) {
  const det = (await ensureIndexes()).master.characters[folderKey];
  return ((det && det.weapons) || [])
    .filter((w) => wmap[String(w.weaponId)])
    .map((w) => ({ ...wmap[String(w.weaponId)], id: String(w.weaponId), slot: w.slot, scale: w.scale }));
}

async function loadWeapons(handle, assets, folderKey) {
  const wmap = assets && assets.weapon;
  if (!wmap) return null;
  const out = await buildWeapons((rel) => readBundle(handle, rel), await resolveWeaponList(folderKey, wmap));
  return out.length ? out : null;
}

async function loadMouthAtlas(bytes) {
  if (!unityMesh) return null;
  try {
    let b = bytes;
    if (!b) {
      const g = (await ensureIndexes()).assets.globalAssets || {};
      if (g.mouthAtlas) b = await assetStore.readAsset(DIRS.shared, g.mouthAtlas);
    }
    return b ? unityMesh.parseMouthAtlas(b) : null;
  } catch (e) {
    noteFailure('キャラ資産', '口パク atlas', e);
    return null;
  }
}

async function load3d(cur, opts) {
  opts = opts || {};
  if (!unityMesh || !cur || !cur.handle) return null;
  const assets = (cur.meta || {}).assets || {};
  const folderKey = String(cur.folderKey || '');
  const modelPath = assets.model && (assets.model[folderKey] || assets.model[Object.keys(assets.model)[0]]);
  if (!modelPath) return null;
  const variations = Object.keys(assets.materials || {});
  const costume = opts.costume && variations.includes(opts.costume) ? opts.costume : variations.includes('default') ? 'default' : variations[0];
  const matPath = (assets.materials && assets.materials[costume]) || null;
  const modelBytes = await readBundle(cur.handle, modelPath);
  if (!modelBytes) return null;
  const matBytes = matPath ? await readBundle(cur.handle, matPath) : null;
  return {
    model: unityMesh.parseModelBundle(modelBytes),
    matBundle: matBytes ? unityMesh.parseMaterialBundle(matBytes, MAT_OPT) : EMPTY_MAT,
    weapons: await loadWeapons(cur.handle, assets, folderKey),
    mouthAtlas: await loadMouthAtlas(opts.mouthAtlasBytes),
    variations,
    costume,
  };
}

const UI_KEYS = ['height', 'weaponAttach', 'costume', 'auraPicker', 'motionVoice', 'auraBytes', 'auraTexMap', 'hidePartsUI', 'mainLight'];
const BATTLE_MAIN_LIGHT = { dir: [0, 1, 0], color: [0.9, 0.9, 0.9] };
function build3dOptions(loaded, master, ui) {
  const l = loaded || {},
    m = master || {},
    u = ui || {};
  const o = { mouthAtlas: l.mouthAtlas || null, weapons: l.weapons || null, attachments: m.attachments, attachmentColors: m.attachmentColors };
  for (const k of UI_KEYS) if (u[k] != null) o[k] = u[k];
  return o;
}

async function extractClips(handle, path) {
  if (!handle || !path) return [];
  const b = await fileStore.readBytesUnder(handle, path);
  if (!b) return [];
  try {
    return await unityDecode.extractVoiceClips(b);
  } catch (e) {
    noteFailure('キャラ資産', 'ボイスクリップ', e);
    return [];
  }
}

export const charAssets = { load3d, build3dOptions, BATTLE_MAIN_LIGHT, extractClips, buildWeapons, loadModelBundle, loadMaterialBundle, loadMouthAtlas };
