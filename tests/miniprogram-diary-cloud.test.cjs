'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const directory = path.join(__dirname, '../miniprogram/pages/diary');
const source = fs.readFileSync(path.join(directory, 'diary.js'), 'utf8');
const diaryAccount = require(path.join(directory, 'diary-data.js'));
const today = '2026-11-27';
const now = Date.parse(today + 'T05:00:00Z');
const settle = () => new Promise(resolve => setImmediate(resolve));
const event = dataset => ({ currentTarget: { dataset } });
const ok = data => ({ error: null, data });
const pet = { petId: 'pet-one', nickname: '小叽', birdCode: 'HZ-HY-0001' };
const owner = userId => ({ userId, status: { signedIn: true }, petId: pet.petId, pets: [pet] });

function harness(routes) {
    let definition;
    let snapshot = owner('account-one');
    let watch;
    const local = new Map();
    const wx = {
        getWindowInfo: () => ({ windowWidth: 375, statusBarHeight: 42 }),
        getMenuButtonBoundingClientRect: () => ({ left: 280, top: 45, height: 32 }),
        getStorageSync: key => local.get(key),
        setStorageSync: (key, value) => local.set(key, value),
    };
    const store = {
        snapshot: () => ({ data: { snapshot } }),
        subscribe: callback => { watch = callback; return () => { watch = null; }; },
        ...routes,
    };
    vm.runInNewContext(source, {
        Page: value => { definition = value; },
        require: name => name === './diary-data' ? diaryAccount :
            name === './notebook' ? require(path.join(directory, 'notebook.js')) : store,
        Date: class extends Date { static now() { return now; } },
        setTimeout: () => 1,
        clearTimeout() {},
        wx,
    });
    const page = {
        ...definition,
        data: { ...definition.data },
        setData: values => { Object.assign(page.data, values); },
    };
    page.onLoad();
    page.onShow();
    return {
        page, local,
        switchAccount(id) { snapshot = owner(id); watch(); },
    };
}

function entry(overrides = {}) {
    return {
        date: today, kind: 'travel', mood: 'calm', title: '今天的小鸟', text: '我写好了今天的日记。',
        activities: [{ kind: 'travel', title: '湖边', text: '看到了白鹭。' }, { kind: 'study', title: '听风', text: '学会辨认叶子的声音。' }],
        letters: [], unreadCount: 0, ...overrides,
    };
}

test('周月历显示双活动，留言重试复用编号，拆信只清当前一封未读', async () => {
    let stored = entry({ letters: [{ id: 'first', text: '早上好', reply: '早呀', readAt: null }], unreadCount: 1 });
    const writes = [], reads = [], calendars = [];
    let generated = 0, ids = 0;
    const { page } = harness({
        async diaryCalendar(id, from, to) { calendars.push({ id, from, to }); return ok({ today, days: [stored] }); },
        async diaryToday() { generated++; return ok(stored); },
        async diaryRequestId() { ids++; return ok({ requestId: 'abc1234567890123' }); },
        async diaryWriteLetter(id, date, requestId, text) {
            writes.push({ id, date, requestId, text });
            if (writes.length === 1) return { error: 'NETWORK_ERROR' };
            stored = { ...stored, letters: [...stored.letters, { id: 'second', text, reply: '我收到啦', readAt: null }], unreadCount: 2 };
            return ok(stored);
        },
        async diaryReadLetter(petId, date, id) {
            reads.push({ petId, date, id });
            const letters = stored.letters.map(item => item.id === id ? { ...item, readAt: today + 'T05:00:00Z' } : item);
            stored = { ...stored, letters, unreadCount: letters.filter(letter => !letter.readAt).length };
            return ok(stored);
        },
    });
    await settle();
    const dateCell = () => page.data.dates.find(item => item.key === today);
    assert.equal(page.data.dates.length, 7);
    assert.match(dateCell().label, /旅行，学习，未读回信/);
    assert.deepEqual(Array.from(dateCell().markers, mark => mark.kind), ['travel', 'study']);
    page.onViewChange(event({ view: 'month' }));
    await settle();
    assert.equal(page.data.dates.length, 42);
    assert.equal(calendars.at(-1).from, '2026-10-26');
    assert.equal(calendars.at(-1).to, '2026-12-06');
    assert.equal(generated, 1);

    page.onNoteInput({ detail: { value: '  旅途开心吗？  ' } });
    await page.onSendLetter();
    assert.equal(page.data.noteFailed, true);
    await page.onSendLetter();
    assert.equal(ids, 1);
    assert.deepEqual(writes[1], writes[0]);
    assert.equal(writes[1].text, '旅途开心吗？');
    assert.equal(page.data.letters.length, 2);
    assert.equal(page.data.noteText, '');
    await page.onLetter(event({ letterId: 'first' }));
    assert.equal(page.data.expandedLetterId, 'first');
    assert.equal(dateCell().unread, true);
    await page.onLetter(event({ letterId: 'second' }));
    assert.equal(page.data.expandedLetterId, 'second');
    assert.equal(dateCell().unread, false);
    assert.deepEqual(reads.map(item => item.id), ['first', 'second']);
    page.onHide();
});

test('切换账号后丢弃相同宠物索引上迟到的日历和正文', async () => {
    let lateCalendar, lateDay;
    let calendars = 0, days = 0;
    const { page, switchAccount } = harness({
        diaryCalendar() {
            if (++calendars === 1) return new Promise(resolve => { lateCalendar = resolve; });
            return Promise.resolve(ok({ today, days: [entry({ mood: 'proud' })] }));
        },
        diaryToday() {
            if (++days === 1) return new Promise(resolve => { lateDay = resolve; });
            return Promise.resolve(ok(entry({ title: '现在账号的日记', mood: 'proud' })));
        },
    });
    switchAccount('account-two');
    await settle();
    lateCalendar(ok({ today, days: [entry({ mood: 'curious' })] }));
    lateDay(ok(entry({ title: '旧账号私密日记', mood: 'curious' })));
    await settle();
    assert.equal(page.data.record.title, '现在账号的日记');
    assert.equal(page.data.dates.find(item => item.key === today).mood, 'proud');
    assert.equal(page.data.noteText, '');
    page.onHide();
});

test('试读桂花鸟样稿只展开图文，不调用按日生成或替换该鸟的日记', async () => {
    let aiRequests = 0;
    const { page } = harness({
        diaryCalendar: async () => ok({ today, days: [entry()] }),
        diaryToday: async () => ok(entry()),
        diaryAiPreview: async () => { aiRequests++; return ok({ text: '实时生成的内容' }); },
    });
    await settle();
    assert.equal(page.data.showAiSample, false);
    assert.equal(page.data.aiPreviewEnabled, false);
    page.toggleAiSample();
    assert.equal(page.data.showAiSample, true);
    assert.equal(page.data.record.title, '今天的小鸟');
    await page.onAiWrite();
    assert.equal(aiRequests, 0);
    assert.equal(page.data.aiText, '');
    page.toggleAiSample();
    assert.equal(page.data.showAiSample, false);
    page.onHide();
});

test('原生整屏双向换面只切一次，主人日记与预写纸条本机按账号、宠物、日期保存', async () => {
    const { page, local, switchAccount } = harness({
        diaryCalendar: async () => ok({ today, days: [entry()] }), diaryToday: async () => ok(entry()),
        diaryDay: async () => ({ error: 'DIARY_NOT_FOUND' }),
    });
    await settle();
    assert.equal(page.data.calendarOpen, false);
    page.flipNotebook(); page.flipNotebook();
    assert.equal(page.data.folioTurn, 'out-owner');
    await new Promise(resolve => setTimeout(resolve, 340));
    assert.equal(page.data.ownerFace, true); assert.equal(page.data.folioTurn, 'in-owner');
    await new Promise(resolve => setTimeout(resolve, 340));
    assert.equal(page.data.folioTurn, ''); assert.equal(page.data.selected, today);
    page.editPaper(); page.onPaperInput({ detail: { value: '今天听见了窗外的雨。' } }); page.savePaper();
    const key = 'xcwh.owner-diary.v1:' + JSON.stringify(['account-one', pet.petId, today]);
    const saved = local.get(key);
    assert.equal(saved.text, '今天听见了窗外的雨。'); assert.match(saved.note, /窗外/);
    page.openPaperNote(); assert.equal(page.data.paperPanel, 'read'); assert.equal(page.data.ownerMessage, saved.note);
    page.closePaperPanel(); page.editPaper(); page.onPaperInput({ detail: { value: '取消这次修改' } }); page.cancelPaper();
    assert.equal(page.data.ownerText, saved.text);
    page.chooseDay('2026-11-26'); await settle(); assert.equal(page.data.ownerText, '');
    page.chooseDay(today); await settle(); assert.equal(page.data.ownerText, saved.text);
    switchAccount('other'); await settle(); assert.equal(page.data.ownerText, ''); assert.equal(page.data.ownerMessage, '');
    switchAccount('account-one'); await settle(); assert.equal(page.data.ownerText, saved.text);
    page.flipNotebook(); assert.equal(page.data.folioTurn, 'out-bird'); page.onHide();
    assert.equal(page.data.ownerFace, false); assert.equal(page.data.folioTurn, '');
    assert.equal(local.size, 1);
});

test('信纸左划翻前一天，右划回来，当日边界回弹提示；点按切页支持连续打断', async () => {
    const { page } = harness({
        diaryCalendar: async () => ok({ today, days: [entry()] }), diaryToday: async () => ok(entry()),
        diaryDay: async () => ({ error: 'DIARY_NOT_FOUND' }),
    });
    await settle();
    const audioCalls = [];
    const haptics = [];
    page.paperWx.createInnerAudioContext = () => ({
        play() { audioCalls.push(['play', this.src]); },
        stop() { audioCalls.push(['stop']); },
        destroy() { audioCalls.push(['destroy']); },
    });
    page.paperWx.vibrateShort = opts => haptics.push(opts?.type);
    const finishTurn = async () => {
        for (let i = 0; i < 45 && page.data.paperFold; i++) await new Promise(resolve => setTimeout(resolve, 20));
        assert.equal(page.data.paperFold, null);
    };
    const touch = x => ({ clientX: x, clientY: 240 });
    page.paperStart({ touches: [touch(280)] });
    page.paperMove({ touches: [touch(200)] });
    assert.ok(page.data.paperFold.progress > 0 && page.data.paperFold.progress < 1);
    assert.equal(page.data.paperHintSeen, true);
    page.paperCancel();
    await finishTurn();
    assert.equal(page.data.selected, today);
    assert.deepEqual(audioCalls, []);
    async function swipe(start, end) {
        page.paperStart({ touches: [touch(start)] });
        page.paperMove({ touches: [touch(end)] });
        assert.ok(page.data.paperFold);
        page.paperEnd({ changedTouches: [touch(end)] });
        await finishTurn();
    }
    await swipe(100, 280);
    assert.equal(page.data.selected, today);
    assert.equal(page.data.paperBoundaryTip, '已经是今天了');
    assert.deepEqual(audioCalls, []);
    await swipe(300, 100); assert.equal(page.data.selected, '2026-11-26');
    page.openCalendar(); assert.equal(page.data.calendarOpen, true);
    page.goBack(); assert.equal(page.data.calendarOpen, false); assert.equal(page.data.selected, '2026-11-26');
    await swipe(100, 300); assert.equal(page.data.selected, today); assert.equal(page.data.record.title, '今天的小鸟');
    // 连续点按前一天：第二次触发立即落定第一次翻页，不吞手势
    page.paperStep(event({ step: -1 }));
    assert.ok(page.data.paperFold);
    page.paperStep(event({ step: -1 }));
    await finishTurn();
    assert.equal(page.data.selected, '2026-11-25');
    // 点按后一天回到今天后再点一次，给出边界提示
    page.paperStep(event({ step: 1 }));
    page.paperStep(event({ step: 1 }));
    await finishTurn();
    assert.equal(page.data.selected, today);
    page.paperStep(event({ step: 1 }));
    assert.equal(page.data.paperBoundaryTip, '已经是今天了');
    page.openPaperNote(); assert.equal(page.data.paperPanel, 'compose'); page.goBack(); assert.equal(page.data.paperPanel, '');
    assert.equal(audioCalls.filter(([type]) => type === 'play').length, 6);
    assert.ok(haptics.length >= 6 && haptics.every(t => t === 'light'));
    page.onHide();
    assert.deepEqual(audioCalls.at(-1), ['destroy']);
});


test('翻页底纸保留正文与主人空纸提示，仅在日历已确认当天无记录时显示宠物空白说明', async () => {
    const target = '2026-11-26';
    const { page } = harness({ diaryCalendar: async () => ok({ today, days: [entry()] }), diaryToday: async () => ok(entry()),
        diaryDay: async () => ({ error: 'DIARY_NOT_FOUND' }) });
    const notebook = require(path.join(directory, 'notebook.js'));
    await settle();
    function preview() {
        page.paperStart({ touches: [{ clientX: 260, clientY: 220 }] });
        page.paperMove({ touches: [{ clientX: 190, clientY: 220 }] });
        const result = [page.data.peekText, page.data.peekHint];
        notebook.stopTurn(page);
        return result;
    }
    assert.deepEqual(preview(), ['', '这一天，小鸟没有留下日记。']);
    page.calendarLoad.days[target] = { date: target, mood: 'calm' };
    assert.deepEqual(preview(), ['', '']);
    page.calendarLoad.days[target].text = '昨天我听见了鸟鸣。';
    assert.deepEqual(preview(), ['昨天我听见了鸟鸣。', '']);
    page.chooseDay('2026-11-23'); await settle(); // Monday, with Sunday outside this calendar response.
    assert.deepEqual(preview(), ['', '']);
    page.setData({ ownerFace: true });
    assert.deepEqual(preview(), ['', '轻点信纸，写下这一天']);
    page.onHide();
});

test('卷纸中段同时呈现平面、弯曲及覆回的背面，前后翻的笔迹都沿用原纸坐标', async () => {
    const module = { exports: {} };
    vm.runInNewContext(fs.readFileSync(path.join(directory, 'paper-curl.wxs'), 'utf8'), { module });
    const curl = module.exports;
    const { page } = harness({ diaryCalendar: async () => ok({ today, days: [entry()] }), diaryToday: async () => ok(entry()) });
    await settle();
    const sheetWidth = page.data.paperWidth * 0.876;
    page.paperStart({ touches: [{ clientX: 310, clientY: 240 }] });
    page.paperMove({ touches: [{ clientX: 310 - sheetWidth / 2, clientY: 240 }] });
    assert.ok(Math.abs(page.data.paperFold.progress - 0.5) < 0.001);
    for (const step of [-1, 1]) {
        const fold = { ...page.data.paperFold, step };
        const matrices = curl.bands.map(i => {
            const transform = curl.band(i, fold).match(/matrix3d\(([^)]+)\)/)[1].split(',').map(Number);
            assert.equal(transform.length, 16);
            assert.ok(transform.every(Number.isFinite));
            assert.ok(curl.print(i, fold).includes('width:' + fold.width + 'px'));
            return transform;
        });
        assert.ok(matrices.some(m => m[0] === 1 && m[3] === 0));
        assert.ok(matrices.some(m => Math.abs(m[3]) > 0.00001));
        assert.ok(matrices.some(m => m[0] < -0.5));
    }
    page.onHide();
});
