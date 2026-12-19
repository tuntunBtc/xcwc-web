'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const analyticsPath = path.join(__dirname, '../miniprogram/utils/analytics.js');
const appConfigPath = path.join(__dirname, '../miniprogram/utils/app-config.js');
const shopCatalogPath = path.join(__dirname, '../miniprogram/utils/shop-catalog.js');

function resetModule(file) {
    delete require.cache[require.resolve(file)];
}

test('analytics detects standee, box, nfc, share, and direct launch sources', () => {
    resetModule(analyticsPath);
    const analytics = require(analyticsPath);
    assert.equal(analytics.detectSource({ query: { src: 'standee' } }), 'standee');
    assert.equal(analytics.detectSource({ query: { from: 'box' } }), 'box');
    assert.equal(analytics.detectSource({ query: { scene: 's=standee' } }), 'standee');
    assert.equal(analytics.detectSource({ query: { scene: 's_box' } }), 'box');
    assert.equal(analytics.detectSource({ query: { birdCode: 'ZJ-HZ-HY-123' } }), 'nfc');
    assert.equal(analytics.detectSource({ scene: 1007, query: {} }), 'share');
    assert.equal(analytics.detectSource({ query: {} }), 'direct');
});

test('app-config controls shop visibility and shop-catalog prefers Weidian when configured', async () => {
    const storage = new Map();
    let navigated = null;
    let clipboard = null;
    global.wx = {
        getAccountInfoSync: () => ({ miniProgram: { envVersion: 'release' } }),
        getStorageSync: k => storage.get(k),
        setStorageSync: (k, v) => storage.set(k, v),
        navigateToMiniProgram: opts => { navigated = opts; },
        setClipboardData: opts => { clipboard = opts.data; opts.success?.(); },
        request: opts => {
            if (opts.url.endsWith('/config')) {
                opts.success?.({ statusCode: 200, data: { shopEnabled: true, weidianAppId: 'wx1234567890abcdef', weidianPath: 'pages/home/index' } });
            }
            opts.complete?.();
        },
    };
    const configPath = path.join(__dirname, '../miniprogram/utils/config.js');
    resetModule(configPath);
    const cfg = require(configPath);
    const prevBase = cfg.API_BASE;
    cfg.API_BASE = 'https://api.xinchengip.com/bird/v1';
    try {
        resetModule(appConfigPath);
        resetModule(shopCatalogPath);
        const appConfig = require(appConfigPath);
        // Release defaults to hidden before live config arrives.
        assert.equal(appConfig.isShopEnabled(), false);
        await appConfig.refresh(true);
        assert.equal(appConfig.isShopEnabled(), true);
        assert.equal(appConfig.weidianConfig().appId, 'wx1234567890abcdef');

        const shopCatalog = require(shopCatalogPath);
        shopCatalog.openTaobaoPurchase({ title: '桂花鸟', purchaseUrl: 'https://e.tb.cn/abc' });
        assert.equal(navigated?.appId, 'wx1234567890abcdef');
        assert.equal(navigated?.path, 'pages/home/index');
        assert.equal(clipboard, null);
    } finally {
        cfg.API_BASE = prevBase;
        delete global.wx;
    }
});
