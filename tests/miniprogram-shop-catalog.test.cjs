'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const catalog = require('../miniprogram/utils/shop-catalog');
const fallbackCatalog = require('../miniprogram/utils/catalog');
const config = require('../miniprogram/utils/config');
const nestShop = require('../miniprogram/pages/index/nest-shop');

const OSS = 'https://assets.xinchengip.com/bird/v1/oss/uploads/';
const OLD_XIHU = '/assets/shop/products/hangzhou-xihu/cover-480.c0a88c859a03.webp';
const OLD_XIHU_DETAIL = '/assets/shop/products/hangzhou-xihu/detail-optimized.6f9fcd2fc201.webp';
const wait = () => new Promise(resolve => setImmediate(resolve));
const event = id => ({ currentTarget: { dataset: { id } } });

function product(id = 'hangzhou-live', changes = {}) {
    return {
        id, title: '现场编辑后的商品', cityCode: 'HANGZHOU', cityName: '杭州',
        remark: '毛绒玩偶', description: '后台最新描述', price: 88.5, sortOrder: 1,
        originalPrice: 109, badge: '限量新品', spec: '高约 15cm · 亲肤短毛绒',
        galleryImages: [OSS + 'cover.webp', OSS + 'detail.jpg'], ipCode: 'HANGZHOU-GUIHUA',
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
    assert.equal(calls[0].header['Cache-Control'], 'no-cache');
    const first = product('hangzhou-xihu', { coverImageUrl: OLD_XIHU, stock: 0, sales: null });
    const pageOne = [first, ...Array.from({ length: 99 }, (_, index) => product('hangzhou-' + index))];
    reply(0, pageOne, { total: 101 });
    await wait();
    assert.match(calls[1].url, /\?page=2&pageSize=100$/);
    reply(1, [product('luoyang-qingyu', {
        cityCode: 'LUOYANG', cityName: '洛阳',
        originalPrice: null, badge: '', spec: '', galleryImages: [], ipCode: null,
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
    assert.equal(item.originalPriceText, '¥109');
    assert.equal(item.badge, '限量新品');
    assert.equal(item.spec, '高约 15cm · 亲肤短毛绒');
    assert.equal(item.ipCode, 'HANGZHOU-GUIHUA');
    assert.deepEqual(item.galleryImages, [OSS + 'cover.webp', OSS + 'detail.jpg']);
    assert.equal(item.purchaseUrl, first.purchaseUrl);
    assert.equal('cityKey' in item, false);
    assert.equal(item.stock, 0);
    assert.equal(item.stockText, '暂缺货');
    assert.equal(item.sales, null);
    assert.equal(item.salesText, '');
    const updated = received.byId.get('luoyang-qingyu');
    assert.equal(updated.cover, OSS + 'updated.webp');
    assert.equal(updated.detailImage, '');
    assert.equal('cityKey' in updated, false);
    assert.equal(updated.originalPriceText, '');
    assert.equal(updated.ipCode, null);
    assert.deepEqual(updated.galleryImages, []);
    assert.equal(updated.stock, null);
    assert.equal(updated.stockText, '');
    assert.equal(updated.sales, 0);
    assert.equal(updated.salesText, '已售 0');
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

test('较早请求迟到后，路由回退仍采用最后请求读到的新目录', async t => {
    const { reply } = installWx(t, 'fallback-race');
    const older = catalog.read();
    const newer = catalog.read();
    reply(1, [product('new-entry')]);
    await newer;
    reply(0, [product('delisted-entry')]);
    await older;
    const fallback = catalog.read();
    reply(2, [], { statusCode: 404 });
    const received = await fallback;
    assert.equal(received.state, 'fallback');
    assert.deepEqual(received.products.map(item => item.id), ['new-entry']);
});

test('接受后台可配置的静态地址、OSS 格式和单图，同时隐藏历史 H5 价格长图', async t => {
    const { reply } = installWx(t, 'managed-image');
    const gallery = 'https://bird.xinchengip.com/assets/shop/preview/product.webp';
    const managedCover = 'https://api.xinchengip.com/bird/v1/oss/uploads/' + 'a'.repeat(32) + '.avif';
    const pending = catalog.read();
    reply(0, [product('hangzhou-xihu', {
        coverImageUrl: 'https://assets.xinchengip.com' + OLD_XIHU,
        detailImageUrl: OLD_XIHU_DETAIL,
        galleryImages: [gallery, gallery, '/assets/shop/previews/a.jpg?signature=secret', OLD_XIHU_DETAIL],
    }), product('managed-item', {
        coverImageUrl: managedCover,
        detailImageUrl: '/assets/shop/previews/new-detail.png',
        galleryImages: ['/assets/shop/previews/new-gallery.webp'],
    })]);
    const received = await pending;
    const old = received.byId.get('hangzhou-xihu');
    assert.match(old.cover, /\/media\/collection\/shop-covers\/hangzhou-xihu\.webp$/);
    assert.equal(old.detailImage, '');
    assert.deepEqual(old.galleryImages, [gallery]);
    const managed = received.byId.get('managed-item');
    assert.equal(managed.cover, managedCover);
    assert.equal(managed.detailImage, 'https://assets.xinchengip.com/assets/shop/previews/new-detail.png');
    assert.deepEqual(managed.galleryImages, ['https://assets.xinchengip.com/assets/shop/previews/new-gallery.webp']);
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
    const galleryError = source => ({ currentTarget: { dataset: { id: 'hangzhou-live', source } } });
    page.onNestGalleryImageError(galleryError(OSS + 'cover.webp'));
    assert.deepEqual(page.data.shopDetail.galleryImages, [OSS + 'detail.jpg']);
    page.onNestGalleryImageError(galleryError(OSS + 'detail.jpg'));
    assert.deepEqual(page.data.shopDetail.galleryImages, []);
    page.showNestShopDetail(event('hangzhou-live'));
    assert.deepEqual(page.data.shopDetail.galleryImages, [OSS + 'cover.webp', OSS + 'detail.jpg']);
    page.onNestShopDetailImageError(event('hangzhou-live'));
    assert.equal(page.data.shopDetailImageFailed, true);
    const copied = [];
    global.wx.setClipboardData = ({ data, success }) => { copied.push(data); success && success(); };
    global.wx.showModal = () => {};
    page.buyNestShopProduct(event('hangzhou-live'));
    assert.equal(copied[0], 'https://e.tb.cn/example');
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
});

test('独立商城刷新运营价格和筛选，详情页前往淘宝复制链接', async t => {
    const { reply } = installWx(t, 'standalone');
    const copied = [];
    const modals = [];
    global.wx.setClipboardData = ({ data, success }) => { copied.push(data); success && success(); };
    global.wx.showModal = opts => modals.push(opts);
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
    page.handleGalleryImageError({ currentTarget: { dataset: { id: 'old-product', source: OSS + 'cover.webp' } } });
    assert.equal(page.data.detail.galleryImages.length, 2);
    page.handleGalleryImageError({ currentTarget: { dataset: { id: 'hangzhou-live', source: OSS + 'cover.webp' } } });
    assert.deepEqual(page.data.detail.galleryImages, [OSS + 'detail.jpg']);
    page.handleGoTaobao(event('hangzhou-live'));
    assert.equal(copied[0], 'https://e.tb.cn/example');
    assert.equal(modals.length, 1);

    pending = page.loadCatalog();
    reply(1, [product('hangzhou-live', { price: 92, title: '已替换金额' })]);
    await pending;
    assert.equal(page.data.cityIndex, 1);
    assert.equal(page.data.visibleProducts[0].title, '已替换金额');

    pending = page.loadCatalog();
    reply(2, []);
    await pending;
    assert.deepEqual(page.data.visibleProducts, []);
    assert.equal(page.data.emptyVisible, true);
    assert.equal(page.data.panelVisible, false);
});
