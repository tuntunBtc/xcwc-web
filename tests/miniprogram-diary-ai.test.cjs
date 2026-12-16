'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { generateDiaryText } = require('../miniprogram/utils/diary-ai');

const formalApp = 'wx7e9b75e352f0ef30';
const testApp = 'wx4f4b2df4a761b88d';
const input = { kind: 'birdDiary', birdName: '桂花鸟', text: '' };

function client(appId, answer) {
    const events = [];
    const ai = { createModel(group) {
        events.push(group);
        return { generateText(request) { events.push(request); return answer(); } };
    } };
    const cloud = {
        extend: { AI: ai },
        init(options) { events.push(options); },
        Cloud: class {
            constructor(options) { events.push(options); this.extend = { AI: ai }; }
            init() { events.push('shared-init'); }
        },
    };
    const platform = { getAccountInfoSync: () => ({ miniProgram: { appId } }), cloud };
    return { events, platform };
}
const completed = () => ({ choices: [{ finish_reason: 'stop', message: { content: '  想跟你一起看看湖边的船。  ' } }] });

test('each manual mode sends only the selected bird and corresponding text', async () => {
    for (const kind of ['birdDiary', 'ownerReply', 'ownerDiaryComment']) {
        const { platform, events } = client(formalApp, completed);
        const text = kind === 'birdDiary' ? '' : '今天去看船';
        assert.equal(await generateDiaryText(platform, { ...input, kind, text, sessionToken: 'must not be sent' }), '想跟你一起看看湖边的船。');
        assert.equal(events[0].traceUser, false);
        assert.equal(events[1], 'cloudbase');
        assert.equal(events[2].model, 'hy4-flash');
        assert.deepEqual(JSON.parse(events[2].messages[1].content), { 小鸟: '桂花鸟', 内容: text });
        assert.doesNotMatch(JSON.stringify(events), /must not be sent/);
    }
});
test('does not initialize cloud or send text with invalid inputs or an unsupported account', async () => {
    const { platform, events } = client(formalApp, completed);
    for (const args of [{ kind: 'constructor' }, { kind: 'ownerReply' }, { text: 'a'.repeat(5001) }]) {
        await assert.rejects(generateDiaryText(platform, { ...input, ...args }), /请核对/);
    }
    const other = client('unknown', completed);
    await assert.rejects(generateDiaryText(other.platform, input), { code: 'AI_ACCOUNT' });
    assert.deepEqual(events, []);
    assert.deepEqual(other.events, []);
});
test('independent account waits for the shared environment; retries run from a fresh init', async () => {
    const { platform, events } = client(testApp, completed);
    const Shared = platform.cloud.Cloud;
    platform.cloud.Cloud = class extends Shared {
        async init() { throw { errCode: -601012 }; }
    };
    await assert.rejects(generateDiaryText(platform, input), { code: 'AI_SHARING_DENIED' });
    assert.equal(events.length, 1);
    assert.equal(events[0].resourceAppid, formalApp);
    platform.cloud.Cloud = Shared;
    await generateDiaryText(platform, input);
    assert.equal(events[2], 'shared-init');
    assert.equal(events[3], 'cloudbase');
});
test('provider failures and incomplete output are errors without synthesized diary text', async () => {
    const cases = [
        [() => { throw { errMsg: 'InsufficientBalance' }; }, 'AI_QUOTA'],
        [() => { throw { errCode: 429 }; }, 'AI_BUSY'],
        [() => { throw new Error('network'); }, 'AI_UNAVAILABLE'],
        [() => ({}), 'AI_INVALID_RESPONSE'],
        [() => ({ choices: [{ finish_reason: 'length', message: { content: '未完' } }] }), 'AI_INVALID_RESPONSE'],
    ];
    for (const [answer, code] of cases) {
        await assert.rejects(generateDiaryText(client(formalApp, answer).platform, input), { code });
    }
});
