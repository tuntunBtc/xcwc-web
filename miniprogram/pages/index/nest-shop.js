'use strict';

const { PRODUCTS } = require('../../utils/catalog');
const cart = require('../../utils/cart-storage');
const collection = require('../../utils/collection-media');

const cities = ['杭州', '苏州', '绍兴', '台州', '洛阳'];
const shelves = cities.map(city => {
    const products = PRODUCTS.filter(item => item.city === city);
    return { city, code: products[0].cityCode, products };
});
const byId = new Map(PRODUCTS.map(item => [item.id, item]));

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
        for (const product of shelves[0].products.slice(0, 3)) {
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
        let ids;
        try { ids = cart.normalize(cart.read(), PRODUCTS); } catch { ids = []; }
        const session = { loading: new Set(), attempts: {}, rowOffsets: {} };
        this.nestShopSession = session;
        setTabCovered(this, true);
        this.openSheet({ type: 'nestShop' });
        this.setData({
            shopShelves: shelves, shopDetail: null, shopSelected: selection(ids),
            shopReady: {}, shopFailed: {}, shopAttempts: {}, shopRowTargets: {},
        }, () => {
            if (this.nestShopSession !== session) return;
            this.prepareNestShopCovers(shelves[0].products.slice(0, 3));
            if (typeof this.createIntersectionObserver !== 'function') {
                this.prepareNestShopCovers(PRODUCTS);
                return;
            }
            session.observer = this.createIntersectionObserver({ observeAll: true });
            session.observer.relativeToViewport({ bottom: 50, right: 20 }).observe('.nest-goods-card', entry => {
                if (this.nestShopSession !== session || entry.intersectionRatio <= 0) return;
                const id = entry.dataset && entry.dataset.id || (entry.id || '').replace('nest-shop-card-', '');
                const product = byId.get(id);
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
        const pending = products.filter(p => !session.loading.has(p.id) && !this.data.shopReady[p.id] &&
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
        const load = () => {
            if (this.nestShopSession !== session) return [];
            if (collection.loadShopCovers) return collection.loadShopCovers(pending, session.attempts);
            return collection.load().then(media => media ? pending.map(p => p.id) : []);
        };
        Promise.resolve().then(load).catch(() => []).then(ids => {
            if (this.nestShopSession !== session) return;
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
        const p = byId.get(e.currentTarget.dataset.id);
        if (p) this.prepareNestShopCovers([p], true);
    },

    showNestShopDetail(e) {
        const p = byId.get(e.currentTarget.dataset.id);
        if (!this.nestShopSession || !p) return;
        this.setData({ shopDetail: p });
        this.prepareNestShopCovers([p]);
    },

    backToNestShopList() {
        this.setData({ shopDetail: null });
    },

    onNestShopRowScroll(e) {
        if (this.nestShopSession) this.nestShopSession.rowOffsets[e.currentTarget.dataset.code] = e.detail.scrollLeft;
    },

    nextNestShopItems(e) {
        const session = this.nestShopSession;
        const code = e.currentTarget.dataset.code;
        const shelf = shelves.find(item => item.code === code);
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
        if (!this.nestShopSession || !byId.has(id)) return;
        let ids;
        try { ids = cart.normalize(cart.read(), PRODUCTS); }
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
