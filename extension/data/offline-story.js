import { unityDecode } from '../unity/decode.js';
import { fileStore } from '../core/fsdir.js';
import { DIRS } from '../core/dirs.js';
import { SHARED_FILE, EPISODE_FILE } from '../core/assetpath/placement.js';
import { num } from '../core/bytes.js';
import { CFG } from '../config.js';
import { networkClient } from './network.js';
import { buildIndexes } from './build-indexes.js';
import { noteFailure } from '../core/failures.js';

const OFFLINE_KEY_PREFIX = 'offline_';

const TAG = { event: 18, location: 19, episode: 32 };
const EPISODE_SCENES_FIELD = 16;
const SCENE_ID_FIELD = 5;
const LOCATION_SHORT_FIELD = 15;
const EVENT_TYPE_GROUPS = { 24: 'メインストーリー', 25: 'サイドストーリー' };
const FINALE_SHORT = '終章';
const FINALE_SECTION_STEP = 0.5;
const ENV_PATH = '/api/Environment/EnvConfiguration';

const toSceneId = (v) => String(num(v));

function groupRowsByTag(rows) {
  const out = {};
  for (const r of rows) {
    if (!Array.isArray(r) || !Array.isArray(r[1])) continue;
    (out[num(r[0])] || (out[num(r[0])] = [])).push(r[1]);
  }
  return out;
}

function collectSceneIds(master) {
  const ids = new Set();
  const lists = [...Object.values(master.characters || {}), ...Object.values(master.questIndex || {}), ...Object.values(master.eventIndex || {})];
  for (const owner of lists) for (const ep of owner.episodes || []) for (const sid of ep.sceneBinIds || []) ids.add(String(sid));
  return ids;
}

function createSectionResolver(events, locShort) {
  const typeRank = Object.keys(EVENT_TYPE_GROUPS).map(Number);
  const rankOf = (ev) => typeRank.indexOf(ev.type) * 1000 + ev.order;
  return (q) => {
    const ev = events[q.event];
    const isFinale = q.episodes.every((e) => locShort[e.chapterId] === FINALE_SHORT);
    return {
      group: EVENT_TYPE_GROUPS[ev.type] || ev.name,
      section: isFinale ? FINALE_SHORT : ev.name,
      sectionOrder: rankOf(ev) + (isFinale ? FINALE_SECTION_STEP : 0),
    };
  };
}

function composeOfflineIndex(rows, webglMaster) {
  const byTag = groupRowsByTag(rows);
  const events = {};
  for (const p of byTag[TAG.event] || []) events[num(p[0])] = { name: String(p[1] || ''), type: num(p[2]), order: num(p[14]) || 0 };
  const locShort = {};
  for (const p of byTag[TAG.location] || []) locShort[num(p[0])] = String(p[LOCATION_SHORT_FIELD] || '');
  const known = collectSceneIds(webglMaster || {});
  const resolveSection = createSectionResolver(events, locShort);
  const cards = {};
  for (const [questKey, q] of Object.entries(buildIndexes.masterIndexes(rows).questIndex)) {
    if (!events[q.event]) continue;
    const episodes = q.episodes.filter((e) => !e.linkTo);
    cards[OFFLINE_KEY_PREFIX + questKey] = {
      eventId: q.event,
      name: q.name,
      order: q.order || 0,
      chapter: q.chapter || '',
      chapterOrder: q.chapterOrder || 0,
      ...resolveSection({ ...q, episodes }),
      episodes: episodes.map((e) => ({ ...e, revision: e.sceneBinIds.some((sid) => !known.has(String(sid))) ? 'new' : undefined })),
    };
  }
  return { cards };
}

function buildSceneMap(rows) {
  const out = new Map();
  for (const p of groupRowsByTag(rows)[TAG.episode] || []) for (const s of p[EPISODE_SCENES_FIELD] || []) if (Array.isArray(s)) out.set(toSceneId(s[SCENE_ID_FIELD]), s);
  return out;
}

async function fetchJson(url) {
  const r = await networkClient.fetchBytes(url);
  if (r.status !== 'ok') return null;
  return JSON.parse(new TextDecoder().decode(r.bytes));
}

async function resolveMasterUrls() {
  const urls = [];
  try {
    const env = await fetchJson(CFG.apiBase + ENV_PATH);
    const live = env && env.result && env.result.masterDataUrl;
    if (live) urls.push(live);
  } catch (e) {
    noteFailure('オフライン版', '環境設定の取得', e);
  }
  if (CFG.offlineMasterDataFallbackUrl && !urls.includes(CFG.offlineMasterDataFallbackUrl)) urls.push(CFG.offlineMasterDataFallbackUrl);
  return urls;
}

async function hasFolderAccess() {
  if (!(fileStore && fileStore.supported)) return false;
  try {
    return (await fileStore.permission({ request: false })) === 'granted';
  } catch (e) {
    noteFailure('オフライン版', '保存先の権限確認', e);
    return false;
  }
}

async function readFolderCopy() {
  if (!(await hasFolderAccess())) return null;
  try {
    const d = await fileStore.getDir(DIRS.master, { create: false });
    return d ? await fileStore.readBytesUnder(d, SHARED_FILE.offlineMaster) : null;
  } catch (e) {
    noteFailure('オフライン版', 'マスタの読み込み', e);
    return null;
  }
}

async function writeFolderCopy(bytes) {
  if (!(await hasFolderAccess())) return;
  try {
    const d = await fileStore.getDir(DIRS.master, { create: true });
    if (d) await fileStore.writeUnder(d, SHARED_FILE.offlineMaster, bytes);
  } catch (e) {
    noteFailure('オフライン版', 'マスタの保存', e);
  }
}

const decodeUsableRows = (bytes) => {
  if (!bytes || !bytes.length) return null;
  try {
    const rows = unityDecode.decodeMasterRows(bytes);
    return buildSceneMap(rows).size ? rows : null;
  } catch (e) {
    noteFailure('オフライン版', 'マスタの解読', e);
    return null;
  }
};

let _rows = null;
let _rowsLoad = null;

async function loadRowsFresh() {
  for (const url of await resolveMasterUrls()) {
    const bytes = await networkClient.fetchBytesRaw(url);
    const rows = decodeUsableRows(bytes);
    if (!rows) continue;
    await writeFolderCopy(bytes);
    return rows;
  }
  return decodeUsableRows(await readFolderCopy());
}

async function loadRowsCached() {
  return decodeUsableRows(await readFolderCopy()) || (await loadRowsFresh());
}

async function loadOfflineRows({ fresh } = {}) {
  if (_rows && !fresh) return _rows;
  if (!_rowsLoad) {
    _rowsLoad = (fresh ? loadRowsFresh() : loadRowsCached()).finally(() => {
      _rowsLoad = null;
    });
  }
  const rows = await _rowsLoad;
  if (rows) _rows = rows;
  return rows;
}

let _scenes = null;
let _scenesOf = null;

async function loadOfflineScenes() {
  const rows = await loadOfflineRows();
  if (!rows) return null;
  if (_scenesOf !== rows) {
    _scenes = buildSceneMap(rows);
    _scenesOf = rows;
  }
  return _scenes;
}

async function buildOfflineIndex(webglMaster, prog) {
  if (prog) prog('オフライン版のマスターデータを取得中…');
  const rows = await loadOfflineRows({ fresh: true });
  if (!rows) {
    noteFailure('オフライン版', 'マスタの取得', new Error('オフライン版のマスターデータを取得できませんでした'));
    return null;
  }
  try {
    return composeOfflineIndex(rows, webglMaster);
  } catch (e) {
    noteFailure('オフライン版', '一覧の組み立て', e);
    return null;
  }
}

async function writeOfflineScripts(dir, episodes, { overwrite } = {}) {
  const scenes = await loadOfflineScenes();
  if (!scenes) throw new Error('オフライン版のマスターデータを取得できませんでした');
  for (const ep of episodes || []) {
    for (const sid of ep.sceneBinIds || []) {
      const scene = scenes.get(String(sid));
      if (!scene) continue;
      const rel = EPISODE_FILE.scene(ep.episodeId, sid);
      if (!overwrite && (await fileStore.exists(dir, rel))) continue;
      await fileStore.writeUnder(dir, rel, unityDecode.encodeSceneBin(scene));
    }
  }
}

export const offlineStory = { composeOfflineIndex, buildOfflineIndex, loadOfflineScenes, writeOfflineScripts, hasFolderAccess };
