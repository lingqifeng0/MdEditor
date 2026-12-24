import type { Muya } from '../../../muya';
import type { IHtmlBlockState, TState } from '../../../state/types';
import { CopyType } from '../../../clipboard/types';
import { CLASS_NAMES, PREVIEW_DOMPURIFY_CONFIG } from '../../../config';
import { sanitize } from '../../../utils';
import {
    computeLineCount,
    LINE_NUMBERS_ROWS_CLASS,
    repositionLineNumberSpans,
    syncLineNumbersSpans,
} from '../../../utils/codeBlockLineNumbers';
import {
    CODE_COPIED_SVG,
    CODE_COPY_SVG,
    markCodeCopyButtonCopied,
} from '../../../utils/codeCopyIcon';
import {
    collectDetailsCodeLanguages,
    isDetailsHtmlBlock,
    renderDetailsPreviewHtml,
} from '../../../utils/detailsHtml';
import { getImageSrc } from '../../../utils/image';
import logger from '../../../utils/logger';
import prism, { loadedLanguages, loadLanguage } from '../../../utils/prism';
import Parent from '../../base/parent';

const debug = logger('htmlPreview:');

// Elements whose rendered content comes from attributes (e.g. `src`) rather
// than child nodes, so an empty tag body must not be treated as an empty block.
const SELF_CONTAINED_MEDIA = new Set(['video', 'audio']);
const LANGUAGE_CLASS_RE = /\blanguage-(\S+)/;

// A single element with an empty body (`<div></div>`), except self-contained
// media elements whose content lives in attributes (`<video src=...></video>`).
export function isEmptyHtmlBlock(html: string): boolean {
    // eslint-disable-next-line regexp/no-super-linear-backtracking, regexp/optimal-quantifier-concatenation
    const match = html.trim().match(/^<([a-z][a-z\d]*)[^>]*>\s*<\/\1>$/);
    return !!match && !SELF_CONTAINED_MEDIA.has(match[1]);
}

function trimTrailingNewline(codeEl: HTMLElement): void {
    const walker = codeEl.ownerDocument.createTreeWalker(codeEl, NodeFilter.SHOW_TEXT);
    let lastText: Text | null = null;
    let current = walker.nextNode() as Text | null;
    while (current) {
        if (current.data.length > 0)
            lastText = current;
        current = walker.nextNode() as Text | null;
    }
    if (lastText && lastText.data.endsWith('\n')) {
        lastText.data = lastText.data.slice(0, -1);
        if (!lastText.data)
            lastText.remove();
    }
}

class HTMLPreview extends Parent {
    private _html: string;
    private _imageReloadVersion = 0;
    private _imageReloadToken = '';
    private _langLoadToken = 0;
    private _copyTimers = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>();

    static override blockName = 'html-preview';

    static create(muya: Muya, state: IHtmlBlockState) {
        const htmlBlock = new HTMLPreview(muya, state);

        return htmlBlock;
    }

    override get path() {
        debug.warn('You can never call `get path` in htmlPreview');
        return [];
    }

    constructor(muya: Muya, { text }: IHtmlBlockState) {
        super(muya);
        this.tagName = 'div';
        this._html = text;
        this.classList = [CLASS_NAMES.MU_HTML_PREVIEW];
        this.attributes = {
            spellcheck: 'false',
            contenteditable: 'false',
        };
        this.createDomNode();
        this._attachDetailsHandlers();
        this.update();
    }

    private _attachDetailsHandlers() {
        const domNode = this.domNode;
        if (!domNode)
            return;
        const { eventCenter } = this.muya;

        eventCenter.attachDOMEvent(domNode, 'mousedown', (event) => {
            const target = event.target;
            if (!(target instanceof Element))
                return;
            if (target.closest('.mu-details-edit-btn, .mu-details-code-copy')) {
                event.preventDefault();
                event.stopPropagation();
            }
        });

        eventCenter.attachDOMEvent(domNode, 'click', (event) => {
            const target = event.target;
            if (!(target instanceof Element))
                return;

            const editButton = target.closest<HTMLElement>('.mu-details-edit-btn');
            if (editButton && domNode.contains(editButton)) {
                event.preventDefault();
                event.stopPropagation();
                this._enterSourceEdit();
                return;
            }

            const copyButton = target.closest<HTMLElement>('.mu-details-code-copy');
            if (copyButton && domNode.contains(copyButton)) {
                event.preventDefault();
                event.stopPropagation();
                this._copyDetailsCode(copyButton);
                return;
            }

            // Inside read-only `<details>` previews, plain click on an `<a href>`
            // cannot place a caret anyway, so open links directly (skipping text
            // drag selections). Stop propagation so `linkMouseEvents` does not
            // emit a duplicate `format-click` on Ctrl/Cmd-click.
            const detailsAnchor = target.closest<HTMLAnchorElement>('.mu-details-block a[href]');
            if (detailsAnchor && domNode.contains(detailsAnchor)) {
                if (event instanceof MouseEvent && event.button !== 0)
                    return;
                const selection = domNode.ownerDocument.defaultView?.getSelection();
                if (selection && !selection.isCollapsed)
                    return;
                const href = detailsAnchor.getAttribute('href')?.trim();
                event.preventDefault();
                event.stopPropagation();
                if (href) {
                    eventCenter.emit('format-click', {
                        event,
                        formatType: 'link',
                        data: {
                            href,
                            raw: detailsAnchor.outerHTML,
                            text: detailsAnchor.textContent ?? '',
                            direct: true,
                        },
                    });
                }
                return;
            }

            // Clicking another `<details>` card should close any currently open
            // inline HTML-block source editor without moving ordinary prose carets.
            const activeOutMost = this.muya.editor.activeContentBlock?.outMostBlock;
            if (activeOutMost?.blockName === 'html-block' && activeOutMost !== this.parent)
                this.muya.editor.activeContentBlock = null;
        });

        // `toggle` does not bubble; capture it on the preview root to reposition
        // wrapped line numbers once an expanded `<details>` becomes measurable.
        eventCenter.attachDOMEvent(domNode, 'toggle', (event) => {
            const target = event.target;
            if (!(target instanceof HTMLDetailsElement) || !target.open)
                return;
            if (this.muya.options.codeBlockLineNumbers)
                this._repositionDetailsLineNumbers(target);
        }, true);
    }

    private _enterSourceEdit() {
        const content = this.parent?.firstContentInDescendant();
        if (!content)
            return;
        if (document.activeElement !== this.muya.domNode)
            this.muya.domNode.focus({ preventScroll: true });
        content.setCursor(0, 0, true);
    }

    private _copyDetailsCode(button: HTMLElement) {
        const pre = button.closest('pre');
        const codeEl = pre?.querySelector<HTMLElement>('code');
        const codeText = codeEl?.textContent ?? '';
        this.muya.editor.clipboard.copy(CopyType.COPY_CODE_CONTENT, codeText);
        const { i18n } = this.muya;
        markCodeCopyButtonCopied(button, i18n.t('Copy content'), i18n.t('Copied'), this._copyTimers);
    }

    private _repositionDetailsLineNumbers(scope: Element) {
        requestAnimationFrame(() => {
            if (!scope.isConnected || !this.muya.options.codeBlockLineNumbers)
                return;
            const blocks = scope.querySelectorAll<HTMLElement>('.mu-details-code-block');
            for (const pre of blocks) {
                const wrapper = pre.querySelector<HTMLElement>(`:scope > .${LINE_NUMBERS_ROWS_CLASS}`);
                const codeEl = pre.querySelector<HTMLElement>(':scope > code');
                if (wrapper && codeEl)
                    repositionLineNumberSpans(wrapper, codeEl);
            }
        });
    }

    private _decorateDetailsTree(body: HTMLElement) {
        const { i18n, options } = this.muya;
        const doc = body.ownerDocument;
        const allDetails = Array.from(body.querySelectorAll<HTMLDetailsElement>('details'));

        for (const details of allDetails) {
            details.classList.add('mu-details-block');
            const isOutermost = !details.parentElement?.closest('details');

            let summary = Array.from(details.children).find(
                (child): child is HTMLElement => child.tagName === 'SUMMARY',
            );
            if (!summary) {
                summary = doc.createElement('summary');
                summary.textContent = i18n.t('Details');
                details.insertBefore(summary, details.firstChild);
            }

            summary.classList.add('mu-details-summary');
            const summaryText = doc.createElement('span');
            summaryText.className = 'mu-details-summary-text';
            while (summary.firstChild)
                summaryText.appendChild(summary.firstChild);

            const chevron = doc.createElement('span');
            chevron.className = 'mu-details-chevron';
            chevron.setAttribute('aria-hidden', 'true');

            summary.appendChild(chevron);
            summary.appendChild(summaryText);

            if (isOutermost) {
                const editBtn = doc.createElement('button');
                editBtn.type = 'button';
                editBtn.className = 'mu-details-edit-btn';
                editBtn.textContent = i18n.t('Edit content');
                editBtn.setAttribute('title', i18n.t('Edit content'));
                summary.appendChild(editBtn);
            }

            const bodyWrap = doc.createElement('div');
            bodyWrap.className = 'mu-details-body';
            const trailingNodes = Array.from(details.childNodes).filter(node => node !== summary);
            for (const node of trailingNodes)
                bodyWrap.appendChild(node);
            details.appendChild(bodyWrap);
        }

        const codeBlocks = Array.from(body.querySelectorAll<HTMLElement>('.mu-details-body pre > code'));
        for (const codeEl of codeBlocks) {
            const pre = codeEl.parentElement;
            if (!pre || pre.tagName !== 'PRE')
                continue;
            trimTrailingNewline(codeEl);
            pre.classList.add('mu-details-code-block');
            codeEl.classList.add('mu-details-code');

            const langMatch = LANGUAGE_CLASS_RE.exec(codeEl.className);
            const lang = langMatch?.[1] ?? '';

            const actions = doc.createElement('div');
            actions.className = 'mu-details-code-actions';
            actions.setAttribute('contenteditable', 'false');

            if (lang) {
                const langBadge = doc.createElement('span');
                langBadge.className = 'mu-details-code-lang';
                langBadge.textContent = lang;
                actions.appendChild(langBadge);
            }

            const copyBtn = doc.createElement('button');
            copyBtn.type = 'button';
            copyBtn.className = 'mu-details-code-copy';
            copyBtn.setAttribute('title', i18n.t('Copy content'));
            copyBtn.setAttribute('aria-label', i18n.t('Copy content'));
            copyBtn.innerHTML = `${CODE_COPY_SVG}${CODE_COPIED_SVG}`;
            actions.appendChild(copyBtn);
            pre.insertBefore(actions, codeEl);

            if (options.codeBlockLineNumbers) {
                pre.classList.add('mu-line-numbers');
                const gutter = doc.createElement('span');
                gutter.className = LINE_NUMBERS_ROWS_CLASS;
                gutter.setAttribute('contenteditable', 'false');
                gutter.setAttribute('aria-hidden', 'true');
                syncLineNumbersSpans(gutter, computeLineCount(codeEl.textContent ?? ''));
                pre.appendChild(gutter);
            }
        }

        // Flush layout when a `<details>` body contains solely a code block so
        // the summary header and code block read as one seamless container.
        for (const bodyWrap of Array.from(body.querySelectorAll<HTMLElement>('.mu-details-body'))) {
            const nonWhitespaceNodes = Array.from(bodyWrap.childNodes).filter(
                node => node.nodeType !== Node.TEXT_NODE || (node.textContent ?? '').trim().length > 0,
            );
            if (
                nonWhitespaceNodes.length === 1
                && nonWhitespaceNodes[0] instanceof Element
                && nonWhitespaceNodes[0].classList.contains('mu-details-code-block')
            ) {
                bodyWrap.classList.add('mu-details-body-code-only');
            }
        }
    }

    private _loadMissingDetailsLanguages(html: string) {
        const missing = collectDetailsCodeLanguages(html).filter(
            lang => !loadedLanguages.has(lang) && !prism.languages[lang],
        );
        if (!missing.length)
            return;

        const token = ++this._langLoadToken;
        loadLanguage(missing)
            .then((statuses) => {
                if (token !== this._langLoadToken || this._html !== html || !this.domNode?.isConnected)
                    return;
                const newlyLoaded = statuses?.some(item => item.status === 'loaded')
                    || missing.some(lang => !!prism.languages[lang]);
                if (newlyLoaded)
                    this._renderHtml(html, true);
            })
            .catch((err) => {
                debug.warn(err);
            });
    }

    update(html = this._html) {
        const sameSource = this._html === html;
        if (!sameSource) {
            this._html = html;
            this._langLoadToken++;
        }

        this._renderHtml(html, sameSource);
    }

    private _renderHtml(html: string, preserveOpenState: boolean) {
        const {
            disableHtml,
            transformHtmlPreview,
            footnote,
            texMathDollars,
            texMathGfm,
            texMathSingleBackslash,
            texMathDoubleBackslash,
            superSubScript,
        } = this.muya.options;

        const isDetails = !disableHtml && isDetailsHtmlBlock(html);
        const openStates = preserveOpenState && isDetails
            ? Array.from(this.domNode!.querySelectorAll<HTMLDetailsElement>('details')).map(el => el.open)
            : null;

        const preparedHtml = isDetails
            ? renderDetailsPreviewHtml(html, {
                    footnote,
                    texMathDollars,
                    texMathGfm,
                    texMathSingleBackslash,
                    texMathDoubleBackslash,
                    superSubScript,
                })
            : html;
        const renderedHtml = !disableHtml && transformHtmlPreview ? transformHtmlPreview(preparedHtml) : preparedHtml;
        const htmlContent = sanitize(renderedHtml, PREVIEW_DOMPURIFY_CONFIG, disableHtml) as string;

        // handle empty html block
        if (isEmptyHtmlBlock(htmlContent)) {
            this.domNode!.innerHTML
                = `<div class="${CLASS_NAMES.MU_EMPTY}">&lt;Empty HTML Block&gt;</div>`;
        }
        else {
            const parser = new DOMParser();
            const doc = parser.parseFromString(htmlContent, 'text/html');
            const body = doc.documentElement.querySelector('body')!;
            const imgs = body.querySelectorAll('img');

            for (const img of imgs) {
                const src = img.getAttribute('src')!;
                const imageSrc = getImageSrc(src);
                let renderedSrc = imageSrc.src;
                if (this._imageReloadToken && /^file:/i.test(renderedSrc)) {
                    try {
                        const url = new URL(renderedSrc);
                        url.searchParams.set('mucache', this._imageReloadToken);
                        renderedSrc = url.href;
                    }
                    catch {}
                }
                img.setAttribute('src', renderedSrc);
            }

            if (isDetails)
                this._decorateDetailsTree(body);

            this.domNode!.innerHTML = body.innerHTML;

            if (isDetails) {
                const detailsEls = Array.from(this.domNode!.querySelectorAll<HTMLDetailsElement>('details'));
                if (openStates && openStates.length === detailsEls.length) {
                    for (let i = 0; i < detailsEls.length; i++)
                        detailsEls[i].open = openStates[i];
                }
                if (this.muya.options.codeBlockLineNumbers && detailsEls.some(el => el.open))
                    this._repositionDetailsLineNumbers(this.domNode!);
                this._loadMissingDetailsLanguages(html);
            }
        }
    }

    /** Reload local image files without changing their source attributes in document state. */
    reloadImages() {
        this._imageReloadToken = `${Date.now()}-${++this._imageReloadVersion}`;
        this.update();
    }

    override getState(): TState {
        debug.warn('You can never call `getState` in htmlPreview');
        return {} as TState;
    }
}

export default HTMLPreview;
