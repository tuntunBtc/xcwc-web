'use strict';

const store = require('../../utils/store');
const { extractDiaryPlans } = require('../../utils/diary-plan-ai');

// Process acknowledged diary revisions in order so a later edit or cancellation sees earlier plans.
async function sync(page, afterSave = false) {
    const day = page.dayLoad;
    const account = page.diary?.accountId;
    if (!day || !account || !page.diaryVisible || !page.isCharacterDiary(day.petId)) return;
    const book = day.petId;
    const binding = day.bindingPetId;
    const generation = store.getExperienceGeneration();
    const key = JSON.stringify([account, generation, book, binding]);
    if (page.planJob?.key === key) {
        if (afterSave) page.planJob.checkAgain = true;
        return;
    }
    const job = { key, checkAgain: false };
    page.planJob = job;
    const active = () => page.planJob === job && page.diaryVisible && page.diary?.accountId === account &&
        store.getExperienceGeneration() === generation && page.dayLoad?.petId === book && page.dayLoad.bindingPetId === binding;
    let processing = false;
    let notice = '', noticeDate;
    const seen = new Set();
    try {
        do {
            job.checkAgain = false;
            const batch = await store.characterDiaryPendingPlans(book, binding);
            if (!active()) return;
            if (batch.error || !Array.isArray(batch.data)) throw new Error();
            for (const task of batch.data) {
                const version = task.sourceDate + ':' + task.ownerRevision;
                if (seen.has(version)) throw new Error();
                seen.add(version);
                processing = true;
                page.setData({ planNotice: '小鸟正在读日记里的约定…', planRetry: false });
                const plans = await store.characterDiaryPlans(book, binding);
                if (!active()) return;
                if (plans.error || !Array.isArray(plans.data)) throw new Error();
                const result = await extractDiaryPlans(page.paperWx, { date: task.sourceDate, text: task.ownerText, plans: plans.data });
                if (!active()) return;
                if (!result.ok) throw new Error();
                const saved = await store.characterDiaryApplyPlans(book, task.sourceDate,
                    { ownerRevision: task.ownerRevision, changes: result.changes }, binding);
                if (!active()) return;
                if (saved.error === 'OWNER_REVISION_CONFLICT') { job.checkAgain = true; continue; }
                if (saved.error || saved.data?.applied !== true) throw new Error();
                if (task.sourceDate !== page.dayLoad.date) continue;
                noticeDate = task.sourceDate;
                if (result.changes.length) notice = '小鸟记下了约定的变化。';
                const change = result.changes.length === 1 && result.changes[0];
                if (change?.action === 'add') notice = '小鸟记住啦：' + change.eventDate + '，' + change.description;
                if (change?.action === 'cancel') notice = '小鸟记住啦，这个约定已取消。';
            }
            if (batch.data.length >= 3) job.checkAgain = true;
        } while (job.checkAgain && active());
        if (active()) page.setData({ planNotice: noticeDate === page.dayLoad.date ? notice : '', planRetry: false });
    } catch {
        if (active() && (afterSave || processing || day.entry?.plansPending)) {
            page.setData({ planNotice: '日记已保存，小鸟还没读完约定。', planRetry: true });
        }
    } finally {
        if (page.planJob === job) page.planJob = null;
    }
}

module.exports = { sync };
