export const CFG = {
  apiBase: 'https://app-paripari-prod.tenkei-paradox.com',
  masterDataBase: 'https://cdne-paripari-prod.tenkei-paradox.com/master-data/',
  masterDataFallbackUrl:
    'https://cdne-paripari-prod.tenkei-paradox.com/master-data/production/masterdata_1786967983_1787688000_1.bin?sv=2021-10-04&se=2027-08-17T21%3A05%3A12Z&sr=b&sp=r&sig=PMrkK5zoAhQxj8l0DIqVH0o%2FLwjTU2XMXCHOG5dytts%3D',
  offlineMasterDataFallbackUrl:
    'https://cdne-paripari-prod.tenkei-paradox.com/master-data/production/offline/masterdata_o_1787716800_1794379172.bin?sv=2025-07-05&spr=https&st=2026-12-02T04%3A19%3A34Z&se=2027-12-03T04%3A19%3A00Z&sr=b&sp=r&sig=mU908igbu%2F7XQ0lf8TvdehBqaAgcPePwAEQmfwVEviA%3D',
  assetRootDefault: 'https://cdne-paripari-prod.tenkei-paradox.com/production/production0-864dc0b0-6f1a-4aaa-bb36-703600ea7966',
  staticsRootDefault: 'https://cdne-paripari-prod.tenkei-paradox.com/production/2ab0a221-a24a-4ba0-aac7-86aa5c9a1a0b-statics',
  receiverUrl: 'https://tenkeiprdx-collect.10bace.com',
  githubIssuesUrl: 'https://github.com/Connect-a/tenkeiprdx-collector/issues',
  githubReleasesUrl: 'https://github.com/Connect-a/tenkeiprdx-collector/releases/latest',
  updateManifestUrl: 'https://raw.githubusercontent.com/Connect-a/tenkeiprdx-collector/master/extension/manifest.json',
  catalogNames: [
    'base_catalog.json',
    'vfx_catalog.json',
    'assets_catalog.json',
    '3dModels_catalog.json',
    'pp_sounds_catalog.json',
    'pp_ui_catalog.json',
    'pp_sounds_data1_catalog.json',
    'pp_assets_data1_catalog.json',
    'pp_sounds_data2_catalog.json',
  ],
};
