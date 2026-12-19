'use strict';

const ai = require('../../utils/diary-ai');
const photoAi = require('../../utils/photo-ai-model');
const diaryPhotoStore = require('../../utils/diary-photo-store');
const store = require('../../utils/store');
let analytics = null;
try { analytics = require('../../utils/analytics'); } catch (_) {}

const generation = {
    bird_line: 'birdDiary',
    reply: 'ownerReply',
    owner_message: 'ownerDiaryComment',
};

function active(page, day, account, attempt) {
    return page.entryAttempt === attempt && page.diaryVisible && page.diary?.accountId === account && page.dayLoad?.key === day.key && page.isCharacterDiary(day.petId);
}

async function write(page, kind, letterId) {
    const day = page.dayLoad;
    const account = page.diary?.accountId;
    if (!page.diaryVisible || !day?.entry || day.loading || day.error || !account || !page.isCharacterDiary(day.petId) || page.entryAttempt || page.noteAttempt || page.readAttempt) return;
    const record = day.entry;
    let source = '';
    const fields = { kind };
    if (kind === 'owner_text') fields.analyzePlans = true;
    if (kind === 'reply') {
        const letter = record.letters.find(item => item.id === letterId);
        if (!letter || letter.reply) return;
        fields.letterId = letter.id;
        source = letter.text;
    } else if (kind === 'owner_text' || kind === 'owner_message') {
        source = kind === 'owner_text' ? page.data.paperDraft.trim() : record.ownerText;
        if (!source) return;
        fields.ownerRevision = kind === 'owner_text' ? page.editRevision : record.ownerRevision;
    } else if (kind === 'bird_line') {
        const lines = record.activities.map(item => item.text).filter(Boolean);
        const dayPhotos = typeof page.readTravelPhotosCache === 'function'
            ? page.readTravelPhotosCache(account, day.petId, day.date)
            : [];
        const checkins = dayPhotos.filter(p => p && (p.source === 'ai_doodle' || p.source === 'checkin_photo'));
        if (checkins.length) {
            const labels = Array.from(new Set(checkins.map(p => p.caption).filter(Boolean)));
            lines.push(labels.length
                ? `今天和主人一起拍了打卡合照（${labels.join('、')}）`
                : '今天和主人一起拍了打卡合照');
        }
        source = lines.join('\n');
    } else return;
    const key = JSON.stringify([account, day.key, fields, source]);
    const attempt = {};
    page.entryAttempt = attempt;
    page.setData({ entryBusy: kind, entryFeedback: '' });
    try {
        let body = page.unsentEntries.get(key);
        if (!body) {
            const id = await store.diaryRequestId();
            if (!active(page, day, account, attempt)) return;
            if (!id.data?.requestId) throw new Error('暂时无法创建这次记录，请重试。');
            let text = source;
            if (generation[kind]) {
                const payload = { kind: generation[kind], birdName: page.data.birdName, text: source };
                if (kind === 'bird_line' && typeof page.currentTravelLifestyle === 'function') {
                    payload.lifestyle = page.currentTravelLifestyle();
                }
                text = await ai.generateDiaryText(page.paperWx, payload);
            }
            if (!active(page, day, account, attempt)) return;
            body = { ...fields, requestId: id.data.requestId, text };
            page.unsentEntries.set(key, body);
        }
        const result = await store.characterDiaryWrite(day.petId, day.date, body, day.bindingPetId);
        if (!active(page, day, account, attempt)) return;
        if (result.error) {
            if (result.error === 'OWNER_REVISION_CONFLICT' || result.error === 'VERSION_CONFLICT') {
                page.unsentEntries.delete(key);
                await page.loadDay(day.petId, day.date, true);
                if (kind === 'owner_text' && active(page, day, account, attempt)) {
                    const latest = page.dayLoad.entry;
                    if (latest && !page.dayLoad.error) {
                        const replace = await new Promise(resolve => page.paperWx.showModal({
                            title: '另一端已更新这篇日记', content: latest.ownerText,
                            confirmText: '用我的稿', cancelText: '保留云稿',
                            success: result => resolve(result.confirm === true), fail: () => resolve(false),
                        }));
                        if (!active(page, day, account, attempt)) return;
                        if (!replace) { page.setData({ paperEditing: false, paperDraft: '', paperVisibleHeight: 0 }); return; }
                        page.editRevision = latest.ownerRevision;
                        throw new Error('已保留你的草稿，再点「好了」保存。');
                    }
                }
                throw new Error('这篇日记已更新，请重新生成。');
            }
            if (result.error === 'LETTER_ALREADY_REPLIED') {
                page.unsentEntries.delete(key);
                await page.loadDay(day.petId, day.date, true);
                throw new Error('这条留言已有回信，请拆信查看。');
            }
            throw new Error('暂时无法保存，点原按钮可重试。');
        }
        if (!page.acceptMutation(day, result.data)) throw new Error('保存结果暂未确认，请重试。');
        page.unsentEntries.delete(key);
        if (kind === 'owner_text') {
            analytics?.track?.('diary_write', { characterId: day.petId });
            page.setData({ paperEditing: false, paperDraft: '', paperVisibleHeight: 0 });
            page.syncDiaryPlans(true);
        }
    } catch (error) {
        if (active(page, day, account, attempt)) page.setData({ entryFeedback: error.message || '这次没有写好，请重试。' });
    } finally {
        if (page.entryAttempt === attempt) {
            page.entryAttempt = null;
            page.setData({ entryBusy: '' });
            if (page.diaryVisible) page.renderCalendar();
        }
    }
}

async function generateTravelPhoto(page) {
    const day = page.dayLoad;
    const account = page.diary?.accountId;
    if (!page.diaryVisible || !day?.entry || day.loading || day.error || !account || !page.isCharacterDiary(day.petId) || page.travelPhotoBusy) return;
    const lifestyle = typeof page.currentTravelLifestyle === 'function' ? page.currentTravelLifestyle() : null;
    const bird = {
        characterId: day.petId,
        name: page.data.birdName || '桂花鸟',
        osmanthus: String(page.data.birdName || '').includes('桂花') || day.petId === '8e70ab18e3505cf7b7f5eab41c17c8f8',
    };
    const diaryText = day.entry.text || '';
    page.travelPhotoBusy = true;
    page.setData({ travelPhotoBusy: true, entryFeedback: '' });
    try {
        const result = await photoAi.generateTravelPostcard(page.paperWx, {
            bird,
            lifestyle,
            diaryText,
        });
        if (!page.diaryVisible || page.diary?.accountId !== account || page.dayLoad?.key !== day.key) return;
        const rawUrl = result.localPath || result.remoteUrl;
        const url = typeof diaryPhotoStore?.persistDiaryPhotoFile === 'function'
            ? await diaryPhotoStore.persistDiaryPhotoFile(page.paperWx, rawUrl)
            : rawUrl;
        if (!page.diaryVisible || page.diary?.accountId !== account || page.dayLoad?.key !== day.key) return;
        if (typeof page.saveTravelPhotoCache === 'function') {
            page.saveTravelPhotoCache(account, day.petId, day.date, {
                url,
                source: 'travel_postcard',
                caption: lifestyle?.badge || '',
                tier: lifestyle?.tier || 'cozy',
                badge: lifestyle?.badge || '',
            });
        }
        page.setData({
            travelPhotoUrl: url,
            'record.photoUrl': url,
        });
        if (typeof page.renderCalendar === 'function') page.renderCalendar();
    } catch (error) {
        if (page.diaryVisible && page.diary?.accountId === account && page.dayLoad?.key === day.key) {
            page.setData({ entryFeedback: error?.message || '旅行照生成失败，请稍后重试。' });
        }
    } finally {
        page.travelPhotoBusy = false;
        if (page.diaryVisible) page.setData({ travelPhotoBusy: false });
    }
}

module.exports = { write, generateTravelPhoto };
