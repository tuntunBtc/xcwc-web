'use strict';

require('./notebook-font-license');
const DAY = 86400000;
const EMPTY = { text: '', note: '' };
const displayDate = key => (key || '').replace(/-/g, '/');
function adjacent(key, step) {
    return new Date(Date.parse(key + 'T00:00:00Z') + step * DAY).toISOString().slice(0, 10);
}
function ownerKey(page, date) {
    if (!page.diary?.accountId || !page.currentBirdId || !date) return '';
    return 'xcwh.owner-diary.v1:' + JSON.stringify([page.diary.accountId, page.currentBirdId, date]);
}
function stored(page, key) {
    if (!key) return EMPTY;
    try {
        const value = page.paperWx.getStorageSync?.(key);
        return value && typeof value.text === 'string' ? { text: value.text, note: typeof value.note === 'string' ? value.note : '' } : EMPTY;
    } catch { return { ...EMPTY, readFailed: true }; }
}
// A handwritten local preview note is created at save time. Cloud replies
// remain attached to their original messages in the calendar.
function replyFor(text) {
    if (/船/.test(text)) return '你也写到了船！我想偷偷问一句，你觉得它回家的时候，会记得岸上的谁呀？';
    if (/雨|下雪/.test(text)) return '读到这儿，我把小脑袋往你的信纸边上挪了挪。下回把窗外的声音也写给我听吧。';
    if (/花|叶/.test(text)) return '我读到你写的花草啦。下次碰见它，替我也多看一小会儿，好吗？';
    if (/累|难过|烦|辛苦/.test(text)) return '这一页我慢慢读完啦。把肩膀借我站一会儿吧，今天换我陪着你。';
    const first = text.split(/[。！？，、\n!?]/u).find(part => part.trim()) || text;
    const chars = Array.from(first.trim());
    return '「' + chars.slice(0, 14).join('') + (chars.length > 14 ? '……' : '') + '」——我在这句话旁边停了一会儿。要是纸上有个小爪印，那就是我来过啦。';
}
function updateContext(page) {
    const key = ownerKey(page, page.selectedDay);
    if (page.paperKey === key) return {};
    page.paperKey = key;
    const row = stored(page, key);
    return { ownerText: row.text, ownerMessage: row.note, paperEditing: false, paperDraft: '',
        paperPanel: '', paperVisibleHeight: 0, paperWarning: row.readFailed ? '本机日记暂时无法读取，请稍后重试。' : '' };
}
function stopTurn(page) {
    clearTimeout(page.folioTimer);
    clearTimeout(page.paperTimer);
    page.paperGesture = null;
    if (page.paperTurnAudio) {
        try { page.paperTurnAudio.destroy(); } catch {}
        page.paperTurnAudio = null;
    }
    const changes = {};
    if (page.data.folioTurn) {
        changes.ownerFace = Boolean(page.folioNext);
        changes.folioTurn = '';
    }
    if (page.data.paperFold) changes.paperFold = null;
    if (Object.keys(changes).length) page.setData(changes);
}
function blocked(page) {
    const d = page.data;
    return d.calendarOpen || d.folioTurn || d.paperEditing || d.paperPanel || d.sendingNote || d.readingLetterId;
}
function foldAt(page, gesture, progress, settling) {
    const p = Math.min(1, Math.max(0, progress));
    const width = page.data.paperWidth * 0.876; // .folio-wrap has 6.2% margins.
    const height = page.data.paperHeight;
    const light = Math.sin(Math.PI * p);
    const radius = width * (0.115 + 0.04 * light);
    const pad = height * 0.085;
    const crease = width + pad - p * (width + 2 * pad + Math.PI * radius);
    const grip = Math.max(0, Math.min(1, gesture.x / page.data.paperWidth));
    const shear = gesture.step * (0.07 + grip * 0.075) * light;
    const ridge = gesture.step < 0 ? crease + radius : width - crease - radius;
    return { step: gesture.step, progress: p, settling, width, height, crease, radius, shear, pad, light,
        shadow: 'left:' + (ridge - radius * 0.7).toFixed(2) + 'px;width:' + (radius * 1.4).toFixed(2) +
            'px;opacity:' + (0.38 * light).toFixed(3) + ';transform:skewX(' + Math.atan(shear).toFixed(3) + 'rad);' };
}
function playPageTurn(page) {
    if (!page.paperWx?.createInnerAudioContext) return;
    try {
        let audio = page.paperTurnAudio;
        if (!audio) {
            audio = page.paperTurnAudio = page.paperWx.createInnerAudioContext();
            audio.src = '/pages/diary/assets/page-turn.m4a';
            audio.volume = 0.8;
        } else {
            audio.stop();
        }
        audio.play();
    } catch { /* A missing audio device must not interrupt a date change. */ }
}
function settleFold(page, gesture, turn) {
    clearTimeout(page.paperTimer);
    const from = page.data.paperFold?.progress || 0;
    const to = turn ? 1 : 0;
    const start = Date.now();
    const duration = (turn ? 260 : 160) + Math.abs(to - from) * 180;
    if (turn) playPageTurn(page);
    const draw = () => {
        if (!page.diaryVisible || page.selectedDay !== gesture.date) {
            page.setData({ paperFold: null });
            return;
        }
        const t = Math.min(1, (Date.now() - start) / duration);
        if (t === 1) {
            if (turn) page.chooseDay(gesture.target);
            page.setData({ paperFold: null }, () => page.measurePaper());
            return;
        }
        const eased = 1 - Math.pow(1 - t, 2);
        page.setData({ paperFold: foldAt(page, gesture, from + (to - from) * eased, true) });
        page.paperTimer = setTimeout(draw, 20);
    };
    draw();
}
function emptyPaperHint(page, target) {
    const d = page.data;
    if (!d.signedIn) return '回到小窝登录微信，就能打开你的小鸟日记。';
    if (!d.birdName) return '有了小鸟后，就能在这里写日记。';
    if (d.ownerFace) return '轻点信纸，写下这一天';
    if (target) {
        const calendar = page.calendarLoad;
        const covered = d.dates.some(day => day.key === target);
        // A summary can exist before its full text is read. Keep unconfirmed
        // pages blank until the user completes the turn and opens that date.
        if (!covered || !calendar?.days || calendar.error || calendar.days[target] || target === page.today) return '';
    } else {
        if (d.dayLoading) return '正在打开这一天的日记……';
        if (d.dayError) return d.dayError + ' 轻点重试';
    }
    return '这一天，小鸟没有留下日记。';
}

const methods = {
    measurePaper() {
        const query = this.paperWx?.createSelectorQuery;
        if (!query || this.data.calendarOpen || this.data.paperEditing || this.data.paperFold) return;
        const value = this.data.ownerFace ? this.data.ownerText : this.data.record?.text;
        const token = [this.data.ownerFace, this.data.paperWidth, this.data.paperHeight, value || ''].join('|');
        if (token === this.measuredPaper) return;
        this.measuredPaper = token;
        if (!value) { if (this.data.paperOverflow) this.setData({ paperOverflow: false }); return; }
        const measure = () => {
            if (this.measuredPaper !== token || !this.diaryVisible) return;
            const nodes = this.paperWx.createSelectorQuery().in(this);
            nodes.select('#notebook-paper .folio-lines').boundingClientRect();
            nodes.select('#notebook-paper .folio-prose').boundingClientRect();
            nodes.exec(([space, text]) => {
                if (this.measuredPaper !== token || !text || !space) return;
                const overflow = text.bottom > space.bottom + 1;
                if (overflow !== this.data.paperOverflow) this.setData({ paperOverflow: overflow });
            });
        };
        if (this.paperWx.nextTick) this.paperWx.nextTick(measure);
        else measure();
    },
    openCalendar() {
        if (blocked(this) || this.data.paperFold) return;
        this.setData({ calendarOpen: true });
    },
    flipNotebook() {
        if (blocked(this) || this.data.paperFold) return;
        this.folioNext = !this.data.ownerFace;
        const direction = this.folioNext ? 'owner' : 'bird';
        this.setData({ folioTurn: 'out-' + direction });
        this.folioTimer = setTimeout(() => {
            this.setData({ ownerFace: this.folioNext, folioTurn: 'in-' + direction });
            this.folioTimer = setTimeout(() => this.setData({ folioTurn: '' }, () => this.measurePaper()), 320);
        }, 320);
    },
    editPaper() {
        if (blocked(this) || this.data.paperFold || Date.now() < this.ignorePaperTapUntil || !this.data.ownerFace) return;
        if (!this.paperKey) return;
        const row = stored(this, this.paperKey);
        if (row.readFailed) {
            this.setData({ paperWarning: '本机日记暂时无法读取，请稍后再试。' });
            return;
        }
        this.setData({ paperEditing: true, paperDraft: row.text, paperWarning: '' });
        this.paperViewportAtEdit = this.data.paperViewport;
    },
    onPaperInput(event) {
        if (this.data.paperEditing) this.setData({ paperDraft: event.detail.value });
    },
    cancelPaper() {
        if (this.data.paperEditing) this.setData({ paperEditing: false, paperDraft: '', paperWarning: '', paperVisibleHeight: 0 });
    },
    savePaper() {
        const text = this.data.paperDraft.trim();
        if (!this.data.paperEditing || !text || !this.paperKey || this.paperKey !== ownerKey(this, this.selectedDay)) return;
        const previous = stored(this, this.paperKey);
        if (previous.readFailed) { this.setData({ paperWarning: '本机日记暂时无法读取，草稿已保留。' }); return; }
        const note = previous.text === text && previous.note ? previous.note : replyFor(text);
        try { this.paperWx.setStorageSync(this.paperKey, { text, note }); }
        catch { this.setData({ paperWarning: '本机保存失败，草稿已保留，请稍后重试。' }); return; }
        this.setData({ ownerText: text, ownerMessage: note, paperEditing: false, paperDraft: '', paperWarning: '', paperVisibleHeight: 0 }, () => this.measurePaper());
    },
    openPaperNote() {
        if (blocked(this) || this.data.paperFold) return;
        this.paperViewportAtEdit = this.data.paperViewport;
        this.setData({ paperPanel: this.data.ownerFace ? 'read' : 'compose' });
    },
    openPaperFull() {
        if (!blocked(this) && !this.data.paperFold) this.setData({ paperPanel: 'full' });
    },
    closePaperPanel() {
        if (!this.data.sendingNote) this.setData({ paperPanel: '', paperVisibleHeight: 0 });
    },
    paperKeyboard(event) {
        if (!this.data.paperEditing && this.data.paperPanel !== 'compose') return;
        const height = Number(event.detail.height) || 0;
        const space = Math.max(100, this.paperViewportAtEdit - height);
        this.setData({ paperVisibleHeight: height ? space : 0,
            paperEditorHeight: Math.max(82, Math.min(this.data.paperHeight, space - this.data.navTop - this.data.navHeight - 90)) });
    },
    holdPanel() {},
    paperStart(event) {
        if (blocked(this) || this.data.paperFold || event.touches.length !== 1 || !this.selectedDay) return;
        const touch = event.touches[0];
        this.paperGesture = { x: touch.clientX, y: touch.clientY, time: Date.now(), date: this.selectedDay };
    },
    paperMove(event) {
        const g = this.paperGesture;
        if (!g) return;
        if (event.touches.length !== 1 || blocked(this) || this.selectedDay !== g.date) { this.paperCancel(); return; }
        const touch = event.touches[0];
        const dy = touch.clientY - g.y;
        if (!g.step) {
            if (Math.abs(dy) < 8 || Math.abs(dy) < Math.abs(touch.clientX - g.x) * 1.15) return;
            g.step = dy < 0 ? -1 : 1;
            g.target = adjacent(g.date, g.step);
            g.boundary = g.target > this.today;
            const entry = this.calendarLoad?.days?.[g.target];
            const preview = this.data.ownerFace ? stored(this, ownerKey(this, g.target)).text : entry?.text;
            if (!g.boundary) this.setData({ peekDate: displayDate(g.target), peekText: preview || '',
                peekHint: emptyPaperHint(this, g.target), foldHint: emptyPaperHint(this) });
        }
        g.delta = Math.max(0, dy * g.step);
        const now = Date.now();
        if (now - (g.lastPaint || 0) < 16) return;
        g.lastPaint = now;
        if (g.boundary) this.setData({ paperFold: { tug: Math.min(7, Math.sqrt(g.delta) * 0.5) } });
        else this.setData({ paperFold: foldAt(this, g, g.delta / this.data.paperHeight, false) });
    },
    paperEnd(event) {
        const g = this.paperGesture;
        this.paperGesture = null;
        if (!g?.step) return;
        this.ignorePaperTapUntil = Date.now() + 400;
        const touch = event.changedTouches[0];
        const distance = touch ? (touch.clientY - g.y) * g.step : g.delta || 0;
        const speed = distance / Math.max(16, Date.now() - g.time);
        const turn = !g.boundary && (distance >= this.data.paperHeight / 2 || (distance >= 58 && speed >= 0.54));
        if (g.boundary) { this.setData({ paperFold: null }); return; }
        settleFold(this, g, turn);
    },
    paperCancel() {
        const g = this.paperGesture;
        this.paperGesture = null;
        this.ignorePaperTapUntil = Date.now() + 350;
        if (!g || !this.data.paperFold) return;
        if (g.boundary || this.selectedDay !== g.date) this.setData({ paperFold: null });
        else settleFold(this, g, false);
    },
};

module.exports = { methods, stopTurn, updateContext, displayDate, data: {
    calendarOpen: false, ownerFace: false, folioTurn: '', paperDate: '', ownerText: '', ownerMessage: '',
    paperEditing: false, paperDraft: '', paperPanel: '', paperWarning: '', paperFold: null, paperOverflow: false,
    peekDate: '', peekText: '', peekHint: '', foldHint: '', paperHeight: 300, paperWidth: 375, paperVisibleHeight: 0, paperEditorHeight: 300,
} };
