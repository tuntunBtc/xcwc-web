'use strict';

const store = require('../../utils/store');
const travelLifestyle = require('../../utils/travel-lifestyle');
const diaryPhotoStore = require('../../utils/diary-photo-store');
const diaryRich = require('../../utils/diary-rich');
let analytics = null;
try { analytics = require('../../utils/analytics'); } catch (_) {}
let diaryAi = null;
try { diaryAi = require('../../utils/diary-ai'); } catch (_) {}
let travelApi = null;
try { travelApi = require('../../utils/travel-api'); } catch (_) {}
const diaryAccount = require('./diary-data');
const notebook = require('./notebook');
const characterNotebook = require('./character-notebook');
const planSync = require('./plan-sync');

const WERUN_STEPS_STORAGE_KEY = 'xcwh_last_werun_steps';
const TRAVEL_CACHE_KEY = 'xcwh_active_travel_trip_v1';

// 按日试写需测试后端开放对应能力，当前版本仅开放已生成的图文样稿。
const AI_PREVIEW_ENABLED = false;
const DAY_MS = 86400000;
const SHANGHAI_OFFSET_MS = 8 * 3600000;
const WEEK = ['一', '二', '三', '四', '五', '六', '日'];
const KIND = { home: ['窝', '小窝日常'], travel: ['旅', '旅行'], study: ['学', '学习'], memory: ['纪', '纪念'] };
const MOOD = { calm: '平静', curious: '好奇', happy: '开心', proud: '得意', content: '满足' };
const MOOD_SRC = {
    calm: '/pages/diary/assets/calendar-mood-calm.png',
    curious: '/pages/diary/assets/calendar-mood-curious.png',
    happy: '/pages/diary/assets/calendar-mood-happy.png',
    proud: '/pages/diary/assets/calendar-mood-proud.png',
    content: '/pages/diary/assets/calendar-mood-content.png',
    empty: '/pages/diary/assets/calendar-mood-empty.png',
};

function asDate(key) { return new Date(key + 'T00:00:00Z'); }
function keyFor(date) { return date.toISOString().slice(0, 10); }
function shiftDay(date, offset) { return new Date(date.getTime() + offset * DAY_MS); }
function alignWeek(date) { return shiftDay(date, -((date.getUTCDay() + 6) % 7)); }
function monthDate(date, offset, day = 1) {
    const result = new Date(date.getTime());
    result.setUTCMonth(date.getUTCMonth() + offset, day);
    return result;
}
function shortDate(date) { return (date.getUTCMonth() + 1) + ' 月 ' + date.getUTCDate() + ' 日'; }

function routeBirdName(value) {
    if (typeof value !== 'string') return '小鸟';
    let name = value;
    if (/%[a-fA-F0-9]{2}/.test(value)) {
        try { name = decodeURIComponent(value); } catch { /* Keep literal percent signs in a name. */ }
    }
    return name.trim().slice(0, 40) || '小鸟';
}

function validDate(key) {
    if (typeof key !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(key)) return false;
    const date = asDate(key);
    return Number.isFinite(date.getTime()) && keyFor(date) === key;
}

function capsuleLayout() {
    const info = typeof wx.getWindowInfo === 'function' ? wx.getWindowInfo() : wx.getSystemInfoSync();
    const rectangle = typeof wx.getMenuButtonBoundingClientRect === 'function' ? wx.getMenuButtonBoundingClientRect() : null;
    const actual = Boolean(rectangle && rectangle.height > 0 && rectangle.left > 100 && rectangle.top >= 0);
    const top = actual ? rectangle.top : (info.statusBarHeight || 24) + 4;
    const height = actual ? rectangle.height : 32;
    const left = actual ? rectangle.left : info.windowWidth - 98;
    return {
        navTop: top,
        navHeight: height,
        navRight: Math.max(info.windowWidth - left + 10, 100),
        capsuleTop: top,
        capsuleBottom: top + height,
        capsuleLeft: left,
        paperWidth: info.windowWidth || 375,
        paperHeight: Math.min(460, Math.max(240, Math.round((info.windowHeight || 750) * 0.44 + 24))),
        paperViewport: info.windowHeight || 750,
    };
}

function diaryError(code) {
    if (code === 'LOGIN_REQUIRED') return '登录已失效，请返回小窝重新登录。';
    if (code === 'OFFLINE' || code === 'NETWORK_ERROR') return '网络不稳定，请重试。';
    if (code === 'RATE_LIMITED') return '操作有点频繁，请稍后重试。';
    if (code === 'PET_NOT_FOUND') return '没有找到这只小鸟的日记。';
    if (code === 'INVALID_INPUT' || code === 'INVALID_TEXT') return '请填写 1–500 字的留言。';
    return '暂时连不上小鸟手账，请重试。';
}

// 同一天补进活动后可以重试；书信与其已读状态不影响本次试写。
function aiEntryVersion(entry) {
    return JSON.stringify([entry.title, entry.text, entry.activities || []]);
}

function aiFeedback(code) {
    const sample = '可以先看上方的图文样稿。';
    if (code === 'LOGIN_REQUIRED') return '请回小窝重新登录后再试。' + sample;
    if (code === 'OFFLINE' || code === 'NETWORK_ERROR') return '网络暂时连不上，稍后可重试。' + sample;
    if (code === 'RATE_LIMITED') return '试写请求较多，稍后可重试。' + sample;
    return '这次暂时无法生成 AI 日记。' + sample;
}

function diaryKinds(entry) {
    const activities = Array.isArray(entry?.activities) ? entry.activities : [];
    const kinds = new Set(activities.map(activity => activity.kind).filter(kind => kind === 'travel' || kind === 'study'));
    if (!kinds.size && KIND[entry?.kind]) kinds.add(entry.kind);
    return Array.from(kinds);
}

let diaryHandFontLoaded = false;
function loadDiaryHandFont() {
    if (diaryHandFontLoaded || typeof wx === 'undefined' || typeof wx.loadFontFace !== 'function') return;
    diaryHandFontLoaded = true;
    try {
        wx.loadFontFace({
            family: 'DiaryHand',
            source: 'url("https://assets.xinchengip.com/assets/fonts/yozai-regular.c729b38146af.woff2")',
            global: false,
            fail: () => { diaryHandFontLoaded = false; },
        });
    } catch (e) {
        diaryHandFontLoaded = false;
    }
}

Page({
    ...notebook.methods,
    data: {
        ...notebook.data,
        showAiSample: false, aiPreviewEnabled: AI_PREVIEW_ENABLED, showManualAiTools: false,
        aiWriting: false, aiText: '', aiFeedback: '',
        weekLabels: WEEK, birdOptions: [],
        selected: '', view: 'week', mood: 'empty',
        navTop: 28, navHeight: 32, navRight: 108,
        dates: [], periodLabel: '', dateLabel: '', weekday: '',
        birdIndex: 0, birdName: '', avatar: '', avatarPlaceholder: MOOD_SRC.empty,
        isToday: false, signedIn: false, activities: [], letters: [],
        dayLoading: false, calendarError: '', dayError: '', expandedLetterId: '', readingLetterId: '',
        noteText: '', noteReady: false, noteFeedback: '', noteFailed: false, sendingNote: false,
        noNextPeriod: true, noNextDay: true,
        travelLifestyle: null, travelPhotoBusy: false, travelPhotoUrl: '', hasTravelPostcard: false, diaryBlocks: [],
        showHelpSupplyBtn: false, helpSupplySent: false, helpDiaryText: '', cannedThankYouText: '', cannedModalOpen: false, cannedAvailableSteps: 0, cannedBusy: false, cannedFeedback: '', bookMode: false, bookLines: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13],
    },

    onLoad(options = {}) {
        analytics?.track?.('diary_open', { characterId: /^[a-f0-9]{32}$/.test(options.characterId || '') ? options.characterId : '' });
        this.paperWx = wx;
        this.character = /^[a-f0-9]{32}$/.test(options.characterId || '') ? {
            id: options.characterId, label: routeBirdName(options.birdName), bindingPetId: options.petId,
        } : null;
        this.unsentEntries = new Map();
        this.openUnreadFace = options.unread === '1';
        this.ignorePaperTapUntil = 0;
        this.setData({ calendarOpen: options.view === 'calendar' });
        this.selectedDay = options.date;
        this.calendarView = 'week';
        this.currentBirdId = '';
        this.noteDrafts = new Map();
        this.aiDrafts = new Map();
        this.expandedLetterId = '';
        this.onResize();
        loadDiaryHandFont();
    },

    isCharacterDiary(id) { return !!this.character && this.character.id === id; },
    syncDiaryPlans(afterSave) { return planSync.sync(this, afterSave === true); },
    currentCharacterPetId() {
        return this.isCharacterDiary(this.currentBirdId) ? this.character.bindingPetId : undefined;
    },
    generateBirdLine() { return characterNotebook.write(this, 'bird_line'); },
    generateOwnerMessage() { return characterNotebook.write(this, 'owner_message'); },
    generateTravelPhoto() { return characterNotebook.generateTravelPhoto(this); },
    onRichImageLoad() {
        this.measuredPaper = '';
        this.measurePaper();
    },
    previewTravelPhoto(event) {
        const tapped = event?.currentTarget?.dataset?.url;
        const urls = (this.data.diaryBlocks || [])
            .filter(block => block.type === 'image' && block.url)
            .map(block => block.url);
        const fallback = this.data.record?.photoUrl || this.data.record?.imageUrl || this.data.travelPhotoUrl;
        const current = tapped || urls[0] || fallback;
        if (!current || typeof wx?.previewImage !== 'function') return;
        const list = urls.includes(current) ? urls : [current, ...urls];
        wx.previewImage({ current, urls: list });
    },
    currentTravelLifestyle() {
        if (typeof travelLifestyle?.evaluateTravelLifestyle !== 'function') return null;
        const snap = store.snapshot?.()?.data?.snapshot || {};
        const bindingPetId = this.currentCharacterPetId();
        const pet = (Array.isArray(snap.pets) && bindingPetId)
            ? snap.pets.find(p => p.petId === bindingPetId)
            : null;
        let steps = 0;
        try {
            const cachedSteps = this.paperWx?.getStorageSync?.(WERUN_STEPS_STORAGE_KEY);
            const currentUserId = this.diary?.accountId || '';
            if (cachedSteps && typeof cachedSteps.steps === 'number' && cachedSteps.date === this.today &&
                (!cachedSteps.userId || cachedSteps.userId === currentUserId)) {
                steps = cachedSteps.steps;
            }
        } catch (_) {}
        const spark = pet ? pet.spark : snap.spark;
        return travelLifestyle.evaluateTravelLifestyle({
            food: pet ? pet.inventory?.food : snap.food,
            water: pet ? pet.inventory?.water : snap.water,
            satiety: pet ? pet.care?.satiety : snap.satiety,
            hydration: pet ? pet.care?.hydration : snap.hydration,
            mood: pet ? pet.care?.mood : snap.mood,
            sparkLevel: spark?.level || 0,
            sparkActive: spark?.status === 'ACTIVE',
            steps,
        });
    },
    readTravelPhotosCache(account, petId, date) {
        if (typeof diaryPhotoStore?.readDiaryPhotos === 'function') {
            return diaryPhotoStore.readDiaryPhotos(this.paperWx, { account, petId, date });
        }
        const single = this.readTravelPhotoCache(account, petId, date);
        return single ? [single] : [];
    },
    readTravelPhotoCache(account, petId, date) {
        if (typeof diaryPhotoStore?.readDiaryPhoto !== 'function') return null;
        return diaryPhotoStore.readDiaryPhoto(this.paperWx, { account, petId, date });
    },
    saveTravelPhotoCache(account, petId, date, payload) {
        if (typeof diaryPhotoStore?.saveDiaryPhoto !== 'function' || !payload?.url) return;
        const ids = [petId];
        const bindingPetId = this.currentCharacterPetId?.();
        if (bindingPetId && bindingPetId !== petId) ids.push(bindingPetId);
        diaryPhotoStore.saveDiaryPhoto(this.paperWx, {
            account,
            birdIds: ids,
            date,
            url: payload.url,
            source: payload.source || 'travel_postcard',
            tier: payload.tier || '',
            badge: payload.badge || '',
        });
    },
    chooseLetterReply() {
        const pending = (this.dayLoad?.entry?.letters || []).filter(letter => !letter.reply);
        if (!pending.length) { this.openPaperNote(); return; }
        if (pending.length === 1) return characterNotebook.write(this, 'reply', pending[0].id);
        this.openPaperNote();
    },
    generateLetterReply(event) { return characterNotebook.write(this, 'reply', event.currentTarget.dataset.letterId); },
    saveCharacterPaper() { return characterNotebook.write(this, 'owner_text'); },

    toggleAiSample() {
        this.setData({ showAiSample: !this.data.showAiSample });
    },

    async onAiWrite() {
        if (!AI_PREVIEW_ENABLED) return;
        const day = this.dayLoad;
        if (!day?.entry || day.loading || day.error || !this.diary?.accountId) return;
        const version = aiEntryVersion(day.entry);
        const drafts = this.aiDrafts;
        const previous = drafts.get(day.key);
        if (previous?.version === version && (previous.loading || previous.text)) return;
        const draft = { version, loading: true, text: '', feedback: '' };
        drafts.set(day.key, draft);
        this.renderCalendar();
        try {
            const response = await store.diaryAiPreview(day.petId, day.date);
            const text = response?.data?.text;
            if (response?.error || typeof text !== 'string' || !text.trim()) {
                draft.feedback = aiFeedback(response?.error);
            } else {
                draft.text = text.trim();
            }
        } catch {
            draft.feedback = aiFeedback('NETWORK_ERROR');
        } finally {
            draft.loading = false;
            if (this.diaryVisible && this.aiDrafts === drafts && this.dayLoad?.key === day.key) this.renderCalendar();
        }
    },

    onShow() {
        this.diaryVisible = true;
        this.syncDiary(true);
        this.refreshTravelTripState();
        this.stopWatching = store.subscribe(() => this.syncDiary());
        this.scheduleDayChange();
    },

    readCachedSteps() {
        try {
            const cachedSteps = this.paperWx?.getStorageSync?.(WERUN_STEPS_STORAGE_KEY);
            const currentUserId = this.diary?.accountId || '';
            if (cachedSteps && typeof cachedSteps.steps === 'number' && cachedSteps.date === this.today &&
                (!cachedSteps.userId || cachedSteps.userId === currentUserId)) {
                return Math.max(0, Math.floor(cachedSteps.steps));
            }
        } catch (_) {}
        return 0;
    },

    readActiveTravelCache() {
        try {
            const cached = this.paperWx?.getStorageSync?.(TRAVEL_CACHE_KEY);
            if (cached && typeof cached === 'object') return cached;
        } catch (_) {}
        return null;
    },

    resolveTravelPetId() {
        const bindingPetId = this.currentCharacterPetId?.();
        if (bindingPetId) return bindingPetId;
        const snap = store.snapshot?.()?.data?.snapshot || {};
        if (Array.isArray(snap.pets) && snap.pets.length) {
            const matched = snap.pets.find(p => p.petId === this.currentBirdId);
            return matched ? matched.petId : (snap.selectedPetId || snap.pets[0].petId || '');
        }
        return '';
    },

    async refreshTravelTripState() {
        if (!this.diary?.accountId || typeof travelApi?.fetchTravelStatus !== 'function') return;
        const petId = this.resolveTravelPetId();
        if (!petId) return;
        try {
            const res = await travelApi.fetchTravelStatus({
                petId,
                todaySteps: this.readCachedSteps(),
                allowAutoDepart: false,
            });
            if (!res) return;
            this.activeTravelState = res;
            try { this.paperWx?.setStorageSync?.(TRAVEL_CACHE_KEY, res); } catch (_) {}
            if (this.diaryVisible) this.renderCalendar();
        } catch (_) {}
    },

    openTravelSouvenirs() {
        wx.navigateTo({ url: '/pages/travel/souvenirs' });
    },

    openBookMode() {
        if (this.data.paperEditing || this.data.folioTurn) return;
        this.setData({ bookMode: true }, () => {
            try {
                const q = wx.createSelectorQuery().in(this);
                q.select('.book-page-stage').boundingClientRect((rect) => {
                    if (rect && rect.width > 0 && rect.height > 0) {
                        this.bookStageWidth = rect.width;
                        this.bookStageHeight = rect.height;
                    }
                }).exec();
            } catch (_) {}
        });
    },

    closeBookMode() {
        if (this.data.paperFold) notebook.stopTurn(this);
        this.setData({ bookMode: false });
    },

    openCannedModal() {
        if (this.data.helpSupplySent) {
            wx.showToast?.({ title: '本趟旅行已寄过爱心罐头，小鸟正元气满满继续旅行～', icon: 'none', duration: 2200 });
            return;
        }
        const travelState = this.activeTravelState || this.readActiveTravelCache();
        const available = typeof travelState?.availableSteps === 'number'
            ? travelState.availableSteps
            : this.readCachedSteps();
        this.setData({
            cannedModalOpen: true,
            cannedAvailableSteps: Math.max(0, Math.floor(available || 0)),
            cannedFeedback: '',
        });
    },

    closeCannedModal() {
        if (this.data.cannedBusy) return;
        this.setData({ cannedModalOpen: false, cannedFeedback: '' });
    },

    goSyncSteps() {
        this.setData({ cannedModalOpen: false, cannedFeedback: '' });
        wx.navigateTo({ url: '/pages/travel/supply' });
    },

    async submitCannedFood() {
        if (this.data.cannedBusy) return;
        if (this.data.cannedAvailableSteps < 3000) {
            this.setData({ cannedFeedback: '今日可用步数不足 3000 步，先去同步微信步数吧～' });
            return;
        }
        if (typeof travelApi?.sendCannedFood !== 'function') return;
        const petId = this.resolveTravelPetId();
        if (!petId) {
            this.setData({ cannedFeedback: '未找到对应的小鸟信息' });
            return;
        }
        this.setData({ cannedBusy: true, cannedFeedback: '' });
        try {
            const res = await travelApi.sendCannedFood({
                petId,
                todaySteps: this.readCachedSteps(),
            });
            const prev = this.activeTravelState || this.readActiveTravelCache() || {};
            const thankYouMessage = (res?.thankYouMessage || '').trim()
                || '收到主人寄来的爱心罐头啦！吃得饱饱的，现在可以舒舒服服继续旅行，回家给你带好特产~';
            const nextState = {
                ...prev,
                availableSteps: typeof res?.availableSteps === 'number'
                    ? res.availableSteps
                    : Math.max(0, this.data.cannedAvailableSteps - 3000),
                trip: res?.trip || (prev.trip ? { ...prev.trip, cannedSent: true, quality: 'COMFORTABLE' } : null),
                thankYouMessage,
                thankYouRead: false,
            };
            this.activeTravelState = nextState;
            try { this.paperWx?.setStorageSync?.(TRAVEL_CACHE_KEY, nextState); } catch (_) {}
            this.setData({
                cannedBusy: false,
                cannedModalOpen: false,
                showHelpSupplyBtn: false,
                helpSupplySent: true,
                cannedThankYouText: thankYouMessage,
                cannedAvailableSteps: nextState.availableSteps,
            });
            wx.showToast?.({ title: '爱心罐头已寄出，小鸟给你留了言哦！', icon: 'none', duration: 2400 });
            if (this.diaryVisible) this.renderCalendar();
        } catch (err) {
            this.setData({
                cannedBusy: false,
                cannedFeedback: err?.message || '寄出失败，请稍后重试',
            });
        }
    },

    onHide() { this.stopDiarySync(); },
    onUnload() { this.stopDiarySync(); },
    onResize() { this.setData(capsuleLayout()); },

    stopDiarySync() {
        this.diaryVisible = false;
        this.planJob = null;
        notebook.stopTurn(this);
        this.stopWatching?.();
        this.stopWatching = null;
        if (this.dayChangeTimer != null) clearTimeout(this.dayChangeTimer);
        this.dayChangeTimer = null;
    },

    scheduleDayChange() {
        const toMidnight = DAY_MS - (Date.now() + SHANGHAI_OFFSET_MS) % DAY_MS;
        this.dayChangeTimer = setTimeout(() => {
            this.syncDiary();
            this.scheduleDayChange();
        }, toMidnight);
    },

    syncDiary(force = false) {
        const diary = diaryAccount(store.snapshot().data?.snapshot);
        if (this.character && diary.accountId) {
            diary.birds = [this.character, ...diary.birds.map(bird => ({ ...bird, label: bird.label + ' · 领养记录' }))];
            diary.selectedBirdId = this.character.id;
        }
        if (diary.accountId !== this.diary?.accountId) {
            this.unsentEntries.clear();
            this.planJob = null;
            this.entryAttempt = null;
            this.setData({ entryBusy: '', entryFeedback: '' });
            notebook.stopTurn(this);
            this.currentBirdId = '';
            this.expandedLetterId = '';
            this.calendarLoad = null;
            this.dayLoad = null;
            this.readAttempt = null;
            this.noteAttempt = null;
            this.noteDrafts.clear();
            this.aiDrafts = new Map();
            this.serverDate = null;
        }
        this.diary = diary;
        const deviceDate = keyFor(new Date(Date.now() + SHANGHAI_OFFSET_MS));
        const today = this.serverDate?.deviceDate === deviceDate ? this.serverDate.date : deviceDate;
        // Midnight advances the calendar, but an open draft or write belongs to its original date.
        const keepWritingDate = this.data.paperEditing || this.entryAttempt || this.noteAttempt ||
            this.noteDrafts.get(this.dayLoad?.key)?.text;
        if (!validDate(this.selectedDay) || this.selectedDay > today || (this.selectedDay === this.today && !keepWritingDate)) {
            this.selectedDay = today;
        }
        this.today = today;
        const birds = diary.birds;
        if (!birds.some(bird => bird.id === this.currentBirdId)) {
            this.currentBirdId = birds.find(bird => bird.id === diary.selectedBirdId)?.id || birds[0]?.id || '';
        }
        this.loadVisibleDiary(force);
    },

    calendarPeriod() {
        const day = asDate(this.selectedDay);
        const monthly = this.calendarView === 'month';
        const start = alignWeek(monthly ? monthDate(day, 0) : day);
        const end = monthly ? shiftDay(alignWeek(monthDate(day, 1, 0)), 6) : shiftDay(start, 6);
        const next = monthly ? monthDate(day, 1) : shiftDay(start, 7);
        return { day, monthly, start, end, next };
    },

    loadVisibleDiary(force = false) {
        const petId = this.currentBirdId;
        if (petId) {
            const { start, end } = this.calendarPeriod();
            this.loadCalendar(petId, keyFor(start), keyFor(end), force);
            this.loadDay(petId, this.selectedDay, force);
        } else {
            this.calendarLoad = null;
            this.dayLoad = null;
        }
        this.renderCalendar();
    },

    async loadCalendar(petId, from, to, force) {
        const bindingPetId = this.isCharacterDiary(petId) ? this.character.bindingPetId : undefined;
        const key = JSON.stringify([petId, bindingPetId, from, to]);
        const previous = this.calendarLoad?.key === key ? this.calendarLoad : null;
        if (previous && !force) return;
        const attempt = { key, days: previous?.days, error: '' };
        this.calendarLoad = attempt;
        const result = await (this.isCharacterDiary(petId) ? store.characterDiaryCalendar(petId, from, to, bindingPetId) : store.diaryCalendar(petId, from, to));
        if (!this.diaryVisible || this.calendarLoad !== attempt) return;
        if (result.error || !Array.isArray(result.data?.days)) {
            attempt.error = diaryError(result.error);
        } else {
            attempt.days = Object.create(null);
            for (const row of result.data.days) {
                if (validDate(row?.date) && row.date >= from && row.date <= to) {
                    attempt.days[row.date] = this.isCharacterDiary(petId) ? { ...row, kind: 'home' } : row;
                }
            }
            if (this.acceptServerDate(result.data.today)) return;
        }
        this.renderCalendar();
    },

    acceptServerDate(date) {
        if (!validDate(date)) return false;
        this.serverDate = { date, deviceDate: keyFor(new Date(Date.now() + SHANGHAI_OFFSET_MS)) };
        if (date === this.today) return false;
        this.syncDiary();
        return true;
    },

    async loadDay(petId, date, force) {
        const character = this.isCharacterDiary(petId);
        const bindingPetId = character ? this.character.bindingPetId : undefined;
        const enteringBook = petId !== this.dayLoad?.petId || bindingPetId !== this.dayLoad?.bindingPetId;
        const key = JSON.stringify([petId, bindingPetId, date]);
        const previous = this.dayLoad?.key === key ? this.dayLoad : null;
        if (previous && !force) return;
        if (!previous) { this.expandedLetterId = ''; this.setData({ entryFeedback: '', planNotice: '', planRetry: false }); }
        const attempt = { key, petId, bindingPetId, date, entry: previous?.entry, loading: true, error: '' };
        this.dayLoad = attempt;
        const generateToday = !character && date === this.today;
        const result = await (character ? store.characterDiaryDay(petId, date, bindingPetId) : generateToday ? store.diaryToday(petId) : store.diaryDay(petId, date));
        if (!this.diaryVisible || this.dayLoad !== attempt) return;
        attempt.loading = false;
        if (generateToday && !result.error && result.data?.date !== date && this.acceptServerDate(result.data?.date)) return;
        if (result.error === 'DIARY_NOT_FOUND') attempt.entry = null;
        else if (result.error || !this.applyEntry(attempt, result.data)) attempt.error = diaryError(result.error);
        this.renderCalendar();
        if (character && attempt.entry && !attempt.error && (force || enteringBook)) this.syncDiaryPlans();
    },

    applyEntry(day, entry) {
        if (this.isCharacterDiary(day.petId)) {
            if (entry?.date !== day.date || !Array.isArray(entry.ownerMessages) || !Number.isInteger(entry.ownerRevision)) return false;
            const activities = entry.activities || [];
            const hasRecord = entry.text || entry.ownerText || activities.length || entry.letters?.length || entry.ownerMessages.length;
            entry = { ...entry, activities, kind: hasRecord ? 'home' : '', title: '小鸟日记' };
        }
        if (entry?.date !== day.date || !Array.isArray(entry.activities) || !Array.isArray(entry.letters)) return false;
        day.entry = entry;
        this.openUnreadFace = false;
        if (this.currentBirdId === day.petId && this.calendarLoad?.days) this.calendarLoad.days[entry.date] = entry;
        return true;
    },

    acceptMutation(day, entry) {
        if (!this.applyEntry(day, entry)) return false;
        // 打开同一天时可能还有更早的读取请求，成功写入后用回执替换该请求。
        if (this.dayLoad?.key === day.key) this.dayLoad = { ...day, entry: day.entry, loading: false, error: '' };
        if (this.diaryVisible && this.currentBirdId === day.petId) this.reloadCalendar();
        return true;
    },

    renderCalendar() {
        const birds = this.diary.birds;
        const index = birds.findIndex(bird => bird.id === this.currentBirdId);
        const bird = birds[index];
        const active = this.selectedDay;
        const { day, monthly, start, end, next } = this.calendarPeriod();
        const entry = this.dayLoad?.entry;
        const dates = [];
        for (let date = start; date <= end; date = shiftDay(date, 1)) {
            const key = keyFor(date);
            const row = key === active && entry ? entry : this.calendarLoad?.days?.[key];
            const unread = row?.unreadCount > 0;
            const mood = row?.mood || 'empty';
            const kinds = diaryKinds(row);
            const markers = kinds.map(kind => ({ kind, icon: KIND[kind][0] }));
            const disabled = key > this.today;
            dates.push({
                key, number: date.getUTCDate(), mood, moodSrc: MOOD_SRC[mood] || MOOD_SRC.empty, unread, disabled,
                markers,
                today: key === this.today, active: key === active,
                outside: monthly && date.getUTCMonth() !== day.getUTCMonth(),
                label: [shortDate(date), key === this.today ? '今天' : '', MOOD[mood], ...kinds.map(kind => KIND[kind][1]),
                    unread ? '未读回信' : '', disabled ? '未来日期' : ''].filter(Boolean).join('，'),
            });
        }

        const monthLabel = day.getUTCFullYear() + ' 年 ' + (day.getUTCMonth() + 1) + ' 月';
        const weekLabel = start.getUTCMonth() === end.getUTCMonth()
            ? (start.getUTCMonth() + 1) + ' 月 ' + start.getUTCDate() + '–' + end.getUTCDate() + ' 日'
            : shortDate(start) + '–' + shortDate(end);
        const kindLabel = diaryKinds(entry).map(kind => KIND[kind][1]).join(' · ');
        const activities = (entry?.activities || []).map((activity, index) => ({
            ...activity, key: index, label: KIND[activity.kind]?.[1] || '活动',
        }));
        const draft = this.noteDrafts.get(this.dayLoad?.key);
        const storedAi = entry && this.aiDrafts.get(this.dayLoad.key);
        const ai = storedAi && storedAi.version === aiEntryVersion(entry) ? storedAi : null;
        const cachedPhotos = this.readTravelPhotosCache(this.diary?.accountId, this.currentBirdId, active);
        const cachedPhoto = cachedPhotos.length ? cachedPhotos[cachedPhotos.length - 1] : null;
        const displayRecord = entry
            ? (entry.photoUrl || entry.imageUrl || !cachedPhoto?.url ? entry : { ...entry, photoUrl: cachedPhoto.url })
            : null;
        const allPhotos = [];
        if (entry?.photoUrl) allPhotos.push({ url: entry.photoUrl });
        if (entry?.imageUrl) allPhotos.push({ url: entry.imageUrl });
        for (const p of cachedPhotos) allPhotos.push(p);
        const travelState = this.activeTravelState || this.readActiveTravelCache();
        const activeTrip = travelState?.trip || null;
        const isToday = active === this.today;
        const isHelpTripToday = Boolean(
            isToday && activeTrip && activeTrip.status === 'TRAVELING' && activeTrip.helpTriggered
        );
        const showHelpSupplyBtn = Boolean(isHelpTripToday && !activeTrip.cannedSent);
        const helpSupplySent = Boolean(isHelpTripToday && activeTrip.cannedSent);
        const helpDiaryText = isHelpTripToday
            ? (activeTrip.helpText || '主人在吗？今天出门盘缠有点紧张，肚子咕咕叫啦，能给我寄一罐爱心罐头吗？')
            : '';
        const cannedThankYouText = helpSupplySent
            ? ((travelState?.thankYouMessage || '').trim()
                || '收到主人寄来的爱心罐头啦！吃得饱饱的，现在可以舒舒服服继续旅行，回家给你带好特产~')
            : '';
        const baseOwnerMessages = entry?.ownerMessages || [];
        const mergedOwnerMessages = cannedThankYouText
            ? [
                {
                    id: 'canned-thank-you-' + (activeTrip.id || this.today),
                    text: cannedThankYouText,
                    readAt: travelState?.thankYouRead ? 'read' : null,
                },
                ...baseOwnerMessages,
            ]
            : baseOwnerMessages;
        const availableSteps = typeof travelState?.availableSteps === 'number'
            ? travelState.availableSteps
            : this.readCachedSteps();
        const effectiveText = (entry?.text || '').trim() ? entry.text : helpDiaryText;
        const diaryBlocks = typeof diaryRich?.buildDiaryBlocks === 'function'
            ? diaryRich.buildDiaryBlocks(effectiveText, allPhotos)
            : [];
        const lifestyle = this.currentTravelLifestyle();
        this.setData({
            ...notebook.updateContext(this),
            characterDiary: this.isCharacterDiary(this.currentBirdId),
            ...(this.isCharacterDiary(this.currentBirdId) ? { ownerText: entry?.ownerText || '', ownerMessage: '' } : {}),
            ownerMessages: mergedOwnerMessages,
            ownerUnread: mergedOwnerMessages.filter(message => !message.readAt).length,
            letterUnread: (entry?.letters || []).filter(letter => letter.reply && !letter.readAt).length,
            paperDate: notebook.displayDate(active),
            aiWriting: Boolean(ai?.loading), aiText: ai?.text || '', aiFeedback: ai?.feedback || '',
            dates, selected: active, view: this.calendarView, periodLabel: monthly ? monthLabel : weekLabel,
            dateLabel: shortDate(day), weekday: '星期' + WEEK[(day.getUTCDay() + 6) % 7],
            isToday, signedIn: Boolean(this.diary.accountId),
            birdOptions: birds.map(item => ({ label: item.label })).concat(
                this.character?.bindingPetId ? [{ label: '原角色手账' }] : []),
            birdIndex: Math.max(0, index), birdName: bird?.label || '', avatar: bird?.avatar || '',
            mood: entry?.mood || 'empty', moodLabel: MOOD[entry?.mood] || '',
            record: displayRecord, activities, kindLabel, letters: entry?.letters || [],
            travelLifestyle: lifestyle,
            travelPhotoUrl: displayRecord?.photoUrl || cachedPhoto?.url || '',
            hasTravelPostcard: cachedPhotos.some(p => p && p.source === 'travel_postcard'),
            diaryBlocks,
            showHelpSupplyBtn,
            helpSupplySent,
            helpDiaryText,
            cannedThankYouText,
            cannedAvailableSteps: Math.max(0, Math.floor(availableSteps || 0)),
            calendarError: this.calendarLoad?.error || '', dayError: this.dayLoad?.error || '',
            dayLoading: Boolean(this.dayLoad?.loading), dayFeedback: this.dayLoad?.feedback || '',
            expandedLetterId: this.expandedLetterId, readingLetterId: this.readAttempt?.day === this.dayLoad ? this.readAttempt?.id || '' : '',
            noteText: draft?.text || '', noteReady: Boolean(draft?.text.trim()), noteFeedback: draft?.feedback || '',
            noteFailed: Boolean(draft?.failed), sendingNote: Boolean(this.noteAttempt), canSendNote: !this.readAttempt,
            noNextDay: active === this.today, noNextPeriod: keyFor(next) > this.today,
        }, () => this.measurePaper());
    },

    goBack() {
        if (this.data.folioTurn || this.data.paperFold || this.data.sendingNote) return;
        if (this.data.paperPanel) { this.closePaperPanel(); return; }
        if (this.data.paperEditing) { this.cancelPaper(); return; }
        if (this.data.calendarOpen) { this.setData({ calendarOpen: false }, () => this.measurePaper()); return; }
        if (getCurrentPages().length > 1) wx.navigateBack();
        else wx.switchTab({ url: '/pages/index/index' });
    },

    onBirdChange(event) {
        const index = Number(event.detail.value);
        if (this.character?.bindingPetId && index === this.diary.birds.length) {
            const { id, label } = this.character;
            wx.navigateTo({ url: '/pages/diary/diary?characterId=' + encodeURIComponent(id) +
                '&birdName=' + encodeURIComponent(label) + '&date=' + encodeURIComponent(this.selectedDay) });
            return;
        }
        const bird = this.diary.birds[index];
        if (!bird) return;
        this.currentBirdId = bird.id;
        this.loadVisibleDiary();
    },

    onViewChange(event) {
        const view = event.currentTarget.dataset.view;
        if ((view !== 'week' && view !== 'month') || view === this.calendarView) return;
        this.calendarView = view;
        this.loadVisibleDiary();
    },

    onPeriodChange(event) {
        const offset = Number(event.currentTarget.dataset.offset);
        if (offset !== -1 && offset !== 1) return;
        const date = asDate(this.selectedDay);
        const target = this.calendarView === 'month'
            ? monthDate(date, offset, Math.min(date.getUTCDate(), monthDate(date, offset + 1, 0).getUTCDate()))
            : shiftDay(date, offset * 7);
        const key = keyFor(target);
        this.chooseDay(key > this.today ? this.today : key);
    },

    onDaySelect(event) { this.chooseDay(event.currentTarget.dataset.date); },
    onToday() {
        this.syncDiary();
        if (this.selectedDay !== this.today) this.chooseDay(this.today);
    },
    onStepDay(event) {
        const offset = Number(event.currentTarget.dataset.offset);
        if (offset === -1 || offset === 1) this.chooseDay(keyFor(shiftDay(asDate(this.selectedDay), offset)));
    },

    chooseDay(key) {
        if (!validDate(key) || key > this.today) return;
        this.selectedDay = key;
        this.loadVisibleDiary();
    },

    onRetryDiary() { this.loadVisibleDiary(true); },

    onNoteInput(event) {
        const day = this.dayLoad;
        if (!day?.entry || this.noteAttempt) return;
        const text = event.detail.value;
        if (typeof text !== 'string') return;
        const draft = this.noteDrafts.get(day.key);
        if (draft?.text === text) return;
        this.noteDrafts.set(day.key, { text });
        this.setData({ noteText: text, noteReady: Boolean(text.trim()), noteFeedback: '', noteFailed: false });
    },

    async onSendLetter() {
        const day = this.dayLoad;
        if (!day?.entry || this.noteAttempt || this.readAttempt || this.entryAttempt) return;
        const draft = this.noteDrafts.get(day.key);
        const text = draft?.text.trim();
        if (!text) return;
        const attempt = { day, petId: this.currentBirdId };
        this.noteAttempt = attempt;
        this.setData({ sendingNote: true, noteFeedback: '', noteFailed: false });
        try {
            if (!draft.requestId) {
                const id = await store.diaryRequestId();
                if (this.noteAttempt !== attempt || this.dayLoad !== day || !this.diaryVisible) return;
                if (id.error) {
                    draft.failed = true;
                    draft.feedback = diaryError(id.error);
                    return;
                }
                draft.requestId = id.data.requestId;
            }
            const character = this.isCharacterDiary(attempt.petId);
            const result = await (character
                ? store.characterDiaryWrite(attempt.petId, day.date, { kind: 'letter', requestId: draft.requestId, text }, day.bindingPetId)
                : store.diaryWriteLetter(attempt.petId, day.date, draft.requestId, text));
            if (this.noteAttempt !== attempt) return;
            if (result.error || !this.acceptMutation(day, result.data)) {
                draft.failed = true;
                draft.feedback = diaryError(result.error);
                if (result.error === 'IDEMPOTENCY_CONFLICT') delete draft.requestId;
                return;
            }
            analytics?.track?.('diary_letter', { characterId: character ? attempt.petId : '' });
            this.noteDrafts.set(day.key, {
                text: '',
                feedback: character ? '留言已寄出，小鸟会在 5–30 分钟内给你回信～' : '留言已送达，可以拆开小鸟的回信了。',
            });
            if (character && diaryAi && result.data && Array.isArray(result.data.letters)) {
                const latestLetter = result.data.letters.slice().reverse().find(item => item && !item.reply && item.text === text);
                if (latestLetter && latestLetter.id && typeof store.characterDiaryDraftReply === 'function') {
                    const birdName = this.data.birdName || '小鸟';
                    const wxApi = this.paperWx || wx;
                    Promise.resolve().then(() => diaryAi.generateDiaryText(wxApi, { kind: 'ownerReply', birdName, text }))
                        .then(replyText => {
                            if (replyText && typeof replyText === 'string' && replyText.trim()) {
                                store.characterDiaryDraftReply(attempt.petId, day.date, latestLetter.id, replyText.trim(), day.bindingPetId);
                            }
                        })
                        .catch(() => {});
                }
            }
            if (!character && this.diaryVisible && this.dayLoad?.key === day.key && this.data.paperPanel === 'compose') {
                this.setData({ paperPanel: '', paperVisibleHeight: 0 });
                wx.showToast?.({ title: '留言已送达', icon: 'success' });
            }
        } finally {
            if (this.noteAttempt === attempt) {
                this.noteAttempt = null;
                if (this.diaryVisible) this.renderCalendar();
            }
        }
    },

    reloadCalendar() {
        const { start, end } = this.calendarPeriod();
        this.loadCalendar(this.currentBirdId, keyFor(start), keyFor(end), true);
    },

    async onLetter(event) {
        const id = event.currentTarget.dataset.letterId;
        if (typeof id === 'string' && id.startsWith('canned-thank-you-')) {
            const prev = this.activeTravelState || this.readActiveTravelCache() || {};
            const nextState = { ...prev, thankYouRead: true };
            this.activeTravelState = nextState;
            try { this.paperWx?.setStorageSync?.(TRAVEL_CACHE_KEY, nextState); } catch (_) {}
            this.expandedLetterId = this.expandedLetterId === id ? '' : id;
            this.renderCalendar();
            return;
        }
        const day = this.dayLoad;
        const letter = day?.entry?.letters.find(item => item.id === id);
        const ownerMessage = day?.entry?.ownerMessages?.find(item => item.id === id);
        if ((!letter?.reply && !ownerMessage) || this.readAttempt || this.noteAttempt || this.entryAttempt) return;
        day.feedback = '';
        if (this.expandedLetterId === id || (letter || ownerMessage).readAt) {
            this.expandedLetterId = this.expandedLetterId === id ? '' : id;
            this.renderCalendar();
            return;
        }
        const attempt = { day, id };
        this.readAttempt = attempt;
        this.renderCalendar();
        const result = await (this.isCharacterDiary(day.petId)
            ? store.characterDiaryRead(day.petId, day.date, id, day.bindingPetId) : store.diaryReadLetter(day.petId, day.date, id));
        if (this.readAttempt !== attempt) return;
        this.readAttempt = null;
        if (result.error || !this.acceptMutation(day, result.data)) {
            day.feedback = diaryError(result.error);
        } else if (this.diaryVisible && this.dayLoad?.key === day.key) {
            this.expandedLetterId = id;
        }
        if (this.diaryVisible) this.renderCalendar();
    },

    onCardTouchStart(event) {
        this.cardTouch = event.touches.length === 1 ? event.touches[0] : null;
    },

    onCardTouchCancel() { this.cardTouch = null; },

    onCardTouchEnd(event) {
        const start = this.cardTouch;
        this.cardTouch = null;
        const touch = event.changedTouches[0];
        if (!start || !touch) return;
        const x = touch.clientX - start.clientX;
        const y = touch.clientY - start.clientY;
        if (Math.abs(x) < 60 || Math.abs(y) > 36 || Math.abs(x) < Math.abs(y) * 1.6) return;
        this.chooseDay(keyFor(shiftDay(asDate(this.selectedDay), x > 0 ? -1 : 1)));
    },
});
