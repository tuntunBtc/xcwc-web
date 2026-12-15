'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const videoCache = require('../miniprogram/utils/video-cache');

test('video-cache preloads serially, deduplicates, respects isActive, and supports invalidate + LRU', async (t) => {
    const wxBefore = global.wx;
    const calls = [];
    let active = true;
    let seq = 0;

    global.wx = {
        downloadFile({ url, success, fail }) {
            calls.push(url);
            if (url.includes('fail.mp4')) {
                setImmediate(() => fail({ errMsg: 'network error' }));
                return;
            }
            seq += 1;
            const localPath = `wxfile://tmp_${seq}.mp4`;
            setImmediate(() => success({ statusCode: 200, tempFilePath: localPath }));
        },
        getImageInfo({ src, success }) {
            calls.push('img:' + src);
            if (success) setImmediate(() => success({ path: src }));
        },
    };
    videoCache.clear();
    t.after(() => {
        videoCache.clear();
        global.wx = wxBefore;
    });

    const u1 = 'https://assets.xinchengip.com/a.mp4';
    const u2 = 'https://assets.xinchengip.com/fail.mp4';
    const u3 = 'https://assets.xinchengip.com/b.mp4';

    await videoCache.preload([u1, u1, u2, u3], { isActive: () => active });
    assert.deepEqual(calls, [u1, u2, u3]);
    assert.match(videoCache.resolve(u1), /^wxfile:\/\/tmp_/);
    assert.equal(videoCache.resolve(u2), u2); // failed download falls back to remote URL
    assert.match(videoCache.resolve(u3), /^wxfile:\/\/tmp_/);

    // Invalidating reverts to remote URL
    videoCache.invalidate(u1);
    assert.equal(videoCache.resolve(u1), u1);

    // Stopping mid-queue via isActive()
    const u4 = 'https://assets.xinchengip.com/c.mp4';
    const u5 = 'https://assets.xinchengip.com/d.mp4';
    let count = 0;
    await videoCache.preload([u4, u5], { isActive: () => { count += 1; return count === 1; } });
    assert.match(videoCache.resolve(u4), /^wxfile:\/\/tmp_/);
    assert.equal(videoCache.resolve(u5), u5);

    // LRU cap enforcement (MAX_VIDEO_CACHE = 12)
    videoCache.clear();
    const batch = Array.from({ length: 15 }, (_, i) => `https://assets.xinchengip.com/v${i}.mp4`);
    await videoCache.preload(batch);
    assert.equal(videoCache.size(), videoCache.MAX_VIDEO_CACHE);
    assert.equal(videoCache.resolve(batch[0]), batch[0]); // oldest evicted
    assert.match(videoCache.resolve(batch[14]), /^wxfile:\/\/tmp_/); // newest kept
});
