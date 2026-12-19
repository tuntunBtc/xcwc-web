'use strict';

const config = require('../../utils/config');
const { assetUrl } = require('../../utils/api-root');

// Discard an unused preview if the operator has spent a while in the nest.
const PREVIEW_WINDOW_MS = 15000;
const IP_COVERS_STORAGE_KEY = 'xcwh_ip_covers_v1';
const IP_BACKGROUNDS_STORAGE_KEY = 'xcwh_ip_backgrounds_v1';

function readCachedCovers() {
    try {
        const raw = typeof wx !== 'undefined' && typeof wx.getStorageSync === 'function'
            ? wx.getStorageSync(IP_COVERS_STORAGE_KEY)
            : null;
        return raw && typeof raw === 'object' ? raw : {};
    } catch (_) {
        return {};
    }
}

function readCachedBackgrounds() {
    try {
        const raw = typeof wx !== 'undefined' && typeof wx.getStorageSync === 'function'
            ? wx.getStorageSync(IP_BACKGROUNDS_STORAGE_KEY)
            : null;
        return raw && typeof raw === 'object' ? raw : {};
    } catch (_) {
        return {};
    }
}

function saveCovers(page, roles) {
    const map = {};
    const bgMap = {};
    for (const role of roles) {
        if (role?.id && role.brand?.coverAssetId) {
            map[role.id] = assetUrl('/bird/v1/content/assets/' + role.brand.coverAssetId);
        }
        if (role?.id && role.backgroundAssetId) {
            bgMap[role.id] = assetUrl('/bird/v1/content/assets/' + role.backgroundAssetId);
        }
    }
    if (Object.keys(map).length) {
        page.characterCoverById = { ...(page.characterCoverById || {}), ...map };
        try {
            if (typeof wx !== 'undefined' && typeof wx.setStorageSync === 'function') {
                wx.setStorageSync(IP_COVERS_STORAGE_KEY, page.characterCoverById);
            }
        } catch (_) {}
    }
    if (Object.keys(bgMap).length) {
        page.characterBackgroundById = { ...(page.characterBackgroundById || {}), ...bgMap };
        try {
            if (typeof wx !== 'undefined' && typeof wx.setStorageSync === 'function') {
                wx.setStorageSync(IP_BACKGROUNDS_STORAGE_KEY, page.characterBackgroundById);
            }
        } catch (_) {}
    }
}

function readChoices(page) {
    if (page.previewChoicesRequest) return page.previewChoicesRequest.promise;
    const request = {};
    page.previewChoicesRequest = request;
    request.promise = new Promise((resolve, reject) => {
        request.task = wx.request({
            url: config.API_BASE + '/content',
            timeout: 6000,
            success(response) {
                const roles = response.data?.content?.characters;
                if (response.statusCode !== 200 || !Array.isArray(roles)) return reject();
                saveCovers(page, roles);
                resolve(roles.filter(role => role.adoptionEnabled && role.id && role.name).map(role => ({
                    characterId: role.id, petId: 'preview-' + role.id, name: role.name,
                    avatar: assetUrl('/bird/v1/content/assets/' + role.brand?.coverAssetId),
                })));
            },
            fail: reject,
        });
    }).finally(() => {
        if (page.previewChoicesRequest === request) page.previewChoicesRequest = null;
    });
    return request.promise;
}

module.exports = {
    readCachedCovers,
    readCachedBackgrounds,
    async warmNestCatalog() {
        if (!this.characterCoverById) this.characterCoverById = readCachedCovers();
        if (!this.characterBackgroundById) this.characterBackgroundById = readCachedBackgrounds();
        if (!this.cloudVisible || this.data.sheet) return;
        const lastAt = this.catalogWarmup && this.catalogWarmup.receivedAt;
        if (this.catalogWarmup && (!lastAt || Date.now() - lastAt < 10000)) return;
        const warm = {};
        this.catalogWarmup = warm;
        if (config.API_BASE) {
            try {
                warm.choices = await readChoices(this);
                warm.receivedAt = Date.now();
                if (this.cloudVisible && typeof this.refresh === 'function') this.refresh();
            } catch { /* Retry on opening the picker. */ }
        }
        await this.warmNestShopCovers(warm);
    },

    async loadPreviewBirds() {
        if (!this.characterCoverById) this.characterCoverById = readCachedCovers();
        if (!config.API_BASE) return;
        const sheet = this.data.sheet;
        const view = this.cloudView;
        const warm = this.catalogWarmup;
        // A completed prefetch can paint this opening once; the live request always follows.
        const recent = warm?.choices && Date.now() - warm.receivedAt <= PREVIEW_WINDOW_MS;
        this.setData({ previewChoices: recent ? warm.choices : [] });
        if (warm) delete warm.choices;
        const visible = () => this.cloudVisible && this.cloudView === view && this.data.sheet === sheet;
        try {
            const birds = await readChoices(this);
            if (warm) delete warm.choices;
            if (visible()) {
                this.setData({ previewChoices: birds });
                if (typeof this.refresh === 'function') this.refresh();
            }
        } catch {
            if (visible()) {
                this.setData({ previewChoices: [] });
                this.showToast('小鸟配置暂时无法读取');
            }
        }
    },

    clearNestCatalogWarmup() {
        this.catalogWarmup = null;
        const request = this.previewChoicesRequest;
        this.previewChoicesRequest = null;
        if (request?.task?.abort) request.task.abort();
    },
};
