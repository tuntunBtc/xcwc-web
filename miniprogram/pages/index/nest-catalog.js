'use strict';

const config = require('../../utils/config');
const { assetUrl } = require('../../utils/api-root');

// Discard an unused preview if the operator has spent a while in the nest.
const PREVIEW_WINDOW_MS = 15000;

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
    async warmNestCatalog() {
        if (this.catalogWarmup || !this.cloudVisible || this.data.sheet) return;
        const warm = {};
        this.catalogWarmup = warm;
        if (config.API_BASE) {
            try {
                warm.choices = await readChoices(this);
                warm.receivedAt = Date.now();
            } catch { /* Retry on opening the picker. */ }
        }
        await this.warmNestShopCovers(warm);
    },

    async loadPreviewBirds() {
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
            if (visible()) this.setData({ previewChoices: birds });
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
