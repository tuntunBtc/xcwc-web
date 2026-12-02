'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const config = require('../miniprogram/utils/config');
const catalog = require('../miniprogram/pages/index/nest-catalog');
const shop = require('../miniprogram/pages/index/nest-shop');
const media = require('../miniprogram/utils/collection-media');
const { PRODUCTS } = require('../miniprogram/utils/catalog');

function setup(t) {
    const originalWx = global.wx;
    const originalBase = config.API_BASE;
    const requests = [], toasts = [];
    global.wx = { request(params) {
        const task = { abort: () => params.fail(Error('aborted')) };
        requests.push(params);
        return task;
    }};
    config.API_BASE = 'https://test.invalid/bird/v1';
    t.after(() => { global.wx = originalWx; config.API_BASE = originalBase; });
    const page = { ...catalog, ...shop, cloudVisible: true, cloudView: 1, data: {},
        setData(patch) { Object.assign(this.data, patch); }, showToast(text) { toasts.push(text); },
    };
    const reply = (i, name) => requests[i].success({ statusCode: 200, data: { content: { characters: [
        { id: 'id', name, adoptionEnabled: true, brand: { coverAssetId: '1'.repeat(32) } },
    ] } } });
    return { page, requests, toasts, reply };
}

test('public role preload previews once and each later opening queries live data', async t => {
    const {page, requests, reply} = setup(t);
    const warm = page.warmNestCatalog();
    reply(0, '旧名字');
    await warm;
    assert.equal(page.data.previewChoices, undefined);
    page.data.sheet = { type: 'switch' };
    const opened = page.loadPreviewBirds();
    assert.equal(page.data.previewChoices[0].name, '旧名字');
    reply(1, '已改名');
    await opened;
    assert.equal(page.data.previewChoices[0].name, '已改名');
    page.data.sheet = { type: 'switch' };
    const reopened = page.loadPreviewBirds();
    assert.deepEqual(page.data.previewChoices, []);
    reply(2, '再次更新');
    await reopened;
    assert.equal(requests.length, 3);
    assert.equal(page.data.previewChoices[0].name, '再次更新');
});

test('opening during preload shares the request; closing prevents stale updates', async t => {
    const { page, requests, reply } = setup(t);
    const warm = page.warmNestCatalog();
    page.data.sheet = { type: 'switch' };
    const opened = page.loadPreviewBirds();
    page.data.sheet = null;
    reply(0, 'old');
    await Promise.all([warm,opened]);
    assert.equal(requests.length, 1);
    assert.deepEqual(page.data.previewChoices, []);
    assert.equal(page.catalogWarmup.choices, undefined);
});

test('leaving cancels preload silently and a later visit retries', async t => {
    const { page, requests, toasts, reply } = setup(t);
    const warm = page.warmNestCatalog();
    page.cloudVisible = false;
    page.clearNestCatalogWarmup();
    await warm;
    assert.deepEqual(toasts, []);
    page.cloudVisible = true;
    page.cloudView++;
    const next = page.warmNestCatalog();
    assert.equal(requests.length, 2);
    reply(1, '新');
    await next;
    assert.equal(page.catalogWarmup.choices[0].name, '新');
});

test('only first three release covers warm sequentially and opening a panel stops remaining work', async t => {
    const { page } = setup(t), loaded = [];
    config.API_BASE = '';
    media.loadShopCovers = async ([p]) => { loaded.push(p.id); return [p.id]; };
    t.after(()=>delete media.loadShopCovers);
    await page.warmNestCatalog();
    await page.warmNestCatalog();
    assert.deepEqual(loaded, PRODUCTS.filter(p => p.city === '杭州').slice(0,3).map(p=>p.id));
    loaded.length = 0;
    page.clearNestCatalogWarmup();
    media.loadShopCovers = async ([p]) => { loaded.push(p.id); page.data.sheet = { type: 'nestShop' }; return [p.id]; };
    await page.warmNestCatalog();
    assert.equal(loaded.length, 1);
});

test('a failed idle request remains silent and the next picker open recovers', async t => {
    const { page, requests, reply, toasts } = setup(t);
    const warm = page.warmNestCatalog();
    requests[0].success({ statusCode: 503, data: {} });
    await warm;
    assert.deepEqual(toasts, []);
    page.data.sheet = { type: 'switch' };
    const opened = page.loadPreviewBirds();
    reply(1, '恢复');
    await opened;
    assert.equal(page.data.previewChoices[0].name, '恢复');
    const nextOpen = page.loadPreviewBirds();
    requests[2].fail(Error('offline'));
    await nextOpen;
    assert.deepEqual(page.data.previewChoices, []);
    assert.deepEqual(toasts, ['小鸟配置暂时无法读取']);
});

test('a change to the idle condition prevents the second cover from starting', async t => {
    const { page } = setup(t);
    config.API_BASE = '';
    let idle = true;
    page.nestCanWarm = () => idle;
    const loaded = [];
    media.loadShopCovers = async ([p]) => { loaded.push(p.id); idle = false; return [p.id]; };
    t.after(() => delete media.loadShopCovers);
    await page.warmNestCatalog();
    assert.equal(loaded.length, 1);
});

test('after a long stay the picker waits for current data before displaying any rows', async t => {
    const { page, reply } = setup(t);
    const warm = page.warmNestCatalog();
    reply(0, '旧配置');
    await warm;
    page.catalogWarmup.receivedAt -= 60000;
    page.data.sheet = { type: 'switch' };
    const opened = page.loadPreviewBirds();
    assert.deepEqual(page.data.previewChoices, []);
    reply(1, '最新配置');
    await opened;
    assert.equal(page.data.previewChoices[0].name, '最新配置');
});
