'use strict';

const store = require('../../utils/store');
const werun = require('../../utils/werun');
const travelApi = require('../../utils/travel-api');

const STEPS_CACHE_KEY = 'xcwh_last_werun_steps';

function todayBeijing() {
    return new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
}

Page({
    data: {
        navTop: 44,
        navHeight: 36,
        todaySteps: 0,
        todayStepsSpent: 0,
        availableSteps: 0,
        stepPercent: 0,
        stepsSynced: false,
        stepStatusText: '点击同步今日微信运动',
        syncing: false,
        sparkDays: 0,
        sparkLit: false,
        feedback: '',
    },

    onLoad() {
        const rect = typeof wx.getMenuButtonBoundingClientRect === 'function' ? wx.getMenuButtonBoundingClientRect() : null;
        if (rect && rect.height > 0) {
            this.setData({ navTop: rect.top, navHeight: rect.height });
        }
    },

    onShow() {
        this.refreshState();
    },

    refreshState() {
        const snap = store.snapshot?.()?.data?.snapshot || {};
        const userId = snap.userId || store.status?.()?.userId || '';
        const today = todayBeijing();
        let steps = 0;
        let synced = false;
        try {
            const cached = wx.getStorageSync(STEPS_CACHE_KEY);
            if (cached && cached.date === today && (!cached.userId || cached.userId === userId) && typeof cached.steps === 'number') {
                steps = cached.steps;
                synced = true;
            }
        } catch (_) {}
        const spark = snap.spark;
        const sparkDays = spark?.level || 0;
        const sparkLit = spark?.status === 'ACTIVE' && Boolean(spark?.effectiveToday);
        const pct = Math.min(100, Math.round((steps / 7000) * 100));
        const statusText = !synced
            ? '点击右侧按钮同步今日微信运动'
            : (steps >= 7000 ? '今日已达 7000 步，小鸟可舒适旅行~' : '已同步今日微信运动');
        this.setData({
            todaySteps: steps,
            availableSteps: steps,
            stepPercent: pct,
            stepsSynced: synced,
            stepStatusText: statusText,
            sparkDays,
            sparkLit,
        });
        if (userId) {
            travelApi.fetchTravelStatus({ petId: snap.petId || '', todaySteps: steps, allowAutoDepart: false })
                .then(res => {
                    this.setData({
                        todayStepsSpent: res.todayStepsSpent || 0,
                        availableSteps: res.availableSteps ?? Math.max(0, steps - (res.todayStepsSpent || 0)),
                    });
                })
                .catch(() => {});
        }
    },

    async syncSteps() {
        if (this.data.syncing) return;
        const token = store.getToken?.();
        const userId = store.status?.()?.userId || '';
        if (!token || !userId) {
            this.setData({ feedback: '请先回小窝登录微信，再同步微信步数。' });
            return;
        }
        this.setData({ syncing: true, feedback: '' });
        try {
            const res = await werun.previewStepPointsV2(token);
            const steps = typeof res?.steps === 'number' ? res.steps : 0;
            try { wx.setStorageSync(STEPS_CACHE_KEY, { date: todayBeijing(), steps, userId }); } catch (_) {}
            this.refreshState();
            this.setData({ feedback: `已同步今日步数：${steps} 步` });
        } catch (e) {
            this.setData({ feedback: e?.message || '同步微信步数未完成，请确认已开启微信运动权限。' });
        } finally {
            this.setData({ syncing: false });
        }
    },

    async onCompanionTap() {
        if (this.data.sparkLit) {
            this.setData({ feedback: '今天的陪伴火花已经点亮啦~' });
            return;
        }
        const snap = store.snapshot?.()?.data?.snapshot;
        if (!snap?.hasBird) {
            this.setData({ feedback: '领养小鸟后就可以每天续火花啦~' });
            return;
        }
        try {
            const res = await store.pet();
            if (res?.error) {
                this.setData({ feedback: '暂时没能续上火花，请稍后再试。' });
            } else {
                this.refreshState();
                this.setData({ feedback: '今日陪伴完成，火花已点亮 ✨' });
            }
        } catch (_) {
            this.setData({ feedback: '网络不稳定，请稍后重试。' });
        }
    },

    openSouvenirs() {
        wx.navigateTo({ url: '/pages/travel/souvenirs' });
    },

    openDiary() {
        wx.navigateTo({ url: '/pages/diary/diary' });
    },

    goBack() {
        if (getCurrentPages().length > 1) wx.navigateBack();
        else wx.switchTab({ url: '/pages/index/index' });
    },
});
