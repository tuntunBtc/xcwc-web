'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');

function loadAdoptPage({ requestHandler, statusImpl, loginImpl, adoptCharacterImpl, snapshotImpl } = {}) {
    let pageDef = null;
    const toasts = [];
    const wxMock = {
        getWindowInfo: () => ({ screenHeight: 844, safeArea: { bottom: 810 } }),
        request: opts => {
            if (requestHandler) requestHandler(opts);
            return { abort() {} };
        },
        showToast: opts => toasts.push(opts),
        navigateBack: opts => opts && opts.fail && opts.fail(),
        reLaunch: opts => opts && opts.fail && opts.fail(),
        redirectTo: opts => opts && opts.success && opts.success(),
    };
    const storeMock = {
        snapshot: snapshotImpl || (() => ({ data: { snapshot: { pets: [] } } })),
        status: statusImpl || (() => ({ signedIn: true, online: true, canOperate: true, synced: true })),
        subscribe: () => () => {},
        resume: () => Promise.resolve({}),
        getExperienceGeneration: () => 1,
        loginWithWechat: loginImpl || (() => Promise.resolve({ ok: true })),
        adoptCharacter: adoptCharacterImpl || ((id, name) => Promise.resolve({ ok: true, id, name })),
        selectPet: () => Promise.resolve({}),
    };
    const requireMock = name => {
        if (name === '../../utils/api-root') return { apiRoot: base => base };
        if (name === '../../utils/store') return storeMock;
        if (name === '../../utils/entry') return { readBirdCode: () => '', isManufacturingCode: () => false };
        if (name === '../../utils/safe-area') return { readTopInsetRpx: () => 176 };
        if (name === '../../utils/config') return { API_BASE: 'https://api.xinchengip.com/bird/v1' };
        if (name === '../../utils/cloud-ui') {
            return {
                page: def => def,
                run: async (_page, fn) => fn(),
                message: code => String(code || 'ERROR'),
            };
        }
        if (name === '../../utils/analytics') return { track() {} };
        if (name === '../../utils/bird-preview-art') {
            return { isOsmanthus: s => /guihua|桂花/i.test(String(s || '')) };
        }
        throw new Error('Unexpected require: ' + name);
    };
    const code = fs.readFileSync(path.join(ROOT, 'miniprogram/pages/adopt/adopt.js'), 'utf8');
    vm.runInNewContext(code, {
        Page: def => { pageDef = def; },
        require: requireMock,
        wx: wxMock,
        getCurrentPages: () => [{ route: 'pages/index/index' }, { route: 'pages/adopt/adopt' }],
        setTimeout,
        clearTimeout,
        console,
    });
    const inst = Object.assign({}, pageDef, {
        data: JSON.parse(JSON.stringify(pageDef.data)),
        setData(patch) { Object.assign(this.data, patch); },
    });
    return { inst, toasts, storeMock };
}

test('免码领养从 /content 的 content.characters 解析可领养小鸟并用 picker 切换且保留自定义昵称', () => {
    const contentPayload = {
        content: {
            characters: [
                {
                    id: '7593cb6486314e6baa8186fc430f3ca1',
                    code: 'ZJ-HZ-GUIHUA',
                    name: '桂花鸟',
                    adoptionEnabled: true,
                    brand: { cityName: '杭州', coverAssetId: 'a0e2faf106b2b3e8a276525289ecf13f' },
                },
                {
                    id: '8e70ab18e3505cf7b7f5eab41c17c8f8',
                    code: 'ZJ-HZ-GUIHUA-OLD',
                    name: '桂花鸟 V0（已作废）',
                    adoptionEnabled: false,
                    brand: { cityName: '杭州', coverAssetId: 'ccff4d24b61965127a42f0e6a2921e1a' },
                },
                {
                    id: '11111111111111111111111111111111',
                    code: 'ZJ-HZ-ORIOLE',
                    name: '小黄莺',
                    adoptionEnabled: true,
                    brand: { cityName: '西湖', coverAssetId: 'asset-oriole' },
                },
            ],
        },
        assets: [
            { id: 'a0e2faf106b2b3e8a276525289ecf13f', url: '/bird/v1/content/assets/a0e2faf106b2b3e8a276525289ecf13f' },
            { id: 'asset-oriole', url: '/bird/v1/content/assets/asset-oriole' },
        ],
    };

    const { inst } = loadAdoptPage({
        requestHandler: opts => opts.success({ statusCode: 200, data: contentPayload }),
    });
    inst.onLoad({});

    assert.equal(inst.data.adoptMode, 'catalog');
    assert.equal(inst.data.catalogBirds.length, 2);
    assert.deepEqual(inst.data.catalogPickerLabels, ['桂花鸟 · 杭州', '小黄莺 · 西湖']);
    assert.equal(inst.data.selectedBirdLabel, '桂花鸟 · 杭州');
    assert.equal(inst.data.selectedBirdAvatar, 'https://api.xinchengip.com/bird/v1/content/assets/a0e2faf106b2b3e8a276525289ecf13f');
    assert.equal(inst.data.osmanthusAdoption, true);
    assert.equal(inst.data.selectedPreviewUrl, '');
    assert.equal(inst.data.notice, '');

    // 用户输入自定义昵称，refresh 不应覆盖
    inst.handleInput({ detail: { value: '小糯米' } });
    assert.equal(inst.data.nicknameInput, '小糯米');
    inst.refresh();
    assert.equal(inst.data.nicknameInput, '小糯米');

    // 通过下拉 picker 切换到第二只小鸟
    inst.handleCatalogPickerChange({ detail: { value: '1' } });
    assert.equal(inst.data.selectedCatalogIndex, 1);
    assert.equal(inst.data.birdName, '小黄莺');
    assert.equal(inst.data.cityText, '西湖');
    assert.equal(inst.data.osmanthusAdoption, false);
    assert.equal(inst.data.selectedPreviewUrl, 'https://api.xinchengip.com/bird/v1/content/assets/asset-oriole');

    // 免码模式 leavePage 失败时不应因 this.bird 为 null 崩溃
    inst.setData({ submitting: true });
    assert.doesNotThrow(() => inst.leavePage(true));
    assert.equal(inst.data.submitting, false);
});

test('免码领养空列表不在顶部 notice 重复提示，且页面已移除遮挡底栏', () => {
    const { inst } = loadAdoptPage({
        requestHandler: opts => opts.success({ statusCode: 200, data: { content: { characters: [] }, assets: [] } }),
    });
    inst.onLoad({});
    assert.equal(inst.data.catalogBirds.length, 0);
    assert.equal(inst.data.notice, '');
    assert.equal(inst.data.buttonDisabled, true);

    const wxml = fs.readFileSync(path.join(ROOT, 'miniprogram/pages/adopt/adopt.wxml'), 'utf8');
    assert.match(wxml, /<picker[\s\S]*mode="selector"[\s\S]*bindchange="handleCatalogPickerChange"/);
    assert.doesNotMatch(wxml, /cloud-adopt-status/);
});

test('未登录时点击免码领养会自动拉起微信登录再提交', async () => {
    let signedIn = false;
    let loginCalls = 0;
    let adoptCalls = 0;
    const { inst } = loadAdoptPage({
        requestHandler: opts => opts.success({
            statusCode: 200,
            data: {
                content: {
                    characters: [{ id: '7593cb6486314e6baa8186fc430f3ca1', code: 'ZJ-HZ-GUIHUA', name: '桂花鸟', adoptionEnabled: true, brand: { cityName: '杭州' } }],
                },
                assets: [],
            },
        }),
        statusImpl: () => ({ signedIn, online: true, canOperate: signedIn }),
        loginImpl: async () => { loginCalls++; signedIn = true; return { ok: true }; },
        adoptCharacterImpl: async () => { adoptCalls++; return { ok: true }; },
    });
    inst.onLoad({});
    await inst.handleAdopt();
    clearTimeout(inst.adoptTimer);
    assert.equal(loginCalls, 1);
    assert.equal(adoptCalls, 1);
});
