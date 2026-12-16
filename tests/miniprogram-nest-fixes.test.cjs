'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const indexJsPath = path.join(__dirname, '..', 'miniprogram', 'pages', 'index', 'index.js');
const indexWxmlPath = path.join(__dirname, '..', 'miniprogram', 'pages', 'index', 'index.wxml');

test('syncNestBindings compares remoteUrl to avoid reloading cached clips', () => {
    const src = fs.readFileSync(indexJsPath, 'utf8');
    assert.match(src, /current\?\.url === \(clip\.remoteUrl \|\| clip\.url\)/);
});

test('resolveClipUrl returns null when corgiMediaUrl is missing and onNeed guards with resolveClipUrl', () => {
    const src = fs.readFileSync(indexJsPath, 'utf8');
    assert.match(src, /const url = corgiMediaUrl\(key \+ '\.mp4'\);\s*if \(!url\) return null;/);
    assert.match(src, /this\.resolveClipUrl\(clipKey, true\)/);
});

test('adopted and preview need bubbles do not fall through into wx:elif during adopted cooldown', () => {
    const wxml = fs.readFileSync(indexWxmlPath, 'utf8');
    assert.match(wxml, /<block wx:if="\{\{hasBird && !previewBird\}\}">\s*<block wx:if="\{\{!adoptedNeedHidden\}\}">/);
    assert.doesNotMatch(wxml, /<block wx:if="\{\{hasBird && !previewBird && !adoptedNeedHidden\}\}">/);
});

test('clearTimers resets adoptedNeedHidden and previewNeedHidden when clearing active timers', () => {
    const src = fs.readFileSync(indexJsPath, 'utf8');
    assert.match(src, /if \(this\.data\.previewNeedHidden\) needReset\.previewNeedHidden = false;/);
    assert.match(src, /if \(this\.data\.adoptedNeedHidden\) needReset\.adoptedNeedHidden = false;/);
    assert.match(src, /if \(!this\.nestUnloaded && \(needReset\.previewNeedHidden === false \|\| needReset\.adoptedNeedHidden === false\)\)/);
});

test('candidate background sits above playing video and obscures video while active', () => {
    const wxml = fs.readFileSync(indexWxmlPath, 'utf8');
    const wxss = fs.readFileSync(path.join(__dirname, '..', 'miniprogram', 'pages', 'index', 'index.wxss'), 'utf8');
    assert.match(wxml, /class="page-scene corgi-player .*?\{\{candidateUrl \? 'is-obscured' : ''\}\}"/);
    assert.match(wxml, /<image wx:if="\{\{candidateUrl\}\}" class="page-scene candidate-scene"/);
    assert.match(wxss, /\.corgi-player\.is-obscured\s*\{\s*opacity:\s*0;\s*visibility:\s*hidden;\s*\}/);
    assert.match(wxss, /\.candidate-scene\s*\{\s*z-index:\s*2;\s*\}/);
});

test('syncNestBindings preserves existing bindings when network refresh fails', () => {
    const src = fs.readFileSync(indexJsPath, 'utf8');
    assert.match(src, /if \(!actions\) \{\s*if \(this\.nestBindings\) return;\s*this\.nestBindings = null;\s*\}/);
});

test('refresh still syncs pets list when previewBird is active', () => {
    const src = fs.readFileSync(indexJsPath, 'utf8');
    assert.match(src, /if \(this\.data\.previewBird\) \{\s*this\.previewDiaryUser = userId;\s*const previewSnap = store\.snapshot\(\)\?\.data\?\.snapshot;/);
});

test('adoption success redirects to welcome video and nest-video relaunches nest after playback', () => {
    const adoptSrc = fs.readFileSync(path.join(__dirname, '..', 'miniprogram', 'pages', 'adopt', 'adopt.js'), 'utf8');
    const videoSrc = fs.readFileSync(path.join(__dirname, '..', 'miniprogram', 'pages', 'nest-video', 'nest-video.js'), 'utf8');
    assert.match(adoptSrc, /url:\s*'\/pages\/nest-video\/nest-video\?from=adopt'/);
    assert.match(adoptSrc, /this\.adoptTimer = setTimeout\(\(\) => this\.enterWelcomeVideo\(\), 600\);/);
    assert.match(videoSrc, /this\.fromAdopt = options\?\.from === 'adopt';/);
    assert.match(videoSrc, /if \(this\.fromAdopt\) \{\s*wx\.reLaunch\(\{ url: '\/pages\/index\/index', fail: toNestTab \}\);/);
});

test('syncNestBindings never uses square bird avatar as full-screen scene poster', () => {
    const src = fs.readFileSync(indexJsPath, 'utf8');
    assert.doesNotMatch(src, /this\.nestPoster\s*=\s*avatar\s*\|\|/);
    assert.match(src, /this\.nestPoster\s*=\s*this\.publishedAction\('bird-awake'\)\?\.poster \|\| BIRD_AWAKE_POSTER/);
});

test('stopCorgiScene preserves current bird poster and onOsmanthusBackdropError falls back for adopted birds', () => {
    const src = fs.readFileSync(indexJsPath, 'utf8');
    assert.match(src, /const rolePoster = this\.nestPet \? \(this\.publishedAction\(resumedAction\)\?\.poster \|\| this\.nestPoster\) : '';/);
    assert.doesNotMatch(src, /if \(!this\.nestPet && this\.data\.birdScenePoster !== this\.data\.osmanthusBackdropUrl\)/);
});

test('non-loop bird clips (e.g. bird-wake) retry once without double-buffering on startup failure', () => {
    const src = fs.readFileSync(indexJsPath, 'utf8');
    assert.match(src, /bird === this\.data\.osmanthusBackdropActive && !this\.data\.sheet && retryCount === 0/);
    assert.match(src, /if \(clip && !clip\.loop && !this\.data\.corgiPlaying && \(this\.corgiRetryCount \|\| 0\) < 1\)/);
});
