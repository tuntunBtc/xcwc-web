'use strict';

const KEY = 'xcwc.shop.cart.mp.v1';
const LIMIT = 100;

function normalize(raw, products) {
    if (!Array.isArray(raw)) return [];
    const valid = new Set(products.map(item => item.id));
    const ids = new Set();
    for (const id of raw) {
        if (typeof id === 'string' && /^[a-z0-9_-]{1,64}$/.test(id) && valid.has(id)) ids.add(id);
        if (ids.size >= LIMIT) break;
    }
    return Array.from(ids);
}

function read() {
    return wx.getStorageSync(KEY);
}

function write(ids) {
    try { wx.setStorageSync(KEY, ids); return true; }
    catch (error) { return false; }
}

function clear() {
    try { wx.removeStorageSync(KEY); return true; }
    catch (error) { return false; }
}

module.exports = { read, write, clear, normalize, LIMIT };
