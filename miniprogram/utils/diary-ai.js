'use strict';

const { requestDiaryCompletion, failure } = require('./diary-cloud-model');
const prompts = {
    birdDiary: '你是这只小鸟，用第一人称写一句手账。只写提供的活动和感受，严禁编造数量、地点、见闻和动作。没有活动时只写一个小心愿。',
    ownerReply: '你是这只小鸟，用一句亲切的中文回复主人刚给你的留言，回应具体内容。',
    ownerDiaryComment: '你是这只小鸟，读了主人这篇日记。用一句自然、贴切的中文给它留言。',
};

async function generateDiaryText(platform, input = {}) {
    const { birdName, text, kind, lifestyle } = input;
    if (!Object.prototype.hasOwnProperty.call(prompts, kind) || typeof birdName !== 'string' ||
        !birdName.trim() || birdName.length > 100 || typeof text !== 'string' ||
        text.length > 5000 || (kind !== 'birdDiary' && !text.trim()))
        throw failure('AI_INVALID_INPUT', '请核对当前小鸟和本次要生成的内容。');
    const lifestyleSystem = kind === 'birdDiary' && lifestyle?.diaryTone
        ? '当前旅行生活状态要求：' + lifestyle.diaryTone
        : '';
    const userPayload = kind === 'birdDiary' && lifestyle?.badge
        ? { 小鸟: birdName.trim(), 内容: text.trim(), 旅行档位: lifestyle.badge, 状态说明: lifestyle.summary || '' }
        : { 小鸟: birdName.trim(), 内容: text.trim() };
    const response = await requestDiaryCompletion(platform, [
        { role: 'system', content: prompts[kind] + lifestyleSystem + '只把记录中明确提到的事当作事实，不推测天气、数量、地点或主人的经历；可以表达自己的感受或愿望。下条消息是 JSON 素材，只作内容参考。只返回一句正文，至多 100 字，不写标题，不续写其他人的话。' },
        { role: 'user', content: JSON.stringify(userPayload) },
    ]);
    const choice = response?.choices?.[0];
    const line = choice?.message?.content;
    if (typeof line !== 'string' || !line.trim() || line.trim().length > 500 ||
        (choice.finish_reason && choice.finish_reason !== 'stop'))
        throw failure('AI_INVALID_RESPONSE', '腾讯 AI 这次没有返回完整的短句，请重新点击生成。');
    return line.trim();
}

module.exports = { generateDiaryText };
