'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const appRoot = path.join(__dirname, '../miniprogram');
const source = fs.readFileSync(path.join(appRoot, 'pages/index/index.js'), 'utf8');
const app = JSON.parse(fs.readFileSync(path.join(appRoot, 'app.json'), 'utf8'));

function harness(store = { snapshot: () => ({ data: { snapshot: { pets: [] } } }) }) {
    let page;
    const navigation = [];
    const toasts = [];
    const modules = {
        './spark': { presentSpark: () => ({}) },
        '../../utils/cloud-ui': { page: definition => definition },
        '../../utils/store': store,
        '../../utils/api-root': { assetUrl: value => value },
    };
    vm.runInNewContext(source, {
        Page: definition => { page = definition; },
        require: name => modules[name] || {},
        wx: { navigateTo: options => navigation.push(options) },
    });
    page.showToast = message => toasts.push(message);
    return { page, navigation, toasts };
}

function tapTool(page, key) {
    return page.onTool({ currentTarget: { dataset: { key } } });
}

test('日记是播放下方最后一个工具并打开独立日记页', async () => {
    const { page, navigation } = harness();
    assert.deepEqual(
        Array.from(page.data.tools, item => item.key),
        ['supply', 'checkin', 'ar', 'video', 'diary'],
    );
    assert.ok(app.subpackages.some(item =>
        item.root === 'pages/diary' && item.pages.includes('diary') && !item.independent,
    ));
    await tapTool(page, 'diary');
    const url = new URL(navigation[0].url, 'https://example.com');
    assert.equal(url.pathname, '/pages/diary/diary');
    assert.equal(url.searchParams.get('birdName'), '桂花鸟');
    assert.match(url.searchParams.get('characterId'), /^[a-f0-9]{32}$/);
});

test('切换免领养小鸟后仅打开该角色的未读日期，过期查询不能点亮另一只鸟', async () => {
    const calls = [];
    const store = {
        status: () => ({ userId: 'owner' }),
        characterDiaryCalendar: role => new Promise(resolve => calls.push({ role, resolve })),
    };
    const { page, navigation } = harness(store);
    page.cloudVisible = true;
    page.setData = changes => Object.assign(page.data, changes);
    page.data.previewBird = { characterId: 'a'.repeat(32), name: '桂花鸟' };
    page.syncDiaryBadge();
    page.data.previewBird = { characterId: 'b'.repeat(32), name: '西湖小黄莺' };
    page.syncDiaryBadge();
    calls[1].resolve({ data: { unreadCount: 1, unreadDate: '2026-12-02' } });
    calls[0].resolve({ data: { unreadCount: 5, unreadDate: '2026-11-01' } });
    await Promise.resolve();
    await tapTool(page, 'diary');
    const url = new URL(navigation[0].url, 'https://example.com');
    assert.equal(page.data.diaryUnread, 1);
    assert.equal(url.searchParams.get('birdName'), '西湖小黄莺');
    assert.equal(url.searchParams.get('date'), '2026-12-02');
    assert.equal(url.searchParams.get('unread'), '1');
    assert.equal(url.searchParams.has('petId'), false);
});

test('日记导航防止重复点击，进入失败后可点击重试', async () => {
    const { page, navigation, toasts } = harness();
    await tapTool(page, 'diary');
    await tapTool(page, 'diary');
    assert.equal(navigation.length, 1);
    navigation[0].fail();
    navigation[0].complete();
    await tapTool(page, 'diary');
    assert.equal(navigation.length, 2);
    assert.deepEqual(toasts, ['日记暂时打不开，请重试']);
});

test('同款两只已领养鸟的未读请求分开，切回免领养日记时清除实体范围', async () => {
    const role = 'f'.repeat(32);
    const pets = ['a'.repeat(32), 'b'.repeat(32)].map((petId,i) => ({characterId: role, petId, nickname: '小黄莺'+i}));
    let selected = pets[0].petId;
    const pending = [];
    const {page,navigation} = harness({
        status: () => ({userId:'test'}),
        snapshot: () => ({data:{snapshot:{pets,petId:selected}}}),
        characterDiaryCalendar: (id, from, to, petId) => new Promise(resolve => pending.push({id,petId,resolve})),
    });
    page.setData = changes => Object.assign(page.data, changes);
    page.cloudVisible = true;
    page.syncDiaryBadge();
    selected = pets[1].petId;
    page.syncDiaryBadge();
    assert.deepEqual(pending.map(call => call.petId), pets.map(pet => pet.petId));
    pending[1].resolve({data:{unreadCount:2,unreadDate:'2026-12-02'}});
    pending[0].resolve({data:{unreadCount:6,unreadDate:'2026-11-01'}});
    await Promise.resolve();
    assert.equal(page.data.diaryUnread, 2);
    await tapTool(page, 'diary');
    const url = new URL(navigation[0].url, 'https://example.com');
    assert.equal(url.searchParams.get('petId'), pets[1].petId);
    assert.equal(url.searchParams.get('date'), '2026-12-02');
    page.data.previewBird = {characterId:role,petId:'preview-'+role,name:'免领养'};
    page.syncDiaryBadge();
    assert.equal(page.data.diaryUnread, 0);
    assert.equal(pending[2].petId, undefined);
});

test('原播放按钮仍然打开视频页', async () => {
    const { page, navigation } = harness();
    await tapTool(page, 'video');
    assert.equal(navigation[0].url, '/pages/nest-video/nest-video');
});

test('实体鸟停用、移除或更换 IP 映射时，小窝仍按原手账查未读并打开同一本日记', async () => {
    const original = 'a'.repeat(32), replacement = 'b'.repeat(32), petId = 'c'.repeat(32);
    for (const [active, characterId] of [[false, original], [false, null], [true, replacement]]) {
        const pet = { petId, nickname: '我的小鸟', active, characterId, diaryCharacterId: original };
        const calls = [];
        const { page, navigation } = harness({
            status: () => ({ userId: 'owner' }),
            snapshot: () => ({ data: { snapshot: { petId, pets: [pet] } } }),
            characterDiaryCalendar: async (role, from, to, binding) => {
                calls.push([role, binding]);
                return { data: { unreadCount: 1, unreadDate: '2026-12-02' } };
            },
        });
        page.cloudVisible = true;
        page.setData = changes => Object.assign(page.data, changes);
        page.syncDiaryBadge();
        await Promise.resolve();
        await tapTool(page, 'diary');
        const route = new URL(navigation[0].url, 'https://example.com').searchParams;
        assert.deepEqual(calls, [[original, petId]]);
        assert.equal(route.get('characterId'), original);
        assert.equal(route.get('petId'), petId);
        assert.equal(route.get('date'), '2026-12-02');
        assert.equal(pet.characterId, characterId);
    }
});
