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

function harness(routes, options = {}, initialSnapshot = owner('account-one'), ai = {}) {
    let definition;
    let snapshot = initialSnapshot;
    let clock = now;
    let watch;
    const local = new Map();
    const wx = {
        showModal: () => assert.fail('生成不应打开确认框'),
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
    const characterNotebook = {};
    vm.runInNewContext(fs.readFileSync(path.join(directory, 'character-notebook.js'), 'utf8'), {
        require: name => name === '../../utils/diary-ai' ? ai :
            name === '../../utils/photo-ai-model' ? {} :
            name === '../../utils/diary-photo-store' ? require(path.join(directory, '../../utils/diary-photo-store.js')) : store,
        module: characterNotebook,
    });
    vm.runInNewContext(source, {
        Page: value => { definition = value; },
        require: name => name === './plan-sync' ? { sync() {} } : name === './character-notebook' ? characterNotebook.exports : name === './diary-data' ? diaryAccount :
            name === './notebook' ? require(path.join(directory, 'notebook.js')) :
            name === '../../utils/travel-lifestyle' ? require(path.join(directory, '../../utils/travel-lifestyle.js')) :
            name === '../../utils/diary-photo-store' ? require(path.join(directory, '../../utils/diary-photo-store.js')) :
            name === '../../utils/diary-rich' ? require(path.join(directory, '../../utils/diary-rich.js')) : store,
        Date: class extends Date { static now() { return clock; } },
        setTimeout: () => 1,
        clearTimeout() {},
        wx,
    });
    const page = {
        ...definition,
        data: { ...definition.data },
        setData: values => { Object.assign(page.data, values); },
    };
    page.onLoad(options);
    page.onShow();
    return {
        page, local,
        setClock(timestamp) { clock = timestamp; },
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

test('无领养的选鸟账号能手动生成、保存和拆信，保存重试不重复调用 AI', async () => {
    const role = '8e70ab18e3505cf7b7f5eab41c17c8f8';
    const login = { userId: 'u', status: { signedIn: true }, pets: [] };
    const record = { date: today, ownerText: '', ownerRevision: 0, text: '', letters: [], ownerMessages: [], unreadCount: 0 };
    const aiCalls = [], writes = [], reads = [];
    let failOnce = true, idUnavailable = true;
    const routes = {
        async characterDiaryCalendar() { return ok({ today, days: [] }); },
        async characterDiaryDay(id) { assert.equal(id, role); return ok(structuredClone(record)); },
        async diaryRequestId() {
            if (idUnavailable) { idUnavailable = false; return { error: 'ID_UNAVAILABLE' }; }
            return ok({ requestId: 'request-' + (writes.length + 1) });
        },
        async characterDiaryWrite(id, date, body) {
            assert.equal(id, role); assert.equal(date, today);
            writes.push(body);
            switch (body.kind) {
                case 'bird_line':
                    if (failOnce) { failOnce = false; return { error: 'NETWORK_ERROR' }; }
                    record.text += body.text; break;
                case 'owner_text':
                    assert.equal(body.ownerRevision, record.ownerRevision);
                    record.ownerText = body.text; record.ownerRevision++; break;
                case 'letter':
                    record.letters.push({ id: 'a', text: body.text, reply: null, readAt: null }); break;
                case 'reply':
                    record.letters[0].reply = body.text; record.unreadCount++; break;
                case 'owner_message':
                    assert.equal(body.ownerRevision, record.ownerRevision);
                    record.ownerMessages.push({ id: 'b', text: body.text, readAt: null }); record.unreadCount++; break;
                default: assert.fail(body.kind);
            }
            return ok(structuredClone(record));
        },
        async characterDiaryRead(id,date,message) {
            reads.push(message);
            (message === 'a' ? record.letters[0] : record.ownerMessages[0]).readAt = today;
            record.unreadCount--;
            return ok(structuredClone(record));
        },
    };
    const ai = { async generateDiaryText(wx, input) { aiCalls.push(input); return '测试句子'; } };
    const options = { characterId: role, birdName: '桂花鸟' };
    const { page, local } = harness(routes, options, login, ai);
    await settle();
    assert.equal(page.data.birdName, '桂花鸟');
    assert.equal(page.data.characterDiary, true);
    assert.equal(page.data.mood, 'empty');
    assert.deepEqual(Array.from(page.data.dates.find(item => item.key === today).markers), []);
    assert.equal(aiCalls.length, 0);
    await page.generateBirdLine();
    assert.equal(aiCalls.length, 0);
    assert.equal(writes.length, 0);
    await Promise.all([page.generateBirdLine(), page.generateBirdLine()]);
    assert.equal(writes.length, 1);
    assert.match(page.data.entryFeedback, /重试/);
    await page.generateBirdLine();
    assert.equal(page.data.record.text, '测试句子');
    assert.equal(writes[0].requestId, writes[1].requestId);
    assert.equal(aiCalls.length, 1);
    page.onNoteInput({ detail: { value: '想听你说说话。' } });
    await page.onSendLetter();
    assert.equal(page.data.letterUnread, 0);
    await page.chooseLetterReply();
    assert.equal(page.data.letterUnread, 1);
    page.setData({ ownerFace: true });
    page.editPaper();
    page.onPaperInput({ detail: { value: '今天读了一本书。' } });
    await page.savePaper();
    assert.equal(page.data.ownerText, '今天读了一本书。');
    assert.equal(local.size, 0);
    await page.generateOwnerMessage();
    assert.equal(page.data.ownerUnread, 1);
    assert.deepEqual(aiCalls.map(item => [item.kind,item.text]), [
        ['birdDiary',''], ['ownerReply','想听你说说话。'], ['ownerDiaryComment','今天读了一本书。'],
    ]);
    page.openPaperNote();
    assert.equal(reads.length, 0);
    await page.onLetter(event({letterId:'b'}));
    assert.equal(page.data.ownerUnread, 0);
    assert.equal(page.data.letterUnread, 1);
    await page.onLetter(event({letterId:'a'}));
    assert.equal(page.data.letterUnread, 0);
    assert.equal(aiCalls.length, 3);
});

test('换账号、换鸟或翻日期后，迟到的腾讯生成结果不能写入新的页面或账号', async () => {
    for (const change of ['account', 'bird', 'date']) {
        const role = '8e70ab18e3505cf7b7f5eab41c17c8f8';
        const data = date => ({ date, text: '', ownerText: '', ownerRevision: 0, letters: [], ownerMessages: [] });
        let release, writes = 0;
        const routes = {
            async characterDiaryCalendar() { return ok({ today, days: [] }); },
            async diaryCalendar() { return ok({ today, days: [] }); },
            async diaryToday() { return ok(entry()); },
            async characterDiaryDay(id, date) { return ok(data(date)); },
            async diaryRequestId() { return ok({ requestId: 'late-result-test' }); },
            async characterDiaryWrite() { writes++; return ok(data(today)); },
        };
        const { page, switchAccount } = harness(routes, { characterId: role, birdName: '桂花鸟' }, owner('account-one'),
            { generateDiaryText: () => new Promise(resolve => { release = resolve; }) });
        await settle();
        const running = page.generateBirdLine();
        await settle();
        if (change === 'account') {
            switchAccount('account-two'); switchAccount('account-one');
        } else if (change === 'bird') {
            page.onBirdChange({ detail: { value: 1 } });
        } else page.chooseDay('2026-11-26');
        release('迟到的内容'); await running; await settle();
        assert.equal(writes, 0);
        assert.equal(page.data.entryBusy, '');
    }
});

test('小窝跳转兼容原始与已编码鸟名，未读深链定位对应日期和留言面', async () => {
    const role = '8e70ab18e3505cf7b7f5eab41c17c8f8', date = '2026-11-26';
    const routes = {
        async characterDiaryDay(id, selected) {
            assert.equal(id, role); assert.equal(selected, date);
            return ok({ date, ownerText:'一页手账', ownerRevision:1, text:'', letters:[], ownerMessages:[{ id:'m',text:'嗨', readAt:null }] });
        },
        async characterDiaryCalendar() { return ok({today,days:[]}); },
    };
    for (const [param, expected] of [[encodeURIComponent('西湖小黄莺'),'西湖小黄莺'],['桂花鸟','桂花鸟'],['100%小鸟','100%小鸟'],['小鸟%E','小鸟%E']]) {
        const {page} = harness(routes, {characterId:role, birdName:param, date, unread:'1'}, {userId:'u',status:{signedIn:true},pets:[]});
        await settle();
        assert.equal(page.data.birdName, expected); assert.equal(page.data.ownerFace, true);
        assert.equal(page.data.ownerUnread, 1); assert.equal(page.data.selected, date);
    }
});

test('小窝选中的绑定贯穿日历、信纸、留言和已读；原领养记录仍走旧接口', async () => {
    const role = 'f'.repeat(32);
    const bindings = ['a'.repeat(32), 'b'.repeat(32)];
    const message = 'c'.repeat(32);
    const pets = bindings.map((petId,i) => ({petId, characterId:role, nickname:'黄莺'+i}));
    const snapshot = {userId:'account-one', status:{signedIn:true}, petId:bindings[0], pets};
    for (const binding of [bindings[0], bindings[1], undefined]) {
        const calls = [], legacy = [];
        const data = {date:today, text:'', ownerText:binding || '免领养', ownerRevision:1, letters:[],
            ownerMessages:[{id:message, text:'未读', readAt:null}]};
        const {page} = harness({
            async characterDiaryCalendar(id,from,to,petId) { calls.push(['calendar',id,petId]); return ok({today,days:[]}); },
            async characterDiaryDay(id,date,petId) { calls.push(['day',id,petId]); return ok(data); },
            async diaryRequestId() { return ok({requestId:'request-id'}); },
            async characterDiaryWrite(id,date,body,petId) { calls.push(['letter',id,petId]); return ok(data); },
            async characterDiaryRead(id,date,letterId,petId) { calls.push(['read',id,petId]); return ok(data); },
            async diaryCalendar(petId) { legacy.push(petId); return ok({today,days:[]}); },
            async diaryToday(petId) { legacy.push(petId); return ok(entry()); },
        }, {characterId:role, birdName:'黄莺', petId:binding}, snapshot);
        await settle();
        assert.equal(page.currentCharacterPetId(), binding);
        assert.equal(page.data.ownerText, binding || '免领养');
        page.onNoteInput({detail:{value:'你好'}});
        await page.onSendLetter();
        await page.onLetter(event({letterId:message}));
        for (const action of ['calendar','day','letter','read']) assert.ok(calls.some(call=>call[0]===action));
        assert.ok(calls.every(([,id,petId])=>id===role && petId===binding));
        const historyIndex = page.data.birdOptions.findIndex(option => option.label === '原角色手账');
        if (binding) {
            assert.ok(historyIndex >= 0);
            let route;
            page.paperWx.navigateTo = options => { route = new URL(options.url, 'https://example.test'); };
            page.onBirdChange({detail:{value: historyIndex}});
            assert.equal(route.searchParams.get('characterId'), role);
            assert.equal(route.searchParams.has('petId'), false);
            assert.equal(route.searchParams.get('date'), today);
        } else {
            assert.equal(historyIndex, -1);
        }
        page.onBirdChange({detail:{value:1}});
        await settle();
        assert.deepEqual(legacy,[bindings[0],bindings[0]]);
        assert.equal(page.currentCharacterPetId(), undefined);
        assert.equal(page.data.characterDiary, false);
    }
});

test('北京时间跨零点时，正在写的日记与留言保存到原日期，空闲页面正常翻到今天', async () => {
    const role = '8e70ab18e3505cf7b7f5eab41c17c8f8';
    const nextDay = '2026-11-28';
    const text = '这句话属于昨天。';
    for (const kind of ['owner_text', 'letter', 'idle']) {
        const writes = [];
        let serverToday = today;
        const empty = date => ({ date, ownerText: '', ownerRevision: 0, text: '', letters: [], ownerMessages: [] });
        const {page, setClock} = harness({
            async characterDiaryCalendar() { return ok({ today: serverToday, days: [] }); },
            async characterDiaryDay(id, date) { return ok(empty(date)); },
            async diaryRequestId() { return ok({ requestId: 'midnight-draft' }); },
            async characterDiaryWrite(id, date, body) {
                writes.push([id, date, body.kind, body.text]);
                return ok(empty(date));
            },
        }, {characterId: role, birdName: '桂花鸟'}, owner('account-one'));
        await settle();
        setClock(Date.parse(today + 'T15:59:59Z'));
        if (kind === 'owner_text') {
            page.setData({ownerFace: true});
            page.editPaper();
            page.onPaperInput({ detail: { value: text } });
        } else if (kind === 'letter') {
            page.openPaperNote();
            page.onNoteInput({ detail: { value: text } });
        }
        serverToday = nextDay;
        setClock(Date.parse(today + 'T16:00:01Z'));
        page.syncDiary();
        await settle();
        assert.equal(page.today, nextDay);
        assert.equal(page.selectedDay, kind === 'idle' ? nextDay : today);
        if (kind === 'idle') continue;
        if (kind === 'owner_text') {
            assert.equal(page.data.paperDraft, text);
            await page.savePaper();
        } else {
            assert.equal(page.data.noteText, text);
            await page.onSendLetter();
        }
        assert.deepEqual(writes, [[role, today, kind, text]]);
        page.onToday();
        assert.equal(page.selectedDay, nextDay);
    }
});
