'use strict';

const RESOURCE_APP = 'wx7e9b75e352f0ef30';
const TEST_APP = 'wx4f4b2df4a761b88d';
const ENV_ID = 'xinchengip-bird-d6f99zpce3f1e51d';
// Migrated from legacy hunyuan-v3/hy3 (sunset 2026-12-30) to cloudbase/hy4-flash.
const MODEL_GROUP = 'cloudbase';
const MODEL = 'hy4-flash';
function failure(code, message) {
    return Object.assign(new Error(message), { code });
}

function providerFailure(error) {
    const detail = [error?.errCode, error?.code, error?.errMsg, error?.message].join(' ');
    if (/-601012|未获得该环境授权/.test(detail))
        return failure('AI_SHARING_DENIED', '该测试号还没有腾讯 AI 环境的共享授权。可在正式小程序的开发版或体验版重试。');
    if (/quota|insufficient.?balance|resource.?exhausted|out.?of.?credit|余额|配额|额度|欠费/i.test(detail))
        return failure('AI_QUOTA', '腾讯 AI 提示额度不足，请运营人员核对额度后重试。');
    if (/rate.?limit|too many requests|429|频率|限流/i.test(detail))
        return failure('AI_BUSY', '腾讯 AI 正忙，请稍后重新点击。');
    if (/permission|not.?authorized|auth.?denied|无权限|没有权限|未授权/i.test(detail))
        return failure('AI_ACCESS_DENIED', '当前账号没有腾讯 AI 模型调用权限，请运营人员核对后重试。');
    return failure('AI_UNAVAILABLE', '本次未能收到腾讯 AI 的回复，请稍后重新点击。');
}

async function requestDiaryCompletion(platform, messages) {
    const appId = platform?.getAccountInfoSync?.()?.miniProgram?.appId;
    if (appId !== RESOURCE_APP && appId !== TEST_APP)
        throw failure('AI_ACCOUNT', '请从小鸟旅行日记的开发版、体验版或授权测试号打开。');
    if (!platform.cloud)
        throw failure('AI_SDK', '当前微信版本缺少云开发 AI 能力，请升级微信后重试。');
    let cloud = platform.cloud;
    try {
        if (appId === TEST_APP) {
            cloud = new cloud.Cloud({ resourceAppid: RESOURCE_APP, resourceEnv: ENV_ID });
            await cloud.init();
        } else {
            await cloud.init({ env: ENV_ID, traceUser: false });
        }
        const model = cloud.extend?.AI?.createModel(MODEL_GROUP);
        if (typeof model?.generateText !== 'function')
            throw failure('AI_SDK', '当前微信版本缺少生文能力，请升级微信后重试。');
        return await model.generateText({ model: MODEL, messages });
    } catch (error) {
        if (error?.code === 'AI_SDK') throw error;
        throw providerFailure(error);
    }
}

module.exports = { requestDiaryCompletion, failure };
