'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const photoAi = require('../miniprogram/utils/photo-ai-model');

test('pickOutputSize matches common phone aspect ratios', () => {
    assert.equal(photoAi.pickOutputSize(1080, 1920), '768x1344');
    assert.equal(photoAi.pickOutputSize(900, 1200), '960x1280');
    assert.equal(photoAi.pickOutputSize(1000, 1000), '1024x1024');
    assert.equal(photoAi.pickOutputSize(1200, 900), '1280x960');
    assert.equal(photoAi.pickOutputSize(1920, 1080), '1344x768');
    assert.equal(photoAi.pickOutputSize(0, 0), '896x1280');
});

test('getBirdReferenceUrl maps osmanthus and oriole to OSS reference cutouts', () => {
    assert.equal(photoAi.getBirdReferenceUrl({ osmanthus: true }), photoAi.BIRD_REF_URLS.osmanthus);
    assert.equal(photoAi.getBirdReferenceUrl({ osmanthus: false }), photoAi.BIRD_REF_URLS.oriole);
});

test('generateDoodleCheckin uses configured IP turnaround image from /content and exact diary prompt', async () => {
    let capturedModelOpts = null;
    let capturedRequest = null;
    const turnaroundId = 'a'.repeat(32);
    const platform = {
        getAccountInfoSync: () => ({ miniProgram: { appId: 'wx7e9b75e352f0ef30' } }),
        request: ({ success }) => success({
            statusCode: 200,
            data: {
                content: {
                    characters: [
                        { id: '8e70ab18e3505cf7b7f5eab41c17c8f8', code: 'ZJ-HZ-GUIHUA', name: '桂花鸟', brand: { turnaroundAssetId: turnaroundId } },
                    ],
                },
            },
        }),
        compressImage: ({ src, success }) => success({ tempFilePath: src }),
        getFileSystemManager: () => ({
            readFile: ({ success }) => success({ data: 'QUJD' }),
        }),
        downloadFile: ({ url, success }) => success({ statusCode: 200, tempFilePath: 'wxfile://tmp_ai_result.png', url }),
        cloud: {
            init: async () => {},
            extend: {
                AI: {
                    createModel(opts) {
                        capturedModelOpts = opts;
                        return {
                            async generateText(req) {
                                capturedRequest = req;
                                return { choices: [{ delta: { image: { url: 'https://tcb.example.com/gen.png', width: 768, height: 1344 } } }] };
                            },
                        };
                    },
                },
            },
        },
    };

    const result = await photoAi.generateDoodleCheckin(platform, {
        photoPath: 'wxfile://photo.jpg',
        photoWidth: 1080,
        photoHeight: 1920,
        bird: { name: '桂花鸟', osmanthus: true, characterId: '8e70ab18e3505cf7b7f5eab41c17c8f8' },
        apiBase: 'https://api.xinchengip.com/bird/v1',
    });

    assert.deepEqual(capturedModelOpts, {
        modelName: 'hy-image-v3.5-preview',
        modelPath: 'cloudbase/wand/hunyuan-image/v35-generation',
        extractPath: 'choices.0.delta.image',
    });
    assert.equal(capturedRequest.model, 'hy-image-v3.5-preview');
    assert.equal(capturedRequest.size, '768x1344');
    assert.equal(capturedRequest.footnote, '小鸟旅行日记 · AI');
    assert.equal(capturedRequest.resize_max_pixels, 1048576);
    const content = capturedRequest.messages[0].content;
    assert.equal(content.length, 3);
    assert.equal(content[0].image_url.url, 'data:image/jpeg;base64,QUJD');
    assert.match(content[1].image_url.url, new RegExp(`/bird/v1/content/assets/${turnaroundId}$`));
    assert.equal(content[2].text, photoAi.DOODLE_PROMPT);
    assert.doesNotMatch(content[2].text, /山野之间/);
    assert.equal(result.localPath, 'wxfile://tmp_ai_result.png');
    assert.equal(result.isRemote, false);
});

test('generateDoodleCheckin falls back to remote URL if downloadFile fails', async () => {
    const platform = {
        getAccountInfoSync: () => ({ miniProgram: { appId: 'wx7e9b75e352f0ef30' } }),
        getFileSystemManager: () => ({ readFile: ({ success }) => success({ data: 'QUJD' }) }),
        downloadFile: ({ fail }) => fail(new Error('domain not in list')),
        cloud: {
            init: async () => {},
            extend: {
                AI: {
                    createModel: () => ({
                        generateText: async () => ({ choices: [{ delta: { image: { url: 'https://tcb.example.com/gen.png' } } }] }),
                    }),
                },
            },
        },
    };

    const result = await photoAi.generateDoodleCheckin(platform, {
        photoPath: 'wxfile://photo.png',
        bird: { name: '西湖小黄莺', osmanthus: false },
    });
    assert.equal(result.localPath, 'https://tcb.example.com/gen.png');
    assert.equal(result.isRemote, true);
});

test('generateDoodleCheckin uses custom aiPhotoPrompt from /content when configured', async () => {
    let capturedPrompt = '';
    const platform = {
        getAccountInfoSync: () => ({ miniProgram: { appId: 'wx7e9b75e352f0ef30' } }),
        request: ({ success }) => success({
            statusCode: 200,
            data: { content: { characters: [], aiPhotoPrompt: '后台自定义的专属生图提示词' } },
        }),
        getFileSystemManager: () => ({ readFile: ({ success }) => success({ data: 'QUJD' }) }),
        downloadFile: ({ success }) => success({ statusCode: 200, tempFilePath: 'wxfile://tmp.png' }),
        cloud: {
            init: async () => {},
            extend: {
                AI: {
                    createModel: () => ({
                        generateText: async req => {
                            capturedPrompt = req.messages[0].content[2].text;
                            return { choices: [{ delta: { image: { url: 'https://tcb.example.com/gen.png' } } }] };
                        },
                    }),
                },
            },
        },
    };
    await photoAi.generateDoodleCheckin(platform, {
        photoPath: 'wxfile://photo.jpg',
        bird: { name: '桂花鸟', osmanthus: true },
        apiBase: 'https://api.xinchengip.com/bird/v1',
    });
    assert.equal(capturedPrompt, '后台自定义的专属生图提示词');
});
