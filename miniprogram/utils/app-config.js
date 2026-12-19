'use strict';

const config = require('./config');
const { apiRoot } = require('./api-root');

const STORAGE_KEY = 'xcwh_app_runtime_config_v1';
const REFRESH_TTL_MS = 30 * 1000;

function isReleaseVersion() {
    try {
        return typeof wx !== 'undefined' && typeof wx.getAccountInfoSync === 'function' &&
            wx.getAccountInfoSync()?.miniProgram?.envVersion === 'release';
    } catch (_) {
        return false;
    }
}

let cached = null;
let lastFetchedAt = 0;
let inflight = null;
const listeners = new Set();

function defaultSnapshot() {
    return {
        shopEnabled: !isReleaseVersion(),
        weidianAppId: '',
        weidianPath: '',
        source: 'default',
    };
}

function readStored() {
    if (cached) return cached;
    try {
        if (typeof wx !== 'undefined' && typeof wx.getStorageSync === 'function') {
            const raw = wx.getStorageSync(STORAGE_KEY);
            if (raw && typeof raw.shopEnabled === 'boolean') {
                cached = {
                    shopEnabled: raw.shopEnabled,
                    weidianAppId: typeof raw.weidianAppId === 'string' ? raw.weidianAppId : '',
                    weidianPath: typeof raw.weidianPath === 'string' ? raw.weidianPath : '',
                    source: 'cache',
                };
                return cached;
            }
        }
    } catch (_) {}
    return defaultSnapshot();
}

function saveSnapshot(next) {
    cached = next;
    try {
        if (typeof wx !== 'undefined' && typeof wx.setStorageSync === 'function') {
            wx.setStorageSync(STORAGE_KEY, {
                shopEnabled: next.shopEnabled,
                weidianAppId: next.weidianAppId,
                weidianPath: next.weidianPath,
            });
        }
    } catch (_) {}
    listeners.forEach(fn => {
        try { fn(next); } catch (_) {}
    });
}

function isShopEnabled() {
    if (!isReleaseVersion()) return true;
    return Boolean(readStored().shopEnabled);
}

function weidianConfig() {
    const snap = readStored();
    return {
        appId: snap.weidianAppId || '',
        path: snap.weidianPath || '',
    };
}

function subscribe(fn) {
    if (typeof fn !== 'function') return () => {};
    listeners.add(fn);
    return () => listeners.delete(fn);
}

function refresh(force = false) {
    const base = apiRoot(config.API_BASE);
    if (!base || typeof wx === 'undefined' || typeof wx.request !== 'function' || typeof wx.getAccountInfoSync !== 'function') {
        return Promise.resolve(readStored());
    }
    const now = Date.now();
    if (!force && lastFetchedAt && now - lastFetchedAt < REFRESH_TTL_MS && cached) {
        return Promise.resolve(cached);
    }
    if (inflight) return inflight;
    inflight = new Promise(resolve => {
        wx.request({
            url: base + '/config',
            method: 'GET',
            timeout: 5000,
            success: res => {
                if (res && res.statusCode === 200 && res.data && typeof res.data.shopEnabled === 'boolean') {
                    lastFetchedAt = Date.now();
                    const next = {
                        shopEnabled: res.data.shopEnabled,
                        weidianAppId: typeof res.data.weidianAppId === 'string' ? res.data.weidianAppId.trim() : '',
                        weidianPath: typeof res.data.weidianPath === 'string' ? res.data.weidianPath.trim() : '',
                        source: 'live',
                    };
                    saveSnapshot(next);
                    resolve(next);
                    return;
                }
                resolve(readStored());
            },
            fail: () => resolve(readStored()),
            complete: () => { inflight = null; },
        });
    });
    return inflight;
}

module.exports = {
    isShopEnabled,
    weidianConfig,
    refresh,
    subscribe,
    readStored,
    isReleaseVersion,
};
