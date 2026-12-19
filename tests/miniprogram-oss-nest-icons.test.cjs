'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { execFileSync } = require('node:child_process');

function generateOssCandidate(t) {
    const root = path.resolve(__dirname, '..');
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'xcwh-oss-nest-'));
    t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
    const media = path.join(temp, 'media');
    const candidate = path.join(temp, 'candidate');
    execFileSync(process.execPath, ['scripts/prepare-miniprogram-oss-media.cjs', media], { cwd: root });
    execFileSync(process.execPath, ['scripts/prepare-miniprogram-candidate.cjs', '--output', candidate,
        '--appid', 'wx1234567890abcdef', '--api-base', 'https://api.example.com/bird/v1'], {
        cwd: root, env: { ...process.env, XCWH_MINI_MEDIA_MANIFEST: path.join(media, 'manifest.json') },
    });
    const manifest = JSON.parse(fs.readFileSync(path.join(media, 'manifest.json'), 'utf8'));
    return { manifest, candidate };
}

test('OSS candidate maps dynamic nest icons and includes no packaged images', t => {
    const { manifest, candidate } = generateOssCandidate(t);
    const diary = ['notebook.wxml', 'diary.wxml', 'diary.js']
        .map(name => fs.readFileSync(path.join(candidate, 'pages/diary', name), 'utf8')).join('\n');
    for (const file of ['calendar-mood-calm.png', 'ai-lakeside-sample.jpg']) {
        assert.ok(diary.includes(manifest['/pages/diary/assets/' + file].url), file);
        assert.ok(!diary.includes('/assets/' + file));
    }
    const context = { module: { exports: {} } };
    vm.runInNewContext(fs.readFileSync(path.join(candidate, 'utils/nest-oss-icons.wxs'), 'utf8'), context);
    for (const key of ['hunger', 'water', 'mood', 'clean', 'supply', 'checkin', 'ar', 'video']) {
        assert.equal(context.module.exports.url(key), manifest[`/assets/nest/line-icons/${key}.png`].url);
    }
    assert.equal(context.module.exports.url('unknown'), '');
    const view = fs.readFileSync(path.join(candidate, 'pages/index/index.wxml'), 'utf8');
    assert.doesNotMatch(view, /line-icons\/\{\{item\.key\}\}/);
    const releaseManifest = require(path.join(candidate, 'utils/release-images-manifest.js'));
    const scenes = require(path.join(candidate, 'utils/corgi-media-base.js'));
    for (const poster of ['bird-awake.webp', 'bird-sleeping.webp', 'poster.jpg']) {
        assert.match(scenes[poster], /^https:\/\/assets\.xinchengip\.com\/bird\/v1\/oss\/uploads\//);
    }
    assert.match(view, /src="{{releaseArt.resolve\(\(birdScenePoster\)/);
    assert.match(view, /src="{{releaseArt.resolve\(\(corgiPoster\)/);
    for (const name of ['background-preview-lavender-tall.webp', 'background-preview-lavender-foreground.webp', 'osmanthus-idle-final.webp']) {
        assert.equal(releaseManifest.files['/assets/nest/' + name], undefined);
    }
    const walk = directory => fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
        const name = path.join(directory, entry.name);
        return entry.isDirectory() ? walk(name) : [name];
    });
    const packaged = walk(candidate)
        .filter(name => /\.(?:png|jpe?g|webp|gif|svg|bin)$/i.test(name))
        .map(name => path.relative(candidate, name).replace(/\\/g, '/'))
        .filter(name => !name.startsWith('assets/ui-icons/') && !name.startsWith('pages/travel/assets/') &&
            name !== 'pages/photo/assets/photo-hero.png' &&
            name !== 'pages/photo/assets/polaroid-tape.png' &&
            name !== 'pages/diary/assets/bird-canned.png' &&
            name !== 'pages/diary/assets/canned-food.png')
        .sort();
    assert.deepEqual(packaged, [
        'pages/diary/assets/notebook-book-icon.png',
        'pages/diary/assets/notebook-bubble.png',
        'pages/diary/assets/notebook-doodle-header.png',
        'pages/diary/assets/notebook-gift-icon.png',
    ]);
});

test('nest and navigation startup only prepare images consumed by their current views', t => {
    const { manifest, candidate } = generateOssCandidate(t);
    const nest = fs.readFileSync(path.join(candidate, 'pages/index/index.js'), 'utf8');
    const eagerNestImages = JSON.parse(nest.match(/\}\), (\[[^\n]*\])\)\);\s*$/)[1]);
    assert.deepEqual(eagerNestImages, ['/assets/nest/avatar.webp', '/assets/nest/background-preview-room.webp', '/assets/nest/osmanthus-preview.webp']);
    const tab = fs.readFileSync(path.join(candidate, 'custom-tab-bar/index.js'), 'utf8');
    assert.match(tab, /\}, \[\]\)\);\s*$/);
    const tabContext = { Component() {}, require: () => ({ component: definition => definition }) };
    vm.runInNewContext(tab + '\nthis.tabs = TABS;', tabContext);
    for (const item of tabContext.tabs) {
        const page = item.pagePath === '/pages/index/index' ? 'home' : path.basename(item.pagePath);
        assert.equal(item.icon, manifest['/assets/navigation/plush/nav-' + page + '-default.webp'].url);
        assert.equal(item.activeIcon, manifest['/assets/navigation/plush/nav-' + page + '-active.webp'].url);
    }
});
