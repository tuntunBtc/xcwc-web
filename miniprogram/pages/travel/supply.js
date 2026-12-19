'use strict';

const store = require('../../utils/store');
const werun = require('../../utils/werun');
const travelApi = require('../../utils/travel-api');
const analytics = require('../../utils/analytics');

const STEPS_CACHE_KEY = 'xcwh_last_werun_steps';
let supplyHandFontLoaded = false;

function loadSupplyHandFont() {
    if (supplyHandFontLoaded || typeof wx === 'undefined' || typeof wx.loadFontFace !== 'function') return;
    supplyHandFontLoaded = true;
    try {
        wx.loadFontFace({
            family: 'DiaryHand',
            source: 'url("https://assets.xinchengip.com/assets/fonts/yozai-regular.c729b38146af.woff2")',
            global: false,
            fail: () => { supplyHandFontLoaded = false; },
        });
    } catch (_) {
        supplyHandFontLoaded = false;
    }
}

function werunErrorText(err) {
    const code = err?.error || err?.code || '';
    if (code === 'WERUN_DENIED') return '请先在微信设置中开启「微信运动」权限后再同步。';
    if (code === 'PRIVACY_NOT_AUTHORIZED') return '请先同意用户隐私保护指引后再同步步数。';
    if (code === 'PRIVACY_UNAVAILABLE') return '当前环境暂不支持同步微信运动步数。';
    if (code === 'WX_LOGIN_REQUIRED' || code === 'LOGIN_REQUIRED') return '登录状态已过期，请返回小窝重新登录。';
    if (code === 'RATE_LIMITED') return '同步太频繁啦，请稍后再试。';
    if (code === 'STEP_NETWORK_ERROR' || code === 'NETWORK_ERROR') return '网络不稳定，请稍后重试。';
    return '同步微信步数未完成，请确认已开启微信运动权限。';
}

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
        boltLeftPercent: 8,
        stepsSynced: false,
        stepStatusText: '点击同步今日微信运动',
        syncing: false,
        sparkDays: 0,
        sparkLit: false,
        feedback: '',
    },

    onLoad() {
        analytics.track('step_supply');
        loadSupplyHandFont();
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
        const boltLeftPercent = Math.max(8, Math.min(92, pct));
        const statusText = !synced
            ? '点击进度条同步今日微信运动'
            : (steps >= 7000 ? '今日已达 7000 步，小鸟可舒适旅行~' : '已同步今日微信运动');
        this.setData({
            todaySteps: steps,
            availableSteps: steps,
            stepPercent: pct,
            boltLeftPercent,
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
            const res = await werun.withSession(token, activeToken => werun.previewStepPoints(activeToken));
            const steps = typeof res?.steps === 'number'
                ? res.steps
                : (typeof res?.todaySteps === 'number' ? res.todaySteps : 0);
            try { wx.setStorageSync(STEPS_CACHE_KEY, { date: todayBeijing(), steps, userId }); } catch (_) {}
            this.refreshState();
            this.setData({ feedback: `已同步今日步数：${steps} 步` });
        } catch (e) {
            this.setData({ feedback: werunErrorText(e) });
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
