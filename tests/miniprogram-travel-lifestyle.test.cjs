'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { evaluateTravelLifestyle, TIERS } = require('../miniprogram/utils/travel-lifestyle');
const diaryAi = require('../miniprogram/utils/diary-ai');
const photoAiModel = require('../miniprogram/utils/photo-ai-model');
const diaryPhotoStore = require('../miniprogram/utils/diary-photo-store');

function makeAccountInfo() {
    return { miniProgram: { appId: 'wx7e9b75e352f0ef30', envVersion: 'develop' } };
}

test('evaluateTravelLifestyle returns poor tier when food & water are empty or body care is low', () => {
    const emptyStock = evaluateTravelLifestyle({
        food: 0, water: 0, satiety: 70, hydration: 70, mood: 80, sparkLevel: 5, sparkActive: true, steps: 9000,
    });
    assert.equal(emptyStock.tier, 'poor');
    assert.equal(emptyStock.badge, TIERS.poor.badge);

    const starving = evaluateTravelLifestyle({
        food: 3, water: 3, satiety: 20, hydration: 25, mood: 60, sparkLevel: 2, sparkActive: true, steps: 5000,
    });
    assert.equal(starving.tier, 'poor');
});

test('evaluateTravelLifestyle returns cozy tier for moderate supplies and engagement', () => {
    const cozy = evaluateTravelLifestyle({
        food: 2, water: 2, satiety: 60, hydration: 60, mood: 70, sparkLevel: 1, sparkActive: true, steps: 2500,
    });
    assert.equal(cozy.tier, 'cozy');
    assert.equal(cozy.badge, TIERS.cozy.badge);
    assert.ok(cozy.score >= 35 && cozy.score < 68);
});

test('evaluateTravelLifestyle returns luxury tier when supplies, steps, and spark stickiness are high', () => {
    const luxury = evaluateTravelLifestyle({
        food: 4, water: 4, satiety: 85, hydration: 85, mood: 90, sparkLevel: 6, sparkActive: true, steps: 10000,
    });
    assert.equal(luxury.tier, 'luxury');
    assert.equal(luxury.badge, TIERS.luxury.badge);
    assert.ok(luxury.score >= 68);
});

test('diary-ai injects travel lifestyle tone into birdDiary prompt when provided', async () => {
    let captured = null;
    const fakeWx = {
        getAccountInfoSync: makeAccountInfo,
        cloud: {
            init() {},
            extend: {
                AI: {
                    createModel(provider) {
                        assert.equal(provider, 'cloudbase');
                        return {
                            async generateText(payload) {
                                captured = payload;
                                return {
                                    choices: [{
                                        message: { content: '屋檐下啃着最后一口干粮，主人快回来投喂我呀。' },
                                        finish_reason: 'stop',
                                    }],
                                };
                            },
                        };
                    },
                },
            },
        },
    };
    const poor = evaluateTravelLifestyle({ food: 0, water: 0, satiety: 20, hydration: 20, steps: 200 });
    const text = await diaryAi.generateDiaryText(fakeWx, {
        kind: 'birdDiary',
        birdName: '桂花鸟',
        text: '',
        lifestyle: poor,
    });
    assert.equal(text, '屋檐下啃着最后一口干粮，主人快回来投喂我呀。');
    assert.equal(captured.model, 'hy4-flash');
    assert.match(captured.messages[0].content, /风餐露宿/);
    assert.match(captured.messages[1].content, /风餐露宿/);
});

test('photo-ai-model generateTravelPostcard calls hy-image-v3.5-preview with lifestyle scene and footnote', async () => {
    let capturedReq = null;
    const fakeWx = {
        getAccountInfoSync: makeAccountInfo,
        request({ url, success }) {
            if (url.includes('/content')) {
                success({
                    statusCode: 200,
                    data: {
                        content: {
                            characters: [{
                                id: '8e70ab18e3505cf7b7f5eab41c17c8f8',
                                name: '桂花鸟',
                                brand: { turnaroundAssetId: 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4' },
                            }],
                        },
                    },
                });
            }
        },
        downloadFile({ url, success }) {
            success({ statusCode: 200, tempFilePath: '/tmp/postcard.jpg' });
        },
        cloud: {
            init() {},
            extend: {
                AI: {
                    createModel(opts) {
                        assert.equal(opts.modelName, 'hy-image-v3.5-preview');
                        return {
                            async generateText(req) {
                                capturedReq = req;
                                return {
                                    choices: [{
                                        delta: { image: 'https://cdn.example.com/travel-postcard.jpg' },
                                    }],
                                };
                            },
                        };
                    },
                },
            },
        },
    };
    const luxury = evaluateTravelLifestyle({
        food: 5, water: 5, satiety: 95, hydration: 95, mood: 95, sparkLevel: 7, sparkActive: true, steps: 12000,
    });
    const res = await photoAiModel.generateTravelPostcard(fakeWx, {
        bird: { characterId: '8e70ab18e3505cf7b7f5eab41c17c8f8', name: '桂花鸟', osmanthus: true },
        lifestyle: luxury,
        diaryText: '今天在湖边喝下午茶，全靠主人走了一万步！',
        apiBase: 'https://api.xinchengip.com/bird/v1',
    });
    assert.equal(res.remoteUrl, 'https://cdn.example.com/travel-postcard.jpg');
    assert.equal(res.localPath, '/tmp/postcard.jpg');
    assert.equal(capturedReq.size, '960x1280');
    assert.equal(capturedReq.footnote, '小鸟旅行日记 · AI');
    assert.match(capturedReq.messages[0].content[0].image_url.url, /\/bird\/v1\/content\/assets\/a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4$/);
    assert.match(capturedReq.messages[0].content[1].text, /豪华度假/);
    assert.match(capturedReq.messages[0].content[1].text, /湖边喝下午茶/);
});

test('diary-photo-store saves AI check-in photo under both characterId and petId and reads it back', () => {
    const store = new Map();
    const fakeWx = {
        getStorageSync: k => store.get(k),
        setStorageSync: (k, v) => store.set(k, v),
    };
    const ok = diaryPhotoStore.saveDiaryPhoto(fakeWx, {
        account: 'user-1',
        birdIds: ['8e70ab18e3505cf7b7f5eab41c17c8f8', 'pet-1'],
        date: '2026-12-16',
        url: 'wxfile://usr/ai-checkin-1.jpg',
        source: 'ai_doodle',
    });
    assert.equal(ok, true);
    assert.equal(
        diaryPhotoStore.readDiaryPhoto(fakeWx, { account: 'user-1', petId: '8e70ab18e3505cf7b7f5eab41c17c8f8', date: '2026-12-16' })?.url,
        'wxfile://usr/ai-checkin-1.jpg',
    );
    assert.equal(
        diaryPhotoStore.readDiaryPhoto(fakeWx, { account: 'user-1', petId: 'pet-1', date: '2026-12-16' })?.source,
        'ai_doodle',
    );
    assert.equal(
        diaryPhotoStore.readDiaryPhoto(fakeWx, { account: 'user-2', petId: 'pet-1', date: '2026-12-16' }),
        null,
    );
});
