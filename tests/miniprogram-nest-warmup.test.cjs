'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const warmup = require('../miniprogram/pages/index/nest-warmup');
const tick = () => new Promise(resolve => setImmediate(resolve));

function harness(t) {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const wxBefore = global.wx;
    global.wx = { getNetworkType: cb => cb.success({ networkType: 'wifi' }) };
    t.after(() => { global.wx = wxBefore; });
    return {
        ...warmup, nestRendered: true, cloudVisible: true, loadedNestPoster: 'a', count: 0,
        data: { cloudStatus: { online: true }, osmanthusBackdropActive: true, birdScenePoster: 'a',
            corgiClips: [], stats: [{key:'mood'}], tools: [{key:'supply'}] },
        settledNestIcons: new Set(['avatar','points','spark','mood','supply']),
        async warmNestCatalog() { this.count++; this.catalogWarmup = {}; },
        clearNestCatalogWarmup() { this.catalogWarmup = null; },
    };
}

test('idle warmup waits for rendered HUD, matching poster or movie first frame, cloud and packaged artwork', async t => {
    const p = harness(t);
    p.data.corgiClips = [{key:'idle'}];
    assert.equal(p.nestCanWarm(), false);
    p.data.corgiPlaying = true;
    p.data.cloudStatus.loading = true;
    assert.equal(p.nestCanWarm(), false);
    p.data.cloudStatus.loading = false;
    p.settledNestIcons.delete('supply');
    assert.equal(p.nestCanWarm(), false);
    p.settleNestImage({currentTarget:{dataset:{preloadSlot:'supply'}}});
    let finish;
    p.releaseImagesPending = new Promise(resolve => { finish = resolve; });
    t.mock.timers.tick(700);
    await tick();
    assert.equal(p.count, 0);
    p.releaseImagesPending = null;
    finish();
    await tick();
    assert.equal(p.count, 1);
    p.scheduleNestWarmup();
    t.mock.timers.tick(1000);
    await tick();
    assert.equal(p.count, 1);
    p.data.corgiClips = [];
    p.data.birdScenePoster = 'changed';
    assert.equal(p.nestCanWarm(), false);
});

test('slow network, open panels, hidden pages and late network callbacks cannot warm', async t => {
    const p = harness(t);
    const attempt = async () => { p.scheduleNestWarmup(); t.mock.timers.tick(700); await tick(); };
    global.wx.getNetworkType = cb => cb.success({networkType:'2g'});
    await attempt();
    p.data.sheet = {type:'login'};
    global.wx.getNetworkType = cb => cb.success({networkType:'wifi'});
    await attempt();
    p.data.sheet = null;
    let onNetwork;
    global.wx.getNetworkType = cb => { onNetwork = cb.success; };
    await attempt();
    p.cloudVisible = false;
    p.stopNestWarmup();
    onNetwork({ networkType:'wifi' });
    await tick();
    assert.equal(p.count, 0);
    p.cloudVisible = true;
    global.wx.getNetworkType = cb => cb.success({networkType:'4g'});
    await attempt();
    assert.equal(p.count, 1);
});
