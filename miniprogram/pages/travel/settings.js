'use strict';

const store = require('../../utils/store');

Page({
    data: {
        navTop: 44,
        navHeight: 36,
        signedIn: false,
        userId: '',
        phoneMasked: '',
    },

    onLoad() {
        const rect = typeof wx.getMenuButtonBoundingClientRect === 'function' ? wx.getMenuButtonBoundingClientRect() : null;
        if (rect && rect.height > 0) this.setData({ navTop: rect.top, navHeight: rect.height });
    },

    onShow() {
        this.syncStatus();
    },

    syncStatus() {
        const st = store.status?.() || {};
        this.setData({
            signedIn: Boolean(st.signedIn),
            userId: st.userId || '',
            phoneMasked: st.phoneMasked || '',
        });
    },

    copyUserId() {
        if (!this.data.userId) return;
        wx.setClipboardData({ data: this.data.userId });
    },

    openProfile() {
        wx.switchTab({ url: '/pages/profile/profile' });
    },

    clearCache() {
        wx.showModal({
            title: '清除本机展示缓存',
            content: '不会删除云端小鸟与本机合照相册，仅重置界面缓存。确定继续吗？',
            success: async res => {
                if (!res.confirm) return;
                const r = await store.reset?.();
                if (r?.error) wx.showToast({ title: '当前有未完成操作，请稍后再试', icon: 'none' });
                else wx.showToast({ title: '缓存已清除', icon: 'success' });
                this.syncStatus();
            },
        });
    },

    async onLogin() {
        try {
            const res = await store.loginWithWechat?.();
            if (res?.error) wx.showToast({ title: '登录未完成，请重试', icon: 'none' });
            else {
                this.syncStatus();
                wx.showToast({ title: '登录成功', icon: 'success' });
            }
        } catch (_) {
            wx.showToast({ title: '登录失败，请重试', icon: 'none' });
        }
    },

    onLogout() {
        wx.showModal({
            title: '退出登录',
            content: '退出后可随时重新使用微信登录恢复云端小鸟与日记。确定退出吗？',
            confirmColor: '#b84232',
            success: async res => {
                if (!res.confirm) return;
                await store.logoutWechat?.();
                this.syncStatus();
                wx.showToast({ title: '已退出登录', icon: 'none' });
            },
        });
    },

    goBack() {
        if (getCurrentPages().length > 1) wx.navigateBack();
        else wx.switchTab({ url: '/pages/index/index' });
    },
});
