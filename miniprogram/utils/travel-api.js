'use strict';

const config = require('./config');
const store = require('./store');

function requestJson(method, path, data, requireAuth = true) {
    return new Promise((resolve, reject) => {
        if (!config.API_BASE) {
            reject(Object.assign(new Error('接口未配置'), { code: 'NO_ENDPOINT' }));
            return;
        }
        const header = { 'content-type': 'application/json' };
        if (requireAuth) {
            const token = store.getToken?.() || '';
            if (!token) {
                reject(Object.assign(new Error('请先登录微信'), { code: 'LOGIN_REQUIRED' }));
                return;
            }
            header.Authorization = 'Bearer ' + token;
        }
        wx.request({
            url: config.API_BASE + path,
            method,
            data,
            header,
            timeout: 12000,
            success(res) {
                if (res.statusCode >= 200 && res.statusCode < 300) {
                    resolve(res.data || {});
                    return;
                }
                const err = new Error(res.data?.message || '请求失败');
                err.code = res.data?.code || ('HTTP_' + res.statusCode);
                err.statusCode = res.statusCode;
                reject(err);
            },
            fail() {
                reject(Object.assign(new Error('网络不稳定，请稍后重试'), { code: 'NETWORK_ERROR' }));
            },
        });
    });
}

function fetchTravelStatus({ petId = '', todaySteps = 0, allowAutoDepart = true } = {}) {
    const q = `petId=${encodeURIComponent(petId)}&todaySteps=${Math.max(0, Math.floor(Number(todaySteps) || 0))}&allowAutoDepart=${allowAutoDepart ? 'true' : 'false'}`;
    return requestJson('GET', '/me/travel/status?' + q, null, true);
}

function sendCannedFood({ petId, todaySteps }) {
    return requestJson('POST', '/me/travel/canned-food', {
        petId,
        todaySteps: Math.max(0, Math.floor(Number(todaySteps) || 0)),
    }, true);
}

function fetchSouvenirs() {
    return requestJson('GET', '/me/souvenirs', null, true);
}

function claimSouvenir(id) {
    return requestJson('POST', '/me/souvenirs/' + encodeURIComponent(id) + '/claim', {}, true);
}

function fetchActivities() {
    return requestJson('GET', '/activities', null, false);
}

function fetchActivityDetail(id) {
    return requestJson('GET', '/activities/' + encodeURIComponent(id), null, false);
}

function persistAiPhoto(imageUrl) {
    return requestJson('POST', '/me/ai-photos/persist', { imageUrl }, true);
}

module.exports = {
    fetchTravelStatus,
    sendCannedFood,
    fetchSouvenirs,
    claimSouvenir,
    fetchActivities,
    fetchActivityDetail,
    persistAiPhoto,
};
