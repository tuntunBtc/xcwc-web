'use strict';

const config = require('./config');
const localCatalog = require('./catalog');
const { apiRoot } = require('./api-root');
const { mediaUrl } = require('./nest-interactions');

const PAGE_SIZE = 100;
const ASSET_ORIGIN = 'https://assets.xinchengip.com';
const ROUTE_UNAVAILABLE = Symbol('shop route unavailable');
let previousCatalog;
const allCities = localCatalog.CITIES[0];
const bundledProducts = new Map(localCatalog.PRODUCTS.map(product => [product.id, product]));
// The bundled variants are derived from these exact covers in the legacy API catalog.
const legacyCoverHashes = {
    'hangzhou-xihu': 'c0a88c859a03',
    'hangzhou-guihua': 'ec56e2ccffd8',
    'suzhou-fengyin': 'a88b0d1e2cf3',
    'luoyang-qingyu': '404136e1b58e',
    'hangzhou-hehua': 'df225746b34b',
    'hangzhou-jiangnan-lingyu': '75686fcd2884',
    'hangzhou-dingsheng-pengpeng': '61d0a6cc2554',
    'taizhou-jianke': 'bff2921bfb7f',
    'shaoxing-jiaoji': 'f3c0e2499f90',
    'hangzhou-taohua': 'd6eef758e52f',
    'hangzhou-taozhi-cuiniao': 'e51d6b8c2d4b',
    'hangzhou-dongpo': '7cb3b71f981e',
    'hangzhou-aiqing': '81d8c6343a44',
    'suzhou-zhufeng': '0aa6d8324634',
    'suzhou-30903': 'b94a01008c3d',
    'hangzhou-baitou-gaojie': '0e47e6faeb70',
    'hangzhou-jigong': '048e5b7c74bd',
};

function normalizeCity(value) {
    return typeof value === 'string' && /^[a-z0-9_-]{1,32}$/i.test(value) ? value.toLowerCase() : '';
}

function operationalImage(value) {
    if (typeof value !== 'string') return '';
    const url = value.startsWith('/') ? ASSET_ORIGIN + value : value;
    return /\.(png|jpe?g|webp)$/i.test(url) ? mediaUrl(url) : '';
}

function coverImage(product) {
    const managed = operationalImage(product.coverImageUrl);
    if (managed) return managed;
    const path = product.coverImageUrl;
    if (typeof path !== 'string' || !/^\/assets\/shop\/[a-zA-Z0-9_./-]+\.(png|jpe?g|webp|avif)$/.test(path) ||
        path.includes('..') || path.includes('//')) return '';
    const hash = legacyCoverHashes[product.id];
    if (hash && path.endsWith('/cover-480.' + hash + '.webp')) return bundledProducts.get(product.id).cover;
    return ASSET_ORIGIN + path;
}

function count(value) {
    return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function normalizeProduct(item) {
    const cityCode = normalizeCity(item?.cityKey || item?.cityCode);
    if (typeof item?.id !== 'string' || !/^[a-z0-9_-]{1,64}$/.test(item.id) || !cityCode ||
        typeof item.title !== 'string' || !item.title.trim() || typeof item.cityName !== 'string' || !item.cityName.trim() ||
        typeof item.price !== 'number' || !Number.isFinite(item.price) || item.price <= 0) throw Error('商品数据格式有误');
    const remark = typeof item.remark === 'string' ? item.remark : '';
    const managedDescription = typeof item.description === 'string' ? item.description : '';
    return {
        id: item.id, name: item.title, title: item.title,
        city: item.cityName, cityCode, price: item.price,
        priceText: '¥' + (Number.isInteger(item.price) ? String(item.price) : item.price.toFixed(2)),
        tag: remark, remark, description: managedDescription || remark, managedDescription,
        cover: coverImage(item), detailImage: operationalImage(item.detailImageUrl),
        purchaseUrl: typeof item.purchaseUrl === 'string' ? item.purchaseUrl : null, sortOrder: count(item.sortOrder) ?? 0,
        sales: count(item.sales), stock: count(item.stock),
    };
}

function snapshot(products, state) {
    const cityNames = new Map(products.map(product => [product.cityCode, product.city]));
    const orderedCodes = localCatalog.CITIES.map(city => city.code).filter(code => cityNames.has(code));
    for (const code of cityNames.keys()) {
        if (!orderedCodes.includes(code)) orderedCodes.push(code);
    }
    const cities = [allCities, ...orderedCodes.map(code => ({ code, name: cityNames.get(code) }))];
    return { products, cities, byId: new Map(products.map(product => [product.id, product])), state };
}

function requestPage(base, page) {
    return new Promise((resolve, reject) => wx.request({
        url: base + '/shop/products?page=' + page + '&pageSize=' + PAGE_SIZE,
        timeout: 8000,
        success(response) {
            if (response.statusCode === 200) resolve(response.data);
            else if (page === 1 && response.statusCode === 404) resolve(ROUTE_UNAVAILABLE);
            else reject(Error('商品目录暂不可用'));
        },
        fail: reject,
    }));
}

async function read(base = config.API_BASE) {
    const api = apiRoot(base);
    if (!api) return local();
    const products = [];
    const ids = new Set();
    let total = 0;
    for (let page = 1; page === 1 || products.length < total; page++) {
        const response = await requestPage(api, page);
        if (response === ROUTE_UNAVAILABLE) {
            return previousCatalog?.api === api ? { ...previousCatalog.snapshot, state: 'fallback' } : local('fallback');
        }
        if (!response || !Array.isArray(response.items) || response.page !== page || response.pageSize !== PAGE_SIZE ||
            !Number.isInteger(response.total) || response.total < 0 || response.total > 5000 ||
            (page > 1 && response.total !== total) || response.items.length !== Math.min(PAGE_SIZE, response.total - products.length)) {
            throw Error('商品目录读取不完整');
        }
        total = response.total;
        for (const item of response.items) {
            const product = normalizeProduct(item);
            if (ids.has(product.id)) throw Error('商品目录读取不完整');
            ids.add(product.id);
            products.push(product);
        }
    }
    const current = snapshot(products, 'live');
    previousCatalog = { api, snapshot: current };
    return current;
}

function local(state = 'local') {
    return snapshot(localCatalog.PRODUCTS, state);
}

function configured() {
    return Boolean(apiRoot(config.API_BASE));
}

function isRemoteCover(product) {
    return product.cover.startsWith('https://');
}

module.exports = { read, local, snapshot, configured, isRemoteCover };
