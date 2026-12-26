const OPTIONAL_FEED_SPECS = Object.freeze([
  {key: 'hexRankings', factory: 'createHexRankingsCache', publishKeys: ['hexRankings', 'hexRankingsSource']},
  {key: 'hexItems', factory: 'createHexItemsFeedSync', publishKeys: ['hexItemStats']},
  {key: 'hexStatistics', factory: 'createHexStatisticsFeedSync', publishKeys: ['hexStatistics']},
  {key: 'communityRadar', factory: 'createCommunityRadarFeedSync', publishKeys: ['communityRadar']},
  {key: 'pairs', factory: 'createPairsFeedSync', publishKeys: ['pairStatistics']},
  {key: 'abilities', factory: 'createAbilitiesFeedSync', publishKeys: ['abilityReference']},
  {key: 'extraBuilds', factory: 'createExtraBuildsFeedSync', publishKeys: ['buildSources', 'builds']},
]);

function createOptionalFeedCoordinator({
  dataRoot,
  getData,
  canActivate,
  publishData,
  onCommit = () => {},
  onExtraBuildsUpdate = null,
  factories,
  generation,
  legacyFeed,
  communityFeed,
}) {
  const feeds = {};
  for (const spec of OPTIONAL_FEED_SPECS) {
    const create = factories[spec.factory];
    // Older syncs keep their candidate private. They consult the gate only
    // for a verified candidate, including the final pre-promotion refresh.
    let deferredFor = null;
    const observe = allowed => {
      deferredFor = allowed ? null : getData();
      return allowed;
    };
    const gate = () => observe(canActivate());
    if (canActivate.capture) gate.capture = () => {
      const permit = canActivate.capture();
      const wrapped = () => observe(permit());
      if (permit.refresh) wrapped.refresh = async () => observe(await permit.refresh());
      return wrapped;
    };
    const feed = create({
      root: dataRoot,
      getData,
      canActivate: gate,
      onUpdate: () => {
        deferredFor = null;
        onCommit();
        if (spec.key === 'extraBuilds' && typeof onExtraBuildsUpdate === 'function') {
          onExtraBuildsUpdate();
          publishData([...spec.publishKeys, 'catalogInfo']);
          return;
        }
        publishData(spec.publishKeys);
      },
    });
    const hasPending = () => feed.hasPending?.() ?? (feed.summary?.().phase === 'pending' || deferredFor === getData());
    const run = async (method, options) => {
      const data = getData();
      deferredFor = null;
      try {
        return await feed[method]?.(options);
      } finally {
        if (data === getData()) {
          const phase = hasPending() ? 'pending' : feed.summary?.().phase === 'offline' ? 'offline' : null;
          if ((data.optionalFeedStatus?.[spec.key] ?? null) !== phase) {
            data.optionalFeedStatus = {...data.optionalFeedStatus, [spec.key]: phase};
            publishData(['optionalFeedStatus']);
          }
        }
      }
    };
    feeds[spec.key] = {...feed, hasPending, check: options => run('check', options), flushPending: () => run('flushPending')};
  }
  const optionalList = OPTIONAL_FEED_SPECS.map(spec => feeds[spec.key]);

  const checkStructuredStatistics = async options => {
    const info = await generation.check(options);
    return !generation.hasAccepted() && info.phase === 'offline' && legacyFeed
      ? legacyFeed.check(options)
      : info;
  };

  const hasPending = () => optionalList.some(feed => feed.hasPending());
  const dataFeed = {
    hasPending,
    summary: () => (!generation.hasAccepted() && ['idle', 'offline'].includes(generation.summary().phase)
      ? legacyFeed?.summary() || generation.summary()
      : generation.summary()),
    check: async options => {
      const [info] = await Promise.all([
        checkStructuredStatistics(options),
        communityFeed.check(options),
        ...optionalList.map(feed => feed.check(options).catch(() => null)),
      ]);
      return info;
    },
    activate: async () => {
      await generation.activate();
      if (!generation.hasAccepted() && generation.summary().phase !== 'pending') await legacyFeed?.activate();
      await communityFeed.activate();
      await Promise.all(optionalList.map(feed => Promise.resolve(feed.flushPending?.()).catch(() => null)));
    },
  };

  const forceCheckOptional = () => {
    for (const feed of optionalList) feed.check({force: true}).catch(() => null);
  };

  return {feeds, dataFeed, hasPending, forceCheckOptional, canActivateOptionalFeed: canActivate};
}

module.exports = {OPTIONAL_FEED_SPECS, createOptionalFeedCoordinator};
