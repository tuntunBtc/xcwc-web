'use strict';

const config = require('./config');
const localCatalog = require('./catalog');
const { apiRoot } = require('./api-root');
const { mediaUrl } = require('./nest-interactions');
const appConfig = require('./app-config');

const PAGE_SIZE = 100;
const ASSET_ORIGIN = 'https://assets.xinchengip.com';
const IMAGE_ORIGIN = /^https:\/\/(?:assets|api|bird)\.xinchengip\.com(?::443)?(?=\/)/;
const STATIC_IMAGE = /^\/assets\/[A-Za-z0-9][A-Za-z0-9_./-]*\.(?:png|jpe?g|webp|avif)$/;
const UPLOADED_IMAGE = /^\/(?:test\/)?bird\/v1\/oss\/uploads\/[a-f0-9]{32}\.(?:png|jpe?g|webp|avif)$/;
const ROUTE_UNAVAILABLE = Symbol('shop route unavailable');
let previousCatalog;
let catalogReadSequence = 0;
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
// Historical H5 detail art contains a printed price and cart controls;
// the 3 newly added Taobao items currently reuse the main square cover as detailImageUrl.
const legacyDetailHashes = new Set([
    '6f9fcd2fc201', '594a444d9c50', 'e739ce12fa61', '78686458d251', '681a6e3c672b', 'e27bab71770a',
    '48f9c4327ffd', 'a1ca16287a1e', '5624b9504ded', 'c3ad8b1ab137', 'af8bf327c5da', '69e47cb2cff2',
    'afdc26d75e2c', '051603cc155a', 'c985d7823b9a', 'cddfbd200347', '6a6e782c8bdf',
    'b000f7ce732d', '58549be4344f', 'f6f66bd97b29',
]);

function normalizeCity(value) {
    return typeof value === 'string' && /^[a-z0-9_-]{1,32}$/i.test(value) ? value.toLowerCase() : '';
}

function imagePath(value) {
    return value.replace(IMAGE_ORIGIN, '');
}

function productImage(value) {
    if (typeof value !== 'string') return '';
    const path = imagePath(value);
    if (path.includes('..') || path.includes('//')) return '';
    if (STATIC_IMAGE.test(path)) return value === path ? ASSET_ORIGIN + path : value;
    const url = value === path ? ASSET_ORIGIN + path : value;
    if (UPLOADED_IMAGE.test(path) && IMAGE_ORIGIN.test(url)) return url;
    return /\.(png|jpe?g|webp|avif)$/.test(url) ? mediaUrl(url) : '';
}

function coverImage(product) {
    const url = productImage(product.coverImageUrl);
    const hash = Object.prototype.hasOwnProperty.call(legacyCoverHashes, product.id) ? legacyCoverHashes[product.id] : '';
    if (hash && imagePath(url).endsWith('/cover-480.' + hash + '.webp')) return bundledProducts.get(product.id).cover;
    return url;
}

function detailImage(value) {
    const url = productImage(value);
    const path = imagePath(url);
    const legacyHash = path.match(/\/detail-optimized\.([a-f0-9]{12})\.webp$/)?.[1];
    return legacyDetailHashes.has(legacyHash) || path === '/assets/shop/products/hangzhou-xihu/detail.png' ? '' : url;
}

function count(value) {
    return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function formatPrice(value) {
    return '¥' + (Number.isInteger(value) ? String(value) : value.toFixed(2));
}

function normalizeProduct(item) {
    const cityCode = normalizeCity(item?.cityCode);
    if (typeof item?.id !== 'string' || !/^[a-z0-9_-]{1,64}$/.test(item.id) || !cityCode ||
        typeof item.title !== 'string' || !item.title.trim() || typeof item.cityName !== 'string' || !item.cityName.trim() ||
        typeof item.price !== 'number' || !Number.isFinite(item.price) || item.price <= 0) throw Error('商品数据格式有误');
    const remark = typeof item.remark === 'string' ? item.remark : '';
    const managedDescription = typeof item.description === 'string' ? item.description : '';
    const sales = count(item.sales);
    const stock = count(item.stock);
    const originalPrice = typeof item.originalPrice === 'number' && Number.isFinite(item.originalPrice) && item.originalPrice > 0
        ? item.originalPrice : null;
    const badge = typeof item.badge === 'string' ? item.badge.trim() : '';
    const spec = typeof item.spec === 'string' ? item.spec.trim() : '';
    const ipCode = typeof item.ipCode === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(item.ipCode.trim())
        ? item.ipCode.trim().toUpperCase() : null;
    const cover = coverImage(item);
    const galleryImages = Array.isArray(item.galleryImages)
        ? Array.from(new Set(item.galleryImages.map(detailImage).filter(Boolean))) : [];
    return {
        id: item.id, name: item.title, title: item.title,
        city: item.cityName, cityCode, price: item.price,
        priceText: formatPrice(item.price),
        originalPrice, originalPriceText: originalPrice === null ? '' : formatPrice(originalPrice),
        badge, spec, ipCode,
        tag: remark, remark, description: managedDescription || remark, managedDescription,
        cover, galleryImages, detailImage: detailImage(item.detailImageUrl),
        purchaseUrl: typeof item.purchaseUrl === 'string' ? item.purchaseUrl : null, sortOrder: count(item.sortOrder) ?? 0,
        sales, stock,
        salesText: sales === null ? '' : '已售 ' + sales,
        stockText: stock === null ? '' : (stock > 0 ? '库存 ' + stock : '暂缺货'),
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
        header: { 'Cache-Control': 'no-cache' },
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
    const sequence = ++catalogReadSequence;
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
    // An older request from a closed storefront must not replace a more recent fallback snapshot.
    if (!previousCatalog || sequence > previousCatalog.sequence) previousCatalog = { api, sequence, snapshot: current };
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

function openTaobaoPurchase(product) {
    const weidian = appConfig.weidianConfig();
    if (weidian.appId && typeof wx !== 'undefined' && typeof wx.navigateToMiniProgram === 'function') {
        const path = (product && typeof product.weidianPath === 'string' && product.weidianPath.trim())
            ? product.weidianPath.trim()
            : (weidian.path || '');
        wx.navigateToMiniProgram({
            appId: weidian.appId,
            path,
            envVersion: 'release',
            fail: err => {
                const msg = String(err?.errMsg || '');
                if (msg.includes('cancel')) return;
                copyTaobaoLink(product);
            },
        });
        return true;
    }
    return copyTaobaoLink(product);
}

function copyTaobaoLink(product) {
    const url = typeof product?.purchaseUrl === 'string' ? product.purchaseUrl.trim() : '';
    if (!url) {
        if (typeof wx !== 'undefined' && typeof wx.showToast === 'function') {
            wx.showToast({ title: '该商品暂未配置淘宝链接', icon: 'none' });
        }
        return false;
    }
    const title = product?.title || product?.name || '该商品';
    if (typeof wx !== 'undefined' && typeof wx.setClipboardData === 'function') {
        wx.setClipboardData({
            data: url,
            success: () => {
                try { if (typeof wx.hideToast === 'function') wx.hideToast(); } catch {}
                if (typeof wx.showModal === 'function') {
                    wx.showModal({
                        title: '已复制淘宝商品链接',
                        content: '请打开「手机淘宝」App，即可查看「' + title + '」详情并购买。',
                        showCancel: false,
                        confirmText: '知道了',
                    });
                } else if (typeof wx.showToast === 'function') {
                    wx.showToast({ title: '已复制链接，请打开淘宝 App 查看', icon: 'none', duration: 2400 });
                }
            },
            fail: () => {
                if (typeof wx.showToast === 'function') {
                    wx.showToast({ title: '复制链接失败，请重试', icon: 'none' });
                }
            },
        });
    }
    return true;
}

module.exports = { read, local, snapshot, configured, isRemoteCover, openTaobaoPurchase };
