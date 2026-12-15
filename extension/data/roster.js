import { folderModel } from './folder-model.js';
import { characterMeta } from './character-meta.js';
import { userStateService } from './user-state.js';
import { compareOfflineScripts, resolveRevision } from './offline-revisions.js';

function binlistEpisodesCovered(meta, distSet) {
  if (!meta || !distSet || !distSet.size) return 0;
  let n = 0;
  for (const ep of meta.episodes || []) {
    if (ep.linkTo) continue;
    const ids = ep.sceneBinIds || [];
    if (ids.length && ids.every((sid) => distSet.has(String(sid)))) n++;
  }
  return n;
}

const OPEN_EPISODES = {
  character: (episodes, ctx, level) => (level != null ? episodes.filter((e) => ctx.openEpisodes.has(String(e.episodeId))) : []),
  special: (episodes, ctx) => episodes.filter((e) => e.paidMasterId == null || ctx.paidUnlocked.has(String(e.paidMasterId))),
  offline: (episodes) => episodes,
};
const filterClearedEpisodes = (episodes, ctx) => episodes.filter((e) => ctx.clearedNodes.has(String(e.episodeId)));

function openEpisodeCount(meta, ctx, level) {
  const episodes = (meta.episodes || []).filter((e) => !e.linkTo);
  return (OPEN_EPISODES[meta.rosterKind] || filterClearedEpisodes)(episodes, ctx, level).length;
}

function countRevisions(episodes, ctx) {
  const out = { new: 0, changed: 0 };
  if (!ctx.offlineCompare) return out;
  for (const ep of episodes) {
    const r = resolveRevision(ep, ctx.offlineCompare.changed);
    if (r) out[r]++;
  }
  return out;
}

function buildRosterItem(folderKey, meta, ctx) {
  const key = String(folderKey);
  const isChar = meta.rosterKind === 'character';
  const episodes = (meta.episodes || []).filter((e) => !e.linkTo);
  const owned = isChar ? ctx.ownedLevels.has(key) : null;
  const level = owned ? ctx.ownedLevels.get(key) : null;
  const dl = ctx.dlMap.get(key) || null;
  return {
    folderKey: key,
    rosterKind: meta.rosterKind,
    apiType: meta.apiType,
    name: meta.name,
    title: meta.title || '',
    displayName: characterMeta.displayName(meta) || key,
    firstEpisodeTitle: (episodes[0] && episodes[0].title) || '',
    affiliation: meta.affiliation || '',
    rarity: meta.rarity || '',
    order: meta.order || 0,
    chapter: meta.chapter || '',
    chapterOrder: meta.chapterOrder || 0,
    subType: meta.subType || '',
    group: meta.group || '',
    section: meta.section || '',
    sectionOrder: meta.sectionOrder || 0,
    revisions: countRevisions(episodes, ctx),
    counts: {
      total: episodes.length,
      open: openEpisodeCount(meta, ctx, level),
      have: (dl && dl.counts && dl.counts.have) || 0,
      partial: (dl && dl.counts && dl.counts.partial) || 0,
      dist: binlistEpisodesCovered(meta, ctx.distSet),
    },
    owned,
    level,
    bwh: meta.bwh || null,
    hasDownload: !!dl,
    dl,
  };
}

const KIND_CONTEXT = {
  offline: async () => ({ offlineCompare: await compareOfflineScripts() }),
};
const loadNoKindContext = async () => ({});

async function rosterUserContext(rosterKind, opts) {
  const dlArr = Array.isArray(opts.dl) ? opts.dl : [];
  return {
    ...(await (KIND_CONTEXT[rosterKind] || loadNoKindContext)()),
    ownedLevels: await userStateService.ownedLevels(),
    paidUnlocked: await userStateService.unlockedPaidSet(),
    clearedNodes: await userStateService.clearedNodeSet(),
    openEpisodes: await userStateService.openEpisodeSet(),
    dlMap: new Map(dlArr.map((x) => [String(x.folderKey), x])),
    distSet: opts.distSet || null,
  };
}

export async function rosterItems(rosterKind, opts) {
  const { folderMeta } = await folderModel();
  const ctx = await rosterUserContext(rosterKind, opts || {});
  return Object.entries(folderMeta)
    .filter(([, meta]) => meta.rosterKind === rosterKind)
    .map(([folderKey, meta]) => buildRosterItem(folderKey, meta, ctx));
}

export async function buildRosterItemFor(folderKey, opts) {
  const { folderMeta } = await folderModel();
  const meta = folderMeta[String(folderKey)];
  if (!meta) return null;
  return buildRosterItem(folderKey, meta, await rosterUserContext(meta.rosterKind, opts || {}));
}
