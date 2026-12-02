'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const code = fs.readFileSync(path.join(__dirname, '../miniprogram/pages/diary/plan-sync.js'), 'utf8');
const date = '2026-12-02';
const change = { action: 'add', eventDate: '2026-12-09', description: '去串小二吃烧烤' };

function harness(extract) {
    let pending = true;
    const calls = [];
    const store = {
        getExperienceGeneration: () => 1,
        async characterDiaryPendingPlans(book, pet) {
            assert.equal(book, '桂花鸟'); assert.equal(pet, '我的第二只鸟');
            return { data: pending ? [{ sourceDate: date, ownerText: '下周三想去串小二吃烧烤', ownerRevision: 1 }] : [] };
        },
        async characterDiaryPlans() { return { data: [] }; },
        async characterDiaryApplyPlans(book, sourceDate, input, pet) {
            calls.push({ book, sourceDate, input, pet }); pending = false; return { data: { applied: true } };
        },
    };
    const page = { diaryVisible: true, diary: { accountId: '甲' }, dayLoad: { petId: '桂花鸟', bindingPetId: '我的第二只鸟', date },
        isCharacterDiary: () => true, setData(fields) { Object.assign(this, fields); } };
    const mod = {};
    vm.runInNewContext(code, { module: mod, require: id => id.endsWith('/store') ? store : { extractDiaryPlans: extract } });
    return { page, run: mod.exports.sync, calls };
}

test('保存后解读并记录属于当前宠物的约定，重复打开不会再次分析', async () => {
    let ai = 0;
    const { page, run, calls } = harness(async (wx, input) => {
        ai++; assert.equal(input.date, date); assert.match(input.text, /串小二/); return { ok: true, changes: [change] };
    });
    await Promise.all([run(page), run(page, true)]);
    assert.equal(ai, 1); assert.equal(calls.length, 1); assert.equal(calls[0].pet, '我的第二只鸟');
    assert.equal(calls[0].input.ownerRevision, 1); assert.match(page.planNotice, /2026-12-09，去串小二/);
    await run(page); assert.equal(ai, 1);
});

test('语义服务暂时失败保留待处理版本，重试成功；空安排也能结案', async () => {
    let ok = false;
    const { page, run, calls } = harness(async () => ({ ok, changes: [] }));
    await run(page, true); assert.equal(calls.length, 0); assert.equal(page.planRetry, true);
    ok = true; await run(page); assert.equal(calls.length, 1); assert.equal(page.planRetry, false);
});

test('切换账号或同角色的另一只鸟时丢弃迟到的语义分析', async () => {
    for (const switchScope of [p => { p.diary.accountId = '乙'; }, p => { p.dayLoad.bindingPetId = '第一只鸟'; }]) {
        let release;
        const { page, run, calls } = harness(() => new Promise(resolve => { release = resolve; }));
        const started = run(page); await new Promise(resolve => setImmediate(resolve));
        switchScope(page); release({ ok: true, changes: [change] }); await started;
        assert.equal(calls.length, 0);
    }
});
