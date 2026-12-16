'use strict';

const { birdAvatar } = require('../../utils/bird-preview-art');

module.exports = function diaryAccount(snapshot) {
    const accountId = snapshot?.status?.signedIn ? snapshot.userId : '';
    const pets = accountId ? snapshot.pets : [];
    let ipCovers = {};
    try {
        const raw = typeof wx !== 'undefined' && typeof wx.getStorageSync === 'function' ? wx.getStorageSync('xcwh_ip_covers_v1') : null;
        if (raw && typeof raw === 'object') ipCovers = raw;
    } catch (_) {}
    return {
        accountId: accountId || '',
        selectedBirdId: accountId ? snapshot.petId : '',
        birds: (pets || []).map(pet => ({
            id: pet.petId,
            label: pet.nickname || '小鸟',
            avatar: ipCovers[pet.characterId] || ipCovers[pet.diaryCharacterId] || birdAvatar(pet.birdCode),
        })),
    };
};
