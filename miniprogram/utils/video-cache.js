'use strict';

// 小窝动画 MP4 与底图本地预缓存器：
// - 串行单并发后台预下载，绝不抢占首屏与当前正在播放的视频带宽；
// - LRU 上限 12 条，防止临时文件无界增长；
// - 任意下载失败或本地文件播放报错时，静默回退到原 HTTPS 地址。

const MAX_VIDEO_CACHE = 12;
const videoMap = new Map(); // remoteUrl -> tempFilePath
const inflight = new Map(); // remoteUrl -> Promise<string|null>
const warmedImages = new Set();

function isRemoteHttp(url) {
    return typeof url === 'string' && /^https?:\/\//i.test(url);
}

function resolve(url) {
    if (!url || !videoMap.has(url)) return url;
    const localPath = videoMap.get(url);
    // Refresh LRU position.
    videoMap.delete(url);
    videoMap.set(url, localPath);
    return localPath;
}

function invalidate(url) {
    if (url) videoMap.delete(url);
}

function put(url, localPath) {
    if (!url || !localPath) return;
    if (videoMap.has(url)) videoMap.delete(url);
    videoMap.set(url, localPath);
    while (videoMap.size > MAX_VIDEO_CACHE) {
        const oldest = videoMap.keys().next().value;
        videoMap.delete(oldest);
    }
}

function downloadOne(url) {
    if (!isRemoteHttp(url)) return Promise.resolve(null);
    if (videoMap.has(url)) return Promise.resolve(resolve(url));
    if (inflight.has(url)) return inflight.get(url);
    if (typeof wx === 'undefined' || typeof wx.downloadFile !== 'function') {
        return Promise.resolve(null);
    }
    const job = new Promise((resolveJob) => {
        try {
            wx.downloadFile({
                url,
                timeout: 15000,
                success: (res) => {
                    if (res && res.statusCode === 200 && res.tempFilePath) {
                        put(url, res.tempFilePath);
                        resolveJob(res.tempFilePath);
                        return;
                    }
                    resolveJob(null);
                },
                fail: () => resolveJob(null),
            });
        } catch (e) {
            resolveJob(null);
        }
    }).finally(() => {
        inflight.delete(url);
    });
    inflight.set(url, job);
    return job;
}

async function preload(urls, options = {}) {
    if (!Array.isArray(urls) || !urls.length) return;
    const isActive = typeof options.isActive === 'function' ? options.isActive : () => true;
    const seen = new Set();
    for (const url of urls) {
        if (!isActive()) break;
        if (!url || seen.has(url) || !isRemoteHttp(url)) continue;
        seen.add(url);
        if (videoMap.has(url)) continue;
        await downloadOne(url);
    }
}

function preloadImage(url) {
    if (!isRemoteHttp(url) || warmedImages.has(url)) return;
    if (typeof wx === 'undefined' || typeof wx.getImageInfo !== 'function') return;
    warmedImages.add(url);
    try {
        wx.getImageInfo({
            src: url,
            fail: () => warmedImages.delete(url),
        });
    } catch (e) {
        warmedImages.delete(url);
    }
}

function clear() {
    videoMap.clear();
    inflight.clear();
    warmedImages.clear();
}

function size() {
    return videoMap.size;
}

module.exports = {
    resolve,
    invalidate,
    preload,
    preloadImage,
    clear,
    size,
    MAX_VIDEO_CACHE,
};
