'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const cart = require('../miniprogram/utils/cart-storage');
const media = require('../miniprogram/utils/collection-media');
const catalog = require('../miniprogram/utils/catalog');
const shop = require('../miniprogram/pages/index/nest-shop');

const tick = () => new Promise(resolve => setImmediate(resolve));
const event = dataset => ({ currentTarget: { dataset } });
const first = catalog.PRODUCTS[0];

function harness(t, loader = async products => products.map(p => p.id)) {
    t.mock.method(media, 'load', async () => ({}));
    media.loadShopCovers = loader;
    const originalWx = global.wx;
    const toasts = [];
    const saved = new Map();
    global.wx = {
        showToast: opt => toasts.push(opt.title),
        getStorageSync: key => saved.get(key),
        setStorageSync: (key, value) => saved.set(key, value),
    };
    t.after(() => { delete media.loadShopCovers; global.wx = originalWx; });
    const bar = { data: {}, setData(patch) { Object.assign(this.data, patch); } };
    let observer;
    const page = {
        ...shop, cloudVisible: true, data: { sheet: null },
        getTabBar: () => bar, openSheet(value) { this.data.sheet = value; },
        setData(patch, done) {
            for (const [key, value] of Object.entries(patch)) {
                const [field, id] = key.split('.');
                if (id) this.data[field][id] = value;
                else this.data[field] = value;
            }
            if (done) done();
        },
        createIntersectionObserver() {
            observer = { relativeToViewport() { return this; }, observe(selector, cb) { this.cb = cb; }, disconnect() { this.closed = true; } };
            return observer;
        },
        closeSheet() { this.finishNestShop(); this.data.sheet = null; },
    };
    return { page, saved, bar, toasts, observer: () => observer };
}

test('商城在小窝页打开并保留城市和横向滚动列表，详情与列表共用一个贴底容器', async t => {
    const loads = [];
    const { page, bar, observer } = harness(t, async products => {
        loads.push(products.map(p => p.id));
        return products.map(p => p.id);
    });
    page.openNestShop();
    assert.equal(bar.data.nestShopOpen, true);
    assert.equal(page.data.sheet.type, 'nestShop');
    assert.deepEqual(page.data.shopShelves.map(s => s.city), ['杭州','苏州','绍兴','台州','洛阳']);
    assert.equal(page.data.shopShelves.flatMap(s => s.products).length, 17);
    await tick();
    assert.equal(loads.flat().length, 3);
    const late = catalog.PRODUCTS.at(-1);
    const intersection = { intersectionRatio: 1, dataset: { id: late.id } };
    observer().cb(intersection);
    observer().cb(intersection);
    await tick();
    assert.deepEqual(loads.at(-1), [late.id]);
    const row = { currentTarget: { dataset: { code: 'hangzhou' } }, detail: { scrollLeft: 480 } };
    page.onNestShopRowScroll(row);
    page.showNestShopDetail(event({ id: late.id }));
    assert.equal(page.data.shopDetail, late);
    page.backToNestShopList();
    assert.equal(page.nestShopSession.rowOffsets.hangzhou, 480);
    const wxml = fs.readFileSync(path.join(__dirname, '../miniprogram/pages/index/index.wxml'), 'utf8');
    assert.match(wxml, /<scroll-view id="nest-shop-list"[^>]+nest-store-underlay/);
    assert.doesNotMatch(wxml.match(/<scroll-view id="nest-shop-list"[^>]+>/)[0], /\s(?:wx:if|hidden)="/);
    page.closeSheet();
    assert.equal(observer().closed, true);
    assert.equal(bar.data.nestShopOpen, false);
});

test('商城与原页面共用本机购物车，兼容旧数据，读写失败均保留之前的选择', t => {
    const { page, toasts } = harness(t);
    cart.write(['removed',first.id,first.id,null]);
    page.openNestShop();
    assert.equal(page.data.shopSelected[first.id], true);
    const other = catalog.PRODUCTS[1];
    page.toggleNestShopProduct(event({ id: other.id }));
    assert.deepEqual(cart.read(), [first.id,other.id]);
    page.toggleNestShopProduct(event({ id: first.id }));
    assert.deepEqual(cart.read(), [other.id]);
    global.wx.setStorageSync = () => { throw Error('quota'); };
    page.toggleNestShopProduct(event({ id: other.id }));
    assert.equal(page.data.shopSelected[other.id], true);
    assert.deepEqual(cart.read(), [other.id]);
    global.wx.getStorageSync = () => { throw Error('storage'); };
    page.toggleNestShopProduct(event({ id: other.id }));
    assert.equal(page.data.shopSelected[other.id], true);
    assert.deepEqual(toasts.slice(-2), ['购物车未保存，请重试', '购物车读取失败，请重试']);
    page.closeSheet();
});

test('封面失败可按商品重试，忽略上一次加载的错误和已关闭弹层的返回', async t => {
    const pending = [];
    const { page } = harness(t, (products, attempts) => new Promise(resolve => pending.push({products, attempts: {...attempts}, resolve})));
    page.openNestShop();
    await tick();
    pending[0].resolve([]);
    await tick();
    assert.equal(page.data.shopFailed[first.id], true);
    page.retryNestShopImage(event({ id: first.id }));
    page.retryNestShopImage(event({ id: first.id }));
    await tick();
    assert.equal(pending.length, 2);
    assert.equal(pending[1].attempts[first.id], 1);
    pending[1].resolve([first.id]);
    await tick();
    page.onNestShopImageError(event({ id: first.id, attempt: 0 }));
    assert.equal(page.data.shopReady[first.id], true);
    page.onNestShopImageError(event({ id: first.id, attempt: 1 }));
    assert.equal(page.data.shopFailed[first.id], true);
    page.retryNestShopImage(event({ id: first.id }));
    await tick();
    page.closeSheet();
    page.openNestShop();
    pending[2].resolve([first.id]);
    await tick();
    assert.equal(page.data.shopReady[first.id], undefined);
    page.closeSheet();
});
