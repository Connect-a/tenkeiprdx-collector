import { vfxMaterialDeps } from '../render/vfx/vfx-material-deps.js';
import { assetStore } from '../../data/asset-store.js';
import { ensureIndexes } from '../../data/index-store.js';
import { assetRefs } from '../../data/asset-refs.js';
import { DIRS } from '../../core/dirs.js';
import { noteFailure } from '../../core/failures.js';

async function loadVfxNameMap() {
  try {
    return (await ensureIndexes()).assets.vfxByName || {};
  } catch (e) {
    noteFailure('VFX素材', '索引構築', e);
    return {};
  }
}

const _cache = new Map();
async function loadByName(name) {
  if (!name) return null;
  const norm = String(name).toLowerCase();
  if (_cache.has(norm)) return _cache.get(norm);
  const rel = assetRefs.findVfxRelByName(await loadVfxNameMap(), norm);
  const bytes = rel ? await assetStore.readAsset(DIRS.shared, rel) : null;
  const out = bytes ? { bytes, texByMatPid: await vfxMaterialDeps.forPrefab(norm, rel, bytes) } : null;
  if (out) _cache.set(norm, out);
  return out;
}

const loadVfxByCode = (code) => loadByName(assetRefs.getScenarioVfxName(code));
const loadVfxByKey = (key) => loadByName(key);

function preloadForFrames(frames) {
  const names = new Set();
  for (const fr of frames || []) {
    for (const e of fr.effects || []) {
      const n = assetRefs.getScenarioVfxName(e && e.code);
      if (n) names.add(n);
    }
    if (fr.ambient) names.add(fr.ambient);
  }
  for (const n of names) loadByName(n).catch((e) => noteFailure('VFX素材', '先読み ' + n, e));
}

export const vfxAssets = {
  loadVfxByCode,
  loadVfxByKey,
  preloadForFrames,
};
