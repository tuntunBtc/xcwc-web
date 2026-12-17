'use strict';

// 将小鸟日记纯文本（支持段落、**加粗**、==高亮==、![说明](url)）与当天配图数组
// 编排为「文 → 图 → 文」交替的富文本块，供信纸页与「读全文」弹窗统一渲染。

const IMAGE_LINE_RE = /^!\[([^\]]*)\]\(([^)\s]+)\)$/;

function parseRichSpans(text) {
    const src = String(text || '');
    if (!src) return [];
    const spans = [];
    const tokenRe = /(\*\*[^*]+\*\*|==[^=]+==)/g;
    let lastIndex = 0;
    let match;
    while ((match = tokenRe.exec(src)) !== null) {
        if (match.index > lastIndex) {
            spans.push({ text: src.slice(lastIndex, match.index), bold: false, highlight: false });
        }
        const raw = match[0];
        if (raw.startsWith('**') && raw.endsWith('**')) {
            spans.push({ text: raw.slice(2, -2), bold: true, highlight: false });
        } else if (raw.startsWith('==') && raw.endsWith('==')) {
            spans.push({ text: raw.slice(2, -2), bold: false, highlight: true });
        }
        lastIndex = tokenRe.lastIndex;
    }
    if (lastIndex < src.length) {
        spans.push({ text: src.slice(lastIndex), bold: false, highlight: false });
    }
    return spans;
}

function splitSingleParagraphForPhoto(paragraph) {
    const trimmed = paragraph.trim();
    if (trimmed.length < 24) return [trimmed];
    const parts = trimmed.match(/[^。！？!?]+[。！？!?]?/gu);
    if (!parts || parts.length < 2) return [trimmed];
    const head = parts[0].trim();
    const tail = parts.slice(1).join('').trim();
    if (!head || !tail) return [trimmed];
    return [head, tail];
}

function normalizePhotos(photos) {
    const seen = new Set();
    const list = [];
    for (const item of Array.isArray(photos) ? photos : []) {
        const url = typeof item === 'string' ? item : item?.url;
        if (!url || seen.has(url)) continue;
        seen.add(url);
        list.push({
            url,
            caption: typeof item === 'object' && typeof item?.caption === 'string' ? item.caption.trim() : '',
            source: typeof item === 'object' && typeof item?.source === 'string' ? item.source : '',
        });
    }
    return list;
}

function buildDiaryBlocks(rawText, rawPhotos = []) {
    const text = typeof rawText === 'string' ? rawText : '';
    const rawLines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    const embeddedUrls = new Set();
    const parsedItems = [];

    for (const line of rawLines) {
        const imgMatch = line.match(IMAGE_LINE_RE);
        if (imgMatch) {
            const url = imgMatch[2];
            embeddedUrls.add(url);
            parsedItems.push({ type: 'image', url, caption: imgMatch[1].trim() });
        } else {
            parsedItems.push({ type: 'text', text: line });
        }
    }

    const extraPhotos = normalizePhotos(rawPhotos).filter(p => !embeddedUrls.has(p.url));

    // 如果正文里本身已经有显式图片标记，直接在末尾补未嵌入的配图。
    if (embeddedUrls.size > 0) {
        const blocks = parsedItems.map((item, idx) => item.type === 'text'
            ? { key: 't-' + idx, type: 'text', text: item.text, spans: parseRichSpans(item.text) }
            : { key: 'i-' + idx, type: 'image', url: item.url, caption: item.caption });
        extraPhotos.forEach((photo, idx) => {
            blocks.push({ key: 'ep-' + idx, type: 'image', url: photo.url, caption: photo.caption });
        });
        return blocks;
    }

    // 纯文本段落 + 外部配图：智能编排成「前段文字 → 中间完整插图 → 后段文字」。
    let paragraphs = parsedItems.map(item => item.text);
    if (paragraphs.length === 1 && extraPhotos.length > 0) {
        paragraphs = splitSingleParagraphForPhoto(paragraphs[0]);
    }

    const blocks = [];
    if (!paragraphs.length) {
        extraPhotos.forEach((photo, idx) => {
            blocks.push({ key: 'p-' + idx, type: 'image', url: photo.url, caption: photo.caption });
        });
        return blocks;
    }

    if (!extraPhotos.length) {
        paragraphs.forEach((para, idx) => {
            blocks.push({ key: 't-' + idx, type: 'text', text: para, spans: parseRichSpans(para) });
        });
        return blocks;
    }

    // 交替插入：第 1 段文字后放第 1 张图，后续段落与图片依次穿插，保证文→图→文节奏。
    let pIdx = 0;
    let imgIdx = 0;
    while (pIdx < paragraphs.length || imgIdx < extraPhotos.length) {
        if (pIdx < paragraphs.length) {
            const para = paragraphs[pIdx];
            blocks.push({ key: 't-' + pIdx, type: 'text', text: para, spans: parseRichSpans(para) });
            pIdx += 1;
        }
        if (imgIdx < extraPhotos.length) {
            const photo = extraPhotos[imgIdx];
            blocks.push({ key: 'i-' + imgIdx, type: 'image', url: photo.url, caption: photo.caption });
            imgIdx += 1;
        }
    }
    return blocks;
}

module.exports = {
    parseRichSpans,
    buildDiaryBlocks,
};
