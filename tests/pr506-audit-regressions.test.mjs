import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import {EventEmitter, once} from 'node:events';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {createAppUpdateService} from '../services/app-update.mjs';
import {appUpdatePanel} from '../src/app-update-view.mjs';
import {GITEE_REPOSITORY_URL, compareVersions, releasePageUrl, mirrorManifestName, mirrorPartName, setupFileName, deltaManifestName, deltaFileName} from '../src/core/app-update.mjs';
import {payloadManifest, installManifestText, INSTALL_MANIFEST} from '../scripts/installer-payload.mjs';
import {localDirectory} from '../services/game-installation.mjs';
import {buildAugmentDescriptions} from '../services/augments.mjs';
import {getBuild, buildRoleEvidence, rankedClientRoles} from '../src/core/builds.mjs';
import {RULE_CATALOG} from '../src/core/rules.mjs';
import {validateCatalog, configureCatalog, mergePersonal} from '../src/core/catalog.mjs';
import {catalogEntryRevision, createCatalogRevisionIndex} from '../src/core/catalog-choice.mjs';
import {createPairStatisticsIndex} from '../src/core/pair-statistics.mjs';
import {validateRunePage} from '../src/core/rune-page.mjs';
import {validHexAugmentStats} from '../src/core/hex-pool-evidence.mjs';
import {nextSkill} from '../src/core/skill-advice.mjs';
import {matchupPreparation, selectMatchupPreparation} from '../src/core/matchup-preparation.mjs';
import {roomBallotBoard} from '../src/core/room-ballot.mjs';
import {hexDraftProfile} from '../src/core/hex-draft-profiles.mjs';
import {hexHandbookAugments, hexHandbookAugmentEntries, hexAugmentAcquisition} from '../src/core/hex-acquisition.mjs';
import {deriveLocalHexRankings} from '../src/core/hex-rankings.mjs';
import {generateStatisticalHexPlays} from '../src/core/community-radar.mjs';
import {matchesRules} from '../src/core/match-history/filters.mjs';
import {championById, championIndex, augmentById, runeIndex} from '../src/core/client-dictionary.mjs';
import {createReferenceActionHandler} from '../src/controllers/reference-actions.mjs';
import {createRoomActionHandler} from '../src/controllers/room-actions.mjs';
import {createHistoryController} from '../src/match-history-controller.mjs';
import {matchHistoryView} from '../src/match-history-view.mjs';
import {hexAugmentRankingView} from '../src/hex-draft-view.mjs';
import {clientPreparationFingerprint} from '../src/client-preparation-view.mjs';
import {installAssets, getAssetGeneration} from '../src/ui.mjs';
import {createRoomService} from '../services/room.mjs';

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
import {selectBuildSource} from '../src/core/build-source.mjs';
import {OPPONENT_SCOPE_EVIDENCE, opponentBuildKey} from '../src/core/opponent-build-source.mjs';
const loadBundledGame = async () => {
 const game = JSON.parse(await fs.readFile(path.join(ROOT, 'data/game.json'), 'utf8'));
 const buildsFile = JSON.parse(await fs.readFile(path.join(ROOT, 'data/builds.json'), 'utf8'));
 const hexBuildsFile = JSON.parse(await fs.readFile(path.join(ROOT, 'data/hex-builds.json'), 'utf8'));
 const data = {...game, buildSources: buildsFile.entries || buildsFile, hexBuilds: hexBuildsFile.entries || hexBuildsFile};
 selectBuildSource(data);
 return data;
};

test('coordinator resume of paused Gitee full download preserves Gitee partial and avoids direct-fallback mislabel', async t => {
 const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'rb-gitee-resume-'));
 t.after(() => fs.rm(dir, {recursive: true, force: true}));
 const release = {version: '99.0.0', tag: 'v99.0.0', githubAvailable: true, giteeAvailable: true};
 const bin = crypto.randomBytes(64 * 1024);
 const parts = [bin.subarray(0, 32 * 1024), bin.subarray(32 * 1024)];
 const file = setupFileName(release.version);
 const manifest = {
  schema: 1, version: release.version, tag: release.tag, file, bytes: bin.length, sha256: sha(bin),
  parts: parts.map((b, i) => ({name: mirrorPartName(release.version, i), bytes: b.length, sha256: sha(b)})),
 };
 const hits = [];
 let failGithub = true;
 const server = http.createServer((req, res) => {
  const host = req.headers['x-orig-host'] || '';
  const name = req.url.split('/').at(-1);
  hits.push({host, name, range: req.headers.range || null});
  if (host === 'github.com' && failGithub) { res.writeHead(503); res.end(); return; }
  const map = new Map([
   [file, bin],
   [`SHA256SUMS-${release.version}.txt`, Buffer.from(`${sha(bin)}  ${file}\n`)],
   [mirrorManifestName(release.version), Buffer.from(JSON.stringify(manifest))],
   ...parts.map((b, i) => [manifest.parts[i].name, b]),
  ]);
  const body = map.get(name);
  if (!body) { res.writeHead(404); res.end(); return; }
  const start = Number(/^bytes=(\d+)-$/.exec(req.headers.range || '')?.[1] || 0);
  if (start) res.writeHead(206, {'Content-Range': `bytes ${start}-${body.length - 1}/${body.length}`, 'Content-Length': body.length - start});
  else res.writeHead(200, {'Content-Length': body.length});
  res.end(body.subarray(start));
 });
 server.listen(0, '127.0.0.1');
 await once(server, 'listening');
 t.after(async () => { server.closeAllConnections(); await new Promise(r => server.close(r)); });
 const service = createAppUpdateService({
  currentVersion: '1.0.0', tempDir: dir, storeFile: path.join(dir, 'app-update.json'),
  insecureHosts: ['github.com', 'gitee.com'],
  request: (url, {signal, headers, ...opts}, cb) => http.request({...opts, headers: {...headers, 'x-orig-host': url.hostname}, hostname: '127.0.0.1', port: server.address().port, path: url.pathname}, cb),
 });
 const {createAppUpdaterCoordinator} = await import('../electron/kernel/app-updater-coordinator.cjs');
 const handlers = new Map(), snapshots = [];
 const coordinator = createAppUpdaterCoordinator({
  guard: (k, fn) => handlers.set(k, fn),
  shell: {openPath: async () => ''},
  app: {getVersion: () => '1.0.0', quit: () => {}},
  updater: () => service,
  compareVersions, releasePageUrl,
  getState: () => ({preferences: {}}),
  isQuitting: () => false, markQuitting: () => {},
  publishProgress: s => snapshots.push(s),
  startBackgroundSweeps: false,
 });
 coordinator.setStatus({phase: 'available', release});
 // First attempt: GitHub fails -> falls back to Gitee -> pause after part 1
 const origDownload = service.download;
 let pausedOnce = false;
 service.download = (r, opts) => origDownload(r, {
  ...opts,
  onProgress: p => {
   opts.onProgress?.(p);
   if (!pausedOnce && p.via === 'gitee' && p.received >= parts[0].length) {
    pausedOnce = true;
    handlers.get('app-update-pause')();
   }
  },
 });
 const first = await handlers.get('app-update-download')();
 assert.equal(first.phase, 'paused');
 assert.equal(first.via, 'gitee');
 assert.equal(first.received, parts[0].length);

 // Now GitHub is back up, but resuming paused Gitee download via coordinator (which sets forceFull: true)
 // MUST resume Gitee part 2 instead of trying GitHub and wiping the Gitee partial!
 failGithub = false;
 service.download = origDownload;
 hits.length = 0;
 const done = await handlers.get('app-update-download')();
 assert.equal(done.phase, 'ready');
 assert.equal(done.record.via, 'gitee');
 assert.equal(done.record.fallback, false);
 assert.equal(hits.filter(h => h.host === 'github.com').length, 0, 'Must resume Gitee directly without hitting GitHub');
 assert.equal(hits.filter(h => h.name === manifest.parts[0].name).length, 0, 'Must not re-download verified Gitee part 1');
 const html = appUpdatePanel({version: '1.0.0', preferences: {}, update: done});
 assert.match(html, /Gitee 国内镜像/);
 assert.doesNotMatch(html, /已改用直连/);
});

test('app-update bounds chunked HTTP 206 tail writes and preserves partials on transient DNS ENOTFOUND', async t => {
 const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'rb-206-dns-'));
 t.after(() => fs.rm(dir, {recursive: true, force: true}));
 const release = {version: '99.0.0', tag: 'v99.0.0'};
 const totalBytes = 1024;
 let mode = 'pause-first';
 const server = http.createServer((req, res) => {
  if (mode === 'pause-first') {
   res.writeHead(200, {'Content-Length': String(totalBytes)});
   res.write(Buffer.alloc(512, 1));
   return; // paused by client
  }
  // Malicious/broken chunked 206 claiming 512..1023/1024 (512 bytes) but sending 2048 bytes!
  res.writeHead(206, {'Content-Range': `bytes 512-${totalBytes - 1}/${totalBytes}`, 'Transfer-Encoding': 'chunked'});
  res.write(Buffer.alloc(2048, 2));
  res.end();
 });
 server.listen(0, '127.0.0.1');
 await once(server, 'listening');
 t.after(async () => { server.closeAllConnections(); await new Promise(r => server.close(r)); });
 const baseOpts = {
  currentVersion: '1.0.0', tempDir: dir, storeFile: path.join(dir, 'app-update.json'),
  insecureHosts: ['github.com'],
  request: (url, {signal, ...opts}, cb) => http.request({...opts, hostname: '127.0.0.1', port: server.address().port, path: url.pathname}, cb),
 };
 const s1 = createAppUpdateService(baseOpts);
 const ac = new AbortController();
 await assert.rejects(s1.download(release, {signal: ac.signal, onProgress: p => { if (p.received >= 512) ac.abort('pause'); }}), /取消/);
 const saved = await s1.partial();
 assert.equal(saved.received, 512);

 // Transient DNS error on resume must preserve the saved partial
 const sDns = createAppUpdateService({
  ...baseOpts, insecureHosts: [],
  lookup: async () => { throw Object.assign(Error('getaddrinfo ENOTFOUND github.com'), {code: 'ENOTFOUND'}); },
 });
 await assert.rejects(sDns.download(release), /ENOTFOUND/);
 assert.equal((await sDns.partial())?.received, 512, 'Transient DNS failure must keep partial checkpoint');

 // Oversized chunked HTTP 206 must fail with size-limit error and clean up
 mode = 'oversized-206';
 await assert.rejects(s1.download(release), /超过大小限制/);
 assert.equal(await s1.partial(), null);
});

test('coordinator prevents app-update-cancel TOCTOU race, non-destructive bootstrap verify, and silent checking clobber', async () => {
 const {createAppUpdaterCoordinator} = await import('../electron/kernel/app-updater-coordinator.cjs');
 const release = {version: '2.0.0', tag: 'v2.0.0'};
 const partialGate = Promise.withResolvers();
 const dlGate = Promise.withResolvers();
 let cleanups = 0;
 const verifyOpts = [];
 const handlers = new Map(), snapshots = [];
 const service = {
  sweep: async () => ({}),
  partial: async () => { await partialGate.promise; return {release, received: 100, total: 1000, kind: 'full', via: 'direct'}; },
  pending: async () => ({version: '2.0.0', tag: 'v2.0.0', bytes: 1000, sha256: 'a'.repeat(64), kind: 'full'}),
  verify: async (_r, opts) => { verifyOpts.push(opts); return true; },
  check: async () => ({status: 'available', release}),
  download: async () => { await dlGate.promise; return {version: '2.0.0', bytes: 1000, sha256: 'a'.repeat(64), kind: 'full', via: 'direct'}; },
  cleanup: async () => { cleanups++; },
 };
 const c = createAppUpdaterCoordinator({
  guard: (k, fn) => handlers.set(k, fn),
  shell: {openPath: async () => ''},
  app: {getVersion: () => '1.0.0', quit: () => {}},
  updater: () => service,
  compareVersions, releasePageUrl,
  getState: () => ({preferences: {}}),
  isQuitting: () => false, markQuitting: () => {},
  publishProgress: s => snapshots.push(s),
  startBackgroundSweeps: false,
 });
 // 1. Bootstrap recovers valid ready installer even when stale partial exists and passes cleanupOnFailure:false
 const staleService = {
  ...service,
  partial: async () => ({release: {version: '1.0.0', tag: 'v1.0.0'}, received: 50, total: 100, kind: 'full'}),
 };
 const cBoot = createAppUpdaterCoordinator({
  guard: () => {}, shell: {openPath: async () => ''},
  app: {getVersion: () => '1.0.0', quit: () => {}},
  updater: () => staleService, compareVersions, releasePageUrl,
  getState: () => ({preferences: {}}), isQuitting: () => false, markQuitting: () => {},
  publishProgress: () => {}, startBackgroundSweeps: false,
 });
 const boot = await cBoot.readPausedForBootstrap();
 assert.equal(boot.phase, 'ready');
 assert.equal(verifyOpts[0]?.cleanupOnFailure, false);

 // 2. Silent check must not broadcast 'checking' while paused
 c.setStatus({phase: 'paused', release, received: 100, total: 1000, kind: 'full'});
 snapshots.length = 0;
 partialGate.resolve();
 await handlers.get('app-update-check')(true);
 assert.equal(snapshots.some(s => s.phase === 'checking'), false);

 // 3. TOCTOU race: error-phase cancel yields if a download starts while partial() is awaiting
 const raceGate = Promise.withResolvers();
 service.partial = async () => { await raceGate.promise; return {release, received: 100, total: 1000, kind: 'full'}; };
 c.setStatus({phase: 'error', release, error: 'timeout'});
 const cancelPromise = handlers.get('app-update-cancel')();
 const downloadPromise = handlers.get('app-update-download')();
 raceGate.resolve();
 assert.equal(await cancelPromise, false, 'Stale cancel must abort when download acquired flight');
 assert.equal(cleanups, 0, 'Must not run cleanup concurrently with active download');
 dlGate.resolve();
 assert.equal((await downloadPromise).phase, 'ready');
});

test('room service enforces packedStates compatibility on compressed >64KB frames', async t => {
 const host = createRoomService({nick: '房主', now: () => 1000, discovery: false, listenHost: '127.0.0.1'});
 t.after(() => { host.dispose(); });
 const info = await host.host();
 // Connect a raw legacy guest socket advertising no packedStates support
 const net = await import('node:net');
 const raw = net.connect(info.port, '127.0.0.1');
 await once(raw, 'connect');
 t.after(() => raw.destroy());
 raw.write(JSON.stringify({kind: 'hello', v: 1, room: info.room, nick: '旧队友', pin: info.pin}) + '\n');
 await new Promise(r => setTimeout(r, 80));
 assert.equal(host.snapshot().members.length, 2, 'Legacy guest must be joined before testing packed publish');
 const lineup = [
  {role: 'top', champion: 'Garen'},
  {role: 'jungle', champion: 'LeeSin'},
  {role: 'mid', champion: 'Ahri'},
  {role: 'bottom', champion: 'Aphelios'},
  {role: 'support', champion: 'Lulu'},
 ];
 const repeatBasis = '先确认视野与大招冷却，控制命中后再集火跟进，保留闪现躲避关键开团技能。'.repeat(35).slice(0, 1000);
 const mkConfigs = () => lineup.map(({role, champion}) => ({
  champion, role, mode: 'rift', patch: '16.23',
  start: [1055, 2003], items: [3078, 3053, 3071], boots: [3006],
  spells: ['SummonerFlash', 'SummonerDot'],
  runes: {primaryStyleId: 8000, subStyleId: 8400, selectedPerkIds: [8010, 9111, 9104, 8299, 8444, 8451, 5008, 5008, 5001]},
  skills: champion === 'Aphelios' ? null : 'QWEQQRQWQWRWWEE',
  priority: champion === 'Aphelios' ? null : 'QWE',
  first: champion === 'Aphelios' ? null : 'QWE',
  ...(champion === 'Aphelios' ? {
   attributePlan: {
    kind: 'attributes', priority: ['攻击力', '穿甲', '攻速'],
    title: repeatBasis, action: repeatBasis, note: repeatBasis, source: repeatBasis,
    patch: '16.23', reviewedAt: '2026-10-10', sourceUrl: 'https://example.com/aphelios', mechanismUrls: [],
   },
  } : {}),
  basis: {title: repeatBasis, note: repeatBasis, rune: repeatBasis, skill: repeatBasis},
 }));
 const packedShare = {
  mode: 'rift',
  lineup,
  pick: null,
  configurations: mkConfigs(),
 };
 // Verify the share indeed packs into dict2 (raw > 64KB, encoded <= 64KB)
 const {encodeFrame, MAX_FRAME} = await import('../src/core/room.mjs');
 const probe = encodeFrame({kind: 'state', v: 1, from: '房主', at: 1000, ...packedShare});
 assert.ok(probe && probe.startsWith('{"kind":"state","v":1,"encoding":"dict2"'), 'Test fixture must encode as dict2');
 assert.ok(Buffer.byteLength(probe) <= MAX_FRAME);
 // Publishing to a room with a legacy guest MUST throw the version-mismatch error!
 assert.throws(() => host.publish(packedShare), /有队友版本较旧/);
 // Normal small publish still succeeds for legacy guest
 assert.doesNotThrow(() => host.publish({mode: 'rift', lineup, pick: null}));
});

test('localDirectory fails closed on zero inode and rejects non-8.3 tilde directories', async () => {
 const root = 'D:\\Temp\\longdirname~abc\\Game';
 const real = 'D:\\Temp\\RealTarget\\Game';
 const mkStat = (dev, ino) => ({isDirectory: () => true, isFile: () => false, isSymbolicLink: () => false, dev, ino});
 const io = {
  lstat: async p => mkStat(1, 0),
  realpath: async p => p.replace('longdirname~abc', 'RealTarget'),
 };
 await assert.rejects(localDirectory(root, io, path.win32), /游戏目录包含重定向/);
 // Even valid 8.3 name with ino=0 must fail closed
 const shortIo = {
  lstat: async () => mkStat(1, 0),
  realpath: async p => p.replace('RUNNER~1', 'runneradmin'),
 };
 await assert.rejects(localDirectory('D:\\Temp\\RUNNER~1\\Game', shortIo, path.win32), /游戏目录包含重定向/);
});

test('buildAugmentDescriptions rejects non-numeric 1-element DataValues and handles uppercase %I:gold%', () => {
 const res = buildAugmentDescriptions(
  [{id: 1, key: 'AugTest', name: '测试'}],
  {
   aug: {__type: 'AugmentData', AugmentNameId: 'AugTest', RootSpell: 'root', DescriptionTra: 'desc', Enabled: true},
   root: {mSpell: {DataValues: [{name: 'Bad', values: [null]}]}},
  },
  {desc: '伤害 @Bad@ 并获得 %I:gold%'}
 );
 assert.ok(res[0].description.includes('〔动态数值〕'), 'Non-numeric [null] must remain unresolved');
 assert.ok(res[0].description.includes('金币'), 'Uppercase %I:gold% must be replaced');
});

test('builds.mjs reflects dynamic catalog updates via withRuleContext and invalidates caches on mutation', async () => {
 const data = await loadBundledGame();
 const customCatalog = structuredClone(RULE_CATALOG);
 const customLoadoutId = 'local-test-build-loadout';
 const customComboId = 'local-test-build-combo';
 customCatalog.runes['local-rune'] = {
  name: '测试动态符文',
  when: '动态符文说明',
  page: structuredClone(Object.values(customCatalog.runes)[0].page),
 };
 customCatalog.loadouts.push({
  id: customLoadoutId,
  name: '动态测试出装',
  base: 'mage',
  why: '验证动态目录不被启动快照锁死',
  champions: ['Ahri'],
  roles: ['mid'],
  items: [6655, 3089, 3135],
  boots: 3020,
  late: [3157],
  runes: ['local-rune'],
  patch: data.patch,
  reviewedAt: '2026-10-10',
 });
 customCatalog.duos.push({
  id: customComboId,
  name: '动态测试双人',
  style: customCatalog.duos[0].style,
  why: '验证动态组合库实时生效',
  plan: '中路先手控制，打野跟进集火',
  risk: '缺少先手视野时不要强开',
  difficulty: '中等',
  tags: ['测试'],
  patch: data.patch,
  reviewedAt: '2026-10-10',
  members: [
   {role: 'mid', champion: 'Ahri', job: '先手魅惑', loadoutId: customLoadoutId},
   {role: 'jungle', champion: 'LeeSin', job: '跟进爆发', loadoutId: 'default'},
  ],
  steps: ['步骤一：中路先手'],
  early: '前期控线',
  window: '六级爆发',
  economy: '保留兵线',
 });
 const ahri = data.champions.find(c => c.id === 'Ahri');
 const originalCatalog = RULE_CATALOG;
 let built;
 try {
  configureCatalog(customCatalog);
  built = getBuild(ahri, 'mid', data, {mode: 'rift', comboId: customComboId, loadoutId: customLoadoutId});
 } finally {
  configureCatalog(originalCatalog);
 }
 assert.equal(built.combo?.id, customComboId);
 assert.equal(built.loadoutId, customLoadoutId);
 assert.ok(built.runeOptions.some(r => r.id === 'curated-local-rune'), 'Dynamic RUNE_PLANS entry must be visible');

 // In-place mutation of builds & buildSources must invalidate buildRoleEvidence & rankedClientRoles
 const dataCopy = structuredClone(data);
 const ev1 = buildRoleEvidence(dataCopy);
 const rr1 = rankedClientRoles(dataCopy);
 const targetKey = Object.keys(dataCopy.builds).find(k => dataCopy.builds[k]?.roleSamples > 0);
 assert.ok(targetKey);
 const {champion: targetChamp, role: targetRole} = dataCopy.builds[targetKey];
 for (const ref of Object.values(dataCopy.builds)) {
  if (ref && ref.champion === targetChamp && ref.role === targetRole) { ref.patch = '0.0'; ref.roleSamples = 0; }
 }
 for (const ref of Object.values(dataCopy.buildSources)) {
  if (ref && ref.champion === targetChamp && ref.role === targetRole) { ref.patch = '0.0'; ref.roleSamples = 0; }
 }
 const ev2 = buildRoleEvidence(dataCopy);
 const rr2 = rankedClientRoles(dataCopy);
 assert.ok(ev2.length < ev1.length, 'Invalidated champion+role must be removed from buildRoleEvidence');
 assert.equal(ev2.some(e => e.champion === targetChamp && e.role === targetRole), false);
 assert.notDeepEqual(rr2, rr1);
});

test('validateCatalog rejects non-string loadout summoners like ["SummonerFlash", ["SummonerFlash"]]', () => {
 const bad = structuredClone(RULE_CATALOG);
 bad.loadouts[0] = {...bad.loadouts[0], summoners: ['SummonerFlash', ['SummonerFlash']]};
 assert.throws(() => validateCatalog(bad), /召唤师技能/);
});

test('matchupPreparation invalidates on opponentBuildSources update and detaches cached return values', async () => {
 const data = await loadBundledGame();
 const ahri = data.champions.find(c => c.id === 'Ahri');
 const zed = data.champions.find(c => c.id === 'Zed');
 const selection = {id: 'Ahri', role: 'mid', mode: 'rift'};
 const build = getBuild(ahri, 'mid', data, selection);
 const p1 = matchupPreparation({data, selection, enemyIds: ['Zed'], targetId: 'Zed', build});
 assert.ok(p1);
 assert.equal(p1.sourceScoped, false);
 // Mutating returned object must not poison cache
 p1.enemy.name = 'POISONED';
 const p1Again = matchupPreparation({data, selection, enemyIds: ['Zed'], targetId: 'Zed', build});
 assert.equal(p1Again.enemy.name, zed.name);

 // Now inject an opponent-scoped build into data.opponentBuildSources
 const generic = data.builds['Ahri:mid'];
 assert.ok(generic);
 const scopedRef = structuredClone(generic);
 scopedRef.opponent = 'Zed';
 scopedRef.scope = 'specific-opponent';
 scopedRef.scopeEvidence = OPPONENT_SCOPE_EVIDENCE;
 scopedRef.roleSamples = null;
 delete scopedRef.matchups;
 scopedRef.sourceUrl = `https://op.gg/lol/champions/ahri/build/mid?region=${scopedRef.region}&tier=${scopedRef.tier}&patch=${scopedRef.patch}&target_champion=zed`;
 const oppKey = opponentBuildKey('Ahri', 'mid', 'Zed', scopedRef, scopedRef.patch);
 data.opponentBuildSources = {[oppKey]: scopedRef};
 const p2 = matchupPreparation({data, selection, enemyIds: ['Zed'], targetId: 'Zed', build});
 assert.equal(p2.sourceScoped, true, 'Must see updated opponentBuildSources even on same data reference');
 if (p2.runes.length) {
  assert.doesNotThrow(() => selectMatchupPreparation({
   data, selection, enemyIds: ['Zed'], targetId: 'Zed', context: p2.context, kind: 'rune', id: p2.runes[0].id,
  }));
 }
});

test('roomBallotBoard blocks champions banned via flattened 1-D clientSession.actions', async () => {
 const data = await loadBundledGame();
 const ahri = data.champions.find(c => c.id === 'Ahri');
 const garen = data.champions.find(c => c.id === 'Garen');
 const lineup = [{role: 'top', champion: 'Garen'}, {role: 'mid', champion: 'Ahri'}];
 const room = {
  members: [{
   id: 'm1', nick: '队友', online: true,
   share: {ballot: {proposal: {mode: 'rift', lineup, title: '测试方案'}, votes: []}},
  }],
 };
 const current = [{role: 'top', champion: null}, {role: 'jungle', champion: null}, {role: 'mid', champion: null}, {role: 'bottom', champion: null}, {role: 'support', champion: null}];
 // 1-D actions array matching sanitizeSession() output in production
 const clientSession = {
  myTeam: [{cellId: 0, championId: 0, assignedPosition: 'middle'}],
  theirTeam: [],
  bans: {myTeamBans: [], theirTeamBans: []},
  actions: [{actorCellId: 5, championId: Number(ahri.key), type: 'ban', completed: true, isInProgress: false}],
 };
 const board = roomBallotBoard(room, current, data.champions, {clientSession, patch: data.patch});
 assert.equal(board.length, 0, 'Proposal containing champion banned in 1-D actions must be filtered out');
 // Unbanned champion proposal passes
 const okRoom = {
  members: [{
   id: 'm1', nick: '队友', online: true,
   share: {ballot: {proposal: {mode: 'rift', lineup: [{role: 'top', champion: garen.id}], title: '正常方案'}, votes: []}},
  }],
 };
 assert.equal(roomBallotBoard(okRoom, current, data.champions, {clientSession, patch: data.patch}).length, 1);
});

test('Hex caches invalidate on mechanicSource/augmentError/in-place mutations and resist cache poisoning', async () => {
 const data = await loadBundledGame();
 // 1. hexDraftProfile: mechanicSource replacement + mutable return isolation
 const hero = structuredClone(data.champions.find(c => c.id === 'Ahri'));
 const prof1 = hexDraftProfile(hero, data.patch);
 if (prof1) {
  prof1.traits.frontline = !prof1.traits.frontline;
  const prof2 = hexDraftProfile(hero, data.patch);
  assert.notEqual(prof2.traits.frontline, prof1.traits.frontline, 'Mutating returned traits must not poison cache');
  hero.mechanicSource = null;
  const prof3 = hexDraftProfile(hero, data.patch);
  assert.equal(prof3, null, 'Clearing mechanicSource must invalidate hexDraftProfile cache');
 }

 // 2. hexHandbookAugments / hexHandbookAugmentEntries: in-place catalogEnabled mutation + array isolation
 const dataCopy = structuredClone(data);
 const h1 = hexHandbookAugments(dataCopy);
 const entries1 = hexHandbookAugmentEntries(dataCopy);
 const origLen = entries1.length;
 entries1.push({fake: true});
 assert.equal(hexHandbookAugmentEntries(dataCopy).length, origLen, 'Mutating returned entries array must not poison cache');
 const targetAug = dataCopy.augments.find(a => a && a.catalogEnabled !== false && h1.some(x => x.id === a.id));
 if (targetAug) {
  targetAug.catalogEnabled = false;
  const h2 = hexHandbookAugments(dataCopy);
  assert.equal(h2.some(x => x.id === targetAug.id), false, 'In-place catalogEnabled=false must invalidate handbook cache');
 }

 // 3. deriveLocalHexRankings: primitive hexBuilds returns null without TypeError + returned object detached
 assert.equal(deriveLocalHexRankings({...data, hexRankings: null, hexBuilds: 'bad', checkedAt: '2026-10-10T00:00:00.000Z'}), null);
 const r1 = deriveLocalHexRankings({...data, hexRankings: null});
 if (r1) {
  r1.localDerived = false;
  const r2 = deriveLocalHexRankings({...data, hexRankings: null});
  assert.equal(r2.localDerived, true, 'Mutating derived rankings must not poison cache');
 }

 // 4. generateStatisticalHexPlays: augmentError change on shared hexBuilds invalidates/reflects disabled augments
 const playsData = structuredClone(data);
 const basePlays = generateStatisticalHexPlays(playsData);
 assert.ok(basePlays.length > 0, 'Bundled hexBuilds must produce statistical plays');
 const samplePlay = basePlays[0];
 const targetAugId = samplePlay.augmentIds[0];
 const targetAugRow = playsData.augments.find(a => a && a.id === targetAugId);
 assert.ok(targetAugRow);
 targetAugRow.catalogEnabled = false;
 const playsOffline = generateStatisticalHexPlays({...playsData, augmentError: 'offline'});
 const playsClean = generateStatisticalHexPlays({...playsData, augmentError: null});
 assert.equal(playsOffline.some(p => p.id === samplePlay.id), true, 'augmentError disables catalog exclusion');
 assert.equal(playsClean.some(p => p.id === samplePlay.id), false, 'Clearing augmentError must immediately exclude disabled augment combo');

 // 5. matchesRules: null/undefined game returns false instead of throwing TypeError
 assert.equal(matchesRules(null, {rules: [{field: 'kills', operator: '>=', value: 1}]}), false);
 assert.equal(matchesRules(undefined, {rules: [{field: 'queue', operator: '=', value: 420}]}), false);
});

test('reference-actions reference-role click works without ReferenceError and client-dictionary tracks middle mutations', async () => {
 let renders = 0;
 const state = {referenceRole: 'all', windowLayout: {}, data: {}};
 const handler = createReferenceActionHandler({
  state,
  app: {},
  overlay: {},
  api: {},
  render: () => { renders++; },
  resetCompanionRankingScroll: () => {},
  closeOverlay: () => {},
  champ: () => null,
 });
 assert.equal(await handler.handleClick('reference-role', {dataset: {role: 'mid'}}), true);
 assert.equal(state.referenceRole, 'mid');
 assert.equal(renders, 1);
 assert.equal(await handler.handleClick('reference-role', {dataset: {role: 'invalid-role'}}), true);
 assert.equal(state.referenceRole, 'mid');
 assert.equal(renders, 1);

 // client-dictionary middle mutation + read-only cached map
 const list = [{id: 'A', key: 1}, {id: 'B', key: 2}, {id: 'C', key: 3}];
 assert.equal(championById(list, 'B')?.id, 'B');
 list[1] = {id: 'D', key: 4};
 assert.equal(championById(list, 'D')?.id, 'D');
 assert.equal(championById(list, 'B'), undefined);
 assert.throws(() => championIndex(list).byId.set('X', {}), TypeError);
});

test('match-history-controller deduplicates intra-batch duplicate game IDs in collect()', async () => {
 let pageCalls = 0;
 const controller = createHistoryController({
  request: async (op, params) => {
   if (op === 'profile') return null;
   pageCalls++;
   if (pageCalls === 1) return {handle: 'h1', player: {puuid: 'p1', name: 'Me'}, games: [], hasMore: true, start: 0, count: 0};
   return {
    handle: 'h1',
    player: {puuid: 'p1', name: 'Me'},
    games: [
     {id: 101, queue: 420, self: {kills: 5, deaths: 1, assists: 5, win: true, championId: 103}},
     {id: 101, queue: 420, self: {kills: 5, deaths: 1, assists: 5, win: true, championId: 103}},
     {id: 102, queue: 420, self: {kills: 3, deaths: 2, assists: 4, win: false, championId: 103}},
    ],
    hasMore: false,
    start: params.start,
    count: 3,
   };
  },
  onChange: () => {},
 });
 await controller.open({puuid: 'p1'});
 await controller.collect({expectedCount: 20, useFilters: false});
 const ids = controller.current().page.games.map(g => g.id);
 assert.deepEqual(ids, [101, 102]);
});

test('installer-lifecycle.ps1 stays BOM-free in git and IsAllowedProcessPath safely ignores >260 char paths', async () => {
 const raw = await fs.readFile(path.join(ROOT, 'scripts/installer-lifecycle.ps1'));
 assert.notEqual(raw[0], 0xef, 'scripts/installer-lifecycle.ps1 must not have a leading BOM (packagers prepend BOM)');
 if (process.platform === 'win32') {
  const longPath = 'C:\\' + 'a'.repeat(280) + '\\foo.exe';
  const psExe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const script = `
$ErrorActionPreference='Stop'
function IsAllowedProcessPath([string]$Candidate,[string[]]$Allowed){
 if(!$Candidate -or $Candidate -notmatch '^[A-Za-z]:\\\\'){return $false}
 try{return $Allowed -contains [IO.Path]::GetFullPath($Candidate)}catch{return $false}
}
$r = IsAllowedProcessPath '${longPath}' @('C:\\App\\a.exe')
Write-Output $r
`;
  const {stdout} = await execFileAsync(psExe, ['-NoProfile', '-NonInteractive', '-Command', script]);
  assert.equal(stdout.trim(), 'False');
 }
 const text = raw.toString('utf8');
 assert.match(text, /\$null=\$Proc\.Handle/, 'StopInstalled must pin m_processHandle via $Proc.Handle before CIM verification');
 assert.match(text, /\$Proc\.Kill\(\)/, 'StopInstalled must kill via pinned Process handle instead of Stop-Process -Id');
 assert.doesNotMatch(text, /Stop-Process -Id/, 'StopInstalled must not re-lookup PID via Stop-Process -Id');
});

test('multi-channel failover while offline preserves saved partial and rejects inverted 206 Content-Range', async t => {
 const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'rb-offline-multichan-'));
 t.after(() => fs.rm(dir, {recursive: true, force: true}));
 const release = {version: '99.0.0', tag: 'v99.0.0', githubAvailable: true, giteeAvailable: true};
 const bin = crypto.randomBytes(64 * 1024);
 const file = setupFileName(release.version);
 let mode = 'pause';
 const ranges = [];
 const server = http.createServer((req, res) => {
  const name = req.url.split('/').at(-1);
  if (name === `SHA256SUMS-${release.version}.txt`) {
   res.writeHead(200); res.end(`${sha(bin)}  ${file}\n`); return;
  }
  const start = Number(/^bytes=(\d+)-$/.exec(req.headers.range || '')?.[1] || 0);
  ranges.push(start);
  if (mode === 'pause') {
   res.writeHead(200, {'Content-Length': String(bin.length)});
   res.write(bin.subarray(0, 16384));
   return;
  }
  if (mode === 'inverted-206') {
   res.writeHead(206, {'Content-Range': `bytes ${start}-${start - 1}/${start}`, 'Content-Length': '0'});
   res.end();
   return;
  }
  res.writeHead(start ? 206 : 200, {...(start ? {'Content-Range': `bytes ${start}-${bin.length - 1}/${bin.length}`} : {}), 'Content-Length': String(bin.length - start)});
  res.end(bin.subarray(start));
 });
 server.listen(0, '127.0.0.1');
 await once(server, 'listening');
 t.after(async () => { server.closeAllConnections(); await new Promise(r => server.close(r)); });
 const baseOpts = {
  currentVersion: '1.0.0', tempDir: dir, storeFile: path.join(dir, 'app-update.json'),
  insecureHosts: ['github.com', 'gitee.com'],
  request: (url, {signal, ...opts}, cb) => http.request({...opts, hostname: '127.0.0.1', port: server.address().port, path: url.pathname}, cb),
 };
 const s1 = createAppUpdateService(baseOpts);
 const ac = new AbortController();
 await assert.rejects(s1.download(release, {signal: ac.signal, onProgress: p => { if (p.received >= 16384) ac.abort('pause'); }}), /取消/);
 assert.equal((await s1.partial())?.received, 16384);

 // Now both GitHub and Gitee are offline (ENOTFOUND): fallback channel must NOT wipe the saved partial!
 const sOffline = createAppUpdateService({
  ...baseOpts, insecureHosts: [],
  lookup: async () => { throw Object.assign(Error('getaddrinfo ENOTFOUND'), {code: 'ENOTFOUND'}); },
 });
 await assert.rejects(sOffline.download(release), /ENOTFOUND/);
 assert.equal((await sOffline.partial())?.received, 16384, 'Multi-channel offline failover must preserve saved partial');

 // Network returns: resumes from 16384 cleanly
 mode = 'ok';
 const done = await s1.download(release);
 assert.equal(done.sha256, sha(bin));
 assert.equal(ranges.at(-1), 16384);

 // Inverted 206 Content-Range (rangeEnd < range) must be rejected
 await s1.cleanup();
 mode = 'pause';
 const ac2 = new AbortController();
 await assert.rejects(s1.download({version: '99.0.0', tag: 'v99.0.0'}, {signal: ac2.signal, onProgress: p => { if (p.received >= 16384) ac2.abort('pause'); }}), /取消/);
 mode = 'inverted-206';
 await assert.rejects(s1.download({version: '99.0.0', tag: 'v99.0.0'}), /续传范围/);
 assert.equal(await s1.partial(), null);
});

test('retrying transiently failed forceFull download preserves full mode even when delta manifest exists', async t => {
 const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'rb-forcefull-retry-'));
 const installDir = path.join(dir, 'installed');
 await fs.mkdir(installDir);
 await fs.writeFile(path.join(installDir, 'app.bin'), 'base-binary');
 const base = await payloadManifest(installDir, '1.0.0');
 await fs.writeFile(path.join(installDir, INSTALL_MANIFEST), installManifestText(base));
 t.after(() => fs.rm(dir, {recursive: true, force: true}));

 const release = {version: '99.0.0', tag: 'v99.0.0', githubAvailable: true, giteeAvailable: false};
 const fullBin = crypto.randomBytes(32768), fullName = setupFileName(release.version);
 const deltaBin = Buffer.from('small-delta'), deltaName = deltaFileName('1.0.0', release.version), metaName = deltaManifestName(release.version);
 const meta = Buffer.from(JSON.stringify({schema: 1, version: release.version, packages: [{from: '1.0.0', baseManifestSha256: sha(installManifestText(base)), file: deltaName, bytes: deltaBin.length, sha256: sha(deltaBin)}]}));
 const hits = [];
 let failFull = 'half', activeRes = null;
 const server = http.createServer((req, res) => {
  const name = req.url.split('/').at(-1);
  hits.push({name, range: req.headers.range || null});
  if (name === metaName) { res.writeHead(200); res.end(meta); return; }
  if (name === deltaName) { res.writeHead(200, {'Content-Length': String(deltaBin.length)}); res.end(deltaBin); return; }
  if (name === `SHA256SUMS-${release.version}.txt`) { res.writeHead(200); res.end(`${sha(fullBin)}  ${fullName}\n${sha(meta)}  ${metaName}\n`); return; }
  if (name === fullName) {
   const start = Number(/^bytes=(\d+)-$/.exec(req.headers.range || '')?.[1] || 0);
   if (failFull === 'half') {
    if (start === 0) {
     activeRes = res;
     res.writeHead(200, {'Content-Length': String(fullBin.length)});
     res.write(fullBin.subarray(0, 8192));
     return;
    }
    res.writeHead(503); res.end(); return;
   }
   res.writeHead(start ? 206 : 200, {...(start ? {'Content-Range': `bytes ${start}-${fullBin.length - 1}/${fullBin.length}`} : {}), 'Content-Length': String(fullBin.length - start)});
   res.end(fullBin.subarray(start));
   return;
  }
  res.writeHead(404); res.end();
 });
 server.listen(0, '127.0.0.1');
 await once(server, 'listening');
 t.after(async () => { server.closeAllConnections(); await new Promise(r => server.close(r)); });

 const service = createAppUpdateService({
  currentVersion: '1.0.0', installDir, tempDir: path.join(dir, 'dl'), storeFile: path.join(dir, 'app-update.json'),
  insecureHosts: ['github.com'],
  request: (url, {signal, ...opts}, cb) => http.request({...opts, hostname: '127.0.0.1', port: server.address().port, path: url.pathname}, cb),
 });
 await assert.rejects(service.download(release, {
  forceFull: true,
  onProgress: p => { if (p.received >= 8192 && activeRes) { const r = activeRes; activeRes = null; r.destroy(); } },
 }), /503|中断/);
 assert.equal((await service.partial())?.kind, 'full');
 assert.equal((await service.partial())?.received, 8192);
 // Plain retry (without forceFull) must detect saved full partial, skip delta, and resume from 8192
 failFull = 'ok';
 hits.length = 0;
 const rec = await service.download(release);
 assert.equal(rec.kind, 'full');
 assert.equal(rec.sha256, sha(fullBin));
 assert.equal(hits.some(h => h.name === metaName || h.name === deltaName), false);
 assert.equal(hits.find(h => h.name === fullName)?.range, 'bytes=8192-');

 // Coordinator must also retain forceFull across an immediate 0-byte error
 const {createAppUpdaterCoordinator} = await import('../electron/kernel/app-updater-coordinator.cjs');
 const seenForceFull = [];
 let failOnce = true;
 const mockSvc = {
  sweep: async () => ({}), partial: async () => null, pending: async () => null, cleanup: async () => {},
  download: async (_r, opts) => {
   seenForceFull.push(Boolean(opts.forceFull));
   if (failOnce) { failOnce = false; throw Error('temporary 503'); }
   return {version: release.version, bytes: 100, sha256: 'a'.repeat(64), kind: 'full', via: 'direct'};
  },
 };
 const handlers = new Map();
 const coord = createAppUpdaterCoordinator({
  guard: (k, fn) => handlers.set(k, fn), shell: {openPath: async () => ''},
  app: {getVersion: () => '1.0.0', quit: () => {}}, updater: () => mockSvc,
  compareVersions, releasePageUrl, getState: () => ({preferences: {}}),
  isQuitting: () => false, markQuitting: () => {}, publishProgress: () => {}, startBackgroundSweeps: false,
 });
 coord.setStatus({phase: 'available', release});
 await assert.rejects(handlers.get('app-update-download')({forceFull: true}), /503/);
 await handlers.get('app-update-download')();
 assert.deepEqual(seenForceFull, [true, true]);
});

test('core engine parity fixes: pair-statistics, catalog-choice, mergePersonal, hexDraftProfile, rune-page, client-dictionary, hex-acquisition, hex-pool-evidence, skill-advice', async () => {
 // 1. createPairStatisticsIndex type-tagged patch bucket & non-string patch safety
 const snap = {
  schema: 1, source: 'OP.GG', region: 'kr', tier: 'emerald_plus', patch: '16.21',
  entries: [],
 };
 const champs = [{id: 'Ahri', key: 103}, {id: 'LeeSin', key: 64}];
 const idxStr = createPairStatisticsIndex(snap, champs, {patch: '16.21'});
 const idxNum = createPairStatisticsIndex(snap, champs, {patch: 16.21});
 const idxSentinel = createPairStatisticsIndex(snap, champs, {patch: '\0u'});
 const idxUndef = createPairStatisticsIndex(snap, champs, {patch: undefined});
 const idxSym = createPairStatisticsIndex(snap, champs, {patch: Symbol('p')});
 assert.notEqual(idxStr, idxNum);
 assert.notEqual(idxSentinel, idxUndef);
 assert.ok(idxSym);

 // 2. catalogEntryRevision handles '__proto__' rune & type-tagged skillPlan scope keys
 const miniCat = {
  loadouts: [{id: 'l1', runes: ['__proto__']}],
  runes: Object.defineProperty({}, '__proto__', {value: {name: 'proto-rune'}, enumerable: true, writable: true, configurable: true}),
  skillPlans: [
   {id: 'sp-undef', champion: 'Ahri', role: 'mid', loadoutId: undefined, order: 'QWE'},
   {id: 'sp-str', champion: 'Ahri', role: 'mid', loadoutId: 'undefined', order: 'EWQ'},
  ],
 };
 const comboUndef = {id: 'c1', members: [{champion: 'Ahri', role: 'mid', loadoutId: undefined}, {champion: 'LeeSin', role: 'jungle', loadoutId: 'l1'}]};
 const comboStr = {id: 'c1', members: [{champion: 'Ahri', role: 'mid', loadoutId: 'undefined'}, {champion: 'LeeSin', role: 'jungle', loadoutId: 'l1'}]};
 const revIdx = createCatalogRevisionIndex(miniCat);
 assert.equal(catalogEntryRevision(comboUndef, miniCat, revIdx), catalogEntryRevision(comboUndef, miniCat, null));
 assert.notEqual(catalogEntryRevision(comboUndef, miniCat, revIdx), catalogEntryRevision(comboStr, miniCat, revIdx));

 // 3. mergePersonal succeeds when base.runes is omitted and personal has array additions without personal.runes
 const baseNoRunes = structuredClone(RULE_CATALOG);
 delete baseNoRunes.runes;
 baseNoRunes.loadouts = [];
 baseNoRunes.duos = [];
 baseNoRunes.trios = [];
 baseNoRunes.skillPlans = [];
 const merged = mergePersonal(baseNoRunes, {
  duos: [{
   ...RULE_CATALOG.duos[0],
   id: 'personal-only-duo',
   members: [
    {role: 'mid', champion: 'Ahri', job: '先手控制', loadoutId: 'default'},
    {role: 'jungle', champion: 'LeeSin', job: '跟进爆发', loadoutId: 'default'},
   ],
  }],
 });
 assert.deepEqual(merged.runes, {});
 assert.equal(merged.duos.length, 1);

 // 4. hexDraftProfile legacy 16.20 clones nested roles/damageWeights/window
 const data = await loadBundledGame();
 const coopBase = JSON.parse(await fs.readFile(new URL('../src/core/cooperation-baseline.json', import.meta.url), 'utf8'));
 const anchor = coopBase.sourceAnchors.Aatrox;
 const aatrox1620 = structuredClone(data.champions.find(c => c.id === 'Aatrox'));
 aatrox1620.mechanicSource = {...aatrox1620.mechanicSource, patch: '16.20', version: anchor.input.version, character: anchor.input.character, dataDragonURL: anchor.input.dataDragon.url};
 const leg1 = hexDraftProfile(aatrox1620, '16.20');
 assert.ok(leg1, '16.20 legacy hexDraftProfile fixture must resolve non-null');
 const origRoles = [...leg1.traits.roles];
 leg1.traits.roles.push('POISON');
 leg1.traits.damageWeights.ad = 999;
 leg1.traits.window.kind = 'POISON';
 const leg2 = hexDraftProfile(aatrox1620, '16.20');
 assert.deepEqual(leg2.traits.roles, origRoles);
 assert.notEqual(leg2.traits.damageWeights.ad, 999);
 assert.notEqual(leg2.traits.window.kind, 'POISON');

 // 5. First-wins duplicate tree/rune IDs & NaN lookup guards
 const dupTrees = [
  {id: 8000, slots: [{runes: [{id: 8005, name: 'first'}]}, {runes: [{id: 9111, name: 'r1'}]}, {runes: [{id: 9104, name: 'r2'}]}, {runes: [{id: 8014, name: 'r3'}]}]},
  {id: 8000, slots: [{runes: [{id: 9999, name: 'second'}]}, {runes: [{id: 9111, name: 'r1'}]}, {runes: [{id: 9104, name: 'r2'}]}, {runes: [{id: 8014, name: 'r3'}]}]},
  {id: 8400, slots: [{runes: [{id: 8437, name: 'g'}]}, {runes: [{id: 8444, name: 's1'}]}, {runes: [{id: 8451, name: 's2'}]}]},
 ];
 assert.equal(validateRunePage({primaryStyleId: 8000, subStyleId: 8400, selectedPerkIds: [8005, 9111, 9104, 8014, 8444, 8451, 5008, 5008, 5001]}, dupTrees), true);
 const rIdx = runeIndex(dupTrees);
 assert.equal(rIdx.treesById.get(8000), dupTrees[0]);
 assert.equal(championById([{id: NaN, key: 1}], NaN), undefined);
 assert.equal(augmentById([{id: NaN}], NaN), undefined);

 // 6. hexAugmentAcquisition non-string key, validHexAugmentStats non-enumerable combos, nextSkill array priority/first
 assert.doesNotThrow(() => hexAugmentAcquisition(data, {id: 99999, key: 12345}));
 const statRec = {
  schema: 1, champion: 'Ahri', patch: '16.21', source: 'Mayhem:Meta',
  sourceUrl: 'https://mayhemmeta.com/champions/ahri?patch=16.21', fetchedAt: '2026-10-10T00:00:00Z',
  rows: [{id: 1, games: 100, withheld: false, rarity: 'Silver', pickRate: 10, winRate: 50, baselineWinRate: 50}],
 };
 Object.defineProperty(statRec, 'combos', {value: undefined, enumerable: false});
 assert.ok(validHexAugmentStats(statRec, 'Ahri', '16.21'));
 assert.equal(nextSkill('Ahri', ['Q', 'W', 'E'], ['Q', 'E', 'W'], {matched: true, level: 1, skills: {Q: 0, W: 0, E: 0, R: 0}}), 'Q');
});

test('UI & controller fixes: rosterPreview undefined team, visible() isolation, asset generation cache invalidation, clientPreparationFingerprint, ChampionLibrary tags, room-leave toast', async () => {
 const data = await loadBundledGame();
 // 1. rosterPreview handles participants with team: undefined without dropping them
 const gameUndefTeam = {
  id: 1, queue: 420, map: 11, duration: 1200, created: 1700000000000, arena: false,
  self: {id: 1, name: 'Me', champion: 103, result: 'win', kills: 5, deaths: 1, assists: 5, kda: 10, kp: 0.5, damage: 10000, damageShare: 0.3, cs: 150, csPerMinute: 7.5, items: [], spells: [], runes: []},
  participants: [
   {id: 1, name: 'Alpha', champion: 103, team: undefined},
   {id: 2, name: 'Beta', champion: 64, team: 200},
  ],
 };
 const histHtml = matchHistoryView(
  {tabs: [{id: 1, page: {player: {name: 'Me'}, games: [gameUndefTeam], start: 0, count: 20}, filter: {}, details: {}, options: {}}], current: 1, query: '', source: 'auto', server: '', servers: []},
  data
 );
 assert.match(histHtml, /Alpha/);
 assert.match(histHtml, /Beta/);
 const gameArenaUndef = {...gameUndefTeam, id: 2, arena: true, participants: [{id: 1, name: 'A', champion: 103, team: undefined}, {id: 2, name: 'B', champion: 64, team: 'CHERRY-1'}]};
 const arenaHtml = matchHistoryView(
  {tabs: [{id: 1, page: {player: {name: 'Me'}, games: [gameArenaUndef], start: 0, count: 20}, filter: {}, details: {}, options: {}}], current: 1, query: '', source: 'auto', server: '', servers: []},
  data
 );
 assert.match(arenaHtml, /已知 1 队 · 部分未读取/);

 // 2. controller.visible() returns detached array & observes in-place game swap
 const ctrl = createHistoryController({
  request: async op => op === 'profile' ? null : {handle: 'h1', player: {puuid: 'p1', name: 'Me'}, games: [{id: 1, queue: 420, pve: false, self: {result: 'win'}}], hasMore: false, start: 0, count: 1},
 });
 await ctrl.open({puuid: 'p1'});
 const vis1 = ctrl.visible();
 vis1.push({id: 999});
 assert.equal(ctrl.visible().length, 1);
 ctrl.current().page.games[0] = {id: 2, queue: 420, pve: false, self: {result: 'loss'}};
 assert.equal(ctrl.visible()[0].id, 2);

 // 3. installAssets bumps assetGeneration and invalidates hexAugmentRankingView cache
 const genBefore = getAssetGeneration();
 const augData = structuredClone(data);
 const rHtml1 = hexAugmentRankingView(augData);
 const firstAugId = rHtml1.match(/data-id="(\d+)"/)?.[1];
 assert.ok(firstAugId, 'Bundled hexAugmentRankingView must render at least one ranked augment');
 installAssets({local: {[`augment/${firstAugId}`]: 'file:///custom-aug-icon.png'}, fallback: new Map(), remote: new Map()});
 assert.equal(getAssetGeneration(), genBefore + 1);
 const rHtml2 = hexAugmentRankingView(augData);
 assert.match(rHtml2, /custom-aug-icon\.png/);
 installAssets({local: {}, fallback: new Map(), remote: new Map()});

 // 4. clientPreparationFingerprint invalidates when champion name mutates
 const prepData = structuredClone(data);
 const ahri = prepData.champions.find(c => c.id === 'Ahri');
 const selection = {id: 'Ahri', role: 'mid', mode: 'rift'};
 const build = getBuild(ahri, 'mid', prepData, selection);
 const fp1 = clientPreparationFingerprint(prepData, {selection, build});
 ahri.name = '九尾妖狐测试改名';
 const fp2 = clientPreparationFingerprint(prepData, {selection, build});
 assert.notEqual(fp1, fp2);

 // 5. ChampionLibrary getBaseTileMeta invalidates when c.tags changes on unreviewed champion
 const {default: ChampionLibrary} = await import('../src/generated/ChampionLibrary.mjs');
 const fakeHero = {id: 'UnreviewedHeroX', key: 99999, name: '新英雄', title: '测试', tags: ['Marksman']};
 const libData = {...data, champions: [fakeHero]};
 const ctx1 = {data: libData, query: '', role: 'all', roleFilters: [], champions: [fakeHero], supportedByRole: new Map()};
 const t1 = ChampionLibrary.computed.tiles.call(ctx1);
 assert.equal(t1[0].defaultRole, 'bottom');
 fakeHero.tags = ['Mage'];
 const t2 = ChampionLibrary.computed.tiles.call(ctx1);
 assert.equal(t2[0].defaultRole, 'mid');

 // 6. room-leave error passes error=true to ctx.toast
 const toasts = [];
 const roomHandler = createRoomActionHandler({
  state: {roomError: '', roomBusy: false},
  api: {roomLeave: async () => { throw Error('disconnect failed'); }},
  render: () => {},
  toast: (msg, isErr) => toasts.push({msg, isErr}),
  applyRoomSnapshot: () => {},
 });
 await roomHandler.handleAction('room-leave', {dataset: {}});
 assert.equal(toasts.length, 1);
 assert.equal(toasts[0].isErr, true);
});
