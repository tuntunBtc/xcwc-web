'use strict';

const catalog = require('../../utils/shop-catalog');
const cart = require('../../utils/cart-storage');
const collection = require('../../utils/collection-media');

const cityOrder = ['hangzhou', 'suzhou', 'shaoxing', 'taizhou', 'luoyang'];

function shelvesFor(products) {
    const groups = new Map();
    for (const product of products) {
        if (!groups.has(product.cityCode)) groups.set(product.cityCode, { city: product.city, code: product.cityCode, products: [] });
        groups.get(product.cityCode).products.push(product);
    }
    const ordered = [...cityOrder, ...Array.from(groups.keys()).filter(code => !cityOrder.includes(code))];
    return ordered.map(code => groups.get(code)).filter(Boolean);
}

function selection(ids) {
    const selected = {};
    for (const id of ids) selected[id] = true;
    return selected;
}

function setTabCovered(page, covered) {
    if (typeof page.getTabBar !== 'function') return;
    const apply = bar => {
        if (!!page.nestShopSession === covered && bar && bar.data.nestShopOpen !== covered) {
            bar.setData({ nestShopOpen: covered });
        }
    };
    apply(page.getTabBar(apply));
}

module.exports = {
    async warmNestShopCovers(warm) {
        if (!collection.loadShopCovers) return;
        const products = catalog.local().products.filter(product => product.cityCode === cityOrder[0]).slice(0, 3);
        for (const product of products) {
            if (this.catalogWarmup !== warm || !this.cloudVisible || this.data.sheet ||
                (this.nestCanWarm && !this.nestCanWarm())) break;
            // The release loader coalesces each immutable cover with a simultaneous user request.
            try {
                const loaded = await collection.loadShopCovers([product]);
                if (!loaded.includes(product.id)) break;
            } catch { break; }
        }
    },

    openNestShop() {
        if (!this.cloudVisible || this.data.sheet) return;
        if (this.data.corgiMenuOpen) this.setCorgiMenu(false);
        const session = { loading: new Set(), attempts: {}, rowOffsets: {} };
        this.nestShopSession = session;
        setTabCovered(this, true);
        this.openSheet({ type: 'nestShop' });
        this.setData({
            shopShelves: [], shopDetail: null, shopSelected: {}, shopCatalogState: '',
            shopReady: {}, shopFailed: {}, shopAttempts: {}, shopRowTargets: {},
        });
        if (catalog.configured()) this.loadNestShopCatalog();
        else this.applyNestShopCatalog(session, catalog.local());
    },

    async loadNestShopCatalog() {
        const session = this.nestShopSession;
        if (!session || session.catalogPending) return;
        session.catalogPending = true;
        this.setData({ shopCatalogState: 'loading' });
        try {
            const snapshot = await catalog.read();
            if (this.nestShopSession === session) this.applyNestShopCatalog(session, snapshot);
        } catch {
            if (this.nestShopSession === session) this.applyNestShopCatalog(session, catalog.snapshot([], 'error'));
        } finally {
            session.catalogPending = false;
        }
    },

    applyNestShopCatalog(session, snapshot) {
        session.observer?.disconnect();
        session.catalog = snapshot;
        session.shelves = shelvesFor(snapshot.products);
        session.loading = new Set();
        session.attempts = {};
        let ids;
        try { ids = cart.normalize(cart.read(), snapshot.products); } catch { ids = []; }
        this.setData({
            shopShelves: session.shelves, shopDetail: null, shopSelected: selection(ids),
            shopReady: {}, shopFailed: {}, shopAttempts: {},
            shopCatalogState: snapshot.state === 'live' && !snapshot.products.length ? 'empty' : snapshot.state,
        }, () => {
            if (this.nestShopSession !== session) return;
            this.prepareNestShopCovers(session.shelves[0]?.products.slice(0, 3) || []);
            if (typeof this.createIntersectionObserver !== 'function') {
                this.prepareNestShopCovers(snapshot.products);
                return;
            }
            session.observer = this.createIntersectionObserver({ observeAll: true });
            session.observer.relativeToViewport({ bottom: 50, right: 20 }).observe('.nest-goods-card', entry => {
                if (this.nestShopSession !== session || entry.intersectionRatio <= 0) return;
                const id = entry.dataset && entry.dataset.id || (entry.id || '').replace('nest-shop-card-', '');
                const product = snapshot.byId.get(id);
                if (product) this.prepareNestShopCovers([product]);
            });
        });
    },

    finishNestShop() {
        const session = this.nestShopSession;
        if (!session) return;
        this.nestShopSession = null;
        this.nestShopDragY = undefined;
        if (session.observer) session.observer.disconnect();
        setTabCovered(this, false);
    },

    prepareNestShopCovers(products, retry = false) {
        const session = this.nestShopSession;
        if (!session) return;
        const catalogSnapshot = session.catalog;
        const pending = products.filter(p => p.cover && !session.loading.has(p.id) && !this.data.shopReady[p.id] &&
            (retry || !this.data.shopFailed[p.id]));
        if (!pending.length) return;
        const loading = {};
        pending.forEach(p => {
            session.loading.add(p.id);
            if (retry) {
                session.attempts[p.id] = (session.attempts[p.id] || 0) + 1;
                loading['shopAttempts.' + p.id] = session.attempts[p.id];
                loading['shopFailed.' + p.id] = false;
            }
        });
        if (retry) this.setData(loading);
        const load = async () => {
            if (this.nestShopSession !== session || session.catalog !== catalogSnapshot) return [];
            const local = pending.filter(p => !catalog.isRemoteCover(p));
            const remote = pending.filter(catalog.isRemoteCover).map(p => p.id);
            if (!local.length) return remote;
            const loaded = await Promise.resolve().then(() => collection.loadShopCovers
                ? collection.loadShopCovers(local, session.attempts)
                : collection.load().then(media => media ? local.map(p => p.id) : [])).catch(() => []);
            return remote.concat(loaded);
        };
        Promise.resolve().then(load).catch(() => []).then(ids => {
            if (this.nestShopSession !== session || session.catalog !== catalogSnapshot) return;
            const patch = {};
            pending.forEach(p => {
                session.loading.delete(p.id);
                const ok = ids.indexOf(p.id) >= 0;
                patch['shopReady.' + p.id] = ok;
                patch['shopFailed.' + p.id] = !ok;
            });
            this.setData(patch);
        });
    },

    onNestShopImageError(e) {
        const { id, attempt } = e.currentTarget.dataset;
        const session = this.nestShopSession;
        if (!session || !this.data.shopReady[id] || Number(attempt || 0) !== (session.attempts[id] || 0)) return;
        this.setData({ ['shopReady.' + id]: false, ['shopFailed.' + id]: true });
    },

    retryNestShopImage(e) {
        const p = this.nestShopSession?.catalog?.byId.get(e.currentTarget.dataset.id);
        if (p) this.prepareNestShopCovers([p], true);
    },

    showNestShopDetail(e) {
        const p = this.nestShopSession?.catalog?.byId.get(e.currentTarget.dataset.id);
        if (!this.nestShopSession || !p) return;
        this.setData({ shopDetail: p, shopDetailImageFailed: false });
        this.prepareNestShopCovers([p]);
    },

    backToNestShopList() {
        this.setData({ shopDetail: null });
    },

    onNestShopDetailImageError(e) {
        if (this.data.shopDetail?.id === e.currentTarget.dataset.id) this.setData({ shopDetailImageFailed: true });
    },

    onNestGalleryImageError(e) {
        const { id, source } = e.currentTarget.dataset;
        const product = this.data.shopDetail;
        if (product?.id !== id || !product.galleryImages?.includes(source)) return;
        this.setData({ shopDetail: { ...product, galleryImages: product.galleryImages.filter(image => image !== source) } });
    },

    onNestShopRowScroll(e) {
        if (this.nestShopSession) this.nestShopSession.rowOffsets[e.currentTarget.dataset.code] = e.detail.scrollLeft;
    },

    nextNestShopItems(e) {
        const session = this.nestShopSession;
        const code = e.currentTarget.dataset.code;
        const shelf = session?.shelves?.find(item => item.code === code);
        if (!session || !shelf || shelf.products.length <= 3) return;
        this.createSelectorQuery().select('#nest-shop-row-' + code).boundingClientRect(rect => {
            if (this.nestShopSession !== session || !rect || !rect.width) return;
            // Three equal cards with two 12rpx gaps, the group spans 682rpx.
            const stride = rect.width * (682 + 12) / 682;
            const max = Math.max(0, (shelf.products.length - 3) * stride / 3);
            const offset = session.rowOffsets[code] || 0;
            const next = offset >= max - 3 ? 0 : Math.min(max, offset + stride);
            const key = 'shopRowTargets.' + code;
            // A manual swipe can leave the previous bound target equal to the new target.
            this.setData({ [key]: offset }, () => {
                if (this.nestShopSession === session) this.setData({ [key]: next });
            });
        }).exec();
    },

    toggleNestShopProduct(e) {
        const id = e.currentTarget.dataset.id;
        const snapshot = this.nestShopSession?.catalog;
        if (!snapshot?.byId.has(id)) return;
        let ids;
        try { ids = cart.normalize(cart.read(), snapshot.products); }
        catch { wx.showToast({ title: '购物车读取失败，请重试', icon: 'none' }); return; }
        const adding = ids.indexOf(id) < 0;
        const next = adding ? ids.concat(id) : ids.filter(value => value !== id);
        if (!cart.write(next)) {
            wx.showToast({ title: '购物车未保存，请重试', icon: 'none' });
            return;
        }
        this.setData({ shopSelected: selection(next) });
        wx.showToast({ title: adding ? '已加入购物车' : '已移出购物车', icon: 'none', duration: 1100 });
    },

    startNestShopDrag(e) { this.nestShopDragY = e.touches[0].clientY; },
    endNestShopDrag(e) {
        if (e.changedTouches[0] && e.changedTouches[0].clientY - this.nestShopDragY > 42) this.closeSheet();
        this.nestShopDragY = undefined;
    },
};
