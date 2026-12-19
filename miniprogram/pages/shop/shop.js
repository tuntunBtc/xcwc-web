'use strict';

const catalog = require('../../utils/catalog');
const shopCatalog = require('../../utils/shop-catalog');
const safeArea = require('../../utils/safe-area');
const shopLayout = require('../../utils/shop-layout');
const tabBar = require('../../utils/tab-bar');
const collectionMedia = require('../../utils/collection-media');
const analytics = require('../../utils/analytics');

// 读取运营目录，商品详情页支持复制链接前往淘宝 App 购买。
const BANNERS = catalog.BANNERS.slice();

function sortBy(list, sort) {
    const out = list.slice();
    if (sort === 'priceAsc') {
        out.sort(function (a, b) { return a.price - b.price || a.sortOrder - b.sortOrder; });
    } else if (sort === 'priceDesc') {
        out.sort(function (a, b) { return b.price - a.price || a.sortOrder - b.sortOrder; });
    } else {
        out.sort(function (a, b) { return a.sortOrder - b.sortOrder; });
    }
    return out;
}

function sortLabel(sort) {
    if (sort === 'priceAsc') return '价格 ↑';
    if (sort === 'priceDesc') return '价格 ↓';
    return '价格 ↕';
}

Page({
    data: {
        // 顶部安全区与品牌条几何由 utils/shop-layout.js 按真实胶囊矩形计算。
        // 兜底值对应 375×812：读不到系统信息时也能保持「与胶囊同排、等比缩放」。
        topInset: 176,
        headerSpace: 176,
        viewportHeight: 1428,
        mastheadLeft: 12,
        mastheadTop: 108,
        mastheadScale: 0.75,
        banners: BANNERS,
        coversReady: false,
        readyCovers: {},
        coverAttempts: {},
        coversLoading: false,
        coversFailed: false,
        bannerIndex: 0,
        bannerAutoplay: BANNERS.length > 1,
        bannerDots: BANNERS.length > 1,
        carouselPaused: false,
        visibleProducts: [],
        total: 0,
        cityNames: ['全部城市'],
        cityIndex: 0,
        cityLabel: '全部城市',
        sort: 'default',
        sortLabel: '价格 ↕',
        emptyVisible: false,
        catalogState: '',
        panelVisible: false,
        panelKind: '',
        panelTitle: '',
        detail: null,
        detailTextOpen: false,
        detailImageFailed: false,
        toastVisible: false,
        toastText: '',
    },

    onLoad() {
        analytics.track('shop_click', { entry: 'tab' });
        this.listScrollTop = 0;
        this.onResize();
        this.applyCatalog(shopCatalog.configured() ? shopCatalog.snapshot([], 'loading') : shopCatalog.local());
    },

    onResize() {
        const layout = shopLayout.readShopLayout();
        this.setData({
            topInset: safeArea.readTopInsetRpx(),
            headerSpace: layout.headerSpace,
            viewportHeight: layout.viewportHeight,
            mastheadLeft: layout.mastheadLeft,
            mastheadTop: layout.mastheadTop,
            mastheadScale: layout.mastheadScale,
        });
    },

    onPageScroll(event) {
        if (!this.data.panelVisible) {
            this.listScrollTop = event.scrollTop;
            return;
        }
        if (!Number.isFinite(this.listScrollTop) || Math.abs(event.scrollTop - this.listScrollTop) < 1 ||
            this.restoringListScroll || typeof wx.pageScrollTo !== 'function') return;
        this.restoringListScroll = true;
        const finish = () => { this.restoringListScroll = false; };
        try { wx.pageScrollTo({ scrollTop: this.listScrollTop, duration: 0, complete: finish }); }
        catch (error) { finish(); }
    },

    onShow() {
        try {
            if (typeof wx !== 'undefined' && typeof wx.getAccountInfoSync === 'function' &&
                wx.getAccountInfoSync()?.miniProgram?.envVersion === 'release') {
                wx.switchTab({ url: '/pages/index/index' });
                return;
            }
        } catch {}
        this.shopVisible = true;
        // 自定义 tabBar 选中态由全站组件自校正，这里只做轻量同步（E-07）。
        tabBar.syncSelected(this, 2);
        if (shopCatalog.configured()) this.loadCatalog();
        else this.loadProductCovers();
    },

    onHide() {
        this.shopVisible = false;
        if (this.data.panelVisible) this.handleClose();
        this.clearToast();
    },

    onUnload() {
        this.shopVisible = false;
        this.shopUnloaded = true;
        this.clearToast();
    },

    async loadCatalog() {
        if (this.catalogPending) return;
        this.catalogPending = true;
        this.setData({ catalogState: 'loading', emptyVisible: false });
        try {
            const snapshot = await shopCatalog.read();
            if (!this.shopUnloaded) this.applyCatalog(snapshot);
        } catch {
            if (!this.shopUnloaded) this.applyCatalog(shopCatalog.snapshot([], 'error'));
        } finally {
            this.catalogPending = false;
        }
    },

    applyCatalog(snapshot) {
        const previous = this.catalogSnapshot;
        const previousCity = previous?.cities[this.data.cityIndex]?.code;
        const preserved = Math.max(0, snapshot.cities.findIndex(city => city.code === previousCity));
        const readyCovers = {};
        const coverAttempts = { ...this.data.coverAttempts };
        for (const product of snapshot.products) {
            const oldProduct = previous?.byId.get(product.id);
            if (oldProduct?.cover === product.cover && this.data.readyCovers[product.id]) readyCovers[product.id] = true;
            if (oldProduct && oldProduct.cover !== product.cover) coverAttempts[product.id] = (coverAttempts[product.id] || 0) + 1;
        }
        this.catalogSnapshot = snapshot;
        this.setData({
            catalogState: snapshot.state, cityNames: snapshot.cities.map(city => city.name),
            cityIndex: preserved, cityLabel: snapshot.cities[preserved].name,
            readyCovers, coverAttempts, coversReady: false, coversFailed: false,
        });
        if (this.data.detail) {
            const current = snapshot.byId.get(this.data.detail.id);
            if (!current) this.handleClose();
            else this.setData({ detail: { ...current }, detailImageFailed: false });
        }
        this.applyFilter();
        this.loadProductCovers();
    },

    prepareProductCovers(products) {
        return collectionMedia.load().then(media => media ? products.map(item => item.id) : []);
    },

    loadProductCovers() {
        if (!this.shopVisible || this.shopCoversPending || this.data.coversReady) return;
        const snapshot = this.catalogSnapshot;
        const missing = snapshot.products.filter(item => item.cover && !this.data.readyCovers[item.id]);
        if (!missing.length) return;
        this.setData({ coversLoading: true });
        const local = missing.filter(item => !shopCatalog.isRemoteCover(item));
        const remote = missing.filter(shopCatalog.isRemoteCover).map(item => item.id);
        this.shopCoversPending = Promise.resolve().then(() => local.length ? this.prepareProductCovers(local) : []).catch(() => []).then(loaded => {
            this.shopCoversPending = null;
            if (this.shopUnloaded) return;
            if (this.catalogSnapshot !== snapshot) {
                this.setData({ coversLoading: false });
                return this.loadProductCovers();
            }
            if (!loaded) {
                this.setData({ coversLoading: false });
                // 等轮播期间离页而跳过的任务，在再次可见时继续加载。
                return this.shopVisible ? this.loadProductCovers() : undefined;
            }
            const readyCovers = Object.assign({}, this.data.readyCovers);
            loaded.concat(remote).forEach(id => { readyCovers[id] = true; });
            const coversReady = snapshot.products.every(item => !item.cover || readyCovers[item.id]);
            this.setData({ readyCovers, coversReady, coversFailed: !coversReady, coversLoading: false });
        });
        return this.shopCoversPending;
    },

    handleProductCoverError(event) {
        if (this.shopUnloaded) return;
        const { coverId, coverAttempt } = event.currentTarget.dataset;
        const attempt = this.data.coverAttempts[coverId] || 0;
        if (!this.data.readyCovers[coverId] || Number(coverAttempt) !== attempt) return;

        const readyCovers = { ...this.data.readyCovers };
        delete readyCovers[coverId];
        const coverAttempts = { ...this.data.coverAttempts, [coverId]: attempt + 1 };
        this.setData({ readyCovers, coverAttempts, coversReady: false, coversFailed: true });
    },

    // ---- 列表与筛选 ----------------------------------------------------
    applyFilter() {
        const { products, cities, state } = this.catalogSnapshot;
        const city = cities[this.data.cityIndex] || cities[0];
        const code = city.code;
        const picked = code ? products.filter(function (item) { return item.cityCode === code; }) : products;
        const visible = sortBy(picked, this.data.sort).map(function (item, index) {
            return Object.assign({}, item, {
                isLeft: index % 2 === 0,
            });
        });
        this.setData({
            visibleProducts: visible,
            total: visible.length,
            emptyVisible: visible.length === 0 && state !== 'loading' && state !== 'error',
        });
    },

    handleSortDefault() {
        if (this.data.sort === 'default') return;
        this.setData({ sort: 'default', sortLabel: sortLabel('default') });
        this.applyFilter();
    },

    handleSortPrice() {
        const next = this.data.sort === 'priceAsc' ? 'priceDesc' : 'priceAsc';
        this.setData({ sort: next, sortLabel: sortLabel(next) });
        this.applyFilter();
    },

    handleCityChange(event) {
        const value = Number(event.detail.value);
        const index = Number.isInteger(value) && value >= 0 && value < this.data.cityNames.length ? value : 0;
        this.setData({ cityIndex: index, cityLabel: this.data.cityNames[index] });
        this.applyFilter();
    },

    handleClearCity() {
        this.setData({ cityIndex: 0, cityLabel: this.data.cityNames[0] });
        this.applyFilter();
    },

    // ---- 详情浮层 ------------------------------------------------------
    handleOpen(event) {
        const product = this.catalogSnapshot.byId.get(event.currentTarget.dataset.id);
        if (!product) return;
        this.setData({
            panelVisible: true,
            panelKind: 'detail',
            panelTitle: product.title,
            detail: Object.assign({}, product),
            detailTextOpen: false,
            detailImageFailed: false,
        });
    },

    handleTextToggle() {
        this.setData({ detailTextOpen: !this.data.detailTextOpen });
    },

    handleDetailImageError(event) {
        if (this.data.detail?.id === event.currentTarget.dataset.id) this.setData({ detailImageFailed: true });
    },

    handleGalleryImageError(event) {
        const { id, source } = event.currentTarget.dataset;
        const product = this.data.detail;
        if (product?.id !== id || !product.galleryImages?.includes(source)) return;
        this.setData({ detail: { ...product, galleryImages: product.galleryImages.filter(image => image !== source) } });
    },

    // ---- 前往淘宝购买 --------------------------------------------------
    handleGoTaobao(event) {
        const id = event.currentTarget.dataset.id;
        const product = this.catalogSnapshot.byId.get(id) || this.data.detail;
        if (!product) return;
        shopCatalog.openTaobaoPurchase(product);
    },

    // ---- 规则与浮层 ----------------------------------------------------
    handleRules() {
        this.setData({
            panelVisible: true,
            panelKind: 'rules',
            panelTitle: '一颗鸟蛋，一段城市旅程',
            detail: null,
        });
    },

    handleClose() {
        this.setData({ panelVisible: false, panelKind: '', detail: null, detailTextOpen: false });
    },

    // ---- 轮播 ----------------------------------------------------------
    handleSlide(event) {
        const current = Number(event.detail.current);
        const patch = { bannerIndex: isNaN(current) ? 0 : current };
        if (event.detail.source === 'touch') {
            patch.carouselPaused = true;
            patch.bannerAutoplay = false;
        }
        this.setData(patch);
    },

    handleDot(event) {
        const index = Number(event.currentTarget.dataset.index);
        if (isNaN(index)) return;
        // 与网页端一致：手动切换后暂停自动轮播。
        this.setData({ bannerIndex: index, carouselPaused: true, bannerAutoplay: false });
    },

    handleCarouselPause() {
        const paused = !this.data.carouselPaused;
        this.setData({ carouselPaused: paused, bannerAutoplay: !paused && BANNERS.length > 1 });
    },

    // ---- toast ---------------------------------------------------------
    toast(message) {
        this.clearToast();
        this.setData({ toastVisible: true, toastText: message });
        this.toastTimer = setTimeout(() => {
            this.setData({ toastVisible: false, toastText: '' });
            this.toastTimer = null;
        }, 2800);
    },

    clearToast() {
        if (this.toastTimer) {
            clearTimeout(this.toastTimer);
            this.toastTimer = null;
        }
        if (this.data.toastVisible) {
            this.setData({ toastVisible: false, toastText: '' });
        }
    },

    noop() {},
});
