'use strict';

// Keep optional traffic behind the visible nest. Videos only need their first
// frame; waiting for a looping movie to finish would never reach idle.
const IDLE_MS = 700;
const TOOL_ICONS = ['supply', 'checkin', 'ar', 'video'];

module.exports = {
    settleNestImage(event) {
        const { preloadSlot, src } = event.currentTarget.dataset;
        if (preloadSlot === 'poster') this.loadedNestPoster = src;
        else {
            if (!this.settledNestIcons) this.settledNestIcons = new Set();
            this.settledNestIcons.add(preloadSlot);
        }
        this.scheduleNestWarmup();
    },

    nestCanWarm() {
        const data = this.data;
        if (!this.cloudVisible || !this.nestRendered || this.nestUnloaded ||
            data.sheet || data.corgiMenuOpen || this.toolNavigationPending) return false;
        const status = data.cloudStatus;
        if (!status || status.online === false || status.loading || status.busy || this.nestRequest ||
            this.releaseImagesPending || data.releaseImageState === 'loading' || data.releaseImageState === 'failed') return false;
        const poster = data.osmanthusBackdropActive ? data.birdScenePoster : data.corgiPoster;
        if (data.corgiClips?.length ? !data.corgiPlaying : !poster || poster !== this.loadedNestPoster) return false;
        const bar = this.getTabBar?.();
        if (bar?.nestNavReady && !bar.nestNavReady()) return false;
        const icons = this.settledNestIcons;
        return !!icons && ['avatar', 'spark', 'points'].every(key => icons.has(key)) &&
            data.stats.every(stat => icons.has(stat.key)) &&
            data.tools.every(tool => !TOOL_ICONS.includes(tool.key) || icons.has(tool.key));
    },

    scheduleNestWarmup() {
        if (!this.cloudVisible || !this.nestRendered || this.catalogWarmup || this.warmTicket) return;
        const ticket = {};
        this.warmTicket = ticket;
        this.warmTimer = setTimeout(async () => {
            // The OSS release wrapper and the selected bird can both still be
            // loading after onReady. They are also allowed to finish on error.
            try {
                await Promise.all([this.releaseImagesPending, this.nestRequest]);
                if (this.warmTicket !== ticket || !this.nestCanWarm() || !wx.getNetworkType) return;
                const type = await new Promise(resolve => wx.getNetworkType({
                    success: res => resolve(res.networkType), fail: () => resolve('unknown'),
                }));
                if (this.warmTicket === ticket && this.nestCanWarm() && ['wifi','ethernet','4g','5g'].includes(type)) {
                    await this.warmNestCatalog();
                    if (typeof this.warmNestVideos === 'function') this.warmNestVideos();
                }
            } catch {
                // Optional work must never interrupt a manual open or surface a network error.
            } finally {
                if (this.warmTicket === ticket) this.warmTicket = null;
            }
        }, IDLE_MS);
    },

    stopNestWarmup() {
        clearTimeout(this.warmTimer);
        this.warmTicket = null;
        this.clearNestCatalogWarmup();
    },
};
