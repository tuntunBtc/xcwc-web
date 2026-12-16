'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { extractDiaryPlans } = require('../miniprogram/utils/diary-plan-ai');

const date = '2026-12-02'; // Wednesday in Shanghai.
const id = 'a'.repeat(32);
const known = { id, sourceDate: '2026-12-01', eventDate: '2026-12-09', description: '去串小二吃烧烤' };

function client(changes, options = {}) {
    const requests = [];
    const cloud = { init() {}, extend: { AI: { createModel(group) {
        assert.equal(group, 'cloudbase');
        return { async generateText(request) {
            assert.equal(request.model, 'hy4-flash');
            requests.push(request.messages);
            if (options.error) throw options.error;
            return { choices: [{ finish_reason: options.finish || 'stop', message: {
                content: options.content ?? JSON.stringify({ changes }),
            } }] };
        } };
    } } } };
    return { platform: { getAccountInfoSync: () => ({ miniProgram: { appId: 'wx7e9b75e352f0ef30' } }), cloud }, requests };
}

test('resolves fuzzy phrasing against the diary date and keeps distinct reminder windows', async () => {
    const text = '下周三想去串小二吃烧烤，前一天晚上提醒我。一个礼拜后带你去西湖，当天记得提醒我。';
    const {platform, requests} = client([
        { action: 'add', quote: '下周三想去串小二吃烧烤，前一天晚上提醒我', description: '去串小二吃烧烤', when: {week:1,weekday:3}, timing:'eve' },
        { action: 'add', quote: '一个礼拜后带你去西湖，当天记得提醒我', description: '带小鸟去西湖', when:{days:7}, timing:'day' },
    ]);
    assert.deepEqual(await extractDiaryPlans(platform,{date,text,plans:[]}), {ok:true,changes:[
        {action:'add',description:'去串小二吃烧烤',eventDate:'2026-12-09',timing:'eve'},
        {action:'add',description:'带小鸟去西湖',eventDate:'2026-12-09',timing:'day'},
    ]});
    const payload = JSON.parse(requests[0][1].content);
    assert.deepEqual(payload, {日记日期:date,星期:3,正文:text,候选约定:[]});
    assert.match(requests[0][0].content, /条件句.*否定.*过去的回忆/);
    assert.match(requests[0][0].content, /周一为一周的开始/);
});

test('a date crossing the end of year or leap day is resolved with UTC calendar arithmetic', async () => {
    const text='下周三再去';
    for (const [base, when, expected] of [
        ['2026-12-31',{week:1,weekday:3},'2027-01-06'], ['2028-02-22',{days:7},'2028-02-29'],
        [date,{date:'2027-02-02'},'2027-02-02'], [date,{days:0},date],
    ]) {
        const {platform}=client([{action:'add',description:'小鸟约定',quote:text,when}]);
        const result=await extractDiaryPlans(platform,{date:base,text});
        assert.equal(result.changes[0].eventDate,expected);
    }
});

test('a cross-diary edit refers only to supplied plan aliases; the source draft and unrelated fields stay private', async () => {
    const other = { ...known, id:'b'.repeat(32), description:'去看海' };
    const own = { ...known, id:'c'.repeat(32), sourceDate:date, description:'同篇旧计划' };
    const text='之前的烧烤改到后天；看海取消。';
    const {platform,requests}=client([
        {action:'reschedule',target:'P1',when:{days:2},quote:'之前的烧烤改到后天'},
        {action:'cancel',target:'P2',quote:'看海取消'},
    ]);
    const result=await extractDiaryPlans(platform,{date,text,ownerToken:'私密令牌',plans:[own,{...known, ownerText:'以前整篇私密正文'},other]});
    assert.deepEqual(result,{ok:true,changes:[{action:'reschedule',targetId:id,eventDate:'2026-12-04'},
        {action:'cancel',targetId:other.id}]});
    const body = requests[0][1].content;
    assert.doesNotMatch(body,new RegExp(id+'|私密|同篇旧计划'));
    assert.deepEqual(JSON.parse(body).候选约定.map(x=>x.target),['P1','P2']);
});

test('a no-intent result is distinct from unavailable AI, invalid shape, or partial output', async () => {
    const text='昨天吃了烧烤；要是有空也许会去西湖，但还没定。';
    assert.deepEqual(await extractDiaryPlans(client([]).platform,{date,text}),{ok:true,changes:[]});
    for (const [options,error] of [[{error:{errCode:429}},'AI_BUSY'],[{content:'模型说可以'},'AI_INVALID_RESPONSE'],
        [{content:'{"text":[]}'},'AI_INVALID_RESPONSE'],[{finish:'length'},'AI_INVALID_RESPONSE']]) {
        const result=await extractDiaryPlans(client([],options).platform,{date,text});
        assert.deepEqual(result,{ok:false,error});
    }
});

test('rejects the entire analysis for forged references, invented evidence, impossible dates or excess changes', async () => {
    const text='之前的烧烤改到后天';
    const change={action:'reschedule',target:'P1',when:{days:2},quote:text};
    for (const changes of [
        [{...change,target:'P9'}],[{...change,target:id}],[{...change,quote:'日记里没有这句话'}],
        [{...change,when:{date:'2026-02-30'}}],[{...change,when:{date:'2026-11-01'}}],
        [{...change,when:{days:-2}}],[{...change,when:{week:1,weekday:0}}],
        [{...change,when:{week:1,weekday:3,days:9}}],[{...change,when:{days:Number.MAX_SAFE_INTEGER}}],
        [{...change,timing:'noon'}],[{...change,description:'鸟'.repeat(121)}],
        [change,{...change,action:'cancel'}],Array.from({length:11},()=>change),
    ]) {
        assert.deepEqual(await extractDiaryPlans(client(changes).platform,{date,text,plans:[known]}),
            {ok:false,error:'AI_INVALID_RESPONSE'});
    }
    const invalidDate=client([]);
    assert.deepEqual(await extractDiaryPlans(invalidDate.platform,{date:'2026-02-30',text}),{ok:false,error:'AI_INVALID_INPUT'});
    assert.equal(invalidDate.requests.length,0);
});
