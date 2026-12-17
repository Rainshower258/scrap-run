// 打包为离线单文件 dist/index.html（Node 内置模块，零依赖）
import { readFileSync, writeFileSync, mkdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const read = (p) => readFileSync(join(root, p), 'utf8');

const template = read('template.html');
const css = read('style.css');
const mapsSrc = read('maps.mjs');
const engineSrc = read('engine.mjs');
const renderSrc = read('render.mjs');
const roadsSrc = read('road-markings.mjs');
const audioSrc = read('audio.mjs');
const feedbackSrc = read('feedback.mjs');
const uiSrc = read('ui.mjs');
const atlas = readFileSync(join(root, 'assets/sprites.png'));
const sprites = JSON.parse(read('assets/sprites.json'));
const landscape = readFileSync(join(root, 'assets/landscape.png'));
const landscapeMeta = JSON.parse(read('assets/landscape.json'));

const stripExports = (s) => s.replace(/\bexport\s+(const|let|var|function|class)\b/g, '$1');
const stripImports = (s) => s.replace(/import\s*\{[^}]*\}\s*from\s*'[^']*';\s*/g, '');

const mapsBody = stripExports(mapsSrc);
const roadsBody = stripExports(roadsSrc);
const audioBody = stripExports(audioSrc);
const engineBody = stripExports(stripImports(engineSrc));
const renderBody = stripExports(stripImports(renderSrc)).replace(/export\s*\{[^}]*\};\s*/g, '');
const uiBody = stripImports(uiSrc);

const ENGINE_API =
  '{ VERSION, CFG, TYPES, LOADOUTS, PROP_TYPES, MAPS, MAP_IDS, DEFAULT_MAP, isMapId, ' +
  'normalizeSeed, layoutForSeed, validateLayout, createWorld, step, attachNearest, releaseCargo, ' +
  'observe, restart, exportReplay, findAttachable, valueOf, tierOf, makeWalls, loadMass, pointInPolygon, _internals }';

const bundle =
  'const __FEEDBACK = (() => {\n' + stripExports(feedbackSrc) + '\nreturn { createFeedback, ropeGeometry };\n})();\n\n' +
  'const __AUDIO = (() => {\n' + audioBody + '\nreturn { createGameAudio };\n})();\n\n' +
  'const __ROADS = (() => {\n' + roadsBody + '\nreturn { createRoadMarkings };\n})();\n\n' +
  'const __MAPS = (() => {\n' +
  mapsBody +
  '\nreturn { MAPS, MAP_IDS, DEFAULT_MAP, isMapId };\n})();\n\n' +
  'const __ENGINE = (() => {\n' +
  'const { MAPS: MAP_DATA, MAP_IDS: MAP_ID_LIST, DEFAULT_MAP: DEFAULT_MAP_ID, isMapId: isKnownMapId } = __MAPS;\n' +
  engineBody +
  '\nreturn ' +
  ENGINE_API +
  ';\n})();\n\n' +
  'const __RENDER = (() => {\n' +
  'const { CFG, TYPES, MAPS, valueOf, pointInPolygon } = __ENGINE;\n' +
  'const { createRoadMarkings } = __ROADS;\n' +
  'const { createFeedback, ropeGeometry } = __FEEDBACK;\n' +
  renderBody +
  '\nreturn { createRenderer };\n})();\n\n' +
  '(() => {\n' +
  'const { createWorld, step: engineStep, attachNearest, releaseCargo, observe, exportReplay, findAttachable, layoutForSeed, normalizeSeed, MAPS, MAP_IDS, CFG, TYPES } = __ENGINE;\n' +
  'const { createRenderer } = __RENDER;\n' +
  'const { createGameAudio } = __AUDIO;\n' +
  uiBody +
  '\n})();\n';

const dataUrl = `data:image/png;base64,${atlas.toString('base64')}`;
const landDataUrl = `data:image/png;base64,${landscape.toString('base64')}`;

let html = template;
html = html.replace('<!--INLINE_CSS-->', `<style>\n${css}\n</style>`);
html = html.replace(
  '<!--INLINE_GAME-->',
  `<script>window.__SCRAP_ATLAS__ = '${dataUrl}';\n` +
    `window.__SCRAP_SPRITES__ = ${JSON.stringify(sprites)};\n` +
    `window.__SCRAP_LANDSCAPE__ = '${landDataUrl}';\n` +
    `window.__SCRAP_LANDSCAPE_SPRITES__ = ${JSON.stringify(landscapeMeta.sprites)};</script>\n` +
    `<script type="module">\n${bundle}\n</script>`
);
// 基本校验：不能有外部脚本/样式/图片引用
const bad = [];
if (/<link[^>]+href=["'](?!data:)/i.test(html)) bad.push('external <link>');
if (/<script[^>]+src=/i.test(html)) bad.push('external <script src>');
if (/url\((['"]?)\.\//i.test(html)) bad.push('relative url()');
if (bad.length) {
  console.error('构建失败，存在外部引用：', bad.join(', '));
  process.exit(1);
}

mkdirSync(join(root, 'dist'), { recursive: true });
const out = join(root, 'dist/index.html');
writeFileSync(out, html);
const bytes = statSync(out).size;
console.log(`dist/index.html  ${(bytes / 1024).toFixed(0)} KB`);
console.log(`atlas embedded   ${(atlas.length / 1024).toFixed(0)} KB png -> ${(dataUrl.length / 1024).toFixed(0)} KB data URL`);
console.log(`landscape embed  ${(landscape.length / 1024).toFixed(0)} KB png -> ${(landDataUrl.length / 1024).toFixed(0)} KB data URL`);
console.log(`sprite rects     ${Object.keys(sprites.sprites).join(', ')}`);
console.log(`landscape rects  ${Object.keys(landscapeMeta.sprites).join(', ')}`);
console.log('外部请求检查：通过（无外链脚本/样式/图片）');
