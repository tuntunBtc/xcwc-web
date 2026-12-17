'use strict';

const STORAGE_KEY = 'xcwh_diary_travel_photos_v1';
const MAX_ENTRIES = 30;
const MAX_PHOTOS_PER_DAY = 6;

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

function normalizeEntryPhotos(item) {
    if (!item || typeof item !== 'object') return [];
    if (Array.isArray(item.photos)) {
        return item.photos.filter(p => p && typeof p.url === 'string' && p.url);
    }
    if (typeof item.url === 'string' && item.url) {
        return [{
            url: item.url,
            source: item.source || '',
            caption: item.caption || '',
            tier: item.tier || '',
            badge: item.badge || '',
            savedAt: item.savedAt || 0,
        }];
    }
    return [];
}

function readDiaryPhotos(platform, { account, petId, date } = {}) {
    if (!account || !petId || !date) return [];
    const map = readMap(platform);
    return normalizeEntryPhotos(map[`${account}:${petId}:${date}`]);
}

function readDiaryPhoto(platform, { account, petId, date } = {}) {
    const photos = readDiaryPhotos(platform, { account, petId, date });
    return photos.length ? photos[photos.length - 1] : null;
}

function collectReferencedUrls(map) {
    const refs = new Set();
    for (const key of Object.keys(map || {})) {
        for (const item of normalizeEntryPhotos(map[key])) {
            if (item.url) refs.add(item.url);
        }
    }
    return refs;
}

function unlinkOrphanedFiles(platform, removedUrls, map) {
    if (!removedUrls || !removedUrls.size) return;
    const userDataPath = platform?.env?.USER_DATA_PATH || '';
    const fs = typeof platform?.getFileSystemManager === 'function' ? platform.getFileSystemManager() : null;
    if (!userDataPath || !fs || typeof fs.unlink !== 'function') return;
    const refs = collectReferencedUrls(map);
    for (const url of removedUrls) {
        if (!url || refs.has(url) || !url.startsWith(userDataPath)) continue;
        try {
            fs.unlink({ filePath: url, fail() {} });
        } catch (_) {}
    }
}

function saveDiaryPhoto(platform, { account, birdIds = [], date, url, source = '', caption = '', tier = '', badge = '' } = {}) {
    if (!account || !date || !url) return false;
    const ids = Array.from(new Set((Array.isArray(birdIds) ? birdIds : [birdIds]).filter(Boolean)));
    if (!ids.length) return false;
    try {
        const map = readMap(platform);
        const removedUrls = new Set();
        const now = Date.now();
        const photoItem = { url, source, caption, tier, badge, savedAt: now };
        for (const id of ids) {
            const key = `${account}:${id}:${date}`;
            const previous = normalizeEntryPhotos(map[key]);
            const existing = previous.filter(p => {
                if (p.url === url) return false;
                if (source === 'travel_postcard' && p.source === 'travel_postcard') {
                    removedUrls.add(p.url);
                    return false;
                }
                return true;
            });
            existing.push(photoItem);
            if (existing.length > MAX_PHOTOS_PER_DAY) {
                for (const dropped of existing.slice(0, existing.length - MAX_PHOTOS_PER_DAY)) {
                    removedUrls.add(dropped.url);
                }
            }
            const trimmed = existing.slice(-MAX_PHOTOS_PER_DAY);
            delete map[key];
            map[key] = {
                url,
                source,
                caption,
                tier,
                badge,
                savedAt: now,
                photos: trimmed,
            };
        }
        const keys = Object.keys(map);
        while (keys.length > MAX_ENTRIES) {
            const evictedKey = keys.shift();
            for (const p of normalizeEntryPhotos(map[evictedKey])) removedUrls.add(p.url);
            delete map[evictedKey];
        }
        platform?.setStorageSync?.(STORAGE_KEY, map);
        unlinkOrphanedFiles(platform, removedUrls, map);
        return true;
    } catch (_) {
        return false;
    }
}

function persistDiaryPhotoFile(platform, filePath) {
    if (!filePath || /^https?:\/\//i.test(filePath)) return Promise.resolve(filePath || '');
    const userDataPath = platform?.env?.USER_DATA_PATH || '';
    if (userDataPath && filePath.startsWith(userDataPath)) return Promise.resolve(filePath);
    const fs = typeof platform?.getFileSystemManager === 'function' ? platform.getFileSystemManager() : null;
    if (!fs || typeof fs.saveFile !== 'function') return Promise.resolve(filePath);
    return new Promise(resolve => {
        fs.saveFile({
            tempFilePath: filePath,
            success: res => resolve(res?.savedFilePath || filePath),
            fail: () => resolve(filePath),
        });
    });
}

function removeDiaryPhotoByUrl(platform, url) {
    if (!url) return false;
    try {
        const map = readMap(platform);
        let changed = false;
        for (const key of Object.keys(map)) {
            const list = normalizeEntryPhotos(map[key]);
            const next = list.filter(item => item.url !== url);
            if (next.length !== list.length) {
                changed = true;
                if (next.length) {
                    const last = next[next.length - 1];
                    map[key] = { ...last, photos: next };
                } else {
                    delete map[key];
                }
            }
        }
        if (changed) {
            platform?.setStorageSync?.(STORAGE_KEY, map);
            unlinkOrphanedFiles(platform, new Set([url]), map);
        }
        return changed;
    } catch (_) {
        return false;
    }
}

module.exports = {
    STORAGE_KEY,
    MAX_ENTRIES,
    MAX_PHOTOS_PER_DAY,
    todayBeijing,
    readDiaryPhotos,
    readDiaryPhoto,
    saveDiaryPhoto,
    persistDiaryPhotoFile,
    removeDiaryPhotoByUrl,
};
