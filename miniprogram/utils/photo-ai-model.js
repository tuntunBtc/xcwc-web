'use strict';

const config = require('./config');
const { assetUrl } = require('./api-root');

const RESOURCE_APP = 'wx7e9b75e352f0ef30';
const TEST_APP = 'wx4f4b2df4a761b88d';
const ENV_ID = 'xinchengip-bird-d6f99zpce3f1e51d';
const IMAGE_MODEL = 'hy-image-v3.5-preview';
const IMAGE_MODEL_PATH = 'cloudbase/wand/hunyuan-image/v35-generation';
const IMAGE_EXTRACT_PATH = 'choices.0.delta.image';
const IMAGE_FOOTNOTE = '小鸟旅行日记 · AI';
const AI_REQUEST_TIMEOUT_MS = 55000;

function withTimeout(promise, ms, timeoutError) {
    let timer = null;
    return Promise.race([
        promise.finally(() => { if (timer) clearTimeout(timer); }),
        new Promise((_, reject) => {
            timer = setTimeout(() => reject(timeoutError), ms);
        }),
    ]);
}

const BIRD_REF_URLS = Object.freeze({
    osmanthus: 'https://assets.xinchengip.com/mini/media/9a5b1b6530b2ed1868224cda06d88f2b88275e8ac0df0ff5dc546f9390f04edb.webp',
    oriole: 'https://assets.xinchengip.com/mini/media/531def933d701449ed6949b3cb22f1d4d154fc7b4cff7b35c503d2bcb5a610b0.webp',
});

function failure(code, message) {
    return Object.assign(new Error(message), { code });
}

function providerFailure(error) {
    const detail = [error?.errCode, error?.code, error?.errMsg, error?.message].join(' ');
    if (/-601012|未获得该环境授权/.test(detail)) {
        return failure('AI_SHARING_DENIED', '当前测试号暂无云开发 AI 生图权限，请在正式小程序的开发版或体验版重试。');
    }
    if (/quota|insufficient.?balance|resource.?exhausted|out.?of.?credit|余额|配额|额度|欠费/i.test(detail)) {
        return failure('AI_QUOTA', 'AI 生图额度已用完，请运营人员核对额度。');
    }
    if (/rate.?limit|too many requests|429|频率|限流/i.test(detail)) {
        return failure('AI_BUSY', 'AI 生图正忙，请稍后再试一次。');
    }
    if (/permission|not.?authorized|auth.?denied|无权限|没有权限|未授权/i.test(detail)) {
        return failure('AI_ACCESS_DENIED', '当前账号暂未开通 AI 生图权限。');
    }
    if (/content|safety|sensitive|违禁|敏感|安全/i.test(detail)) {
        return failure('AI_CONTENT_BLOCKED', '这张照片未通过安全审核，请换一张照片再试。');
    }
    if (/timeout|timed out|超时/i.test(detail)) {
        return failure('AI_TIMEOUT', 'AI 画得太认真超时了，请稍后重试。');
    }
    return failure('AI_UNAVAILABLE', 'AI 涂鸦合照生成失败，请稍后重试。');
}

function pickOutputSize(width, height) {
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
        return '896x1280';
    }
    const ratio = width / height;
    if (ratio <= 0.65) return '768x1344';   // 9:16 竖屏手机实拍
    if (ratio <= 0.85) return '960x1280';   // 3:4 竖拍
    if (ratio <= 1.18) return '1024x1024';  // 1:1 方形
    if (ratio <= 1.55) return '1280x960';   // 4:3 横拍
    return '1344x768';                      // 16:9 横拍
}

const DOODLE_PROMPT = [
    '请参考我上传的两张图片，生成一张真实生活场景与可爱角色融合的生活日记风图片。',
    '',
    '图一是真实场景参考图，请以它为底图，保持原有的构图、拍摄角度、场景、物品位置、光线和色调。',
    '',
    '图二是角色参考图，请准确还原角色的外形、颜色、五官、头身比例、标志性特征和服饰装饰，保持角色的辨识度。',
    '',
    '将图二中的角色自然融入图一的场景中。角色呈现为真实、柔软、细腻的立体毛绒形象，绒毛质感自然，保持原角色的设计特征和身体结构。',
    '',
    '根据场景内容，为角色选择一个合适的位置和符合身体结构的动作，让它像正在参与这个真实的生活场景。例如坐在桌面上、趴在物品旁，或者好奇地观察周围的事物。角色大小与周围物品的比例协调，表情自然可爱，带有好奇和陪伴感。',
    '',
    '让角色与场景的光线、色温、透视和清晰度相匹配。在角色与物体接触的位置添加自然柔和的阴影，让角色看起来像真实存在于照片中。',
    '',
    '在画面上添加白色手写日记风格的文字和涂鸦，营造轻松、有趣的生活记录感。',
    '',
    '根据图一的场景自动创作简短、贴切、可爱的中文文字，包括：',
    '',
    '- 画面上方一句较大的主题文字。',
    '- 画面中两到三处简短的场景描述或角色心情。',
    '- 少量箭头、波浪线、小爱心、圆圈等手绘装饰。',
    '',
    '文字和涂鸦自然分布在画面的空白区域，避免遮挡角色的脸和场景中的主要物品。文字清晰，笔迹自然，像用白色手写笔随手写在照片上。',
    '',
    '整体保留真实手机随拍的生活感，画面温暖、自然、可爱，像一只小小的毛绒角色陪伴在日常生活中。',
    '',
    '输出比例与图一保持一致。画面中不要出现手机状态栏、应用界面或水印。',
].join('\n');

function buildDoodlePrompt({ customPrompt } = {}) {
    return typeof customPrompt === 'string' && customPrompt.trim() ? customPrompt.trim() : DOODLE_PROMPT;
}

function getBirdReferenceUrl(bird) {
    if (bird && bird.turnaroundUrl) return bird.turnaroundUrl;
    if (bird && bird.osmanthus) return BIRD_REF_URLS.osmanthus;
    return BIRD_REF_URLS.oriole;
}

function matchCharacterRole(roles, bird) {
    if (!Array.isArray(roles) || !roles.length) return null;
    if (bird?.characterId) {
        const byId = roles.find(r => r && r.id === bird.characterId);
        if (byId) return byId;
    }
    if (bird?.osmanthus) {
        const byGuihua = roles.find(r => r && (/(?:ZJ-)?HZ-(?:GH|GUIHUA)/i.test(r.code || '') || String(r.name || '').includes('桂花')));
        if (byGuihua) return byGuihua;
    }
    if (bird?.name) {
        const byName = roles.find(r => r && r.name === bird.name);
        if (byName) return byName;
    }
    return null;
}

function resolvePhotoAiConfig(platform, bird, apiBase = config.API_BASE) {
    const fallbackUrl = getBirdReferenceUrl(bird);
    if (!apiBase || typeof platform?.request !== 'function') {
        return Promise.resolve({ birdRefUrl: fallbackUrl, customPrompt: '' });
    }
    return new Promise(resolve => {
        platform.request({
            url: apiBase + '/content',
            timeout: 5000,
            success: res => {
                const content = res?.statusCode === 200 ? res.data?.content : null;
                const roles = content?.characters;
                const role = matchCharacterRole(roles, bird);
                const turnaroundId = role?.brand?.turnaroundAssetId;
                let birdRefUrl = bird?.turnaroundUrl || fallbackUrl;
                if (!bird?.turnaroundUrl && turnaroundId && /^[0-9a-f]{32}$/i.test(turnaroundId)) {
                    const origin = apiBase.replace(/\/bird\/v1\/?$/, '');
                    birdRefUrl = assetUrl('/bird/v1/content/assets/' + turnaroundId) || (origin + '/bird/v1/content/assets/' + turnaroundId);
                }
                const customPrompt = typeof content?.aiPhotoPrompt === 'string' ? content.aiPhotoPrompt.trim() : '';
                resolve({ birdRefUrl, customPrompt });
            },
            fail: () => resolve({ birdRefUrl: fallbackUrl, customPrompt: '' }),
        });
    });
}

function resolveBirdTurnaroundUrl(platform, bird, apiBase = config.API_BASE) {
    return resolvePhotoAiConfig(platform, bird, apiBase).then(cfg => cfg.birdRefUrl);
}

function compressIfAvailable(platform, filePath, photoWidth) {
    if (typeof platform?.compressImage !== 'function') return Promise.resolve(filePath);
    const opts = { src: filePath, quality: 75 };
    if (Number.isFinite(photoWidth) && photoWidth > 1080) {
        opts.compressedWidth = 1080;
    } else if (!Number.isFinite(photoWidth) || photoWidth <= 0) {
        opts.compressedWidth = 1080;
    }
    return new Promise(resolve => {
        platform.compressImage({
            ...opts,
            success: res => resolve(res?.tempFilePath || filePath),
            fail: () => resolve(filePath),
        });
    });
}

function readAsDataUrl(platform, filePath) {
    return new Promise((resolve, reject) => {
        const fs = typeof platform?.getFileSystemManager === 'function' ? platform.getFileSystemManager() : null;
        if (!fs || typeof fs.readFile !== 'function') {
            reject(failure('AI_READ_FAILED', '当前环境无法读取本地照片。'));
            return;
        }
        const lower = String(filePath || '').toLowerCase();
        const mime = lower.endsWith('.png') ? 'image/png' : (lower.endsWith('.webp') ? 'image/webp' : 'image/jpeg');
        fs.readFile({
            filePath,
            encoding: 'base64',
            success: res => {
                if (!res?.data) {
                    reject(failure('AI_READ_FAILED', '照片读取为空，请重新选择照片。'));
                    return;
                }
                resolve(`data:${mime};base64,${res.data}`);
            },
            fail: () => reject(failure('AI_READ_FAILED', '读取照片失败，请重新选择照片。')),
        });
    });
}

function downloadGeneratedImage(platform, url) {
    return new Promise((resolve, reject) => {
        if (typeof platform?.downloadFile !== 'function') {
            reject(failure('AI_DOWNLOAD_FAILED', '当前环境无法下载生成的图片。'));
            return;
        }
        platform.downloadFile({
            url,
            timeout: 30000,
            success: res => {
                if (res?.statusCode === 200 && res?.tempFilePath) {
                    resolve(res.tempFilePath);
                    return;
                }
                reject(failure('AI_DOWNLOAD_FAILED', '生成图片下载失败，请重试。'));
            },
            fail: () => reject(failure('AI_DOWNLOAD_FAILED', '生成图片下载超时，请重试。')),
        });
    });
}

async function generateDoodleCheckin(platform, options) {
    const appId = platform?.getAccountInfoSync?.()?.miniProgram?.appId;
    if (appId !== RESOURCE_APP && appId !== TEST_APP) {
        throw failure('AI_ACCOUNT', '请从小鸟旅行日记的开发版、体验版或授权测试号打开。');
    }
    if (!platform?.cloud) {
        throw failure('AI_SDK', '当前微信版本缺少云开发 AI 能力，请升级微信（基础库 ≥ 3.17.4）后重试。');
    }
    const { photoPath, photoWidth, photoHeight, bird, apiBase } = options || {};
    if (!photoPath) throw failure('AI_NO_PHOTO', '请先选择一张照片。');

    const [compressedPath, aiCfg] = await Promise.all([
        compressIfAvailable(platform, photoPath, photoWidth),
        resolvePhotoAiConfig(platform, bird, apiBase || config.API_BASE),
    ]);
    const userPhotoDataUrl = await readAsDataUrl(platform, compressedPath);
    const birdRefUrl = aiCfg.birdRefUrl;
    const prompt = buildDoodlePrompt({ customPrompt: aiCfg.customPrompt });
    const size = pickOutputSize(photoWidth, photoHeight);

    let cloud = platform.cloud;
    let res;
    try {
        if (appId === TEST_APP) {
            cloud = new cloud.Cloud({ resourceAppid: RESOURCE_APP, resourceEnv: ENV_ID });
            await cloud.init();
        } else {
            await cloud.init({ env: ENV_ID, traceUser: false });
        }
        const model = cloud.extend?.AI?.createModel({
            modelName: IMAGE_MODEL,
            modelPath: IMAGE_MODEL_PATH,
            extractPath: IMAGE_EXTRACT_PATH,
        });
        if (typeof model?.generateText !== 'function') {
            throw failure('AI_SDK', '当前微信基础库不支持 AI 生图（需 ≥ 3.17.4），请升级微信后重试。');
        }
        res = await withTimeout(model.generateText({
            model: IMAGE_MODEL,
            size,
            footnote: IMAGE_FOOTNOTE,
            resize_max_pixels: 1048576,
            messages: [{
                role: 'user',
                content: [
                    { type: 'image_url', image_url: { url: userPhotoDataUrl } },
                    { type: 'image_url', image_url: { url: birdRefUrl } },
                    { type: 'text', text: prompt },
                ],
            }],
        }), AI_REQUEST_TIMEOUT_MS, failure('AI_TIMEOUT', 'AI 画得太认真超时了，请稍后重试。'));
    } catch (error) {
        if (error?.code && String(error.code).startsWith('AI_')) throw error;
        throw providerFailure(error);
    }

    const image = res?.choices?.[0]?.delta?.image || res?.choices?.[0]?.message?.image || res?.data?.[0];
    const imageUrl = typeof image === 'string' ? image : image?.url;
    if (!imageUrl || !/^https?:\/\//i.test(imageUrl)) {
        throw failure('AI_EMPTY_IMAGE', 'AI 这次没有返回图片，请再试一次。');
    }
    let localPath = '';
    let isRemote = false;
    if (options && options.skipDownload) {
        localPath = imageUrl;
        isRemote = true;
    } else {
        try {
            localPath = await downloadGeneratedImage(platform, imageUrl);
        } catch {
            // 若生成图域名尚未加入 downloadFile 合法域名，先直接展示远程图，避免阻断预览。
            localPath = imageUrl;
            isRemote = true;
        }
    }
    return {
        localPath,
        remoteUrl: imageUrl,
        isRemote,
        width: image?.width || 0,
        height: image?.height || 0,
    };
}

function buildTravelPostcardPrompt({ birdName, lifestyle, diaryText } = {}) {
    const name = String(birdName || '桂花鸟').trim().slice(0, 12) || '桂花鸟';
    const scene = lifestyle?.photoScene || '场景设定：舒适旅途风，毛绒小鸟坐在阳光温暖的桌边看风景，真实手机随拍质感。';
    const note = String(diaryText || '').trim().slice(0, 120);
    return [
        `请参考我上传的图片（图一是毛绒小鸟角色「${name}」的三视图参考图），生成一张它旅行途中寄回给主人的真实生活日记风明信片照片。`,
        '角色要求：严格还原图一中毛绒小鸟的外形、颜色、五官、头身比例、标志性头顶造型与柔软细腻的立体毛绒质感，保持高辨识度，光线和接触阴影自然真实。',
        scene,
        note ? `今日日记参考内容：${note}（可将其中情绪自然融入画面氛围与简短白色手写文字中）。` : '',
        '要求：中文手写文字笔画清晰、工整可读、无错别字，分布在画面空白处不遮挡小鸟脸部；画面中不要出现手机状态栏、应用界面或多余水印。',
    ].filter(Boolean).join('\n\n');
}

async function generateTravelPostcard(platform, options) {
    const appId = platform?.getAccountInfoSync?.()?.miniProgram?.appId;
    if (appId !== RESOURCE_APP && appId !== TEST_APP) {
        throw failure('AI_ACCOUNT', '请从小鸟旅行日记的开发版、体验版或授权测试号打开。');
    }
    if (!platform?.cloud) {
        throw failure('AI_SDK', '当前微信版本缺少云开发 AI 能力，请升级微信（基础库 ≥ 3.17.4）后重试。');
    }
    const { bird, lifestyle, diaryText, apiBase } = options || {};
    const aiCfg = await resolvePhotoAiConfig(platform, bird, apiBase || config.API_BASE);
    const prompt = buildTravelPostcardPrompt({
        birdName: bird?.name || '桂花鸟',
        lifestyle,
        diaryText,
    });

    let cloud = platform.cloud;
    let res;
    try {
        if (appId === TEST_APP) {
            cloud = new cloud.Cloud({ resourceAppid: RESOURCE_APP, resourceEnv: ENV_ID });
            await cloud.init();
        } else {
            await cloud.init({ env: ENV_ID, traceUser: false });
        }
        const model = cloud.extend?.AI?.createModel({
            modelName: IMAGE_MODEL,
            modelPath: IMAGE_MODEL_PATH,
            extractPath: IMAGE_EXTRACT_PATH,
        });
        if (typeof model?.generateText !== 'function') {
            throw failure('AI_SDK', '当前微信基础库不支持 AI 生图（需 ≥ 3.17.4），请升级微信后重试。');
        }
        res = await withTimeout(model.generateText({
            model: IMAGE_MODEL,
            size: '960x1280',
            footnote: IMAGE_FOOTNOTE,
            resize_max_pixels: 1048576,
            messages: [{
                role: 'user',
                content: [
                    { type: 'image_url', image_url: { url: aiCfg.birdRefUrl } },
                    { type: 'text', text: prompt },
                ],
            }],
        }), AI_REQUEST_TIMEOUT_MS, failure('AI_TIMEOUT', 'AI 旅行照生成超时了，请稍后重试。'));
    } catch (error) {
        if (error?.code && String(error.code).startsWith('AI_')) throw error;
        throw providerFailure(error);
    }

    const image = res?.choices?.[0]?.delta?.image || res?.choices?.[0]?.message?.image || res?.data?.[0];
    const imageUrl = typeof image === 'string' ? image : image?.url;
    if (!imageUrl || !/^https?:\/\//i.test(imageUrl)) {
        throw failure('AI_EMPTY_IMAGE', 'AI 这次没有生成旅行照，请再试一次。');
    }
    let localPath = '';
    let isRemote = false;
    try {
        localPath = await downloadGeneratedImage(platform, imageUrl);
    } catch {
        localPath = imageUrl;
        isRemote = true;
    }
    return { localPath, remoteUrl: imageUrl, isRemote };
}

module.exports = {
    IMAGE_MODEL,
    IMAGE_MODEL_PATH,
    IMAGE_EXTRACT_PATH,
    IMAGE_FOOTNOTE,
    BIRD_REF_URLS,
    DOODLE_PROMPT,
    pickOutputSize,
    buildDoodlePrompt,
    buildTravelPostcardPrompt,
    getBirdReferenceUrl,
    resolvePhotoAiConfig,
    resolveBirdTurnaroundUrl,
    generateDoodleCheckin,
    generateTravelPostcard,
    failure,
};
