'use strict';

const { idleSize, idle, happy, angry } = require('./nest-foot-masks');
const staticAreas = {
    'poster.webp': { size: idleSize, masks: idle[0] },
    'emotion-happy.webp': happy,
    'emotion-angry.webp': angry,
};
const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function containsFootPixel([left, top, width, height, bits], pixelX, pixelY) {
    const x = pixelX - left;
    const y = pixelY - top;
    if (x < 0 || y < 0 || x >= width || y >= height) return false;

    // The mask stores pixels least-significant bit first within each byte.
    // Base64 encodes the same bytes most-significant bit first.
    const index = y * width + x;
    const encodedBit = (index & ~7) + (7 - (index & 7));
    const digit = BASE64.indexOf(bits[Math.floor(encodedBit / 6)]);
    return digit >= 0 && (digit & (1 << (5 - encodedBit % 6))) !== 0;
}

function isFootTap(artPath, idleFrame, rect, x, y) {
    const area = Number.isInteger(idleFrame)
        ? { size: idleSize, masks: idle[idleFrame] }
        : staticAreas[String(artPath || '').split('/').pop()];
    if (!area || !area.masks || !rect ||
        ![rect.left, rect.top, rect.width, rect.height, x, y].every(Number.isFinite) ||
        rect.width <= 0 || rect.height <= 0) return false;

    const [sourceWidth, sourceHeight] = area.size;
    const scale = Math.min(rect.width / sourceWidth, rect.height / sourceHeight);
    const left = rect.left + (rect.width - sourceWidth * scale) / 2;
    const top = rect.top + (rect.height - sourceHeight * scale) / 2;
    const pixelX = Math.floor((x - left) / scale);
    const pixelY = Math.floor((y - top) / scale);
    return area.masks.some(mask => containsFootPixel(mask, pixelX, pixelY));
}

// 全屏 9:16 视频场景（object-fit: cover / aspectFill 居中裁切）的脚部热区：
// 覆盖西湖小黄莺与桂花鸟待机帧双脚，并留出指尖触控余量，避开肚子与底部导航栏。
const SCENE_FOOT_BOX = Object.freeze({ minU: 0.26, maxU: 0.74, minV: 0.73, maxV: 0.86 });

function isSceneFootTap(x, y, layout) {
    const rpxPerPixel = layout?.rpxPerPixel;
    const sceneHeight = layout?.sceneHeight || layout?.viewportHeight;
    if (![x, y, rpxPerPixel, sceneHeight].every(Number.isFinite) || rpxPerPixel <= 0 || sceneHeight <= 0) {
        return false;
    }
    const scale = Math.max(750 / 1080, sceneHeight / 1920);
    const drawnW = 1080 * scale;
    const drawnH = 1920 * scale;
    const offsetX = (750 - drawnW) / 2;
    const offsetY = (sceneHeight - drawnH) / 2;
    const u = (x * rpxPerPixel - offsetX) / drawnW;
    const v = (y * rpxPerPixel - offsetY) / drawnH;
    return u >= SCENE_FOOT_BOX.minU && u <= SCENE_FOOT_BOX.maxU &&
        v >= SCENE_FOOT_BOX.minV && v <= SCENE_FOOT_BOX.maxV;
}

// These masks describe the bundled atlas and identical published copies, frame for frame.
const idleAtlasHash = '5537383d5cf6bc8e0bc218bd611e9211451ab567dee3c61494b996e703e56716';
module.exports = { isFootTap, isSceneFootTap, SCENE_FOOT_BOX, idleAtlasHash };
