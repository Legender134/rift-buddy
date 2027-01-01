import test from 'node:test';
import assert from 'node:assert/strict';
import {renderSettingsView, SETTINGS_TABS} from '../src/controllers/settings-view.mjs';

function sampleProps(overrides = {}) {
  return {
    data: {
      version: '16.24.1',
      patch: '16.24',
      fetchedAt: '2026-12-13T00:00:00Z',
      champions: [{id: 'Ahri', name: '阿狸'}],
      catalog: {version: '2026.11.07.87', duos: [{id: 'd1'}], trios: [{id: 't1'}], loadouts: []},
      catalogInfo: {baseKind: 'bundled', version: '2026.11.07.87', personalCount: 0},
      buildSource: {region: 'global', tier: 'emerald_plus'},
      buildSources: {},
      dataFeed: {
        mode: 'generation',
        phase: 'ready',
        protocol: 3,
        serverCheckedAt: '2026-12-17T02:40:09Z',
        message: '整套资料已是最新',
        coverage: {
          rankings: {collected: 6, expected: 6},
          builds: {collected: 222, expected: 222},
          hex: {collected: 173, expected: 173},
        },
      },
      communityFeed: {phase: 'idle', message: '使用内置社区资料（暂无额外快照）'},
    },
    saved: {
      preferences: {
        autoCheck: true,
        autoSync: true,
        autoLive: true,
        clientCompanion: true,
        guideAutoShow: true,
        postGamePopup: true,
        appUpdateCheck: true,
      },
    },
    client: {connected: false, phase: 'Offline', message: '未找到运行中的英雄联盟客户端'},
    boot: {version: '1.4.6', dataPath: 'C:\\Users\\player\\AppData\\Roaming\\开黑搭子'},
    appUpdate: {phase: 'current'},
    manualSyncing: false,
    checkingDataFeed: false,
    updating: false,
    updateMessage: '',
    ...overrides,
  };
}

test('Hex discovery and placement controls match the saved choices and explain manual activation',()=>{
  const defaults=renderSettingsView(sampleProps({activeTab:'display'}));
  assert.match(defaults,/data-action="guide-hex-auto-scan"[^>]+aria-checked="true"/);
  assert.match(defaults,/id="guide-hex-scan-position"><option value="top" selected>/);
  const saved={preferences:{guideHexAutoScan:false,guideHexScanPosition:'bottom'}};
  const manual=renderSettingsView(sampleProps({activeTab:'display',saved}));
  assert.match(manual,/data-action="guide-hex-auto-scan"[^>]+aria-checked="false"/);
  assert.match(manual,/<option value="bottom" selected>卡片正下方/);
  assert.match(manual,/选牌时按 .*Alt\+Q.*选完这轮后自动停止截屏/);
});

test('settings view renders 3 accessible tabs without redundant overview duplication or inline styles', () => {
  assert.deepEqual(SETTINGS_TABS.map(t => t.id), ['connection', 'display', 'maintenance']);
  const html = renderSettingsView(sampleProps());
  assert.doesNotMatch(html, /class="settings-overview"/);
  assert.match(html, /role="tablist"/);
  assert.match(html, /id="settings-tab-connection"[^>]*aria-selected="true"/);
  assert.match(html, /id="settings-tab-display"[^>]*aria-selected="false"/);
  assert.match(html, /data-settings-panel="connection"[^>]*(?!hidden)/);
  assert.match(html, /data-settings-panel="display"[^>]*hidden="until-found"/);
  assert.match(html, /data-settings-panel="maintenance"[^>]*hidden="until-found"/);
  assert.doesNotMatch(html, /\bstyle=/i, 'Strict CSP forbids inline style attributes');
});

test('settings view hides 404/idle community snapshot noise and tucks direct Riot fetch into advanced disclosure', () => {
  const html = renderSettingsView(sampleProps());
  assert.doesNotMatch(html, /社区快照/);
  assert.match(html, /高级与直连官方源/);
  assert.match(html, /data-action="update"/);
  assert.match(html, /同步资料/);

  const withCommunity = renderSettingsView(sampleProps({
    data: {
      ...sampleProps().data,
      communityFeed: {phase: 'ready', version: '2026.12.17.1', message: '社区资料已是最新'},
    },
  }));
  assert.match(withCommunity, /社区快照/);
  assert.match(withCommunity, /2026\.12\.17\.1/);
});

test('settings view switches active tab cleanly and highlights available app updates', () => {
  const html = renderSettingsView(sampleProps({
    activeTab: 'maintenance',
    appUpdate: {phase: 'available', release: {version: '1.5.0', tag: 'v1.5.0', url: 'https://github.com/Legender134/rift-buddy/releases/tag/v1.5.0'}},
  }));
  assert.match(html, /id="settings-tab-maintenance"[^>]*aria-selected="true"/);
  assert.match(html, /settings-tab-dot/);
  assert.match(html, /发现新版 v1\.5\.0/);
  assert.match(html, /data-settings-panel="connection"[^>]*hidden="until-found"/);
  assert.match(html, /class="panel full catalog-panel"/);
});

test('settings view disables sync button while checkingDataFeed is active', () => {
  const html = renderSettingsView(sampleProps({checkingDataFeed: true}));
  assert.match(html, /data-action="refresh-statistics"[^>]*disabled/);
  assert.match(html, /同步中…/);
});

test('settings distinguishes checked and changed dates, active reviews and optional activation reasons',()=>{
 const props=sampleProps();
 props.data.optionalFeedStatus={hexStatistics:'pending'};
 props.data.dataFeed.updatedAt='2026-12-14T01:00:00Z';
 const html=renderSettingsView(props);
 for(const text of ['最后检查','最后内容变化','Mayhem:Meta','强化正样本配对','AramHex','待启用','大厅空闲','人工社区路线','生效 0/'])assert.ok(html.includes(text),text);
});
