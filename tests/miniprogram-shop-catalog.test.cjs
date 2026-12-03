'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const catalog = require('../miniprogram/utils/shop-catalog');
const fallbackCatalog = require('../miniprogram/utils/catalog');
const config = require('../miniprogram/utils/config');
const nestShop = require('../miniprogram/pages/index/nest-shop');

const OSS = 'https://assets.xinchengip.com/bird/v1/oss/uploads/';
const OLD_XIHU = '/assets/shop/products/hangzhou-xihu/cover-480.c0a88c859a03.webp';
const wait = () => new Promise(resolve => setImmediate(resolve));
const event = id => ({ currentTarget: { dataset: { id } } });

function product(id = 'hangzhou-live', changes = {}) {
    return {
        id, title: '现场编辑后的商品', cityCode: 'hangzhou', cityKey: 'HANGZHOU', cityName: '杭州',
        remark: '毛绒玩偶', description: '后台最新描述', price: 88.5, sortOrder: 1,
        coverImageUrl: OSS + 'cover.webp', detailImageUrl: OSS + 'detail.jpg',
        purchaseUrl: 'https://e.tb.cn/example', stock: null, sales: 0,
        ...changes,
    };
}

function installWx(t, asset = 'default') {
    const originalWx = global.wx;
    const originalBase = config.API_BASE;
    config.API_BASE = 'https://' + asset + '.example.test/bird/v1';
    const calls = [];
    const storage = new Map();
    global.wx = {
        request(request) { calls.push(request); },
        getStorageSync(key) { return storage.get(key); },
        setStorageSync(key, value) { storage.set(key, value); },
        showToast() {},
    };
    t.after(() => {
        global.wx = originalWx;
        config.API_BASE = originalBase;
    });
    function reply(index, items, { statusCode = 200, total = items.length, page = 1 } = {}) {
        calls[index].success({ statusCode, data: { items, total, page, pageSize: 100, cities: [] } });
    }
    return { calls, storage, reply };
}

test('读取所有分页，保留稳定商品 ID、城市键、真实运营字段；仅匹配旧指纹时用包内图', async t => {
    const { calls, reply } = installWx(t, 'paging');
    const pending = catalog.read();
    assert.match(calls[0].url, /\/bird\/v1\/shop\/products\?page=1&pageSize=100$/);
    const first = product('hangzhou-xihu', { coverImageUrl: OLD_XIHU, stock: 0, sales: null });
    const pageOne = [first, ...Array.from({ length: 99 }, (_, index) => product('hangzhou-' + index))];
    reply(0, pageOne, { total: 101 });
    await wait();
    assert.match(calls[1].url, /\?page=2&pageSize=100$/);
    reply(1, [product('luoyang-qingyu', {
        cityCode: 'LUOYANG', cityKey: 'LUOYANG', cityName: '洛阳',
        coverImageUrl: OSS + 'updated.webp', detailImageUrl: 'https://lookalike.invalid/detail.png',
    })], { total: 101, page: 2 });
    const received = await pending;
    assert.equal(received.products.length, 101);
    assert.equal(received.state, 'live');
    assert.deepEqual(received.cities.map(city => city.code), ['', 'hangzhou', 'luoyang']);
    const item = received.byId.get(first.id);
    assert.equal(item.cover, fallbackCatalog.PRODUCTS.find(entry => entry.id === first.id).cover);
    assert.equal(item.detailImage, OSS + 'detail.jpg');
    assert.equal(item.description, '后台最新描述');
    assert.equal(item.priceText, '¥88.50');
    assert.equal(item.purchaseUrl, first.purchaseUrl);
    assert.equal(item.stock, 0);
    assert.equal(item.sales, null);
    const updated = received.byId.get('luoyang-qingyu');
    assert.equal(updated.cover, OSS + 'updated.webp');
    assert.equal(updated.detailImage, '');
    assert.equal(updated.stock, null);
    assert.equal(updated.sales, 0);
});

test('只有首个路由 404 才用备用目录；有效空目录和后续 404 保留零商品', async t => {
    const { calls, reply } = installWx(t, 'fallback');
    let pending = catalog.read();
    reply(0, [], { statusCode: 404 });
    let received = await pending;
    assert.equal(received.state, 'fallback');
    assert.equal(received.products.length, 17);

    pending = catalog.read();
    reply(1, []);
    received = await pending;
    assert.equal(received.state, 'live');
    assert.deepEqual(received.products, []);

    pending = catalog.read();
    reply(2, [], { statusCode: 404 });
    received = await pending;
    assert.equal(received.state, 'fallback');
    assert.deepEqual(received.products, []);

    pending = catalog.read();
    reply(3, [], { statusCode: 503 });
    await assert.rejects(pending, /商品目录/);

    pending = catalog.read();
    calls[4].success({ statusCode: 200, data: null });
    await assert.rejects(pending, /商品目录/);
});

test('页间出现重复 ID 或总数变化时拒绝混合快照', async t => {
    const { reply } = installWx(t, 'atomic');
    let pending = catalog.read();
    const batch = Array.from({ length: 100 }, (_, index) => product('hangzhou-' + index));
    reply(0, batch, { total: 101 });
    await wait();
    reply(1, [batch[0]], { total: 101, page: 2 });
    await assert.rejects(pending, /读取不完整/);

    pending = catalog.read();
    reply(2, batch, { total: 101 });
    await wait();
    reply(3, [product('hangzhou-last')], { total: 102, page: 2 });
    await assert.rejects(pending, /读取不完整/);
});

test('小窝弹框每次打开读取当前商品，释放弹框后不会应用迟到结果', async t => {
    const { reply, storage } = installWx(t, 'nest');
    const page = {
        ...nestShop, cloudVisible: true, data: { sheet: null },
        setData(patch, next) {
            for (const [key, value] of Object.entries(patch)) {
                const [field, child] = key.split('.');
                if (child) this.data[field][child] = value;
                else this.data[field] = value;
            }
            next?.();
        },
        openSheet(sheet) { this.data.sheet = sheet; },
        closeSheet() { this.finishNestShop(); this.data.sheet = null; },
    };
    page.openNestShop();
    assert.equal(page.data.shopCatalogState, 'loading');
    reply(0, [product()]);
    await wait();
    assert.equal(page.data.shopReady['hangzhou-live'], true);
    const shelf = page.data.shopShelves[0];
    assert.equal(shelf.code, 'hangzhou');
    assert.deepEqual(shelf.products.map(product => product.title), ['现场编辑后的商品']);
    page.showNestShopDetail(event('hangzhou-live'));
    assert.equal(page.data.shopDetail.detailImage, OSS + 'detail.jpg');
    page.onNestShopDetailImageError(event('hangzhou-live'));
    assert.equal(page.data.shopDetailImageFailed, true);
    page.toggleNestShopProduct(event('hangzhou-live'));
    assert.deepEqual([...storage.values()][0], ['hangzhou-live']);
    page.closeSheet();

    page.openNestShop();
    page.closeSheet();
    page.openNestShop();
    reply(1, [product('hangzhou-stale')]);
    await wait();
    assert.deepEqual(page.data.shopShelves, []);
    reply(2, []);
    await wait();
    assert.equal(page.data.shopCatalogState, 'empty');
    assert.deepEqual(page.data.shopShelves, []);
    assert.deepEqual([...storage.values()][0], ['hangzhou-live']);
});

test('独立商城刷新运营价格和筛选，商品下架后从列表和可见购物车移除', async t => {
    const { reply, storage } = installWx(t, 'standalone');
    let definition;
    const originalPage = global.Page;
    global.Page = value => { definition = value; };
    t.after(() => { global.Page = originalPage; });
    require('../miniprogram/pages/shop/shop.js');
    const page = { ...definition, data: structuredClone(definition.data), setData(update) { Object.assign(this.data, update); } };
    page.onLoad();
    page.shopVisible = true;
    let pending = page.loadCatalog();
    reply(0, [product()]);
    await pending;
    await page.shopCoversPending;
    assert.deepEqual(page.data.cityNames, ['全部城市', '杭州']);
    assert.equal(page.data.visibleProducts[0].priceText, '¥88.50');
    assert.equal(page.data.readyCovers['hangzhou-live'], true);
    page.handleCityChange({ detail: { value: '1' } });
    page.handleOpen(event('hangzhou-live'));
    assert.equal(page.data.detail.description, '后台最新描述');
    page.addToCart('hangzhou-live');
    assert.deepEqual([...storage.values()][0], ['hangzhou-live']);

    pending = page.loadCatalog();
    reply(1, [product('hangzhou-live', { price: 92, title: '已替换金额' })]);
    await pending;
    assert.equal(page.data.cityIndex, 1);
    assert.equal(page.data.cartItems[0].priceText, '¥92');
    assert.equal(page.data.visibleProducts[0].title, '已替换金额');

    pending = page.loadCatalog();
    reply(2, []);
    await pending;
    assert.deepEqual(page.data.visibleProducts, []);
    assert.deepEqual(page.data.cartItems, []);
    assert.equal(page.data.cartCount, 0);
    assert.equal(page.data.emptyVisible, true);
    assert.deepEqual([...storage.values()][0], ['hangzhou-live']);
});
