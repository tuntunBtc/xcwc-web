'use strict';

const travelApi = require('../../utils/travel-api');

function fmt(iso) {
    return iso ? String(iso).slice(0, 10) : '';
}

Page({
    data: {
        navTop: 44,
        navHeight: 36,
        items: [],
        loading: false,
        error: '',
        detail: null,
    },

    onLoad() {
        const rect = typeof wx.getMenuButtonBoundingClientRect === 'function' ? wx.getMenuButtonBoundingClientRect() : null;
        if (rect && rect.height > 0) this.setData({ navTop: rect.top, navHeight: rect.height });
    },

    onShow() {
        this.loadList();
    },

    async loadList() {
        this.setData({ loading: true, error: '' });
        try {
            const res = await travelApi.fetchActivities();
            const items = (res?.items || []).map(item => ({
                ...item,
                timeText: (item.startAt || item.endAt)
                    ? `活动时间：${fmt(item.startAt) || '即日起'} ~ ${fmt(item.endAt) || '长期有效'}`
                    : '长期有效',
            }));
            this.setData({ items });
        } catch (e) {
            this.setData({ error: e?.message || '活动加载失败' });
        } finally {
            this.setData({ loading: false });
        }
    },

    async openDetail(event) {
        const id = event.currentTarget.dataset.id;
        if (!id) return;
        try {
            const detail = await travelApi.fetchActivityDetail(id);
            this.setData({ detail });
        } catch (e) {
            wx.showToast({ title: e?.message || '无法打开活动详情', icon: 'none' });
        }
    },

    closeDetail() { this.setData({ detail: null }); },
    noop() {},

    goBack() {
        if (getCurrentPages().length > 1) wx.navigateBack();
        else wx.switchTab({ url: '/pages/index/index' });
    },
});
