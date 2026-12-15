import { unityDecode } from '../unity/decode.js';
import { fileStore } from '../core/fsdir.js';
import { EPISODE_FILE } from '../core/assetpath/placement.js';
import { pool } from '../core/async.js';
import { DL_CONC } from './acquire/limits.js';
import { folderModel } from './folder-model.js';
import { characterMeta } from './character-meta.js';
import { offlineStory } from './offline-story.js';
import { noteFailure } from '../core/failures.js';

const OFFLINE_KIND = 'offline';
const EMPTY = { changed: new Set(), compared: 0, uncompared: 0 };

const toCanonicalJson = (v) => JSON.stringify(v, (k, x) => (typeof x === 'bigint' ? Number(x) : x));

function mapWebglSceneOwners(folderMeta) {
  const out = new Map();
  for (const [folderKey, meta] of Object.entries(folderMeta)) {
    if (meta.rosterKind === OFFLINE_KIND) continue;
    for (const ep of meta.episodes || []) {
      if (ep.linkTo) continue;
      for (const sid of ep.sceneBinIds || []) if (!out.has(String(sid))) out.set(String(sid), { folderKey, meta, episodeId: ep.episodeId });
    }
  }
  return out;
}

async function readWebglScene(owner, dirs) {
  if (!dirs.has(owner.folderKey)) {
    const name = characterMeta.displayName(owner.meta) || owner.folderKey;
    dirs.set(owner.folderKey, fileStore.getFolderDir(owner.folderKey, name, { create: false, kind: owner.meta.rosterKind }));
  }
  const dir = await dirs.get(owner.folderKey);
  return dir ? await fileStore.readBytesUnder(dir, EPISODE_FILE.scene(owner.episodeId, owner.sceneId)) : null;
}

async function compareScripts() {
  if (!(await offlineStory.hasFolderAccess())) return null;
  const scenes = await offlineStory.loadOfflineScenes();
  if (!scenes) return null;
  const owners = mapWebglSceneOwners((await folderModel()).folderMeta);
  const dirs = new Map();
  const result = { changed: new Set(), compared: 0, uncompared: 0 };
  const targets = [...scenes].filter(([sid]) => owners.has(sid));
  await pool(targets, DL_CONC.decode, async ([sid, scene]) => {
    let bytes = null;
    try {
      bytes = await readWebglScene({ ...owners.get(sid), sceneId: sid }, dirs);
    } catch (e) {
      noteFailure('オフライン版', 'WebGL版台本の読み込み', e);
    }
    if (!bytes || !bytes.length) {
      result.uncompared++;
      return;
    }
    result.compared++;
    if (toCanonicalJson(unityDecode.decodeSceneBin(bytes)[0]) !== toCanonicalJson(scene)) result.changed.add(sid);
  });
  return result;
}

let _compare = null;

async function settleCompare() {
  try {
    return await compareScripts();
  } catch (e) {
    noteFailure('オフライン版', 'WebGL版との比較', e);
    return null;
  }
}

export function compareOfflineScripts() {
  if (_compare) return _compare;
  const run = settleCompare().then((result) => {
    if (result) return result;
    if (_compare === run) _compare = null;
    return EMPTY;
  });
  _compare = run;
  return run;
}

export function invalidateOfflineCompare() {
  _compare = null;
}

export function resolveRevision(ep, changed) {
  if (ep.revision) return ep.revision;
  if ((ep.sceneBinIds || []).some((sid) => changed.has(String(sid)))) return 'changed';
  return null;
}
