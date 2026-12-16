'use strict';

const STORAGE_KEY = 'xcwh_diary_travel_photos_v1';
const MAX_ENTRIES = 30;

function todayBeijing(now = Date.now()) {
    return new Date(now + 8 * 3600000).toISOString().slice(0, 10);
}

function readMap(platform) {
    try {
        const raw = platform?.getStorageSync?.(STORAGE_KEY);
        return raw && typeof raw === 'object' ? { ...raw } : {};
    } catch (_) {
        return {};
    }
}

function readDiaryPhoto(platform, { account, petId, date } = {}) {
    if (!account || !petId || !date) return null;
    const map = readMap(platform);
    const item = map[`${account}:${petId}:${date}`];
    return item && typeof item.url === 'string' && item.url ? item : null;
}

function saveDiaryPhoto(platform, { account, birdIds = [], date, url, source = '', tier = '', badge = '' } = {}) {
    if (!account || !date || !url) return false;
    const ids = Array.from(new Set((Array.isArray(birdIds) ? birdIds : [birdIds]).filter(Boolean)));
    if (!ids.length) return false;
    try {
        const map = readMap(platform);
        const now = Date.now();
        for (const id of ids) {
            const key = `${account}:${id}:${date}`;
            delete map[key];
            map[key] = { url, source, tier, badge, savedAt: now };
        }
        const keys = Object.keys(map);
        while (keys.length > MAX_ENTRIES) {
            delete map[keys.shift()];
        }
        platform?.setStorageSync?.(STORAGE_KEY, map);
        return true;
    } catch (_) {
        return false;
    }
}

module.exports = {
    STORAGE_KEY,
    MAX_ENTRIES,
    todayBeijing,
    readDiaryPhoto,
    saveDiaryPhoto,
};
