'use strict';

const config = require('./config');
const { apiRoot } = require('./api-root');

const SESSION_STORAGE_KEY = 'xcwh_analytics_session_v1';
const SOURCE_STORAGE_KEY = 'xcwh_analytics_source_v1';
const VALID_SOURCES = new Set(['standee', 'box', 'nfc', 'share', 'direct', 'other']);
const VALID_EVENTS = new Set([
    'app_launch', 'enter_nest', 'adopt_success', 'step_supply',
    'ai_doodle_photo', 'ar_open', 'ar_photo',
    'diary_open', 'diary_write', 'diary_letter', 'shop_click',
]);

let cachedSessionId = '';
let cachedSource = '';

function randomHex32() {
    let out = '';
    for (let i = 0; i < 32; i++) {
        out += Math.floor(Math.random() * 16).toString(16);
    }
    return out;
}

function getSessionId() {
    if (cachedSessionId) return cachedSessionId;
    try {
        if (typeof wx !== 'undefined' && typeof wx.getStorageSync === 'function') {
            const existing = wx.getStorageSync(SESSION_STORAGE_KEY);
            if (typeof existing === 'string' && /^[a-f0-9]{32}$/.test(existing)) {
                cachedSessionId = existing;
                return cachedSessionId;
            }
        }
    } catch (_) {}
    cachedSessionId = randomHex32();
    try {
        if (typeof wx !== 'undefined' && typeof wx.setStorageSync === 'function') {
            wx.setStorageSync(SESSION_STORAGE_KEY, cachedSessionId);
        }
    } catch (_) {}
    return cachedSessionId;
}

function normalizeSource(raw) {
    if (!raw || typeof raw !== 'string') return '';
    const v = raw.trim().toLowerCase();
    if (v === 'standee' || v === 'poster' || v === 'board' || v === 'store' || v === 's_standee') return 'standee';
    if (v === 'box' || v === 'pkg' || v === 'package' || v === 'card' || v === 's_box') return 'box';
    if (v === 'nfc' || v === 's_nfc') return 'nfc';
    if (v === 'share' || v === 's_share') return 'share';
    if (VALID_SOURCES.has(v)) return v;
    return '';
}

function detectSource(options) {
    const query = (options && options.query) || options || {};
    const direct = normalizeSource(query.src || query.source || query.from || query.channel || '');
    if (direct) return direct;
    if (typeof query.scene === 'string' && query.scene) {
        let decoded = query.scene;
        try { decoded = decodeURIComponent(query.scene); } catch (_) {}
        const sceneDirect = normalizeSource(decoded);
        if (sceneDirect) return sceneDirect;
        const m = /(?:^|[&_,])(?:src|s)=([a-z0-9_-]+)/i.exec(decoded);
        if (m && m[1]) {
            const parsed = normalizeSource(m[1]);
            if (parsed) return parsed;
        }
    }
    if (query.code || query.birdCode || query.bird) return 'nfc';
    const wxScene = Number(options && options.scene);
    if (wxScene === 1007 || wxScene === 1008 || wxScene === 1154) return 'share';
    return 'direct';
}

function getSource() {
    if (cachedSource) return cachedSource;
    try {
        if (typeof wx !== 'undefined' && typeof wx.getStorageSync === 'function') {
            const stored = wx.getStorageSync(SOURCE_STORAGE_KEY);
            if (typeof stored === 'string' && VALID_SOURCES.has(stored)) {
                cachedSource = stored;
                return cachedSource;
            }
        }
    } catch (_) {}
    return 'direct';
}

function captureLaunch(options) {
    const detected = detectSource(options);
    if (detected !== 'direct' || !cachedSource) {
        cachedSource = detected;
        try {
            if (typeof wx !== 'undefined' && typeof wx.setStorageSync === 'function') {
                wx.setStorageSync(SOURCE_STORAGE_KEY, detected);
            }
        } catch (_) {}
    }
    track('app_launch', { wxScene: options && options.scene ? Number(options.scene) : 0 });
    return cachedSource;
}

function readUserId() {
    try {
        if (typeof wx !== 'undefined' && typeof wx.getStorageSync === 'function') {
            const s = wx.getStorageSync('xcwc.cloud.session.v1');
            if (s && typeof s.userId === 'string' && /^[a-f0-9]{32}$/.test(s.userId)) return s.userId;
        }
    } catch (_) {}
    return '';
}

function track(eventName, meta) {
    if (!VALID_EVENTS.has(eventName)) return;
    const source = getSource();
    const sessionId = getSessionId();
    const userId = readUserId();
    const characterId = meta && typeof meta.characterId === 'string' && /^[a-f0-9]{32}$/.test(meta.characterId)
        ? meta.characterId : '';
    try {
        if (typeof wx !== 'undefined' && typeof wx.reportEvent === 'function') {
            wx.reportEvent(eventName, Object.assign({ source }, meta || {}));
        }
    } catch (_) {}
    const base = apiRoot(config.API_BASE);
    if (!base || typeof wx === 'undefined' || typeof wx.request !== 'function' || typeof wx.getAccountInfoSync !== 'function') return;
    let metaJson = '';
    if (meta && typeof meta === 'object') {
        try { metaJson = JSON.stringify(meta).slice(0, 500); } catch (_) {}
    }
    try {
        wx.request({
            url: base + '/analytics/events',
            method: 'POST',
            timeout: 4000,
            header: { 'Content-Type': 'application/json' },
            data: {
                event: eventName,
                source,
                sessionId,
                userId: userId || undefined,
                characterId: characterId || undefined,
                metaJson: metaJson || undefined,
            },
            success() {},
            fail() {},
        });
    } catch (_) {}
}

module.exports = {
    captureLaunch,
    track,
    getSource,
    getSessionId,
    detectSource,
    VALID_EVENTS,
    VALID_SOURCES,
};
