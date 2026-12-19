'use strict';
const { apiRoot } = require('../../utils/api-root');

const store = require('../../utils/store');
const entry = require('../../utils/entry');
const safeArea = require('../../utils/safe-area');
const config = require('../../utils/config');
const cloudUI = require('../../utils/cloud-ui');
const analytics = require('../../utils/analytics');
const { isOsmanthus } = require('../../utils/bird-preview-art');

const TRAITS = ['温柔治愈', '热爱旅行', '好奇探索'];
const SUGGESTIONS = ['湖小叽', '西湖团团', '小桂', '啾啾', '慢慢'];
const OSMANTHUS_NAMES = ['小桂', '桂花团团', '桂小叽', '啾啾', '慢慢'];

const ERROR_TEXT = {
    INVALID_CODE: '实体编码不可用，请从标签链接重新进入',
    INVALID_NICKNAME: '昵称需为 1–6 个字符',
    STORAGE_UNAVAILABLE: '本机数据暂时无法读写，请重试',
    BIRD_ALREADY_PRESENT: '当前设备已有一只小鸟，暂不支持领养第二只。',
};

function chars(value) {
    return Array.from(String(value || ''));
}

function label(value, fallback) {
    return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}

function resolveAssetUrl(assets, assetId, apiBase) {
    if (!assetId || !assets) return '';
    let entry = null;
    if (Array.isArray(assets)) {
        entry = assets.find(a => a && a.id === assetId);
    } else if (typeof assets === 'object') {
        entry = assets[assetId];
    }
    const raw = entry && typeof entry.url === 'string' ? entry.url.trim() : '';
    if (!raw) return '';
    if (/^https?:\/\//i.test(raw)) return raw;
    const originMatch = /^https?:\/\/[^/]+/i.exec(String(apiBase || ''));
    if (originMatch && raw.startsWith('/')) return originMatch[0] + raw;
    return raw;
}

function extractCodeFromText(raw) {
    let text = String(raw || '').trim();
    if (!text) return '';
    try { text = decodeURIComponent(text).trim(); } catch (e) {}
    const match = /(?:[?&#]|^)(?:code|birdCode|bird)=([^&#\s]+)/i.exec(text);
    if (match && match[1]) {
        try { return decodeURIComponent(match[1]).trim().toUpperCase(); } catch (e) { return match[1].trim().toUpperCase(); }
    }
    const sceneMatch = /(?:[?&#]|^)scene=([^&#\s]+)/i.exec(text);
    if (sceneMatch && sceneMatch[1]) {
        try { return decodeURIComponent(sceneMatch[1]).trim().toUpperCase(); } catch (e) { return sceneMatch[1].trim().toUpperCase(); }
    }
    return text.toUpperCase();
}

function readBottomInsetPx() {
    try {
        const info = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync();
        const inset = info.safeArea ? info.screenHeight - info.safeArea.bottom : 0;
        return Number.isFinite(inset) ? Math.max(0, inset) : 0;
    } catch (error) {
        return 0;
    }
}

Page(cloudUI.page({
    data: {
        topInset: 176,
        bottomInset: 0,
        showBackLink: false,
        adoptMode: 'code',
        catalogBirds: [],
        catalogPickerLabels: [],
        selectedCatalogIndex: 0,
        selectedBirdLabel: '',
        selectedBirdAvatar: '',
        selectedPreviewUrl: '',
        catalogLoading: false,
        catalogError: '',
        selectedCharacterId: '',
        birdCode: '',
        codeInput: '',
        ready: false,
        osmanthusAdoption: false,
        alreadyMine: false,
        alreadyHaveBird: false,
        submitting: false,
        birdName: '等待识别',
        cityText: '—',
        styleText: '—',
        skinText: '—',
        traits: TRAITS,
        nicknameInput: '',
        validation: '',
        heading: '给小鸟取个名字吧～',
        buttonText: '读取资料后可领取',
        buttonDisabled: true,
        notice: '',
        noticeKind: 'info',
        retryVisible: false,
        actionNote: '',
    },

    onLoad(options) {
        this.entryOptions = options || {};
        // 站内跳入时返回上一页；直接打开时仅在领养资料出错后提供回小窝入口。
        this.setData({
            showBackLink: getCurrentPages().length > 1,
        });
        this.updateInsets();
        const initialCode = entry.readBirdCode(this.entryOptions) || '';
        const initialChar = typeof this.entryOptions.characterId === 'string' && /^[a-f0-9]{32}$/.test(this.entryOptions.characterId)
            ? this.entryOptions.characterId : '';
        if (initialCode) {
            this.setData({ adoptMode: 'code' });
            this.load(initialCode);
        } else {
            this.setData({ adoptMode: 'catalog', selectedCharacterId: initialChar });
            this.loadCatalogBirds(initialChar);
        }
    },

    onResize() {
        this.updateInsets();
    },

    onUnload() {
        this.unloaded = true;
        this.cancelLookup();
        clearTimeout(this.adoptTimer);
    },

    updateInsets() {
        this.setData({ topInset: safeArea.readTopInsetRpx(), bottomInset: readBottomInsetPx() });
    },

    cancelLookup() {
        this.lookupVersion = (this.lookupVersion || 0) + 1;
        if (this.lookupTask && typeof this.lookupTask.abort === 'function') this.lookupTask.abort();
        this.lookupTask = null;
    },

    showLookupError(notice, retryVisible) {
        this.setData({ notice: notice, noticeKind: 'error', retryVisible: retryVisible, buttonText: '读取资料后可领取' });
    },

    showBird(code, bird) {
        const result = store.snapshot();
        const snapshot = result.data && result.data.snapshot;
        if (!snapshot) {
            this.showLookupError(ERROR_TEXT.STORAGE_UNAVAILABLE, true);
            return;
        }
        const mine = snapshot.pets.find(p => p.birdId === bird.id);
        const alreadyMine = !!mine;
        const takenByOther = !alreadyMine && !!bird.claimed;
        const alreadyHaveBird = false;
        const nickname = alreadyMine ? mine.nickname : this.data.nicknameInput || bird.name;
        this.bird = bird;
        this.randomIndex = 0;
        this.setData({
            ready: !alreadyHaveBird && !takenByOther,
            alreadyMine: alreadyMine,
            takenByOther: takenByOther,
            alreadyHaveBird: alreadyHaveBird,
            birdName: bird.name,
            cityText: bird.city,
            styleText: bird.style,
            skinText: bird.skin,
            nicknameInput: chars(nickname).slice(0, 6).join(''),
            heading: alreadyMine ? '它已经住进你的小窝啦' : (takenByOther ? '这只小鸟已经有主人啦' : (alreadyHaveBird ? '你的小窝已有一位伙伴' : '给小鸟取个名字吧～')),
            buttonText: alreadyMine ? '回小窝，看看它' : (takenByOther ? '这只小鸟已经有主人啦' : '孵化并领养'),
            buttonDisabled: takenByOther,
            notice: takenByOther ? '这只小鸟已经被领养啦，如需核实归属请联系工作人员。' : (alreadyHaveBird ? ERROR_TEXT.BIRD_ALREADY_PRESENT : ''),
            noticeKind: takenByOther ? 'error' : 'info',
            retryVisible: false,
            actionNote: takenByOther ? '' : '插画为示意 · 确认领养后保存到微信账号，可换手机恢复。',
        });
    },

    load(overrideCode) {
        this.cancelLookup();
        const version = this.lookupVersion;
        const code = overrideCode !== undefined
            ? extractCodeFromText(overrideCode)
            : (entry.readBirdCode(this.entryOptions) || '');
        const nicknameInput = this.data.birdCode === code ? this.data.nicknameInput : '';
        this.bird = null;
        this.setData({
            birdCode: code, codeInput: code, ready: false, alreadyMine: false, takenByOther: false, alreadyHaveBird: false,
            osmanthusAdoption: isOsmanthus(code),
            birdName: '等待识别', cityText: '—', styleText: '—', skinText: '—',
            nicknameInput: nicknameInput, validation: '', heading: '给小鸟取个名字吧～',
            buttonText: code ? '正在读取资料…' : '请先输入或扫描领养码', buttonDisabled: true,
            notice: '', retryVisible: false, actionNote: '',
        });
        if (!code) {
            this.setData({ notice: '请输入或扫描包装盒内的领养码，识别后即可领养。', noticeKind: 'info', retryVisible: false });
            return;
        }
        if (!entry.isManufacturingCode(code)) {
            this.showLookupError('领养码格式不正确，请核对盒内编码后重试。', false);
            return;
        }
        const base = apiRoot(config.API_BASE);
        if (!base) {
            this.showLookupError('实体资料服务暂未配置。', false);
            return;
        }
        this.setData({ notice: '正在读取小鸟资料…', noticeKind: 'info' });
        const fail = () => {
            if (this.lookupVersion !== version) return;
            this.lookupTask = null;
            this.showLookupError('小鸟资料读取失败，请检查网络后重试。', true);
        };
        try {
            this.lookupTask = wx.request({
                url: base + '/birds/by-code/' + encodeURIComponent(code),
                method: 'GET',
                timeout: 10000,
                success: (response) => {
                    if (this.lookupVersion !== version) return;
                    this.lookupTask = null;
                    const bird = response.data;
                    if (response.statusCode === 404) {
                        this.showLookupError('没有查到这只实体小鸟，请核对标签链接。', false);
                    } else if (response.statusCode === 410 || (response.statusCode === 200 && bird && bird.active === false)) {
                        this.showLookupError('这只实体小鸟已停用，请联系工作人员。', false);
                    } else if (response.statusCode === 400) {
                        this.showLookupError(ERROR_TEXT.INVALID_CODE, false);
                    } else if (response.statusCode !== 200) {
                        fail();
                    } else if (!bird || bird.birdCode !== code || bird.active !== true || typeof bird.id !== 'string' || !bird.id) {
                        this.showLookupError('收到的实体资料与链接不一致，请重试。', true);
                    } else {
                        this.showBird(code, {
                            id: bird.id,
                            name: label(bird.name, label(bird.typeName, '小鸟')),
                            city: label(bird.cityName, '—'),
                            cityCode: label(bird.cityCode, ''),
                            style: label(bird.typeName, '—'),
                            skin: label(bird.skinName, '—'),
                            claimed: !!bird.claimed,
                        });
                    }
                },
                fail: fail,
            });
        } catch (error) {
            fail();
        }
    },

    switchAdoptMode(event) {
        if (this.data.submitting) return;
        const mode = event?.currentTarget?.dataset?.mode === 'catalog' ? 'catalog' : 'code';
        if (mode === this.data.adoptMode) return;
        this.cancelLookup();
        this.bird = null;
        this.selectedCharacter = null;
        this.setData({ adoptMode: mode, notice: '', validation: '', retryVisible: false, selectedPreviewUrl: '' });
        if (mode === 'catalog') {
            if (this.data.catalogBirds.length) {
                this.selectCatalogBirdById(this.data.selectedCharacterId || this.data.catalogBirds[0].id);
            } else {
                this.loadCatalogBirds(this.data.selectedCharacterId);
            }
        } else {
            this.load(this.data.codeInput || '');
        }
    },

    loadCatalogBirds(preferredId) {
        const base = apiRoot(config.API_BASE);
        if (!base) {
            this.setData({
                catalogLoading: false,
                catalogBirds: [],
                catalogPickerLabels: [],
                selectedBirdLabel: '',
                selectedBirdAvatar: '',
                selectedPreviewUrl: '',
                catalogError: '小鸟目录服务暂未配置',
                notice: '',
                retryVisible: false,
                buttonDisabled: true,
                buttonText: '暂无可领养小鸟',
            });
            return;
        }
        this.setData({
            catalogLoading: true,
            catalogError: '',
            notice: '',
            retryVisible: false,
            buttonDisabled: true,
            buttonText: '正在加载小鸟…',
        });
        wx.request({
            url: base + '/content',
            method: 'GET',
            timeout: 10000,
            success: (res) => {
                if (this.unloaded) return;
                const payload = res && res.data;
                const rawChars = Array.isArray(payload && payload.content && payload.content.characters)
                    ? payload.content.characters
                    : (Array.isArray(payload && payload.characters) ? payload.characters : []);
                const assets = payload && payload.assets;
                const list = rawChars
                    .filter(c => c && c.id && c.adoptionEnabled !== false)
                    .map(c => {
                        const name = label(c.name, '城市小鸟');
                        const city = label(c.brand && c.brand.cityName, label(c.cityName, label(c.city, '杭州')));
                        const avatar = resolveAssetUrl(assets, c.brand && c.brand.coverAssetId, base)
                            || (typeof c.avatarUrl === 'string' && c.avatarUrl.trim())
                            || (typeof c.imageUrl === 'string' && c.imageUrl.trim())
                            || '';
                        return {
                            id: c.id,
                            code: c.code || '',
                            name,
                            city,
                            pickerLabel: `${name} · ${city}`,
                            avatar,
                            osmanthus: isOsmanthus(c.code || c.name || ''),
                        };
                    });
                const pickerLabels = list.map(item => item.pickerLabel);
                this.setData({
                    catalogLoading: false,
                    catalogBirds: list,
                    catalogPickerLabels: pickerLabels,
                    catalogError: list.length ? '' : '暂无可免码领养小鸟，可切换「一物一码领养」',
                });
                if (!list.length) {
                    this.setData({
                        selectedCatalogIndex: 0,
                        selectedBirdLabel: '',
                        selectedBirdAvatar: '',
                        selectedPreviewUrl: '',
                        notice: '',
                        retryVisible: false,
                        buttonDisabled: true,
                        buttonText: '暂无可领养小鸟',
                    });
                    return;
                }
                const targetId = (preferredId && list.some(item => item.id === preferredId)) ? preferredId : list[0].id;
                this.selectCatalogBirdById(targetId);
            },
            fail: () => {
                if (this.unloaded) return;
                this.setData({
                    catalogLoading: false,
                    catalogBirds: [],
                    catalogPickerLabels: [],
                    selectedBirdLabel: '',
                    selectedBirdAvatar: '',
                    selectedPreviewUrl: '',
                    catalogError: '小鸟列表加载失败，请检查网络后重试',
                    notice: '小鸟列表加载失败，请检查网络后重试。',
                    noticeKind: 'error',
                    retryVisible: true,
                    buttonDisabled: true,
                    buttonText: '加载失败',
                });
            },
        });
    },

    handleCatalogPickerChange(event) {
        if (this.data.submitting) return;
        const idx = Number(event && event.detail && event.detail.value);
        const item = Number.isInteger(idx) ? this.data.catalogBirds[idx] : null;
        if (item && item.id) this.selectCatalogBirdById(item.id);
    },

    handleSelectCatalogBird(event) {
        if (this.data.submitting) return;
        const id = event?.currentTarget?.dataset?.id;
        if (id) this.selectCatalogBirdById(id);
    },

    selectCatalogBirdById(characterId, options) {
        const list = this.data.catalogBirds || [];
        const foundIndex = list.findIndex(b => b.id === characterId);
        const idx = foundIndex >= 0 ? foundIndex : 0;
        const item = list[idx];
        if (!item) return;
        const preserveNickname = !!(options && options.preserveNickname);
        this.selectedCharacter = item;
        const snapshot = store.snapshot()?.data?.snapshot;
        const existing = snapshot?.pets?.find(p => (p.characterId === item.id || p.diaryCharacterId === item.id) && !p.birdCode);
        const alreadyMine = !!existing;
        const nextNickname = alreadyMine
            ? existing.nickname
            : (preserveNickname && this.data.nicknameInput ? this.data.nicknameInput : item.name);
        this.setData({
            selectedCharacterId: item.id,
            selectedCatalogIndex: idx,
            selectedBirdLabel: item.pickerLabel,
            selectedBirdAvatar: item.avatar || '',
            selectedPreviewUrl: item.osmanthus ? '' : (item.avatar || ''),
            ready: true,
            alreadyMine,
            takenByOther: false,
            alreadyHaveBird: false,
            osmanthusAdoption: item.osmanthus,
            birdName: item.name,
            cityText: item.city,
            styleText: item.name,
            skinText: '免码领养',
            nicknameInput: chars(nextNickname).slice(0, 6).join(''),
            heading: alreadyMine ? '它已经住进你的小窝啦' : '给小鸟取个名字吧～',
            buttonText: alreadyMine ? '回小窝，看看它' : '免费领养这只小鸟',
            buttonDisabled: false,
            notice: '',
            noticeKind: 'info',
            retryVisible: false,
            actionNote: '无需实体编码 · 领养后保存到微信账号，可换手机恢复。',
        });
    },

    refresh() {
        if (this.unloaded) return;
        if (this.data.adoptMode === 'catalog') {
            if (this.data.selectedCharacterId && this.data.catalogBirds.length) {
                this.selectCatalogBirdById(this.data.selectedCharacterId, { preserveNickname: true });
            }
            return;
        }
        if (!this.bird || !this.data.birdCode) return;
        this.showBird(this.data.birdCode, this.bird);
    },

    handleCodeInput(event) {
        if (this.data.submitting) return;
        const raw = String(event.detail.value || '').trim();
        const normalized = extractCodeFromText(raw);
        if (normalized !== this.data.birdCode) {
            this.cancelLookup();
            this.bird = null;
            this.setData({
                codeInput: raw,
                ready: false,
                alreadyMine: false,
                takenByOther: false,
                buttonDisabled: true,
                buttonText: normalized ? '请点查询确认领养码' : '请先输入或扫描领养码',
                notice: normalized ? '领养码已修改，请点击「查询」读取对应小鸟资料。' : '请输入或扫描包装盒内的领养码，识别后即可领养。',
                noticeKind: 'info',
                retryVisible: false,
                actionNote: '',
            });
            return;
        }
        this.setData({ codeInput: raw });
    },

    handleCodeLookup() {
        if (this.data.submitting) return;
        const code = extractCodeFromText(this.data.codeInput);
        if (!code) {
            wx.showToast({ title: '请输入或扫描领养码', icon: 'none' });
            return;
        }
        this.load(code);
    },

    handleScanCode() {
        if (this.data.submitting) return;
        if (typeof wx.scanCode !== 'function') {
            wx.showToast({ title: '当前环境不支持扫码，请手动输入', icon: 'none' });
            return;
        }
        wx.scanCode({
            onlyFromCamera: false,
            success: (res) => {
                if (this.unloaded) return;
                const scanned = extractCodeFromText(res.result || res.path || '');
                if (!scanned) {
                    wx.showToast({ title: '未识别到有效领养码', icon: 'none' });
                    return;
                }
                this.load(scanned);
            },
            fail: (err) => {
                if (this.unloaded) return;
                const msg = String((err && err.errMsg) || '');
                if (msg.includes('cancel')) return;
                wx.showToast({ title: '扫码未成功，可手动输入领养码', icon: 'none' });
            },
        });
    },

    handleRetry() {
        if (!this.data.retryVisible) return;
        if (this.data.adoptMode === 'catalog') {
            this.loadCatalogBirds(this.data.selectedCharacterId);
        } else {
            this.load(this.data.birdCode || this.data.codeInput);
        }
    },

    handleBack() {
        if (this.data.submitting) return;
        this.leavePage(getCurrentPages().length > 1);
    },

    leavePage(backToPrevious) {
        if (this.unloaded || this.navigationPending) return;
        this.navigationPending = true;
        const fail = () => {
            if (this.unloaded) return;
            this.navigationPending = false;
            if (this.data.submitting) {
                this.setData({ submitting: false });
                if (this.data.adoptMode === 'catalog') {
                    this.selectCatalogBirdById(this.data.selectedCharacterId, { preserveNickname: true });
                } else if (this.bird) {
                    this.showBird(this.data.birdCode, this.bird);
                }
            }
            wx.showToast({ title: backToPrevious ? '暂时无法返回，请重试' : '小窝暂时打不开，请重试', icon: 'none' });
        };
        if (backToPrevious) {
            wx.navigateBack({ delta: 1, fail: fail });
        } else {
            wx.reLaunch({ url: '/pages/index/index', fail: fail });
        }
    },

    enterWelcomeVideo() {
        if (this.navigationPending || this.unloaded) return;
        this.navigationPending = true;
        wx.redirectTo({
            url: '/pages/nest-video/nest-video?from=adopt',
            fail: () => {
                this.navigationPending = false;
                this.leavePage(false);
            },
        });
    },

    handleInput(event) {
        if (!this.data.ready || this.data.alreadyMine || this.data.submitting) return;
        const nickname = chars(event.detail.value).slice(0, 6).join('');
        this.setData({ nicknameInput: nickname, validation: '' });
        return nickname;
    },

    handleRandom() {
        if (!this.data.ready || this.data.alreadyMine || this.data.submitting) {
            return;
        }
        const list = this.data.osmanthusAdoption ? OSMANTHUS_NAMES : SUGGESTIONS;
        const index = this.randomIndex || 0;
        this.randomIndex = index + 1;
        this.setData({ nicknameInput: list[index % list.length], validation: '' });
    },

    async ensureSignedInForAdopt() {
        const status = store.status();
        if (status && status.signedIn) return true;
        const loginRes = await store.loginWithWechat();
        if (this.unloaded) return false;
        if (loginRes && loginRes.error) {
            wx.showToast({ title: cloudUI.message(loginRes.error), icon: 'none' });
            return false;
        }
        return true;
    },

    async handleAdopt() {
        if (this.navigationPending || this.data.buttonDisabled || this.data.submitting) return;
        if (this.data.adoptMode === 'catalog') {
            if (!this.selectedCharacter) return;
            if (this.data.alreadyMine) {
                const mine = store.snapshot()?.data?.snapshot?.pets?.find(p => (p.characterId === this.selectedCharacter.id || p.diaryCharacterId === this.selectedCharacter.id) && !p.birdCode);
                if (mine) await store.selectPet(mine.petId);
                this.leavePage(false);
                return;
            }
            const nickname = String(this.data.nicknameInput || '').trim();
            const parts = chars(nickname);
            if (parts.length < 1 || parts.length > 6) {
                this.setData({ validation: '请输入 1–6 个字，也可以使用随机取名。' });
                return;
            }
            this.setData({ submitting: true, buttonDisabled: true, buttonText: '正在领养…' });
            if (!(await this.ensureSignedInForAdopt())) {
                if (!this.unloaded) this.setData({ submitting: false, buttonDisabled: false, buttonText: '免费领养这只小鸟' });
                return;
            }
            const result = await cloudUI.run(this, () => store.adoptCharacter(this.selectedCharacter.id, nickname));
            if (!result) { if (!this.unloaded) this.setData({ submitting: false, buttonDisabled: false, buttonText: '免费领养这只小鸟' }); return; }
            if (result.error) {
                this.setData({ submitting: false, buttonDisabled: false, buttonText: '免费领养这只小鸟' });
                wx.showToast({ title: cloudUI.message(result.error), icon: 'none' });
                return;
            }
            analytics.track('adopt_success', { mode: 'catalog', characterId: this.selectedCharacter.id });
            wx.showToast({ title: '领养成功，已保存到云端', icon: 'success' });
            this.adoptTimer = setTimeout(() => this.enterWelcomeVideo(), 600);
            return;
        }
        if (this.data.alreadyMine || this.data.alreadyHaveBird) {
            const mine = store.snapshot().data.snapshot.pets.find(p => p.birdId === this.bird.id);
            if (mine) await store.selectPet(mine.petId);
            this.leavePage(false);
            return;
        }
        if (!this.data.ready || !this.bird) return;
        const nickname = String(this.data.nicknameInput || '').trim();
        const parts = chars(nickname);
        if (parts.length < 1 || parts.length > 6) {
            this.setData({ validation: '请输入 1–6 个字，也可以使用随机取名。' });
            return;
        }
        this.setData({ submitting: true, buttonDisabled: true, buttonText: '正在领取…' });
        if (!(await this.ensureSignedInForAdopt())) {
            if (!this.unloaded) this.setData({ submitting: false, buttonDisabled: false, buttonText: '孵化并领养' });
            return;
        }
        const result = await cloudUI.run(this, () => store.adopt(this.bird.id, nickname));
        if (!result) { if (!this.unloaded) this.setData({ submitting: false, buttonDisabled: false }); return; }
        if (result.error === 'BIRD_ALREADY_ADOPTED' && this.bird) {
            this.bird = Object.assign({}, this.bird, { claimed: true });
            this.setData({ submitting: false });
            this.showBird(this.data.birdCode, this.bird);
            return;
        }
        if (result.error) {
            this.setData({ submitting: false, buttonDisabled: false, buttonText: '孵化并领养' });
            if (result.error === 'BIRD_ALREADY_PRESENT') this.showBird(this.data.birdCode, this.bird);
            wx.showToast({ title: cloudUI.message(result.error), icon: 'none' });
            return;
        }
        analytics.track('adopt_success', { mode: 'code', birdId: this.bird.id });
        wx.showToast({ title: '已保存到云端', icon: 'success' });
        this.adoptTimer = setTimeout(() => this.enterWelcomeVideo(), 600);
    },
}));
