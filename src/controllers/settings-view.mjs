// Settings ("数据与连接") page view template.
import {escape as e, button, dateLabel} from '../ui.mjs';
import {buildSourceLabel} from '../core/build-source.mjs';
import {RULES_PATCH} from '../core/rules.mjs';
import {buildDataChannelsSummary} from '../core/data-channels-status.mjs';
import {catalogPanel} from '../catalog-view.mjs';
import {appUpdatePanel} from '../app-update-view.mjs';

const GUIDE_FEATURES = [
  ['guideEconomy', '双方装备价值'],
  ['guideEquipment', '本局装备指引'],
  ['guideHexRoutes', '海克斯路线', false],
  ['guideSkills', '单行加点'],
  ['guideJungle', '打野规划'],
];

const GUIDE_AFTER_GAME_OPTIONS = [
  ['hide', '隐藏指引'],
  ['collapse', '收起小窗'],
  ['keep', '保持显示'],
];

const CATALOG_BASE_LABELS = {
  installed: '手动应用',
  community: '社区同步',
  bundled: '软件内置',
};

const PHASE_LABELS = {
  None: '大厅空闲',
  Lobby: '组队大厅',
  Matchmaking: '匹配队列中',
  ReadyCheck: '准备确认中',
  ChampSelect: '选人阶段',
  GameStart: '正在进入对局',
  InProgress: '对局进行中',
  Reconnect: '等待重连',
  WaitingForStats: '对局结算中',
  PreEndOfGame: '赛后结算',
  EndOfGame: '赛后页面',
};

export const SETTINGS_TABS = Object.freeze([
  {id: 'connection', label: '连接与更新'},
  {id: 'display', label: '窗口与局内指引'},
  {id: 'maintenance', label: '组合库与备份'},
]);

function settingToggle(action, label, on) {
  return `<div class="setting-row"><b>${label}</b><button type="button" class="switch ${on ? 'on' : ''}" data-action="${action}" role="switch" aria-checked="${on}" aria-label="${label}"><i></i></button></div>`;
}

function dataTone(phase) {
  if (phase === 'ready' || phase === 'idle') return 'ok';
  if (phase === 'pending' || phase === 'checking') return 'warn';
  return 'muted';
}

export function renderSettingsView({
  data,
  saved,
  client,
  boot,
  appUpdate,
  manualSyncing,
  checkingDataFeed = false,
  updating,
  updateMessage,
  activeTab = 'connection',
}) {
  const tab = SETTINGS_TABS.some(item => item.id === activeTab) ? activeTab : 'connection';
  const prefs = saved.preferences;
  const feed = data.dataFeed || {};
  const feedBusy = checkingDataFeed || feed.phase === 'checking';
  const manualBaseConflict = feed.reason === 'manual-base' && !!feed.release;

  const channels = buildDataChannelsSummary(data);
  const syncedChannels = channels.filter(row => row.state === 'ok' || row.state === 'ready').length;
  const community = data.communityFeed;
  const showCommunityRow = Boolean(
    community && (community.version || community.phase === 'pending' || community.phase === 'offline'),
  );
  const channelsSummary = [
    ...channels.map(row => `<li class="data-channel-row is-${e(row.state)}"><b>${e(row.label)}</b><span>${e(row.detail)}</span></li>`),
    ...(showCommunityRow
      ? [`<li class="data-channel-row is-${community.phase === 'ready' ? 'ok' : community.phase === 'pending' ? 'stale' : 'pending'}"><b>社区快照</b><span>${e(community.message || '使用内置资料')}${community.version ? ' · ' + e(community.version) : ''}</span></li>`]
      : []),
  ].join('');

  const waiting = channels.filter(row => row.pending).map(row => row.label);
  const dataStatusText = feedBusy ? '正在同步最新资料…' : feed.message || '使用本地资料';
  const dataMetaParts = [
    `基础 ${dateLabel(data.fetchedAt)}`,
    feed.mode === 'generation' && feed.serverCheckedAt ? `核对 ${dateLabel(feed.serverCheckedAt)}` : '',
    `${syncedChannels}/${channels.length} 频道就绪`,
    waiting.length ? `待启用 ${waiting.join('、')}` : '',
  ].filter(Boolean);
  const dataPrimaryAction = manualBaseConflict
    ? button('adopt-server-data', '采用服务器资料', 'check', 'primary small', `data-release="${e(feed.release)}"`)
    : button('refresh-statistics', feedBusy ? '同步中…' : '同步资料', 'refresh', 'primary small', feedBusy ? 'disabled' : '');

  const clientPhaseText = client.connected
    ? (PHASE_LABELS[client.phase] || '已就绪')
    : '未连接';
  const hasAppUpdate = ['available', 'ready', 'downloading', 'verifying'].includes(appUpdate?.phase);

  const tabBar = `<div class="settings-tabs" role="tablist" aria-label="数据与连接分组">${SETTINGS_TABS.map(item => {
    const selected = tab === item.id;
    const dot = item.id === 'connection' && hasAppUpdate ? '<span class="settings-tab-dot" aria-hidden="true"></span>' : '';
    return `<button type="button" class="settings-tab" id="settings-tab-${item.id}" role="tab" aria-selected="${selected}" tabindex="${selected ? '0' : '-1'}" data-action="settings-tab" data-tab="${item.id}">${item.label}${dot}</button>`;
  }).join('')}</div>`;

  // Tab 1: 连接与更新
  const dataPanel = `<section class="panel settings-data-panel">
   <div class="panel-head"><h3>游戏资料</h3><span class="badge ${feed.phase === 'ready' ? 'green' : feed.phase === 'pending' ? 'gold' : ''}">${e(data.version)}</span></div>
   <div class="panel-body">
    <div class="settings-status-banner is-${dataTone(feed.phase)}">
     <div class="settings-status-copy">
      <b role="status">${e(dataStatusText)}</b>
      <p>${e(dataMetaParts.join(' · '))}</p>
     </div>
     <div class="settings-actions">${dataPrimaryAction}</div>
    </div>
    ${settingToggle('auto-check', '自动更新游戏资料', !!prefs.autoCheck)}
    <details class="ui-help data-channels-details" data-disclosure-key="settings-data-channels">
     <summary>数据频道 · ${syncedChannels}/${channels.length}</summary>
     <ul class="data-channels-list">${channelsSummary}</ul>
    </details>
    <details class="ui-help settings-advanced-data" data-disclosure-key="settings-direct-source">
     <summary>高级与直连官方源</summary>
     <div class="setting-row">
      <b>直连 Riot 官方接口</b>
      ${button('update', updating ? '检查中…' : '直连官方源', 'refresh', 'quiet small', (updating ? 'disabled ' : '') + 'title="仅在资料服务器不可达时直连海外 Riot 接口检查基础资料"')}
     </div>
     ${updateMessage ? `<p id="update-message" class="settings-inline-status" role="status">${e(updateMessage)}</p>` : '<span id="update-message" role="status"></span>'}
     <p class="bottom-note">资料均经签名校验；对局中暂存，空闲后启用。失败时继续使用本地资料。</p>
    </details>
   </div>
  </section>`;

  const connectionPanel = `<section class="panel settings-connection">
   <div class="panel-head"><h3>客户端连接</h3><span class="badge ${client.connected ? 'green' : ''}">${client.connected ? '已连接' : '未连接'}</span></div>
   <div class="panel-body">
    <div class="settings-status-banner is-${client.connected ? 'ok' : 'muted'}">
     <div class="settings-status-copy">
      <b>${client.connected ? e(clientPhaseText) : '未检测到客户端'}</b>
      ${!client.connected && client.message ? `<p>${e(client.message)}</p>` : ''}
     </div>
     <div class="settings-actions">${button('launch-game', '打开游戏', 'arrow', client.connected ? 'small' : 'primary small')}${button('sync', manualSyncing ? '连接中…' : '重新连接', 'refresh', 'small', manualSyncing ? 'disabled' : '')}</div>
    </div>
    ${settingToggle('auto-sync', '自动同步选人', prefs.autoSync !== false)}
    ${settingToggle('auto-live', '读取局内装备', prefs.autoLive !== false)}
    <details class="ui-help settings-launch-paths" data-disclosure-key="settings-launch-paths">
     <summary>启动程序与目录</summary>
     <div class="setting-row"><div class="settings-path"><b>启动程序</b><p>${e(prefs.launchPath || '自动：WeGame 英雄联盟')}</p></div><div class="settings-actions">${button('choose-launch-path', '选择', '', 'small')}${button('reset-launch-path', '默认', '', 'quiet small')}</div></div>
     <div class="setting-row"><div class="settings-path"><b>游戏目录</b><p>${e(prefs.installPath || '自动检测')}</p></div>${button('choose-dir', '更改', '', 'small')}</div>
    </details>
    <details class="ui-help" data-disclosure-key="settings-connection-help">
     <summary>权限说明</summary>
     <p>客户端以管理员身份运行时，Windows 会弹出一次权限确认，确认后自动恢复读取。</p>
    </details>
   </div>
  </section>`;

  const updatePanelHtml = `<div class="settings-full-span">${appUpdatePanel({version: boot?.version, preferences: prefs, update: appUpdate, downloadDirectory: boot?.appUpdateDownloadDirectory})}</div>`;

  // Tab 2: 窗口与局内指引
  const guideFeatureRows = GUIDE_FEATURES.map(([field, label, defaultOn = true]) => {
    const enabled = prefs[field] ?? defaultOn;
    return `<div class="settings-feature-item"><span>${label}</span><button type="button" class="switch ${enabled ? 'on' : ''}" data-action="guide-feature" data-field="${field}" role="switch" aria-label="${label}" aria-checked="${enabled}"><i></i></button></div>`;
  }).join('');
  const afterGameOptions = GUIDE_AFTER_GAME_OPTIONS.map(
    ([id, label]) => `<option value="${id}" ${(prefs.guideAfterGame || 'hide') === id ? 'selected' : ''}>${label}</option>`,
  ).join('');
  const hexScanPosition = prefs.guideHexScanPosition === 'bottom' ? 'bottom' : 'top';

  const appearancePanel = `<section class="panel">
   <div class="panel-head"><h3>外观与侧栏</h3></div>
   <div class="panel-body">
    <div class="settings-quick-bar settings-actions">
     ${button('theme-open', '配色主题', '', 'small')}
     ${button('presentation-open', '字号与样式', 'settings', 'small')}
     ${button('player-flow-settings', '选人与侧栏', 'settings', 'small')}
     ${button('recover-guide', '找回指引', 'book', 'quiet small')}
    </div>
    ${settingToggle('client-companion', '选人时显示侧栏', prefs.clientCompanion !== false)}
    ${settingToggle('chat-notice', '配置完成后向队伍播报', prefs.chatNotice === true)}
    ${settingToggle('post-game-popup', '赛后评分窗口', prefs.postGamePopup !== false)}
    <div class="setting-row"><b>对局结束后</b><select class="select" id="guide-after-game" aria-label="游戏结束后的指引">${afterGameOptions}</select></div>
   </div>
  </section>`;

  const hudPanel = `<section class="panel">
   <div class="panel-head"><h3>局内小窗与海克斯识卡</h3></div>
   <div class="panel-body">
    ${settingToggle('guide-auto-show', '开局自动显示小窗', prefs.guideAutoShow !== false)}
    ${settingToggle('guide-hex-auto-scan', '自动发现海克斯选牌', prefs.guideHexAutoScan !== false)}
    ${prefs.guideHexAutoScan === false ? '<p>选牌时按 <kbd class="key">Alt+Q</kbd> 开始识别，选完这轮后自动停止截屏。</p>' : ''}
    <div class="setting-row"><label for="guide-hex-scan-position"><b>海克斯识卡浮窗位置</b></label><select class="select" id="guide-hex-scan-position"><option value="top" ${hexScanPosition === 'top' ? 'selected' : ''}>卡片正上方</option><option value="bottom" ${hexScanPosition === 'bottom' ? 'selected' : ''}>卡片正下方</option></select></div>
    <div class="settings-subsection">
     <div class="settings-subsection-title">局内显示模块</div>
     <div class="settings-feature-grid">${guideFeatureRows}</div>
    </div>
    <details class="ui-help" data-disclosure-key="settings-window-help">
     <summary>快捷键与窗口检查</summary>
     <p>主界面 <kbd class="key">Ctrl+Shift+Space</kbd> · 指引 <kbd class="key">Ctrl+Shift+G</kbd> · 识卡 <kbd class="key">Alt+Q</kbd>。建议使用无边框模式。</p>
     <p>对局掉帧时可关闭自动发现。选牌时按 Alt+Q，只跟踪这轮选牌和换牌，平时不截屏。</p>
     <div class="settings-actions">${button('window-info', '窗口检查', '', 'small')}</div>
    </details>
   </div>
  </section>`;

  // Tab 3: 组合库与备份
  const sourceRows = [
    ['Riot Data Dragon', '英雄、装备、符文、召唤师技能', 'https://developer.riotgames.com/docs/lol'],
    ['腾讯英雄联盟', '国服名称与搜索别名', 'https://lol.qq.com/data/info-heros.shtml'],
    ['CommunityDragon', '英雄数值与游戏资源', 'https://www.communitydragon.org'],
    ['OP.GG', buildSourceLabel(data.buildSource), 'https://op.gg/lol/champions'],
  ]
    .map(([name, desc, url]) => `<div class="source-row"><span><b>${name}</b> · ${e(desc)}</span>${button('link', '查看', '', 'quiet small', `data-url="${url}"`)}</div>`)
    .join('');

  const catalogCount = (data.catalog?.duos?.length || 0) + (data.catalog?.trios?.length || 0);
  const backupAboutPanel = `<section class="panel full">
   <div class="panel-head"><h3>备份与关于</h3><span class="badge">${e(CATALOG_BASE_LABELS[data.catalogInfo?.baseKind] || '软件内置')} · ${catalogCount} 套组合</span></div>
   <div class="panel-body">
    <div class="setting-row">
     <b>收藏与偏好备份</b>
     <div class="settings-actions">${button('export', '导出备份', 'download', 'small')}${button('import', '导入备份', 'upload', 'small')}</div>
    </div>
    <details class="ui-help" data-disclosure-key="settings-sources">
     <summary>数据来源与版本说明</summary>
     ${sourceRows}
     <p class="bottom-note">机制规则 ${RULES_PATCH}${data.patch !== RULES_PATCH ? '（待复核）' : ''}${data.augmentError ? ' · ' + e(data.augmentError) : ''} · 目录：${e(boot?.dataPath || '当前浏览器')}</p>
     <p class="bottom-note">游戏资源归 Riot Games 所有。开黑搭子是独立工具，未获 Riot Games 或腾讯认可或赞助。</p>
    </details>
   </div>
  </section>`;

  return `<div class="settings-shell">
  ${tabBar}
  <div role="tabpanel" aria-labelledby="settings-tab-connection" data-settings-panel="connection" ${tab === 'connection' ? '' : 'hidden="until-found"'}>
   <div class="settings-grid">${dataPanel}${connectionPanel}${updatePanelHtml}</div>
  </div>
  <div role="tabpanel" aria-labelledby="settings-tab-display" data-settings-panel="display" ${tab === 'display' ? '' : 'hidden="until-found"'}>
   <div class="settings-grid">${appearancePanel}${hudPanel}</div>
  </div>
  <div role="tabpanel" aria-labelledby="settings-tab-maintenance" data-settings-panel="maintenance" ${tab === 'maintenance' ? '' : 'hidden="until-found"'}>
   <div class="settings-grid">
    ${backupAboutPanel}
    ${catalogPanel(data)}
   </div>
  </div>
 </div>`;
}
