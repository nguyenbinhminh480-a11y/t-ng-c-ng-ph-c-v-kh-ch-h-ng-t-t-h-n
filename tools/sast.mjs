// Cổng điều phối mỏng cho sàn SAST nội bộ (0 phụ thuộc ngoài, thích ứng TypeScript 7.0 native).
export { tokenizeJs } from './sast/js-lexer.mjs';
export { scanJsSecurity } from './sast/js-scan.mjs';
export { parseCssAssets, parseHtmlAssets, stripCssComments, stripHtmlComments } from './sast/markup.mjs';
export { scanAiTextSafety } from './sast/ai-safety.mjs';
