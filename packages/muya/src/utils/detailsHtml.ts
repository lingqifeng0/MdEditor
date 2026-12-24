import type { ILexOption, TBlockToken } from './marked/types';
import { Marked } from 'marked';
import { firstWordOfInfo } from './index';
import { getHighlightHtml } from './marked/getHighlightHtml';
import { transformAliasToOrigin } from './prism/loadLanguage';

const DETAILS_OPEN_START_RE = /^\s*<details(?=\s|>)/i;
const DETAILS_OPEN_TAG_RE = /^<details(\s(?:[^"'<>]|"[^"]*"|'[^']*')*)?>/i;
const DETAILS_CLOSE_END_RE = /<\/details\s*>$/i;
const SUMMARY_LEAD_RE = /^(?:\s|<!--[\s\S]*?-->)*<summary(\s(?:[^"'<>]|"[^"]*"|'[^']*')*)?>([\s\S]*?)<\/summary\s*>/i;
const HTML_SCAN_RE = /<!--[\s\S]*?-->|<(pre|code|script|style)(?:\s(?:[^"'<>]|"[^"]*"|'[^']*')*)?>[\s\S]*?<\/\1\s*>|<details(?:\s(?:[^"'<>]|"[^"]*"|'[^']*')*)?\/?>|<\/details\s*>/gi;

const DIAGRAM_LANGUAGES = new Set([
    'mermaid',
    'plantuml',
    'vega-lite',
    'flowchart',
    'sequence',
]);

interface IDetailsScanResult {
    depth: number;
    closeEnd: number | null;
}

interface IDetailsEnvelope {
    attrs: string;
    inner: string;
}

interface IDetailsSegment {
    kind: 'markdown' | 'details';
    content: string;
}

export function startsWithDetailsOpenTag(source: string): boolean {
    return DETAILS_OPEN_START_RE.test(source);
}

/**
 * Advance `<details>` nesting depth across an HTML fragment, ignoring HTML
 * comments and raw-text elements (`pre`, `code`, `script`, `style`). Stops at
 * the first position where `depth` returns to `0`.
 */
function scanDetailsHtml(chunk: string, initialDepth: number): IDetailsScanResult {
    let depth = initialDepth;
    HTML_SCAN_RE.lastIndex = 0;

    for (let match = HTML_SCAN_RE.exec(chunk); match; match = HTML_SCAN_RE.exec(chunk)) {
        const token = match[0];
        if (token.startsWith('<!--') || match[1])
            continue;

        if (/^<\/details/i.test(token)) {
            if (depth > 0) {
                depth--;
                if (depth === 0)
                    return { depth: 0, closeEnd: HTML_SCAN_RE.lastIndex };
            }
        }
        else if (!token.endsWith('/>')) {
            depth++;
        }
    }

    return { depth, closeEnd: null };
}

function isFenceClose(line: string, fenceChar: string, fenceLen: number): boolean {
    const trimmed = line.replace(/^[ \t]{0,3}/, '');
    let count = 0;
    while (count < trimmed.length && trimmed[count] === fenceChar)
        count++;
    return count >= fenceLen && trimmed.slice(count).trim() === '';
}

function matchFenceOpen(line: string): { fenceChar: string; fenceLen: number; info: string } | null {
    const trimmed = line.replace(/^[ \t]{0,3}/, '');
    const fenceChar = trimmed[0];
    if (fenceChar !== '`' && fenceChar !== '~')
        return null;
    let fenceLen = 0;
    while (fenceLen < trimmed.length && trimmed[fenceLen] === fenceChar)
        fenceLen++;
    if (fenceLen < 3)
        return null;
    const info = trimmed.slice(fenceLen);
    if (fenceChar === '`' && info.includes('`'))
        return null;
    return { fenceChar, fenceLen, info };
}

/**
 * Stitch a CommonMark `<details>` block that was split by blank lines into
 * sibling tokens (e.g. `<details><summary>...</summary>`, fenced code,
 * `</details>`) back into one lossless `html-block` source string.
 *
 * Returns `null` if `token` does not open an unclosed `<details>` or cannot be
 * balanced before the end of the current container (`block-end`).
 */
export function stitchDetailsHtmlBlock(
    token: Extract<TBlockToken, { type: 'html' }>,
    tokens: TBlockToken[],
): string | null {
    if (!startsWithDetailsOpenTag(token.raw))
        return null;

    const first = scanDetailsHtml(token.raw, 0);
    if (first.depth === 0)
        return null;

    let depth = first.depth;
    let source = token.raw;
    let consumed = 0;

    while (consumed < tokens.length) {
        const next = tokens[consumed];
        if (!next || next.type === 'block-end' || !('raw' in next) || typeof next.raw !== 'string')
            return null;

        if (next.type === 'html') {
            const scan = scanDetailsHtml(next.raw, depth);
            depth = scan.depth;
            if (depth === 0 && scan.closeEnd !== null) {
                const closingPart = next.raw.slice(0, scan.closeEnd);
                const remainder = next.raw.slice(scan.closeEnd);
                source += closingPart;
                if (remainder.trim()) {
                    const tailToken: Extract<TBlockToken, { type: 'html' }> = {
                        type: 'html',
                        raw: remainder,
                        text: remainder,
                        pre: false,
                        block: true,
                    };
                    tokens.splice(0, consumed + 1, tailToken);
                }
                else {
                    tokens.splice(0, consumed + 1);
                }
                return source.trim();
            }
        }

        source += next.raw;
        consumed++;
    }

    return null;
}

/**
 * Verify that `source` is a single balanced `<details ...>...</details>` block
 * while skipping fenced code blocks so literal `</details>` lines inside code
 * samples do not prematurely close the envelope.
 */
function parseDetailsEnvelope(source: string): IDetailsEnvelope | null {
    const trimmed = source.trim();
    const openMatch = DETAILS_OPEN_TAG_RE.exec(trimmed);
    if (!openMatch)
        return null;

    const closeMatch = DETAILS_CLOSE_END_RE.exec(trimmed);
    if (!closeMatch || closeMatch.index < openMatch[0].length)
        return null;

    const lines = trimmed.split('\n');
    let depth = 0;
    let fenceChar = '';
    let fenceLen = 0;

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (fenceChar) {
            if (isFenceClose(line, fenceChar, fenceLen)) {
                fenceChar = '';
                fenceLen = 0;
            }
            continue;
        }

        const fence = matchFenceOpen(line);
        if (fence) {
            fenceChar = fence.fenceChar;
            fenceLen = fence.fenceLen;
            continue;
        }

        const scan = scanDetailsHtml(line, depth);
        depth = scan.depth;
        if (depth === 0) {
            const isLastLine = i === lines.length - 1;
            if (!isLastLine || scan.closeEnd !== line.length)
                return null;
        }
    }

    if (depth !== 0 || fenceChar)
        return null;

    return {
        attrs: openMatch[1] ?? '',
        inner: trimmed.slice(openMatch[0].length, closeMatch.index),
    };
}

/**
 * True when `html` is a single balanced `<details ...>...</details>` block.
 */
export function isDetailsHtmlBlock(html: string): boolean {
    return parseDetailsEnvelope(html) !== null;
}

function splitDetailsBodySegments(body: string): IDetailsSegment[] {
    const lines = body.split('\n');
    const segments: IDetailsSegment[] = [];
    let buffer: string[] = [];
    let fenceChar = '';
    let fenceLen = 0;
    let detailsDepth = 0;

    const flush = (kind: 'markdown' | 'details') => {
        if (!buffer.length)
            return;
        segments.push({ kind, content: buffer.join('\n') });
        buffer = [];
    };

    for (const line of lines) {
        if (fenceChar) {
            buffer.push(line);
            if (isFenceClose(line, fenceChar, fenceLen)) {
                fenceChar = '';
                fenceLen = 0;
            }
            continue;
        }

        const fence = matchFenceOpen(line);
        if (fence) {
            fenceChar = fence.fenceChar;
            fenceLen = fence.fenceLen;
            buffer.push(line);
            continue;
        }

        if (detailsDepth === 0) {
            if (startsWithDetailsOpenTag(line)) {
                const scan = scanDetailsHtml(line, 0);
                flush('markdown');
                buffer.push(line);
                if (scan.depth === 0)
                    flush('details');
                else
                    detailsDepth = scan.depth;
                continue;
            }
            buffer.push(line);
            continue;
        }

        buffer.push(line);
        const scan = scanDetailsHtml(line, detailsDepth);
        detailsDepth = scan.depth;
        if (detailsDepth === 0)
            flush('details');
    }

    flush('markdown');
    return segments;
}

/**
 * Collect unique canonical Prism language names from fenced code blocks inside
 * a `<details>` source so `HTMLPreview` can asynchronously load missing
 * grammars before re-highlighting.
 */
export function collectDetailsCodeLanguages(html: string): string[] {
    const lines = html.split('\n');
    const found = new Set<string>();
    let fenceChar = '';
    let fenceLen = 0;

    for (const line of lines) {
        if (fenceChar) {
            if (isFenceClose(line, fenceChar, fenceLen)) {
                fenceChar = '';
                fenceLen = 0;
            }
            continue;
        }

        const fence = matchFenceOpen(line);
        if (!fence)
            continue;

        fenceChar = fence.fenceChar;
        fenceLen = fence.fenceLen;
        const word = firstWordOfInfo(fence.info.trim());
        if (!word || DIAGRAM_LANGUAGES.has(word))
            continue;

        const canonical = transformAliasToOrigin([word])[0] ?? word;
        if (canonical)
            found.add(canonical);
    }

    return [...found];
}

function renderSummaryInline(summaryInner: string): string {
    const trimmed = summaryInner.trim();
    if (!trimmed)
        return '';
    const inlineMarked = new Marked();
    const rendered = inlineMarked.parseInline(trimmed);
    return typeof rendered === 'string' ? rendered : trimmed;
}

function renderDetailsNode(source: string, options: ILexOption): string {
    const envelope = parseDetailsEnvelope(source);
    if (!envelope)
        return source;

    let body = envelope.inner;
    let summaryHtml = '';
    const summaryMatch = SUMMARY_LEAD_RE.exec(body);
    if (summaryMatch) {
        const summaryAttrs = summaryMatch[1] ?? '';
        const summaryContent = renderSummaryInline(summaryMatch[2]);
        summaryHtml = `<summary${summaryAttrs}>${summaryContent}</summary>`;
        body = body.slice(summaryMatch[0].length);
    }

    const segments = splitDetailsBodySegments(body);
    const bodyParts: string[] = [];
    for (const segment of segments) {
        if (!segment.content.trim())
            continue;
        if (segment.kind === 'details') {
            bodyParts.push(renderDetailsNode(segment.content, options));
        }
        else {
            bodyParts.push(
                getHighlightHtml(segment.content, {
                    ...options,
                    frontMatter: false,
                    resolveAliases: true,
                    silentMissingGrammar: true,
                }),
            );
        }
    }

    return `<details${envelope.attrs}>${summaryHtml}${bodyParts.join('\n')}</details>`;
}

/**
 * Transform a balanced `<details>...</details>` block (including nested
 * `<details>` and Markdown content inside its body) into sanitized-ready HTML
 * for `HTMLPreview`.
 */
export function renderDetailsPreviewHtml(html: string, options: ILexOption = {}): string {
    return renderDetailsNode(html, options);
}
