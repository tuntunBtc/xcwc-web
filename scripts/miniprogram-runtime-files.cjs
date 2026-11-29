'use strict';

const fs = require('node:fs');
const path = require('node:path');

const localRequire = /\brequire(?:\s*\.\s*async)?\s*\(\s*(['"])(\.{1,2}\/[^'"\r\n]+)\1(?=\s*[,\)])/g;
const localTemplate = /<(?:wxs|include|import)\b[^>]*?\ssrc\s*=\s*(['"])(\.{1,2}\/[^'"\r\n]+)\1/g;
const localStyle = /@import\s+(?:url\(\s*)?(['"])(\.{1,2}\/[^'"\r\n]+)\1/g;

function isFile(root, name) {
    return !!fs.statSync(path.join(root, name), { throwIfNoEntry: false })?.isFile();
}

function collectRuntimeFiles(root, app) {
    const subpackages = app.subpackages || app.subPackages || [];
    const routes = app.pages.concat(subpackages.flatMap(pkg => pkg.pages.map(page => pkg.root + '/' + page)));
    const files = new Set(['app.js', 'app.json', 'utils/config.js']);
    const optional = ['app.wxss'];
    if (app.sitemapLocation) files.add(app.sitemapLocation);
    for (const page of routes) {
        files.add(page + '.js');
        files.add(page + '.wxml');
        optional.push(page + '.json', page + '.wxss');
    }
    if (app.tabBar?.custom) {
        files.add('custom-tab-bar/index.js');
        files.add('custom-tab-bar/index.json');
        files.add('custom-tab-bar/index.wxml');
        optional.push('custom-tab-bar/index.wxss');
    }
    for (const file of optional) {
        if (isFile(root, file)) files.add(file);
    }

    // Validate nested styles as well as synchronous and subpackage script dependencies.
    const outside = [];
    const patterns = { '.wxml': localTemplate, '.js': localRequire, '.wxs': localRequire, '.wxss': localStyle };
    const defaults = { '.wxml': '.wxs', '.js': '.js', '.wxs': '.js', '.wxss': '.wxss' };
    for (const file of files) {
        const extension = path.posix.extname(file);
        const pattern = patterns[extension];
        if (!pattern || !isFile(root, file)) continue;
        let contents = fs.readFileSync(path.join(root, file), 'utf8');
        if (extension === '.wxml') contents = contents.replace(/<!--[\s\S]*?-->/g, '');
        if (extension === '.wxss') contents = contents.replace(/\/\*[\s\S]*?\*\//g, '');
        for (const [, , request] of contents.matchAll(pattern)) {
            const target = path.posix.join(path.posix.dirname(file), request);
            if (target === '..' || target.startsWith('../')) {
                outside.push(file + ' → ' + request);
                continue;
            }
            files.add(path.posix.extname(target) ? target : target + defaults[extension]);
        }
    }
    return { files, outside };
}

module.exports = { collectRuntimeFiles, isFile };
