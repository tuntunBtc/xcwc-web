'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadSoundPrefs(initial = {}) {
    const store = new Map(Object.entries(initial));
    const mod = { exports: {} };
    const filename = path.resolve(__dirname, '../miniprogram/utils/sound-prefs.js');
    vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
        module: mod,
        exports: mod.exports,
        wx: {
            getStorageSync: k => store.get(k),
            setStorageSync: (k, v) => store.set(k, v),
        },
    }, { filename });
    return { prefs: mod.exports, store };
}

test('sound-prefs defaults to gentle volume (0.35), persists mute toggle, and zeroes volume when muted', () => {
    const { prefs, store } = loadSoundPrefs();
    assert.equal(prefs.isMuted(), false);
    assert.equal(prefs.effectVolume(1), 0.35);
    assert.equal(prefs.effectVolume(0.85), 0.3);

    assert.equal(prefs.toggleMuted(), true);
    assert.equal(prefs.isMuted(), true);
    assert.equal(store.get(prefs.STORAGE_KEY), true);
    assert.equal(prefs.effectVolume(1), 0);

    // Reloading from persisted storage preserves muted state on cold start
    const reloaded = loadSoundPrefs({ [prefs.STORAGE_KEY]: true });
    assert.equal(reloaded.prefs.isMuted(), true);
    assert.equal(reloaded.prefs.effectVolume(1), 0);
    assert.equal(reloaded.prefs.toggleMuted(), false);
    assert.equal(reloaded.prefs.effectVolume(1), 0.35);
});
