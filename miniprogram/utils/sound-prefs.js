'use strict';

const STORAGE_KEY = 'xcwh_sound_muted_v1';
const DEFAULT_EFFECT_VOLUME = 0.35;

let cachedMuted = null;

function isMuted() {
    if (cachedMuted !== null) return cachedMuted;
    try {
        cachedMuted = wx.getStorageSync(STORAGE_KEY) === true;
    } catch (_) {
        cachedMuted = false;
    }
    return cachedMuted;
}

function setMuted(muted) {
    const next = Boolean(muted);
    cachedMuted = next;
    try {
        wx.setStorageSync(STORAGE_KEY, next);
    } catch (_) { /* 内存态仍生效 */ }
    return next;
}

function toggleMuted() {
    return setMuted(!isMuted());
}

function effectVolume(scale = 1) {
    if (isMuted()) return 0;
    const clamped = Math.max(0, Math.min(1, Number(scale) || 1));
    return Math.round(DEFAULT_EFFECT_VOLUME * clamped * 100) / 100;
}

module.exports = {
    STORAGE_KEY,
    DEFAULT_EFFECT_VOLUME,
    isMuted,
    setMuted,
    toggleMuted,
    effectVolume,
};
