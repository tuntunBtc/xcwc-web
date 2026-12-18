'use strict';

const travelApi = require('../../utils/travel-api');

function iconFor(item) {
    const name = String(item?.name || '');
    if (name.includes('树叶') || name.includes('叶')) return '🍃';
    if (name.includes('瓶')) return '🍾';
    if (name.includes('石')) return '🪨';
    if (name.includes('松果')) return '🌰';
    if (name.includes('茶') || name.includes('龙井') || name.includes('碧螺春')) return '🍵';
    if (name.includes('肉') || name.includes('鸭')) return '🍖';
    if (name.includes('糕') || name.includes('点')) return '🥮';
    return item?.tier === 'poor' ? '🍂' : '🎁';
}

Page({
    data: {
        navTop: 44,
        navHeight: 36,
        pending: [],
        claimed: [],
        catalog: [],
        visibleCatalog: [],
        tierFilter: 'all',
        unlockedCount: 0,
        totalCount: 0,
        detail: null,
        error: '',
    },

    onLoad() {
        const rect = typeof wx.getMenuButtonBoundingClientRect === 'function' ? wx.getMenuButtonBoundingClientRect() : null;
        if (rect && rect.height > 0) this.setData({ navTop: rect.top, navHeight: rect.height });
    },

    onShow() {
        this.loadData();
    },

    applyFilter(catalog, tierFilter) {
        if (tierFilter === 'all') return catalog;
        return catalog.filter(item => item.tier === tierFilter);
    },

    applyData(res) {
        const pending = (res?.pending || []).map(item => ({ ...item, icon: iconFor(item) }));
        const claimed = (res?.claimed || []).map(item => ({ ...item, icon: iconFor(item) }));
        const rawCatalog = Array.isArray(res?.catalog) ? res.catalog : [];
        const catalog = rawCatalog.map(item => ({
            ...item,
            icon: iconFor(item),
            unlocked: !!item.unlocked,
            ownedCount: Number(item.ownedCount || 0),
        }));
        const unlockedCount = typeof res?.unlockedCount === 'number'
            ? res.unlockedCount
            : catalog.filter(i => i.unlocked).length;
        const totalCount = typeof res?.totalCount === 'number' ? res.totalCount : catalog.length;
        const visibleCatalog = this.applyFilter(catalog, this.data.tierFilter);
        this.setData({
            pending,
            claimed,
            catalog,
            visibleCatalog,
            unlockedCount,
            totalCount,
            error: '',
        });
    },

    async loadData() {
        try {
            const res = await travelApi.fetchSouvenirs();
            this.applyData(res);
        } catch (e) {
            this.applyData({ pending: [], claimed: [], catalog: [], unlockedCount: 0, totalCount: 0 });
            this.setData({ error: e?.code === 'LOGIN_REQUIRED' ? '请先回小窝登录微信查看旅行特产' : (e?.message || '读取特产失败') });
        }
    },

    onFilterTap(event) {
        const tier = event.currentTarget.dataset.tier || 'all';
        if (tier === this.data.tierFilter) return;
        this.setData({
            tierFilter: tier,
            visibleCatalog: this.applyFilter(this.data.catalog, tier),
        });
    },

    async onClaim(event) {
        const id = event.currentTarget.dataset.id;
        if (!id || this.claiming) return;
        this.claiming = true;
        try {
            const res = await travelApi.claimSouvenir(id);
            this.applyData(res);
            wx.showToast({ title: '已收入特产图鉴 🎁', icon: 'none' });
        } catch (e) {
            wx.showToast({ title: e?.message || '领取失败，请重试', icon: 'none' });
        } finally {
            this.claiming = false;
        }
    },

    onSlotTap(event) {
        const idx = Number(event.currentTarget.dataset.index);
        const item = this.data.visibleCatalog[idx];
        if (!item) return;
        this.setData({ detail: item });
    },

    closeDetail() { this.setData({ detail: null }); },
    noop() {},

    goBack() {
        if (getCurrentPages().length > 1) wx.navigateBack();
        else wx.switchTab({ url: '/pages/index/index' });
    },
});
