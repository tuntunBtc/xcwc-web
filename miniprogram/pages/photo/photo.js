'use strict';

// 打卡合照页：交互状态机对齐 H5 src/checkin-page.js / checkin-generate.js。
// 照片全程在本机：wx.chooseMedia 选图 → Canvas 2D 合成 → USER_DATA_PATH 保存，
// 合照只保存在本机，不上传、不结算云端叽分。
const store = require('../../utils/store');
const cloudUI = require('../../utils/cloud-ui');
const album = require('../../utils/photo-album');
const model = require('../../utils/photo-model');
const photoAi = require('../../utils/photo-ai-model');
let travelApi = null;
try { travelApi = require('../../utils/travel-api'); } catch (_) {}
let soundPrefs = null;
try { soundPrefs = require('../../utils/sound-prefs'); } catch (_) {}
const diaryPhotoStore = require('../../utils/diary-photo-store');
const analytics = require('../../utils/analytics');
const safeArea = require('../../utils/safe-area');

const { isOsmanthus } = require('../../utils/bird-preview-art');

const ASSET = '/pages/photo/assets/';
const PHOTO_FIT = ['cover', 'contain'];
const PHOTO_FIT_NAMES = ['铺满画面', '完整显示'];
const LOCATION_DEFAULT = '山野之间';
const CANVAS_ERROR = '合照画布暂时不可用，请重新加载。当前编辑会保留。';
const ASSET_ERROR = '合照素材暂时无法加载。照片会保留，请重新加载后继续。';
const LONG_PRESS_SAVE = '请长按合照，选择「存储图像」或「保存图片」。';
const ALBUM_SAVE_HINT = '点击保存后会写入系统相册，也可以长按合照保存。';

// 调试期无公开小鸟目录；H5 由 /bird/v1/checkin-catalog 提供未领取款式，这里用
// 固定的「未领取」占位，明确不可选，不按编码前缀伪造实体。
const LOCKED_BIRDS = [
    { id: 'catalog:xiaohuangying', name: '小黄莺', adopted: false },
    { id: 'catalog:guihua', name: '桂花小鸟', adopted: false, osmanthus: true },
    { id: 'catalog:fengyin', name: '枫音雀', adopted: false },
];

function bottomInsetRpx() {
    try {
        const info = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync();
        const width = info.windowWidth || 375;
        const screenHeight = info.screenHeight || 0;
        const area = info.safeArea;
        if (!area || typeof area.bottom !== 'number' || !screenHeight) return 0;
        const inset = screenHeight - area.bottom;
        return inset > 0 ? Math.round((inset * 750) / width) : 0;
    } catch (error) {
        return 0;
    }
}

function dims(image) {
    return {
        w: image.width || image.naturalWidth || 1000,
        h: image.height || image.naturalHeight || 1010,
    };
}

function mediaErrorMessage(error) {
    return String((error && error.errMsg) || '').toLowerCase();
}

function privacyErrorHint(error, message) {
    const errno = Number(error && error.errno);
    if (errno === 112 || /privacy.*(?:not declared|not configured|api banned)|scope is not declared/.test(message)) {
        return '小程序暂时无法使用这项隐私权限，请联系运营人员。';
    }
    // 103 也可能和相册、相机等权限的拒绝信息一起返回，优先保留该权限的恢复路径。
    if (errno === 104 || message.includes('privacy') || (errno === 103 && !isMediaPermissionError(message))) {
        return '如需继续，请稍后重试，并按微信提示同意隐私保护指引。';
    }
    return '';
}

function isMediaPermissionError(message) {
    return /\b(?:auth(?:orize|orization)?|system|permission)[ :]*(?:deny|denied|fail)|\bnot authorized\b/.test(message);
}

function systemAlbumAuthorization() {
    if (typeof wx.getAppAuthorizeSetting !== 'function') return '';
    try {
        const settings = wx.getAppAuthorizeSetting();
        return settings && settings.albumAuthorized;
    } catch (error) {
        return '';
    }
}

Page(cloudUI.page({
    data: {
        navTop: 44,
        navHeight: 36,
        topInset: 176,
        viewportHeight: 1334,
        toastBottom: 240,
        viewerBottomInset: 24,
        canvasHeightRpx: 560,
        points: 0,
        birds: [],
        selectedCount: 0,
        selectedSummary: '选一位小伙伴，一起出发吧',
        noBirds: true,
        dataError: '',
        assetError: '',
        albumError: '',
        styles: [],
        uploaded: false,
        uploadThumb: '',
        location: LOCATION_DEFAULT,
        editorOpen: false,
        previewTitle: '看看合照效果',
        previewBadge: '示例',
        photoFitIndex: 0,
        photoFitName: PHOTO_FIT_NAMES[0],
        photoFitOptions: PHOTO_FIT_NAMES,
        showPhotoPositionX: false,
        showPhotoPositionY: false,
        photoX: 50,
        photoY: 50,
        activeIndex: 0,
        activeNames: [],
        activeName: '',
        size: 34,
        sizeValue: '34',
        selectionVisible: false,
        selectionBox: { left: 0, top: 0, width: 0, height: 0 },
        generateText: '生成并收藏',
        generateDisabled: true,
        generateCanChoosePhoto: false,
        generateCanManageAlbum: false,
        aiGenerating: false,
        downloadDisabled: true,
        draftNote: '切换页面会保留当前编辑内容；关闭小程序后不保留。',
        albumTotal: 0,
        albumCapacityText: '已用 0 / 30 张',
        albumEntries: [],
        albumHasMore: false,
        albumRemaining: 0,
        albumExpanded: false,
        albumManaging: false,
        viewAllVisible: false,
        viewAllText: '',
        manageVisible: false,
        manageText: '管理合照',
        albumFullVisible: false,
        albumFoot: '还没有合照，和小鸟一起收藏第一张回忆吧',
        deleteConfirm: false,
        deleteTitle: '删除这张合照？',
        deleteStatus: '',
        deletePending: false,
        viewer: null,
        viewerSavePending: '',
        toast: '',
    },

    onLoad() {
        this.toastTimer = null;
        this.frameTimer = null;
        this.audio = null;
        this.canvasVersion = 0;
        this.pageReady = false;
        this.unloaded = false;
        this.resetCanvas();
        this.photoPath = '';
        this.uploaded = false;
        this.birds = [];
        this.selected = [];
        this.selectionOwner = null;
        this.poses = {};
        this.active = null;
        this.style = 0;
        this.photoFit = 'cover';
        this.photoX = 50;
        this.photoY = 50;
        this.ready = false;
        this.busy = false;
        this.choosingPhoto = false;
        this.readingPhoto = false;
        this.dirty = true;
        this.albumAvailable = false;
        this.albumLoading = false;
        this.albumTotal = 0;
        this.albumVisibleLimit = 4;
        this.albumCacheBusy = false;
        this.cloudPhotoOwner = store.status().userId;
        this.entries = [];
        this.pendingSubmission = null;
        this.deleteEntry = null;
        this.deleteBusy = false;

        this.updateViewport();
        this.setData({
            styles: model.STYLES.map(function (item, index) {
                return { name: item.name, thumb: ASSET + 'style-' + index + '.webp', selected: index === 0 };
            }),
        });
        this.loadBirds();
        this.loadAlbum();
        this.syncGenerate();
    },

    onReady() {
        this.pageReady = true;
        if (this.data.editorOpen) {
            this.prepareCanvasImages();
        }
    },

    onShow() {
        this.refreshPoints();
        this.loadBirds();
        if (this.resumeDraw) {
            this.resumeDraw = false;
            this.update(false);
        } else {
            this.syncGenerate();
        }
    },

    onResize() {
        this.updateViewport();
        if (!this.canvas) return;
        this.clearGesture();
        const version = this.canvasVersion;
        wx.createSelectorQuery().in(this).select('#preview').fields({ size: true }).exec((res) => {
            const item = res && res[0];
            if (version === this.canvasVersion && item && item.width && item.height) {
                this.canvasSize = { width: item.width, height: item.height };
            }
        });
    },

    updateViewport() {
        const bottomInset = bottomInsetRpx();
        const rect = typeof wx.getMenuButtonBoundingClientRect === 'function' ? wx.getMenuButtonBoundingClientRect() : null;
        this.setData({
            navTop: rect && rect.height > 0 ? rect.top : 44,
            navHeight: rect && rect.height > 0 ? rect.height : 36,
            topInset: safeArea.readTopInsetRpx(),
            viewportHeight: safeArea.readViewportRpx(),
            toastBottom: 149 + bottomInset + 48,
            viewerBottomInset: Math.max(24, bottomInset),
        });
    },

    onHide() {
        this.clearGesture();
        if (this.frameTimer) this.resumeDraw = true;
        this.saveDraft();
        this.clearTimers();
        if (this.data.toast) this.setData({ toast: '' });
        if (this.audio) {
            try { this.audio.stop(); } catch (error) { /* ignore */ }
        }
    },

    onUnload() {
        this.saveDraft();
        this.unloaded = true;
        this.clearTimers();
        this.resetCanvas();
        if (this.audio) {
            try { this.audio.destroy(); } catch (error) { /* ignore */ }
            this.audio = null;
        }
    },

    clearTimers() {
        if (this.toastTimer) { clearTimeout(this.toastTimer); this.toastTimer = null; }
        if (this.frameTimer) { clearTimeout(this.frameTimer); this.frameTimer = null; }
        this.stopAiShutterLoop();
    },

    noop() {},

    onQuickCapture() {
        if (this.unloaded || this.busy || this.choosingPhoto || this.readingPhoto || this.data.aiGenerating) return;
        const account = store.status()?.userId || store.snapshot()?.data?.snapshot?.userId || '';
        if (!account) {
            this.showToast('请先回小窝登录微信后再拍照打卡');
            return;
        }
        if (typeof wx.chooseMedia !== 'function') {
            this.showToast('当前微信版本不支持拍照或选图，请更新微信后重试');
            return;
        }
        const request = {};
        this.choosingPhoto = request;
        const finish = handler => result => {
            if (this.choosingPhoto !== request) return;
            this.choosingPhoto = false;
            if (!this.unloaded) handler(result);
        };
        wx.chooseMedia({
            count: 1,
            mediaType: ['image'],
            sourceType: ['camera', 'album'],
            sizeType: ['original'],
            success: finish(res => {
                const file = res && res.tempFiles && res.tempFiles[0];
                if (!file || !file.tempFilePath) {
                    this.showToast('没有打开照片，请再试一次');
                    return;
                }
                if (file.size && Number(file.size) > 15 * 1024 * 1024) {
                    this.showToast('照片超过 15 MB，换一张小一点的吧');
                    return;
                }
                const launchAi = (width, height) => {
                    if (this.unloaded) return;
                    this.photoPath = file.tempFilePath;
                    this.photo = { width: width || 0, height: height || 0 };
                    this.uploaded = true;
                    this.setData({ uploaded: true, uploadThumb: file.tempFilePath });
                    this.onGenerateAiDoodle();
                };
                if (typeof wx.getImageInfo === 'function') {
                    wx.getImageInfo({
                        src: file.tempFilePath,
                        success: info => launchAi(info && info.width, info && info.height),
                        fail: () => launchAi(0, 0),
                    });
                } else {
                    launchAi(0, 0);
                }
            }),
            fail: finish(error => {
                const message = mediaErrorMessage(error);
                if (message.includes('cancel')) return;
                const privacyHint = privacyErrorHint(error, message);
                if (privacyHint) this.showToast(privacyHint);
                else if (isMediaPermissionError(message)) this.showToast('请检查相册或相机权限后再试');
                else this.showToast('没有打开照片，请再试一次');
            }),
        });
    },

    onOpenAr() {
        const firstSelected = Array.isArray(this.selected) && this.selected.length ? this.selected[0] : '';
        const query = firstSelected ? ('?birdId=' + encodeURIComponent(firstSelected)) : '';
        wx.navigateTo({ url: '/pages/nest-ar/nest-ar' + query });
    },

    // ---------- 顶部与提示 ----------
    onBack() {
        if (this.unloaded || this.backPending) return;
        this.backPending = true;
        wx.navigateBack({
            fail: () => {
                if (this.unloaded) return;
                wx.switchTab({
                    url: '/pages/index/index',
                    fail: () => {
                        if (this.unloaded) return;
                        this.backPending = false;
                        this.showToast('返回失败，请重试');
                    },
                });
            },
        });
    },

    onPoints() {
        this.showToast('云端叽分：' + this.pointsNow() + '；合照不发放叽分');
    },

    pointsNow() {
        const result = store.snapshot();
        const snapshot = result.data && result.data.snapshot;
        return snapshot ? snapshot.points : this.data.points;
    },

    refreshPoints() {
        this.setData({ points: this.pointsNow() });
    },

    showToast(text) {
        if (this.toastTimer) clearTimeout(this.toastTimer);
        this.setData({ toast: text });
        const page = this;
        this.toastTimer = setTimeout(function () {
            page.setData({ toast: '' });
            page.toastTimer = null;
        }, 2800);
    },

    // ---------- 小鸟名单 ----------
    loadBirds() {
        const owner = store.status().userId;
        if (this.cloudPhotoOwner !== owner) {
            this.cloudPhotoOwner = owner;
            this.pendingSubmission = null; this.photoPath = ''; this.uploaded = false;
            this.selected = []; this.selectionOwner = null; this.poses = {}; this.active = null;
            this.resetCanvas();
            this.setData({ viewer: null, editorOpen: false, uploaded: false });
            this.loadAlbum();
        }
        const result = store.snapshot();
        const snap = result.data ? result.data.snapshot : null;
        if (!snap) {
            this.setData({ dataError: '小鸟资料暂时无法读取，请重试。已收藏的合照仍可在下方查看。', noBirds: true });
            this.ready = false;
            return;
        }
        let ipCovers = {};
        try {
            const raw = wx.getStorageSync('xcwh_ip_covers_v1');
            if (raw && typeof raw === 'object') ipCovers = raw;
        } catch (_) {}
        const birds = snap.pets.map(p => {
            const characterId = p.diaryCharacterId || p.characterId || '';
            return {
                id: p.petId,
                name: p.nickname,
                adopted: true,
                osmanthus: isOsmanthus(p.birdCode),
                characterId,
                avatar: ipCovers[characterId] || '',
            };
        });
        for (let i = 0; i < LOCKED_BIRDS.length; i += 1) birds.push(LOCKED_BIRDS[i]);
        this.birds = birds;
        const owned = birds.filter(function (bird) { return bird.adopted; });
        const ownerId = snap.userId + ':' + snap.petId;
        const firstLoad = this.selectionOwner === null;
        const ownerChanged = this.selectionOwner !== ownerId;
        const previous = this.selected.filter(function (id) {
            return owned.some(function (bird) { return bird.id === id; });
        });
        // 同一只小鸟保持手动取消的空选择。只有首次读到或更换领养记录时默认选中。
        this.selected = ownerChanged ? (owned.some(bird => bird.id === snap.petId) ? [snap.petId] : []) : previous;
        this.selectionOwner = ownerId;
        this.poses = model.reconcilePoses(this.selected, this.poses);
        this.active = this.selected.indexOf(this.active) >= 0 ? this.active : (this.selected[0] || null);
        this.ready = true;
        this.setData({
            birds: this.birdCards(),
            selectedCount: this.selected.length,
            selectedSummary: this.selectionSummary(),
            noBirds: !snap.hasBird,
            points: snap.points,
            dataError: '',
        });
        if (firstLoad) this.restoreDraft();
        else if (ownerChanged) this.update();
    },

    birdCards() {
        const selected = this.selected;
        return this.birds.map(function (bird) {
            return {
                id: bird.id,
                name: bird.name,
                adopted: bird.adopted,
                osmanthus: !!bird.osmanthus,
                avatar: bird.avatar || (bird.osmanthus ? '/assets/nest/osmanthus-preview.webp' : '/pages/photo/assets/bird.webp'),
                selected: selected.indexOf(bird.id) >= 0,
            };
        });
    },

    birdName(id) {
        for (let i = 0; i < this.birds.length; i += 1) {
            if (this.birds[i].id === id) return this.birds[i].name;
        }
        return '';
    },

    selectionSummary() {
        if (!this.selected.length) return '选一位小伙伴，一起出发吧';
        const names = [];
        for (let i = 0; i < this.selected.length; i += 1) names.push(this.birdName(this.selected[i]));
        return '已选 ' + names.join('、');
    },

    onRetryData() {
        this.loadBirds();
        this.syncGenerate();
    },

    onBirdTap(event) {
        if (this.busy) return;
        const id = event.currentTarget.dataset.id;
        const result = model.chooseBird(this.selected, id, this.birds);
        if (result.error) { this.showToast(result.error); return; }
        this.selected = result.selected;
        this.poses = model.reconcilePoses(this.selected, this.poses);
        this.active = this.selected.indexOf(this.active) >= 0 ? this.active : (this.selected[this.selected.length - 1] || null);
        if (result.selected.indexOf(id) >= 0) this.active = id;
        this.setData({
            birds: this.birdCards(),
            selectedCount: this.selected.length,
            selectedSummary: this.selectionSummary(),
        });
        this.scheduleUpdate();
    },

    // ---------- 选图 ----------
    onChoosePhoto() {
        if (this.unloaded || this.busy || this.choosingPhoto || this.readingPhoto) return;
        if (typeof wx.chooseMedia !== 'function') {
            this.showToast('当前微信版本不支持选图，请更新微信后重试');
            return;
        }
        const request = {};
        this.choosingPhoto = request;
        const finish = handler => result => {
            if (this.choosingPhoto !== request) return;
            this.choosingPhoto = false;
            if (!this.unloaded) handler(result);
        };
        const fail = finish(error => {
            const message = mediaErrorMessage(error);
            if (message.includes('cancel')) return;
            const privacyHint = privacyErrorHint(error, message);
            if (privacyHint) {
                this.showToast(privacyHint);
            } else if (isMediaPermissionError(message)) {
                this.showToast('请检查手机和小程序设置中的相册、相机权限，再试一次');
            } else {
                this.showToast('没有打开照片，请再试一次');
            }
        });
        try {
            wx.chooseMedia({
                count: 1,
                mediaType: ['image'],
                sourceType: ['album', 'camera'],
                sizeType: ['original'],
                success: finish(res => {
                    const file = res && res.tempFiles && res.tempFiles[0];
                    if (file && file.tempFilePath) this.readPhoto(file);
                    else this.showToast('没有打开照片，请再试一次');
                }),
                fail,
                complete: fail,
            });
        } catch (error) {
            fail(error);
        }
    },

    async readPhoto(file) {
        if (this.unloaded || this.busy || this.readingPhoto || !file || !file.tempFilePath) return;
        const name = String(file.tempFilePath).toLowerCase();
        const isImage = file.fileType ? file.fileType === 'image' : /\.(jpe?g|png|webp|heic|heif)$/.test(name);
        if (!isImage) {
            this.showToast('请选择手机拍摄的照片或 JPG、PNG、WEBP 图片');
            return;
        }
        if (file.size && Number(file.size) > 15 * 1024 * 1024) {
            this.showToast('照片超过 15 MB，换一张小一点的吧');
            return;
        }
        this.readingPhoto = true;
        this.clearGesture();
        this.syncGenerate();
        this.showToast('正在读取照片…');
        const version = this.canvasVersion;
        try {
            // 先挂载画布再解码。已经打开时复用当前画布，让旧照片和构图在换图期间继续显示。
            if (!this.data.editorOpen) {
                await new Promise((resolve) => this.setData({ editorOpen: true }, resolve));
            }
            if (version !== this.canvasVersion) return;
            if (this.canvasPreparation) await this.canvasPreparation;
            if (version !== this.canvasVersion) return;
            const ready = await this.initCanvas();
            if (version !== this.canvasVersion) return;
            if (!ready) {
                this.setData({ assetError: CANVAS_ERROR });
                this.showToast(CANVAS_ERROR);
                return;
            }
            const photo = await this.loadCanvasImage(this.canvas, file.tempFilePath, true);
            if (version !== this.canvasVersion) return;

            this.photo = photo;
            this.photoPath = file.tempFilePath;
            this.uploaded = true;
            this.photoX = 50;
            this.photoY = 50;
            this.dirty = true;
            this.pendingSubmission = null;
            this.setData({ uploaded: true, uploadThumb: file.tempFilePath });
            const prepared = await this.prepareCanvasImages();
            if (version === this.canvasVersion) {
                this.showToast(prepared ? '照片就位！可以拖动每只小鸟调整位置' : ASSET_ERROR);
            }
        } catch (error) {
            if (version !== this.canvasVersion) return;
            this.showToast('照片没能打开，可能文件损坏或格式暂不支持，请换一张照片重试');
            if (this.canvas && !this.canvasReady) await this.prepareCanvasImages();
        } finally {
            if (version === this.canvasVersion) {
                this.readingPhoto = false;
                this.syncPhotoControls();
                this.syncGenerate();
            }
        }
    },

    // ---------- Canvas ----------
    resetCanvas() {
        // 编辑器开合会销毁并重建 <canvas>：旧节点 createImage() 出的图片不能跨节点复用。
        this.canvasVersion += 1;
        this.canvas = null;
        this.ctx = null;
        this.canvasPromise = null;
        this.canvasPreparation = null;
        this.canvasSize = null;
        this.photo = null;
        this.birdImage = null;
        this.exampleImage = null;
        this.canvasReady = false;
        this.canvasLoading = false;
        this.clearGesture();
    },

    async initCanvas() {
        if (this.canvas) return true;
        if (this.canvasPromise) return this.canvasPromise;
        const version = this.canvasVersion;
        const pending = new Promise((resolve) => {
            wx.createSelectorQuery().in(this).select('#preview').fields({ node: true, size: true })
                .exec((res) => resolve(res && res[0]));
        }).then((item) => {
            if (version !== this.canvasVersion || !item || !item.node || !item.width || !item.height) return false;
            const canvas = item.node;
            canvas.width = model.CANVAS_W;
            canvas.height = model.CANVAS_H;
            const ctx = canvas.getContext('2d');
            if (!ctx) return false;
            this.canvas = canvas;
            this.ctx = ctx;
            this.canvasSize = { width: item.width, height: item.height };
            return true;
        }).catch(() => false);
        this.canvasPromise = pending;
        try {
            return await pending;
        } finally {
            if (this.canvasPromise === pending) this.canvasPromise = null;
        }
    },

    loadCanvasImage(canvas, path, direct) {
        return new Promise(function (resolve, reject) {
            const image = canvas.createImage();
            image.onload = function () { resolve(image); };
            image.onerror = function () { reject(new Error('图片无法解码')); };
            if (!direct && path.charAt(0) === '/') {
                // 包内资源先经 getImageInfo 换成本地路径，兼容 Canvas 2D 的 Image.src。
                wx.getImageInfo({
                    src: path,
                    success: function (res) { image.src = res.path; },
                    fail: function () { image.src = path; },
                });
            } else {
                image.src = path;
            }
        });
    },

    prepareCanvasImages() {
        if (this.unloaded || !this.data.editorOpen) return;
        if (this.canvasPreparation) return this.canvasPreparation;
        const version = this.canvasVersion;
        this.canvasLoading = true;
        this.canvasReady = false;
        this.syncGenerate();
        const pending = this.initCanvas().then(async (ready) => {
            if (version !== this.canvasVersion) return false;
            if (!ready) {
                this.setData({ assetError: CANVAS_ERROR });
                return false;
            }
            const canvas = this.canvas;
            const bird = this.birdImage || await this.loadCanvasImage(canvas, ASSET + 'bird.webp');
            const backdrop = this.uploaded
                ? this.photo || await this.loadCanvasImage(canvas, this.photoPath, true)
                : this.exampleImage || await this.loadCanvasImage(canvas, ASSET + 'example.webp');
            if (version !== this.canvasVersion) return false;
            this.birdImage = bird;
            if (this.uploaded) this.photo = backdrop;
            else this.exampleImage = backdrop;
            this.canvasReady = true;
            this.setData({ assetError: '' });
            return true;
        }).catch(() => {
            if (version === this.canvasVersion) this.setData({ assetError: ASSET_ERROR });
            return false;
        }).finally(() => {
            if (version !== this.canvasVersion) return;
            this.canvasPreparation = null;
            this.canvasLoading = false;
            if (this.canvasReady) {
                this.update(false);
            } else {
                this.render();
                this.syncSelection();
                this.syncGenerate();
                this.saveDraft();
            }
        });
        this.canvasPreparation = pending;
        return pending;
    },

    onRetryAssets() {
        if (!this.busy && !this.readingPhoto) return this.prepareCanvasImages();
    },

    birdRatio() {
        if (!this.birdImage) return 1;
        const box = dims(this.birdImage);
        return box.h / box.w;
    },

    render() {
        const ctx = this.ctx;
        if (!ctx) return;
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalAlpha = 1;
        ctx.fillStyle = '#fffdf4';
        ctx.fillRect(0, 0, model.CANVAS_W, model.CANVAS_H);
        const image = this.uploaded ? this.photo : this.exampleImage;
        if (image) {
            const box = dims(image);
            const frame = model.photoPlacement(box.w, box.h, this.photoFit, this.photoX, this.photoY);
            ctx.save();
            ctx.beginPath();
            ctx.rect(model.FRAME.x, model.FRAME.y, model.FRAME.w, model.FRAME.h);
            ctx.clip();
            ctx.drawImage(image, frame.x, frame.y, frame.width, frame.height);
            if (this.style !== 0) {
                try {
                    const pixels = ctx.getImageData(model.FRAME.x, model.FRAME.y, model.FRAME.w, model.FRAME.h);
                    model.applyFilter(pixels.data, this.style);
                    ctx.putImageData(pixels, model.FRAME.x, model.FRAME.y);
                } catch (error) { /* 低版本不支持像素读回时退回无滤镜 */ }
            }
            ctx.restore();
            if (this.birdImage) {
                const ratio = this.birdRatio();
                for (let i = 0; i < this.selected.length; i += 1) {
                    const pose = this.poses[this.selected[i]];
                    if (!pose) continue;
                    const rect = model.rectFor(pose, ratio);
                    ctx.save();
                    try {
                        ctx.shadowColor = 'rgba(38,49,30,.22)';
                        ctx.shadowBlur = 14;
                        ctx.shadowOffsetY = 7;
                    } catch (error) { /* ignore */ }
                    ctx.drawImage(this.birdImage, rect.x, rect.y, rect.w, rect.h);
                    ctx.restore();
                }
            }
        }
        const label = String(this.data.location || '').trim() || '在路上';
        ctx.fillStyle = '#556744';
        ctx.font = '30px "Noto Serif SC", serif';
        ctx.textAlign = 'left';
        ctx.fillText('⌖ ' + label, 55, 915);
        ctx.fillStyle = '#b19d78';
        ctx.font = '16px Georgia';
        ctx.textAlign = 'right';
        ctx.fillText('A LITTLE MOMENT WITH YOU', 944, 915);
        ctx.textAlign = 'left';
        ctx.fillStyle = '#9b9e88';
        ctx.font = '15px Georgia';
        ctx.fillText('BIRD & BEYOND', 55, 962);
        ctx.textAlign = 'right';
        ctx.fillText('OUR TRAVEL DIARY', 944, 962);
        ctx.textAlign = 'left';
    },

    update(markDirty) {
        if (this.frameTimer) { clearTimeout(this.frameTimer); this.frameTimer = null; }
        if (markDirty !== false) {
            this.dirty = true;
            this.pendingSubmission = null;
        }
        const ratio = this.birdRatio();
        for (let i = 0; i < this.selected.length; i += 1) {
            const pose = this.poses[this.selected[i]];
            if (pose) model.constrain(pose, ratio);
        }
        this.render();
        this.syncSelection();
        this.syncPhotoControls();
        this.setData({
            previewBadge: this.uploaded ? (this.dirty ? '编辑中' : '已收藏') : '示例',
            previewTitle: this.uploaded ? '调整我们的合照' : '看看合照效果',
        });
        this.syncGenerate();
        this.saveDraft();
    },

    scheduleUpdate() {
        this.dirty = true;
        this.pendingSubmission = null;
        this.syncGenerate();
        if (this.frameTimer) return;
        const page = this;
        this.frameTimer = setTimeout(function () { page.frameTimer = null; page.update(); }, 16);
    },

    flushUpdate() {
        if (this.frameTimer) this.update();
    },

    syncSelection() {
        const active = this.active;
        const pose = active ? this.poses[active] : null;
        const hasImage = !!(this.uploaded ? this.photo : this.exampleImage);
        const patch = {
            selectionVisible: !!(active && pose && hasImage && this.data.editorOpen),
            activeName: active ? this.birdName(active) : '',
            activeIndex: Math.max(0, this.selected.indexOf(active)),
            activeNames: this.selected.map((id) => this.birdName(id)),
            size: pose ? Math.round(pose.size) : 34,
            sizeValue: String(pose ? Math.round(pose.size) : 34),
        };
        if (pose) {
            const rect = model.rectFor(pose, this.birdRatio());
            patch.selectionBox = {
                left: rect.x / 10,
                top: rect.y / 10.1,
                width: rect.w / 10,
                height: rect.h / 10.1,
            };
        }
        this.setData(patch);
    },

    syncPhotoControls() {
        const image = this.uploaded ? this.photo : this.exampleImage;
        const box = image ? dims(image) : null;
        const frame = box ? model.photoPlacement(box.w, box.h, this.photoFit, this.photoX, this.photoY) : null;
        this.setData({
            photoFitIndex: this.photoFit === 'contain' ? 1 : 0,
            photoFitName: PHOTO_FIT_NAMES[this.photoFit === 'contain' ? 1 : 0],
            photoX: this.photoX,
            photoY: this.photoY,
            showPhotoPositionX: !!(this.uploaded && this.photoFit === 'cover' && frame && frame.horizontal),
            showPhotoPositionY: !!(this.uploaded && this.photoFit === 'cover' && frame && frame.vertical),
        });
    },

    syncGenerate() {
        const hasBird = this.birds.some(function (bird) { return bird.adopted; });
        const state = model.generateState({
            ready: this.ready,
            canvasReady: this.canvasReady,
            canvasLoading: this.canvasLoading,
            hasBird: hasBird,
            selectedCount: this.selected.length,
            uploaded: this.uploaded,
            dirty: this.dirty,
            albumAvailable: this.albumAvailable,
            albumLoading: this.albumLoading,
            albumTotal: this.albumTotal,
            busy: this.busy,
            readingPhoto: this.readingPhoto,
        });
        this.setData({
            generateText: state.text,
            generateDisabled: state.disabled,
            generateCanManageAlbum: state.canManageAlbum,
            generateCanChoosePhoto: this.ready && hasBird && this.selected.length > 0 &&
                !this.uploaded && !this.busy && !this.readingPhoto,
            downloadDisabled: !(this.ready && this.canvasReady && this.uploaded && !this.busy && !this.readingPhoto),
            points: this.pointsNow(),
        });
    },

    // ---------- 控件 ----------
    onPrimaryAction() {
        if (this.data.generateCanChoosePhoto) {
            this.onChoosePhoto();
            return;
        }
        if (this.data.generateCanManageAlbum) {
            this.onManageFull();
            return;
        }
        return this.onGenerate();
    },

    toggleEditor() {
        if (this.busy || this.readingPhoto) return;
        const open = !this.data.editorOpen;
        this.resetCanvas();
        const version = this.canvasVersion;
        if (open) {
            this.setData({ editorOpen: true }, () => {
                if (version === this.canvasVersion) this.prepareCanvasImages();
            });
        } else {
            this.setData({ editorOpen: false });
            this.syncGenerate();
        }
    },

    onStyleTap(event) {
        if (this.busy) return;
        const index = Number(event.currentTarget.dataset.index);
        if (index < 0 || index >= model.STYLES.length) return;
        this.style = index;
        const styles = this.data.styles.map(function (item, i) {
            return { name: item.name, thumb: item.thumb, selected: i === index };
        });
        this.setData({ styles: styles });
        this.scheduleUpdate();
    },

    onLocationInput(event) {
        this.setData({ location: event.detail.value });
        this.scheduleUpdate();
    },

    onPhotoFitChange(event) {
        const index = Number(event.detail.value) === 1 ? 1 : 0;
        this.photoFit = PHOTO_FIT[index];
        this.update();
    },

    onPhotoXChange(event) {
        this.photoX = Number(event.detail.value);
        this.scheduleUpdate();
    },

    onPhotoYChange(event) {
        this.photoY = Number(event.detail.value);
        this.scheduleUpdate();
    },

    onActiveBirdChange(event) {
        const index = Number(event.detail.value);
        if (index >= 0 && index < this.selected.length) {
            this.active = this.selected[index];
            this.syncSelection();
            this.saveDraft();
        }
    },

    setSize(value) {
        if (!this.active || this.busy) return;
        const pose = this.poses[this.active];
        if (!pose) return;
        pose.size = Math.max(12, Math.min(55, Number(value)));
        model.constrain(pose, this.birdRatio());
        this.scheduleUpdate();
    },

    onSizeChange(event) { this.setSize(event.detail.value); },
    onSmaller() { this.setSize((this.poses[this.active] || { size: 34 }).size - 3); },
    onLarger() { this.setSize((this.poses[this.active] || { size: 34 }).size + 3); },

    onResetBird() {
        if (this.busy || !this.active) return;
        this.poses = model.resetPose(this.selected, this.poses, this.active);
        this.update();
    },

    // ---------- 触摸：拖动 / 双指缩放 ----------
    point(touch, viewport) {
        // CanvasTouch 的 x/y 相对画布本身，不受页面滚动影响；显示尺寸与导出像素分开。
        if (!this.canvasSize) return null;
        if (!Number.isFinite(touch.x) || !Number.isFinite(touch.y)) {
            if (!viewport || !Number.isFinite(touch.clientX) || !Number.isFinite(touch.clientY)) return null;
            return {
                x: (touch.clientX - viewport.left) * model.CANVAS_W / viewport.width,
                y: (touch.clientY - viewport.top) * model.CANVAS_H / viewport.height,
            };
        }
        return {
            x: touch.x * model.CANVAS_W / this.canvasSize.width,
            y: touch.y * model.CANVAS_H / this.canvasSize.height,
        };
    },

    clearGesture() {
        this.pointers = {};
        this.gesture = null;
        this.gestureViewport = null;
        this.pendingGestureViewport = null;
    },

    hit(point) {
        const ratio = this.birdRatio();
        for (let i = this.selected.length - 1; i >= 0; i -= 1) {
            const id = this.selected[i];
            const pose = this.poses[id];
            if (!pose) continue;
            const rect = model.rectFor(pose, ratio);
            if (point.x >= rect.x && point.x <= rect.x + rect.w && point.y >= rect.y && point.y <= rect.y + rect.h) return id;
        }
        return null;
    },

    startGesture() {
        const keys = Object.keys(this.pointers);
        const points = keys.map((key) => this.pointers[key]);
        if (!this.active || !points.length) { this.gesture = null; return; }
        const pose = this.poses[this.active];
        if (!pose) { this.gesture = null; return; }
        const copy = { cx: pose.cx, cy: pose.cy, size: pose.size };
        if (points.length >= 2) {
            this.gesture = {
                type: 'pinch',
                pose: copy,
                distance: Math.max(1, Math.sqrt(Math.pow(points[0].x - points[1].x, 2) + Math.pow(points[0].y - points[1].y, 2))),
                mid: { x: (points[0].x + points[1].x) / 2, y: (points[0].y + points[1].y) / 2 },
            };
        } else {
            this.gesture = { type: this.hit(points[0]) === this.active ? 'drag' : 'pending', pose: copy, start: points[0] };
        }
    },

    onTouchStart(event) {
        if (this.busy || this.readingPhoto || !this.canvasReady) return;
        const touches = event.touches || [];
        if (!touches.length) return;
        if (this.point(touches[0])) {
            this.beginTouch(touches);
            return;
        }
        if (!Number.isFinite(touches[0].clientX) || !Number.isFinite(touches[0].clientY)) return;

        // 只提供视口坐标时，按本次触摸时画布的位置转换，避免页面滚动后沿用旧位置。
        const pending = {};
        this.pendingGestureViewport = pending;
        wx.createSelectorQuery().in(this).select('#preview').boundingClientRect().exec((res) => {
            if (this.pendingGestureViewport !== pending) return;
            this.pendingGestureViewport = null;
            if (this.busy || this.readingPhoto || !this.canvasReady) return;
            const viewport = res && res[0];
            if (!viewport || !Number.isFinite(viewport.left) || !Number.isFinite(viewport.top) ||
                !(viewport.width > 0) || !(viewport.height > 0)) {
                this.clearGesture();
                return;
            }
            this.beginTouch(touches, viewport);
            if (pending.move) this.onTouchMove({ touches: pending.move });
        });
    },

    beginTouch(touches, viewport) {
        const first = this.point(touches[0], viewport);
        if (!first) return;
        const hitId = Object.keys(this.pointers).length ? null : this.hit(first);
        this.clearGesture();
        this.gestureViewport = viewport;
        for (let i = 0; i < touches.length && i < 2; i += 1) {
            const point = this.point(touches[i], viewport);
            if (point) this.pointers[touches[i].identifier] = point;
        }
        if (hitId) this.active = hitId;
        this.syncSelection();
        this.startGesture();
    },

    onTouchMove(event) {
        const touches = event.touches || [];
        if (this.busy || this.readingPhoto || !this.canvasReady) return;
        if (this.pendingGestureViewport) {
            this.pendingGestureViewport.move = touches;
            return;
        }
        if (!Object.keys(this.pointers).length) return;
        for (let i = 0; i < touches.length && i < 2; i += 1) {
            const key = touches[i].identifier;
            const point = this.point(touches[i], this.gestureViewport);
            if (point && Object.prototype.hasOwnProperty.call(this.pointers, key)) this.pointers[key] = point;
        }
        const gesture = this.gesture;
        if (!gesture || !this.active || gesture.type === 'pending') return;
        const keys = Object.keys(this.pointers);
        const points = keys.map((key) => this.pointers[key]);
        if (!points.length) return;
        const pose = this.poses[this.active];
        if (!pose) return;
        const ratio = this.birdRatio();
        if (gesture.type === 'pinch' && points.length >= 2) {
            const distance = Math.max(1, Math.sqrt(Math.pow(points[0].x - points[1].x, 2) + Math.pow(points[0].y - points[1].y, 2)));
            pose.size = gesture.pose.size * distance / gesture.distance;
            model.constrain(pose, ratio);
            const scale = pose.size / gesture.pose.size;
            pose.cx = (points[0].x + points[1].x) / 2 + (gesture.pose.cx - gesture.mid.x) * scale;
            pose.cy = (points[0].y + points[1].y) / 2 + (gesture.pose.cy - gesture.mid.y) * scale;
        } else {
            pose.cx = gesture.pose.cx + points[0].x - gesture.start.x;
            pose.cy = gesture.pose.cy + points[0].y - gesture.start.y;
            model.constrain(pose, ratio);
        }
        this.scheduleUpdate();
    },

    onTouchEnd(event) {
        this.flushUpdate();
        const pending = this.pendingGestureViewport;
        this.pendingGestureViewport = null;
        if (event.touches && !event.touches.length) {
            this.clearGesture();
            return;
        }
        const changed = event.changedTouches || [];
        for (let i = 0; i < changed.length; i += 1) delete this.pointers[changed[i].identifier];
        if (pending && event.touches && event.touches.length) {
            this.onTouchStart(event);
            return;
        }
        this.startGesture();
    },

    onTouchCancel() {
        this.flushUpdate();
        this.clearGesture();
    },

    // ---------- 导出与收藏 ----------
    exportCanvas() {
        this.flushUpdate();
        return new Promise((resolve, reject) => {
            if (!this.canvas) return reject(new Error('合照画布未就绪'));
            wx.canvasToTempFilePath({
                canvas: this.canvas,
                x: 0, y: 0, width: model.CANVAS_W, height: model.CANVAS_H,
                destWidth: model.CANVAS_W, destHeight: model.CANVAS_H,
                fileType: 'jpg', quality: 0.9,
                success: function (res) { resolve(res.tempFilePath); },
                fail: function () { reject(new Error('合照生成失败')); },
            });
        });
    },

    playShutter() {
        if (soundPrefs?.isMuted?.()) return;
        try {
            if (!this.audio) {
                this.audio = wx.createInnerAudioContext();
                this.audio.src = '/pages/photo/assets/shutter.mp3';
            }
            this.audio.volume = soundPrefs ? soundPrefs.effectVolume(0.85) : 0.3;
            this.audio.stop();
            this.audio.play();
        } catch (error) { /* 音频不可用时主流程继续 */ }
    },

    startAiShutterLoop() {
        this.stopAiShutterLoop();
        this.playShutter();
        this.aiShutterTimer = setInterval(() => {
            if (this.unloaded || !this.data.aiGenerating) {
                this.stopAiShutterLoop();
                return;
            }
            this.playShutter();
        }, 2600);
    },

    stopAiShutterLoop() {
        if (this.aiShutterTimer) {
            clearInterval(this.aiShutterTimer);
            this.aiShutterTimer = null;
        }
        if (this.audio) {
            try { this.audio.stop(); } catch (error) { /* ignore */ }
        }
    },

    hasSelectedOsmanthus() {
        return (this.birds || []).some(b => b.osmanthus && this.selected.indexOf(b.id) >= 0);
    },

    async onDownload() {
        if (this.data.downloadDisabled || this.busy || this.readingPhoto) return;
        if (this.hasSelectedOsmanthus()) {
            this.showToast('桂花鸟请使用「✨ AI 涂鸦合照」生成');
            return;
        }
        this.busy = true;
        this.clearGesture();
        this.syncGenerate();
        try {
            const path = await this.exportCanvas();
            if (this.unloaded) return;
            this.openViewer(path, {
                label: String(this.data.location || '').trim() || '在路上',
                createdAt: 0,
                note: '预览合照 · 尚未收藏到打卡相册',
            });
        } catch (error) {
            if (!this.unloaded) this.showToast(error.message || '合照生成失败');
        } finally {
            this.busy = false;
            if (!this.unloaded) this.syncGenerate();
        }
    },

    resolveAiBird() {
        const selectedBird = (this.birds || []).find(b => this.selected.indexOf(b.id) >= 0);
        if (selectedBird) return selectedBird;
        const adoptedBird = (this.birds || []).find(b => b.adopted);
        if (adoptedBird) return adoptedBird;
        return { id: 'catalog:guihua', name: '桂花鸟', osmanthus: true, characterId: '8e70ab18e3505cf7b7f5eab41c17c8f8' };
    },

    async syncPhotoToDiary(imageUrl, bird, source = 'ai_doodle', caption = '') {
        const snap = store.snapshot()?.data?.snapshot;
        const account = snap?.userId || store.status()?.userId || '';
        const target = bird || this.resolveAiBird();
        const birdIds = [target?.characterId, target?.id].filter(Boolean);
        if (!account || !imageUrl || !birdIds.length) return false;
        const persistedUrl = await diaryPhotoStore.persistDiaryPhotoFile(wx, imageUrl);
        return diaryPhotoStore.saveDiaryPhoto(wx, {
            account,
            birdIds,
            date: diaryPhotoStore.todayBeijing(),
            url: persistedUrl || imageUrl,
            source,
            caption: caption || '',
        });
    },

    checkAiDoodleQuota(account) {
        const today = diaryPhotoStore.todayBeijing();
        const key = 'xcwh_ai_doodle_quota_v1';
        try {
            const raw = wx.getStorageSync(key);
            const map = raw && typeof raw === 'object' ? raw : {};
            const entry = map[account];
            const count = entry && entry.date === today ? Number(entry.count) || 0 : 0;
            return { allowed: count < 20, count, today };
        } catch (_) {
            return { allowed: true, count: 0, today };
        }
    },

    recordAiDoodleQuota(account) {
        const today = diaryPhotoStore.todayBeijing();
        const key = 'xcwh_ai_doodle_quota_v1';
        try {
            const raw = wx.getStorageSync(key);
            const map = raw && typeof raw === 'object' ? { ...raw } : {};
            const entry = map[account];
            const next = (entry && entry.date === today ? Number(entry.count) || 0 : 0) + 1;
            map[account] = { date: today, count: next };
            wx.setStorageSync(key, map);
        } catch (_) {}
    },

    async onGenerateAiDoodle() {
        analytics.track('ai_doodle_photo');
        if (this.data.aiGenerating || this.busy || this.readingPhoto) return;
        const account = store.status()?.userId || store.snapshot()?.data?.snapshot?.userId || '';
        if (!account) {
            this.showToast('请先回小窝登录微信后再使用 AI 涂鸦合照');
            return;
        }
        if (!this.uploaded || !this.photoPath) {
            this.onChoosePhoto();
            return;
        }
        const quota = this.checkAiDoodleQuota(account);
        if (!quota.allowed) {
            this.showToast('今日 AI 涂鸦合照次数已达上限（20次），明天再来吧');
            return;
        }
        const generation = store.getExperienceGeneration();
        const bird = this.resolveAiBird();
        const label = String(this.data.location || '').trim() || 'AI 涂鸦打卡';
        this.busy = true;
        this.setData({ aiGenerating: true });
        this.startAiShutterLoop();
        try {
            const aiResult = await photoAi.generateDoodleCheckin(wx, {
                photoPath: this.photoPath,
                photoWidth: this.photo ? this.photo.width : 0,
                photoHeight: this.photo ? this.photo.height : 0,
                bird,
                skipDownload: true,
            });
            if (this.unloaded || generation !== store.getExperienceGeneration()) return;
            this.recordAiDoodleQuota(account);
            // 直接通过服务端转存至自有白名单 OSS（https://assets.xinchengip.com/bird/v1/oss/uploads/...），
            // 不再在前端调用 wx.downloadFile 下载腾讯云临时域名。
            let albumImageUrl = aiResult.remoteUrl || aiResult.localPath || '';
            let note = '✨ AI 涂鸦合照 · 已保存到合照记录';
            if (aiResult.remoteUrl && typeof travelApi?.persistAiPhoto === 'function') {
                try {
                    const persisted = await travelApi.persistAiPhoto(aiResult.remoteUrl);
                    if (persisted && persisted.url) {
                        albumImageUrl = persisted.url;
                    }
                } catch (_) {
                    // 服务端转存偶发异常时回退使用原图地址，仍写入合照记录
                    albumImageUrl = aiResult.remoteUrl || aiResult.localPath || '';
                }
            }
            let savedImage = albumImageUrl;
            let savedToAlbum = false;
            if (albumImageUrl) {
                try {
                    const isRemotePath = /^https?:\/\//i.test(String(albumImageUrl));
                    const digest = await album.digestOf(this.photoPath);
                    const outputHash = isRemotePath ? ('oss:' + albumImageUrl.slice(-36)) : await album.digestOf(albumImageUrl);
                    const saved = await album.create({
                        id: album.requestId(),
                        imagePath: albumImageUrl,
                        originalPath: isRemotePath ? '' : this.photoPath,
                        digest: digest || ('ai:' + Date.now()),
                        outputHash: outputHash || ('out:' + Date.now()),
                        birdIds: [bird.id || 'ai-bird'],
                        styleId: 'ai-doodle',
                        label,
                        createdAt: Date.now(),
                    }, store);
                    if (!this.unloaded && saved && !saved.error && saved.item) {
                        savedImage = saved.item.image;
                        savedToAlbum = true;
                        this.loadAlbum();
                    } else if (saved && saved.message) {
                        note = '✨ AI 涂鸦合照 · ' + saved.message;
                    }
                } catch (_) {
                    note = '✨ AI 涂鸦合照 · 可保存到手机相册';
                }
            }
            if (this.unloaded || generation !== store.getExperienceGeneration()) return;
            this.openViewer(savedImage, {
                label,
                createdAt: Date.now(),
                note,
                bird,
                inDiary: false,
            });
            this.showToast(savedToAlbum ? '已生成并保存到合照记录 ✨' : 'AI 涂鸦合照生成成功 ✨');
        } catch (error) {
            if (!this.unloaded) {
                this.showToast(error?.message || 'AI 涂鸦合照生成失败，请稍后重试');
            }
        } finally {
            this.stopAiShutterLoop();
            this.busy = false;
            if (!this.unloaded) {
                this.setData({ aiGenerating: false });
                this.syncGenerate();
            }
        }
    },

    async onGenerate() {
        if (this.data.generateDisabled || this.busy || this.readingPhoto) return;
        if (this.hasSelectedOsmanthus()) {
            this.showToast('桂花鸟请使用「✨ AI 涂鸦合照」生成');
            return;
        }
        const generation = store.getExperienceGeneration();
        this.busy = true;
        this.clearGesture();
        this.syncGenerate();
        this.playShutter();
        try {
            if (!this.pendingSubmission) {
                const imagePath = await this.exportCanvas();
                if (this.unloaded || generation !== store.getExperienceGeneration()) return;
                const digest = await album.digestOf(this.photoPath);
                const outputHash = await album.digestOf(imagePath);
                if (this.unloaded || generation !== store.getExperienceGeneration()) return;
                this.pendingSubmission = {
                    id: album.requestId(),
                    imagePath: imagePath,
                    originalPath: this.photoPath,
                    digest: digest,
                    outputHash: outputHash,
                    birdIds: this.selected.slice(),
                    styleId: model.STYLES[this.style].id,
                    label: String(this.data.location || '').trim() || '在路上',
                    createdAt: Date.now(),
                };
                this.saveDraft();
            }
            const submission = this.pendingSubmission;
            const result = await album.create({
                id: submission.id,
                imagePath: submission.imagePath,
                originalPath: submission.originalPath,
                digest: submission.digest,
                outputHash: submission.outputHash,
                birdIds: submission.birdIds,
                styleId: submission.styleId,
                label: submission.label,
                createdAt: submission.createdAt,
            }, store);
            if (this.unloaded || generation !== store.getExperienceGeneration()) return;
            if (result.error) {
                if (result.error === 'ALBUM_FULL') {
                    this.albumTotal = model.ALBUM_LIMIT;
                    this.renderGallery();
                    this.showToast('相册已满，请到下方管理合照；当前编辑会保留。');
                } else {
                    this.showToast(result.message || '收藏未完成，请原样重试');
                }
                return;
            }
            this.pendingSubmission = null;
            this.dirty = false;
            this.loadAlbum();
            this.refreshPoints();
            this.openViewer(result.item.image, {
                label: result.item.label,
                createdAt: result.item.createdAt,
                note: result.reward === 1 ? '已收藏到打卡相册 · +1 叽分' : '已收藏到打卡相册',
            });
            this.showToast(result.reward === 1
                ? '合照已收藏，叽分 +1 ✨'
                : (submission.digest ? '合照已收藏；本次未发叽分（原图重复或今日奖励已满）。' : '合照已收藏，原图暂无法核验，本次未发叽分。'));
            this.update(false);
        } catch (error) {
            if (!this.unloaded) this.showToast('合照还没收藏成功，请原样重试，不会重复发分');
        } finally {
            this.busy = false;
            if (!this.unloaded && generation === store.getExperienceGeneration()) {
                this.syncGenerate();
                this.saveDraft();
            }
        }
    },

    // ---------- 合照查看器 ----------
    openViewer(path, details) {
        const canSave = typeof wx.saveImageToPhotosAlbum === 'function';
        const createdAt = (details && details.createdAt) || Date.now();
        const time = model.formatDateTime(createdAt);
        this.viewerSession = {};
        this.viewerBird = (details && details.bird) || null;
        this.setData({
            viewer: {
                image: path,
                createdAt,
                meta: time,
                note: (details && details.note) || '',
                buttonText: '保存到手机相册',
                hint: canSave ? ALBUM_SAVE_HINT : LONG_PRESS_SAVE,
                otherOpen: false,
                inDiary: Boolean(details && details.inDiary),
            },
        });
    },

    async onViewerDiaryAction() {
        const viewer = this.data.viewer;
        if (!viewer || !viewer.image || this.unloaded) return;
        const bird = this.viewerBird || this.resolveAiBird();
        if (!viewer.inDiary) {
            const caption = (viewer.meta || '').split(' · ')[0] || '';
            const saved = await this.syncPhotoToDiary(viewer.image, bird, 'checkin_photo', caption);
            if (!saved) {
                this.showToast('请先在小窝登录微信后再加入小鸟日记');
                return;
            }
            this.setData({
                'viewer.inDiary': true,
                'viewer.note': '✨ 已加入今天的小鸟日记',
            });
            this.showToast('已加入今天的小鸟日记 ✨');
            return;
        }
        const params = ['date=' + encodeURIComponent(diaryPhotoStore.todayBeijing())];
        if (bird?.characterId && /^[a-f0-9]{32}$/.test(bird.characterId)) {
            params.push('characterId=' + encodeURIComponent(bird.characterId));
            if (bird.name) params.push('birdName=' + encodeURIComponent(bird.name));
            if (bird.id && /^[a-f0-9]{32}$/.test(bird.id)) params.push('petId=' + encodeURIComponent(bird.id));
        }
        this.onCloseViewer();
        wx.navigateTo({ url: '/pages/diary/diary?' + params.join('&') });
    },

    onCloseViewer() {
        this.viewerSession = null;
        this.setData({ viewer: null });
    },

    onOtherWays() {
        if (!this.data.viewer) return;
        this.setData({ 'viewer.otherOpen': !this.data.viewer.otherOpen });
    },

    onSavePhoto() {
        const viewer = this.data.viewer;
        const path = viewer && viewer.image;
        if (!path || this.viewerSaveRequest || this.unloaded) return;
        this.savePostcardToAlbum(path, viewer);
    },

    renderPostcardImage(localPath, viewer) {
        return new Promise((resolve) => {
            if (!localPath || typeof wx.createSelectorQuery !== 'function' || typeof wx.canvasToTempFilePath !== 'function') {
                resolve('');
                return;
            }
            const roundRectPath = (ctx, x, y, w, h, r) => {
                const rr = Math.min(r, w / 2, h / 2);
                ctx.beginPath();
                ctx.moveTo(x + rr, y);
                ctx.lineTo(x + w - rr, y);
                ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
                ctx.lineTo(x + w, y + h - rr);
                ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
                ctx.lineTo(x + rr, y + h);
                ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
                ctx.lineTo(x, y + rr);
                ctx.quadraticCurveTo(x, y, x + rr, y);
                ctx.closePath();
            };

            wx.createSelectorQuery().in(this).select('#postcardCanvas').fields({ node: true }).exec((res) => {
                const canvas = res && res[0] && res[0].node;
                if (!canvas || typeof canvas.getContext !== 'function' || typeof canvas.createImage !== 'function') {
                    resolve('');
                    return;
                }
                const img = canvas.createImage();
                img.onload = () => {
                    try {
                        const iw = img.width || 800;
                        const ih = img.height || 1000;
                        const cardW = 960;
                        const photoW = 800;
                        const rawPhotoH = Math.round((photoW * ih) / iw);
                        const photoH = Math.max(580, Math.min(1080, rawPhotoH));
                        const mountPad = 24;
                        const mountX = (cardW - photoW - mountPad * 2) / 2;
                        const mountY = 136;
                        const mountW = photoW + mountPad * 2;
                        const mountH = photoH + mountPad * 2;
                        const footerH = 236;
                        const cardH = mountY + mountH + footerH;

                        canvas.width = cardW;
                        canvas.height = cardH;
                        const ctx = canvas.getContext('2d');

                        // 1. 暖米色手工棉纸底色
                        ctx.fillStyle = '#faf4e8';
                        ctx.fillRect(0, 0, cardW, cardH);

                        // 柔和纸张微渐变
                        const bgGrad = ctx.createLinearGradient(0, 0, 0, cardH);
                        bgGrad.addColorStop(0, '#fcf8ef');
                        bgGrad.addColorStop(1, '#f4ead8');
                        ctx.fillStyle = bgGrad;
                        ctx.fillRect(0, 0, cardW, cardH);

                        // 2. 精致双层明信片内框
                        roundRectPath(ctx, 26, 26, cardW - 52, cardH - 52, 24);
                        ctx.strokeStyle = '#dfd0b8';
                        ctx.lineWidth = 2.5;
                        ctx.stroke();

                        roundRectPath(ctx, 36, 36, cardW - 72, cardH - 72, 18);
                        ctx.strokeStyle = 'rgba(205, 185, 156, 0.55)';
                        ctx.lineWidth = 1.2;
                        ctx.stroke();

                        // 3. 顶部邮票与标题栏
                        ctx.fillStyle = '#c9412c';
                        ctx.beginPath();
                        ctx.arc(76, 84, 7, 0, Math.PI * 2);
                        ctx.fill();

                        ctx.fillStyle = '#b08d67';
                        ctx.font = 'bold 24px sans-serif';
                        ctx.textBaseline = 'middle';
                        ctx.fillText('POSTCARD', 96, 84);

                        ctx.fillStyle = '#7c5f42';
                        ctx.font = '500 22px sans-serif';
                        ctx.fillText('·  小鸟旅行日记', 238, 84);

                        // 顶部右上角复古邮票框
                        const stampX = cardW - 178;
                        const stampY = 50;
                        const stampW = 114;
                        const stampH = 68;
                        ctx.save();
                        ctx.fillStyle = '#fffbf2';
                        ctx.fillRect(stampX, stampY, stampW, stampH);
                        ctx.strokeStyle = '#c9a882';
                        ctx.lineWidth = 2;
                        ctx.setLineDash([5, 4]);
                        ctx.strokeRect(stampX, stampY, stampW, stampH);
                        ctx.setLineDash([]);
                        ctx.strokeStyle = 'rgba(201, 168, 130, 0.6)';
                        ctx.lineWidth = 1.2;
                        ctx.strokeRect(stampX + 6, stampY + 6, stampW - 12, stampH - 12);
                        ctx.fillStyle = '#a87f58';
                        ctx.font = 'bold 18px sans-serif';
                        ctx.textAlign = 'center';
                        ctx.fillText('小鸟小窝', stampX + stampW / 2, stampY + 26);
                        const createdAt = (viewer && viewer.createdAt) || Date.now();
                        const fullYear = String(new Date(createdAt).getFullYear());
                        ctx.fillStyle = '#c9412c';
                        ctx.font = 'bold 16px sans-serif';
                        ctx.fillText(fullYear, stampX + stampW / 2, stampY + 48);
                        ctx.restore();

                        // 邮票左侧水波邮戳线
                        ctx.save();
                        ctx.strokeStyle = 'rgba(182, 148, 112, 0.45)';
                        ctx.lineWidth = 1.6;
                        for (let wIdx = 0; wIdx < 3; wIdx += 1) {
                            const wy = 70 + wIdx * 13;
                            ctx.beginPath();
                            ctx.moveTo(stampX - 86, wy);
                            ctx.quadraticCurveTo(stampX - 66, wy - 6, stampX - 46, wy);
                            ctx.quadraticCurveTo(stampX - 26, wy + 6, stampX - 10, wy);
                            ctx.stroke();
                        }
                        ctx.restore();

                        // 4. 拍立得纯白相框 + 柔和投影
                        ctx.save();
                        ctx.shadowColor = 'rgba(84, 60, 36, 0.16)';
                        ctx.shadowBlur = 28;
                        ctx.shadowOffsetX = 0;
                        ctx.shadowOffsetY = 12;
                        ctx.fillStyle = '#ffffff';
                        roundRectPath(ctx, mountX, mountY, mountW, mountH, 14);
                        ctx.fill();
                        ctx.restore();

                        // 5. 合照主体（按原比例居中铺满，避免裁切手写文字）
                        const px = mountX + mountPad;
                        const py = mountY + mountPad;
                        ctx.save();
                        roundRectPath(ctx, px, py, photoW, photoH, 8);
                        ctx.clip();
                        const scale = Math.max(photoW / iw, photoH / ih);
                        const drawW = iw * scale;
                        const drawH = ih * scale;
                        const drawX = px + (photoW - drawW) / 2;
                        const drawY = py + (photoH - drawH) / 2;
                        ctx.drawImage(img, drawX, drawY, drawW, drawH);
                        ctx.restore();

                        // 6. 左上角斜贴米色纸胶带
                        ctx.save();
                        ctx.translate(mountX + 54, mountY + 8);
                        ctx.rotate(-14 * Math.PI / 180);
                        ctx.fillStyle = 'rgba(232, 209, 178, 0.84)';
                        ctx.fillRect(-74, -22, 148, 44);
                        ctx.restore();

                        // 7. 底部虚线分隔 + 纪念文字 + 圆形邮戳
                        const footTop = mountY + mountH + 28;
                        ctx.save();
                        ctx.strokeStyle = '#dfd0b8';
                        ctx.lineWidth = 1.6;
                        ctx.setLineDash([8, 8]);
                        ctx.beginPath();
                        ctx.moveTo(68, footTop);
                        ctx.lineTo(cardW - 68, footTop);
                        ctx.stroke();
                        ctx.setLineDash([]);
                        ctx.restore();

                        const birdName = (this.viewerBird && this.viewerBird.name)
                            || (this.resolveAiBird && this.resolveAiBird() && this.resolveAiBird().name)
                            || '';
                        const headline = birdName ? (birdName + ' · 陪伴打卡日记') : '和小鸟一起留下的美好回忆';
                        const timeText = (viewer && viewer.meta) || model.formatDateTime(createdAt);
                        const dateOnly = model.formatDate(createdAt);

                        ctx.save();
                        ctx.textAlign = 'left';
                        ctx.textBaseline = 'middle';
                        ctx.fillStyle = '#523c28';
                        ctx.font = 'bold 32px sans-serif';
                        ctx.fillText(headline, 72, footTop + 58);

                        ctx.fillStyle = '#967e65';
                        ctx.font = '500 24px sans-serif';
                        ctx.fillText(timeText, 72, footTop + 106);

                        ctx.fillStyle = '#bda88e';
                        ctx.font = '500 18px sans-serif';
                        ctx.fillText('CITY BIRD SOUVENIR POSTCARD', 72, footTop + 148);
                        ctx.restore();

                        // 右下角复古红棕圆形邮戳
                        const cx = cardW - 148;
                        const cy = footTop + 98;
                        ctx.save();
                        ctx.translate(cx, cy);
                        ctx.rotate(-12 * Math.PI / 180);
                        ctx.strokeStyle = 'rgba(196, 77, 56, 0.62)';
                        ctx.lineWidth = 2.6;
                        ctx.beginPath();
                        ctx.arc(0, 0, 58, 0, Math.PI * 2);
                        ctx.stroke();
                        ctx.lineWidth = 1.2;
                        ctx.beginPath();
                        ctx.arc(0, 0, 48, 0, Math.PI * 2);
                        ctx.stroke();
                        ctx.beginPath();
                        ctx.moveTo(-46, -13);
                        ctx.lineTo(46, -13);
                        ctx.moveTo(-46, 13);
                        ctx.lineTo(46, 13);
                        ctx.stroke();
                        ctx.fillStyle = 'rgba(196, 77, 56, 0.78)';
                        ctx.textAlign = 'center';
                        ctx.textBaseline = 'middle';
                        ctx.font = 'bold 15px sans-serif';
                        ctx.fillText('小鸟小窝', 0, -28);
                        ctx.font = 'bold 14px sans-serif';
                        ctx.fillText(dateOnly, 0, 0);
                        ctx.font = '500 13px sans-serif';
                        ctx.fillText('纪念邮戳', 0, 28);
                        ctx.restore();

                        wx.canvasToTempFilePath({
                            canvas,
                            width: cardW,
                            height: cardH,
                            destWidth: cardW,
                            destHeight: cardH,
                            fileType: 'jpg',
                            quality: 0.94,
                            success: (out) => resolve((out && out.tempFilePath) || ''),
                            fail: () => resolve(''),
                        });
                    } catch (_) {
                        resolve('');
                    }
                };
                img.onerror = () => resolve('');
                img.src = localPath;
            });
        });
    },

    savePostcardToAlbum(path, viewer) {
        if (typeof wx.saveImageToPhotosAlbum !== 'function') {
            this.showToast(LONG_PRESS_SAVE);
            return;
        }
        const session = this.viewerSession;
        const req = { session };
        this.viewerSaveRequest = req;
        this.setData({ viewerSavePending: 'album' });
        const clearPending = () => {
            if (this.viewerSaveRequest === req) this.viewerSaveRequest = null;
            if (!this.unloaded) this.setData({ viewerSavePending: '' });
        };
        const ensureLocal = () => new Promise((resolve) => {
            if (!/^https?:\/\//i.test(String(path || ''))) {
                resolve(path);
                return;
            }
            if (typeof wx.downloadFile !== 'function') {
                resolve('');
                return;
            }
            wx.downloadFile({
                url: path,
                timeout: 20000,
                success: (res) => resolve(res && res.statusCode === 200 && res.tempFilePath ? res.tempFilePath : ''),
                fail: () => resolve(''),
            });
        });

        ensureLocal().then((localPath) => {
            if (!this.isViewing(session)) {
                clearPending();
                return;
            }
            if (!localPath) {
                clearPending();
                this.showToast('图片下载失败，可点击大图长按保存原图');
                return;
            }
            this.renderPostcardImage(localPath, viewer).then((postcardPath) => {
                clearPending();
                if (!this.isViewing(session)) return;
                const finalPath = postcardPath || localPath;
                const toastMsg = postcardPath ? '明信片已保存到手机相册' : '已保存到手机相册';
                this.saveToAlbum(finalPath, toastMsg);
            });
        });
    },

    isViewing(session) {
        return !!session && !this.unloaded && this.viewerSession === session;
    },

    requestViewerSave(kind, api, options) {
        const request = { session: this.viewerSession };
        this.viewerSaveRequest = request;
        this.setData({ viewerSavePending: kind });
        const finish = handler => result => {
            if (this.viewerSaveRequest !== request) return;
            this.viewerSaveRequest = null;
            if (this.unloaded) return;
            this.setData({ viewerSavePending: '' });
            if (handler && this.isViewing(request.session)) handler(result);
        };
        const fail = finish(options.fail);
        try {
            api.call(wx, Object.assign({}, options, { success: finish(options.success), fail, complete: finish() }));
        } catch (error) {
            fail(error);
        }
    },

    saveToAlbum(path, successToast) {
        if (typeof wx.saveImageToPhotosAlbum !== 'function') {
            this.showToast(LONG_PRESS_SAVE);
            return;
        }
        if (/^https?:\/\//i.test(String(path || ''))) {
            const openRemotePreview = () => {
                if (typeof wx.previewImage === 'function') {
                    wx.previewImage({
                        current: path,
                        urls: [path],
                        success: () => this.showToast('请点击右下角下载或长按保存到相册'),
                        fail: () => this.showToast('请长按合照保存到手机相册'),
                    });
                } else {
                    this.showToast('请长按合照保存到手机相册');
                }
            };
            if (typeof wx.downloadFile !== 'function') {
                openRemotePreview();
                return;
            }
            const dlSession = this.viewerSession;
            const dlReq = { session: dlSession };
            this.viewerSaveRequest = dlReq;
            this.setData({ viewerSavePending: 'album' });
            const clearDl = () => {
                if (this.viewerSaveRequest === dlReq) this.viewerSaveRequest = null;
                if (!this.unloaded) this.setData({ viewerSavePending: '' });
            };
            wx.downloadFile({
                url: path,
                timeout: 20000,
                success: (res) => {
                    clearDl();
                    if (!this.isViewing(dlSession)) return;
                    if (res && res.statusCode === 200 && res.tempFilePath) {
                        this.saveToAlbum(res.tempFilePath, successToast);
                    } else {
                        openRemotePreview();
                    }
                },
                fail: () => {
                    clearDl();
                    if (this.isViewing(dlSession)) openRemotePreview();
                },
            });
            return;
        }
        this.requestViewerSave('album', wx.saveImageToPhotosAlbum, {
            filePath: path,
            success: () => {
                this.setData({ 'viewer.hint': ALBUM_SAVE_HINT });
                this.showToast(successToast || '已保存到手机相册');
            },
            fail: (error) => {
                const message = mediaErrorMessage(error);
                if (message.includes('cancel')) return;
                const privacyHint = privacyErrorHint(error, message);
                if (privacyHint) {
                    this.showToast(privacyHint);
                } else if (isMediaPermissionError(message)) {
                    this.offerAlbumSettings(message);
                } else {
                    this.showToast('保存未完成，可以长按合照保存或稍后重试');
                }
            },
        });
    },

    offerAlbumSettings(message) {
        const systemDenied = message.includes('system') || systemAlbumAuthorization() === 'denied';
        const openSettings = systemDenied ? wx.openAppAuthorizeSetting : wx.openSetting;
        const hint = systemDenied
            ? '请在手机设置中允许微信访问相册，然后重新保存。'
            : '请在小程序设置中允许保存到相册，然后重新保存。';
        const permissionHint = hint + '也可长按合照保存。';
        this.setData({ 'viewer.hint': permissionHint });
        if (typeof openSettings !== 'function' || typeof wx.showModal !== 'function') return;
        const page = this;
        const session = this.viewerSession;
        const stillNeedsPermission = () => page.isViewing(session) && page.data.viewer.hint === permissionHint;
        wx.showModal({
            title: '需要相册权限',
            content: hint,
            confirmText: '去设置',
            success: function (res) {
                if (!res.confirm || !stillNeedsPermission()) return;
                openSettings.call(wx, {
                    success: function (result) {
                        if (!stillNeedsPermission()) return;
                        const granted = systemDenied ? systemAlbumAuthorization() === 'authorized'
                            : result && result.authSetting && result.authSetting['scope.writePhotosAlbum'] === true;
                        if (granted) page.setData({ 'viewer.hint': '相册权限已开启，请重新点击保存。也可长按合照保存。' });
                    },
                    fail: function () { if (stillNeedsPermission()) page.showToast(hint); },
                });
            },
        });
    },

    onPreviewImage() {
        const path = this.data.viewer && this.data.viewer.image;
        if (!path) return;
        if (typeof wx.previewImage !== 'function') {
            this.showToast(LONG_PRESS_SAVE);
            return;
        }
        const page = this;
        const session = this.viewerSession;
        wx.previewImage({
            urls: [path],
            current: path,
            showmenu: true,
            fail: function (error) {
                if (page.isViewing(session) && !mediaErrorMessage(error).includes('cancel')) page.showToast(LONG_PRESS_SAVE);
            },
        });
    },

    // ---------- 本机相册 ----------
    loadAlbum() {
        this.albumLoading = true;
        this.syncGenerate();
        try {
            const recovery = album.recoverPending(store);
            const result = album.history();
            if (result.error) throw new Error('本机相册读取失败');
            this.entries = result.items;
            this.albumTotal = result.total;
            this.albumAvailable = true;
            this.setData({ albumError: recovery.error ? recovery.message : '' });
        } catch (error) {
            this.albumAvailable = false;
            this.setData({ albumError: '打卡相册暂时无法读取。可先查看大图保存合照，再重试。' });
        } finally {
            this.albumLoading = false;
            this.renderGallery();
            this.syncGenerate();
        }
    },

    renderGallery() {
        const total = this.albumTotal;
        const sorted = (this.entries || []).slice().sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0));
        const limit = this.data.albumManaging || this.data.albumExpanded
            ? sorted.length
            : Math.max(4, this.albumVisibleLimit || 4);
        const visible = sorted.slice(0, limit);
        const cards = visible.map(function (entry) {
            const ts = Number(entry.createdAt) || Date.now();
            const d = new Date(ts + 8 * 3600000);
            const polaroidDate = `${d.getUTCFullYear()}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${String(d.getUTCDate()).padStart(2, '0')}`;
            return {
                id: entry.id,
                label: entry.label,
                image: entry.image,
                dateText: model.formatDate(entry.createdAt),
                polaroidDate,
                badge: entry.reward === 1 ? '+1 叽分' : '已收藏',
            };
        });
        const remaining = Math.max(0, sorted.length - cards.length);
        this.setData({
            albumEntries: cards,
            albumTotal: total,
            albumHasMore: remaining > 0,
            albumRemaining: remaining,
            albumCapacityText: '已用 ' + total + ' / 30 张',
            viewAllVisible: total > 4,
            viewAllText: !this.data.albumExpanded
                ? '查看全部 ' + total + ' 张'
                : (remaining > 0 ? '加载更多' : '收起'),
            manageVisible: total > 0,
            manageText: this.data.albumManaging ? '完成管理' : '管理合照',
            albumFullVisible: total >= model.ALBUM_LIMIT,
            albumFoot: this.entries.length
                ? '仅保存在当前手机 · 重要合照请保存到相册'
                : '还没有合照，和小鸟一起收藏第一张回忆吧',
        });
        this.warmRemoteAlbumCache(visible);
    },

    onLoadMoreAlbum() {
        if (!this.data.albumHasMore) return;
        this.albumVisibleLimit = Math.max(4, this.albumVisibleLimit || 4) + 6;
        this.renderGallery();
    },

    onReachBottom() {
        if (this.data.albumHasMore && !this.data.viewer && !this.data.aiGenerating) {
            this.onLoadMoreAlbum();
        }
    },

    warmRemoteAlbumCache(visibleEntries) {
        if (this.albumCacheBusy || this.unloaded || typeof album.cacheRemoteImage !== 'function') return;
        const targets = (visibleEntries || []).filter(e => e && e.id && e.remoteImage && e.image === e.remoteImage);
        if (!targets.length) return;
        this.albumCacheBusy = true;
        const runNext = (idx) => {
            if (this.unloaded || idx >= targets.length) {
                this.albumCacheBusy = false;
                return;
            }
            const item = targets[idx];
            album.cacheRemoteImage(item.id, item.remoteImage).then(localPath => {
                if (localPath && !this.unloaded) {
                    const hit = (this.entries || []).find(e => e && e.id === item.id);
                    if (hit) hit.image = localPath;
                }
                runNext(idx + 1);
            }).catch(() => runNext(idx + 1));
        };
        setTimeout(() => runNext(0), 600);
    },

    onViewAll() {
        const expanded = this.data.albumExpanded;
        if (!expanded) {
            this.setData({ albumExpanded: true }, () => this.renderGallery());
        } else if (this.entries.length > this.data.albumEntries.length) {
            this.renderGallery();
        } else {
            this.setData({ albumExpanded: false, albumManaging: false }, () => this.renderGallery());
        }
    },

    onManageAlbum() {
        const managing = !this.data.albumManaging;
        this.setData({ albumManaging: managing, albumExpanded: managing || this.data.albumExpanded }, () => this.renderGallery());
    },

    onManageFull() {
        this.setData({ albumManaging: true, albumExpanded: true }, () => {
            this.renderGallery();
            if (this.unloaded || typeof wx.pageScrollTo !== 'function') return;
            const query = wx.createSelectorQuery().in(this);
            query.select('.album-section').boundingClientRect();
            query.select('.immersive-top').boundingClientRect();
            query.selectViewport().scrollOffset();
            query.exec(results => {
                const [albumBounds, header, viewport] = results || [];
                if (this.unloaded || !albumBounds || !header || !viewport) return;
                const scrollTop = Math.max(0, viewport.scrollTop + albumBounds.top - header.height - 8);
                wx.pageScrollTo({ scrollTop, duration: 200 });
            });
        });
        this.showToast('请在下方合照卡片上选择「删除合照」腾出空间');
    },

    onRetryAlbum() {
        this.loadAlbum();
    },

    onMemoryTap(event) {
        const id = event.currentTarget.dataset.id;
        const item = album.detail(id);
        if (!item) { this.showToast('这张合照暂时无法读取'); return; }
        this.openViewer(item.image, {
            label: item.label,
            createdAt: item.createdAt,
            note: item.reward === 1 ? '已收藏到打卡相册 · +1 叽分' : '已收藏到打卡相册',
        });
    },

    onDeleteTap(event) {
        if (this.deleteBusy) return;
        const id = event.currentTarget.dataset.id;
        const item = album.detail(id);
        if (!item) return;
        this.deleteEntry = item;
        this.setData({
            deleteConfirm: true, deleteTitle: '删除“' + item.label + '”这张合照？',
            deleteStatus: '', deletePending: item.pendingDeletion,
        });
    },

    onCancelDelete() {
        if (this.deleteBusy) return;
        this.deleteEntry = null;
        this.setData({ deleteConfirm: false, deletePending: false });
    },

    onConfirmDelete() {
        if (!this.deleteEntry || this.deleteBusy) return;
        this.deleteBusy = true;
        this.setData({ deleteStatus: '正在删除…' });
        const id = this.deleteEntry.id;
        const deletedImage = this.deleteEntry.image;
        const result = album.remove(id);
        if ((result.deleted || result.workDeleted) && deletedImage) {
            diaryPhotoStore.removeDiaryPhotoByUrl(wx, deletedImage);
        }
        if ((result.deleted || result.pendingDeletion) && this.pendingSubmission && this.pendingSubmission.id === id) {
            this.pendingSubmission = null;
            this.saveDraft();
        }
        if (result.deleted || result.workDeleted) {
            const previousCount = this.entries.length;
            this.entries = this.entries.filter(function (entry) { return entry.id !== id; });
            this.albumTotal = Math.max(0, this.albumTotal - (previousCount - this.entries.length));
            if (!this.albumTotal) this.setData({ albumManaging: false, albumExpanded: false });
            this.renderGallery();
        }
        if (result.error) {
            const message = result.message || '删除失败，可以重试。';
            this.setData({ deleteStatus: message });
            if (result.pendingDeletion) this.setData({ albumError: message, deletePending: true });
        } else {
            this.deleteEntry = null;
            this.setData({ deleteConfirm: false, deleteStatus: '', deletePending: false });
            this.loadAlbum();
            this.showToast('这张合照已删除，小鸟和叽分保持不变');
        }
        this.deleteBusy = false;
        this.syncGenerate();
    },

    // ---------- 编辑草稿（仅内存，路由往返恢复） ----------
    saveDraft() {
        if (this.cloudPhotoOwner !== store.status().userId) return;
        // 首次读取领养记录失败时先保留上次草稿，等记录可用再恢复。
        if (this.selectionOwner === null) return;
        album.saveDraft({
            photoPath: this.photoPath,
            uploaded: this.uploaded,
            selected: this.selected.slice(),
            selectionOwner: this.selectionOwner,
            active: this.active,
            poses: this.poses,
            style: this.style,
            location: this.data.location,
            photoFit: this.photoFit,
            photoX: this.photoX,
            photoY: this.photoY,
            dirty: this.dirty,
            editorOpen: this.data.editorOpen,
            pendingSubmission: this.pendingSubmission,
        });
    },

    restoreDraft() {
        const draft = album.readDraft();
        if (!draft) return;
        const owned = this.birds.filter(function (bird) { return bird.adopted; });
        const selected = (draft.selected || []).filter(function (id) {
            return owned.some(function (bird) { return bird.id === id; });
        });
        const sameOwner = draft.selectionOwner === this.selectionOwner || (draft.selectionOwner === undefined && selected.length > 0);
        if (sameOwner) {
            this.selected = selected;
            this.poses = model.reconcilePoses(this.selected, draft.poses || {});
            this.active = this.selected.indexOf(draft.active) >= 0 ? draft.active : (this.selected[0] || null);
            this.dirty = !!draft.dirty;
            this.pendingSubmission = draft.pendingSubmission || null;
        }
        this.style = Math.max(0, Math.min(model.STYLES.length - 1, Number(draft.style) || 0));
        this.photoFit = draft.photoFit === 'contain' ? 'contain' : 'cover';
        this.photoX = Number.isFinite(Number(draft.photoX)) ? Number(draft.photoX) : 50;
        this.photoY = Number.isFinite(Number(draft.photoY)) ? Number(draft.photoY) : 50;
        if (draft.uploaded && draft.photoPath) {
            this.uploaded = true;
            this.photoPath = draft.photoPath;
        }
        const styles = this.data.styles.map(function (item, index) {
            return { name: item.name, thumb: item.thumb, selected: index === this.style };
        }, this);
        this.setData({
            styles: styles,
            location: typeof draft.location === 'string' ? draft.location : LOCATION_DEFAULT,
            uploaded: this.uploaded,
            uploadThumb: this.uploaded ? this.photoPath : '',
            editorOpen: !!draft.editorOpen || this.uploaded,
            draftNote: '已恢复上次编辑。切换页面可继续保留，关闭小程序后不保留。',
            birds: this.birdCards(),
            selectedCount: this.selected.length,
            selectedSummary: this.selectionSummary(),
        }, () => {
            if (this.pageReady && this.data.editorOpen) this.prepareCanvasImages();
        });
    },
}));
