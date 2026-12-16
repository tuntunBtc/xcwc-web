'use strict';

// 根据小鸟当前物资（食物/水分库存、饱食/水分/心情）、陪伴火花等级与步数，
// 计算小鸟当天的旅行生活档位，同时驱动「写日记」文风与「旅行明信片生图」画面。

const TIERS = Object.freeze({
    poor: {
        tier: 'poor',
        badge: '⛺ 风餐露宿',
        summary: '物资偏少，小鸟正在省吃俭用风餐露宿',
        diaryTone: '最近主人物资和陪伴偏少，你正在省吃俭用风餐露宿：比如躲在青石板屋檐下避风、啃一小块干粮、闻路边花香充饥。用搞笑、微微委屈又倔强撒娇的口吻写一句，顺便提醒主人记得投喂和走步数（保持可爱治愈，不要悲伤阴郁）。',
        photoScene: [
            '场景设定：穷游风餐露宿风（搞笑又让人心疼的可爱反差感）。',
            '画面内容：毛绒小鸟背着一个迷你旧布包，蹲在江南青石板屋檐下或公园木长椅角落，面前放着一小块干粮和迷你水壶，微微仰头露出一副有点委屈又倔强可爱的小表情，仿佛在等主人寄补给。',
            '色调与光线：偏微阴或傍晚清凉自然光，真实手机随拍生活感。',
            '白色手写涂鸦：顶部一句搞笑撒娇的中文手写短标题（如「风餐露宿的一天」），旁边加 1–2 处小箭头和可爱短句（如「就剩一口干粮啦」「主人快投喂~」）。',
        ].join('\n'),
    },
    cozy: {
        tier: 'cozy',
        badge: '☕ 舒适旅途',
        summary: '物资够用，小鸟正享受惬意小确幸',
        diaryTone: '物资和陪伴都还不错，你正在享受轻松惬意的城市小确幸旅途：逛逛街角茶馆、晒晒太阳吃小点心、记录路边温暖的小风景，口吻轻快温暖。',
        photoScene: [
            '场景设定：舒适小确幸旅途风。',
            '画面内容：毛绒小鸟舒服地坐在阳光洒满的木质窗台或街角茶馆小桌旁，面前摆着一杯热茶和精致小点心，表情开心放松，带着好奇张望窗外。',
            '色调与光线：温暖柔和的午后自然阳光，真实手机随拍质感。',
            '白色手写涂鸦：顶部一句轻松温暖的中文手写短标题（如「今天过得很惬意」），旁边加 1–2 处小箭头和俏皮短句（如「晒太阳真舒服」「茶香香的~」）。',
        ].join('\n'),
    },
    luxury: {
        tier: 'luxury',
        badge: '✨ 豪华度假',
        summary: '物资充裕且主人步数/粘性拉满，小鸟正滋润度假',
        diaryTone: '物资充裕、主人最近走步多且陪伴粘性很高，你正在享受超滋润的豪华度假：坐湖景露台喝精致下午茶、吃甜品、逛风景名胜，用得意洋洋、满怀开心并猛夸主人的口吻写一句。',
        photoScene: [
            '场景设定：豪华度假享福风。',
            '画面内容：毛绒小鸟戴着可爱的迷你小墨镜或小丝巾，神气地坐在开阔的湖景露台或精致度假咖啡桌旁，面前摆着精致水果塔、甜品拼盘和特调饮品，表情得意洋洋超级开心，像在向主人炫耀今天过得超滋润。',
            '色调与光线：明媚通透的晴日阳光，画面高级温暖，真实手机随拍生活感。',
            '白色手写涂鸦：顶部一句得意俏皮的中文手写短标题（如「今天是富贵小鸟！」），旁边加 1–2 处小箭头和小爱心涂鸦（如「全靠主人宠」「下午茶好赞」）。',
        ].join('\n'),
    },
});

function num(value, fallback = 0) {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
}

function evaluateTravelLifestyle(input = {}) {
    const food = Math.max(0, num(input.food, 0));
    const water = Math.max(0, num(input.water, 0));
    const satiety = Math.min(100, Math.max(0, num(input.satiety, 50)));
    const hydration = Math.min(100, Math.max(0, num(input.hydration, 50)));
    const mood = Math.min(100, Math.max(0, num(input.mood, 60)));
    const sparkLevel = Math.max(0, num(input.sparkLevel, 0));
    const sparkActive = input.sparkActive === true;
    const steps = Math.max(0, num(input.steps, 0));

    const avgBody = (satiety + hydration) / 2;
    const stock = Math.min(food, 5) + Math.min(water, 5); // 0..10

    let score = 0;
    // 物资与饱食水分（0..40）
    score += Math.round((stock / 10) * 20);
    score += Math.round((avgBody / 100) * 20);
    // 步数贡献（0..30）
    if (steps >= 8000) score += 30;
    else if (steps >= 4000) score += 18;
    else if (steps >= 1000) score += 8;
    // 陪伴火花粘性（0..25）
    if (sparkActive && sparkLevel >= 5) score += 25;
    else if (sparkActive && sparkLevel >= 2) score += 18;
    else if (sparkActive) score += 12;
    else if (sparkLevel >= 1) score += 4;
    // 心情加成（0..5）
    if (mood >= 80) score += 5;

    let tierKey = 'cozy';
    if ((food === 0 && water === 0) || avgBody < 30 || score < 35) {
        tierKey = 'poor';
    } else if (score >= 68 && avgBody >= 55 && stock >= 3) {
        tierKey = 'luxury';
    }

    return {
        ...TIERS[tierKey],
        score,
        metrics: { food, water, satiety, hydration, mood, sparkLevel, sparkActive, steps },
    };
}

module.exports = {
    TIERS,
    evaluateTravelLifestyle,
};
