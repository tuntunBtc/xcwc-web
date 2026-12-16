'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const nestFoot = require('../miniprogram/utils/nest-foot');
const nestInteractions = require('../miniprogram/utils/nest-interactions');

test('nestInteractions maps bird-angry to actionCode angry', () => {
    assert.equal(nestInteractions.codes['bird-angry'], 'angry');
});

test('isSceneFootTap hits feet and excludes face, belly, and floor across phone ratios', () => {
    // 1. Standard 9:16 screen: 375×667 px (rpxPerPixel = 2, sceneHeight = 1334 rpx)
    const standard = { rpxPerPixel: 2, sceneHeight: 1334 };
    assert.equal(nestFoot.isSceneFootTap(375 * 0.38, 667 * 0.77, standard), true, 'left foot 9:16');
    assert.equal(nestFoot.isSceneFootTap(375 * 0.62, 667 * 0.81, standard), true, 'right foot 9:16');
    assert.equal(nestFoot.isSceneFootTap(375 * 0.50, 667 * 0.55, standard), false, 'face/head 9:16');
    assert.equal(nestFoot.isSceneFootTap(375 * 0.50, 667 * 0.68, standard), false, 'belly 9:16');
    assert.equal(nestFoot.isSceneFootTap(375 * 0.50, 667 * 0.92, standard), false, 'tab bar 9:16');
    assert.equal(nestFoot.isSceneFootTap(375 * 0.12, 667 * 0.78, standard), false, 'left floor 9:16');

    // 2. Tall screen (iPhone 15 Pro 393×852 px, object-fit: cover crops left/right)
    const rpxPerPixel = 750 / 393;
    const tall = { rpxPerPixel, sceneHeight: 852 * rpxPerPixel };
    assert.equal(nestFoot.isSceneFootTap(393 * 0.40, 852 * 0.77, tall), true, 'left foot tall');
    assert.equal(nestFoot.isSceneFootTap(393 * 0.60, 852 * 0.81, tall), true, 'right foot tall');
    assert.equal(nestFoot.isSceneFootTap(393 * 0.50, 852 * 0.65, tall), false, 'belly tall');
    assert.equal(nestFoot.isSceneFootTap(393 * 0.50, 852 * 0.90, tall), false, 'bottom tall');

    // 3. Invalid inputs safely return false
    assert.equal(nestFoot.isSceneFootTap(NaN, 500, standard), false);
    assert.equal(nestFoot.isSceneFootTap(180, 500, null), false);
});
