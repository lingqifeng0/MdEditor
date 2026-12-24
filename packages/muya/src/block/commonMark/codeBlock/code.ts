import type { Muya } from '../../../muya';
import type { CodeContentState, TState } from '../../../state/types';
import type { Nullable } from '../../../types';
import type CodeBlock from './index';
import { fromEvent } from 'rxjs';
import { CopyType } from '../../../clipboard/types';
import { escapeHTML } from '../../../utils';
import { LINE_NUMBERS_ROWS_CLASS, lineNumbersWrapperHTML } from '../../../utils/codeBlockLineNumbers';
import {
    CODE_COPIED_SVG,
    CODE_COPY_SVG,
    markCodeCopyButtonCopied,
} from '../../../utils/codeCopyIcon';
import logger from '../../../utils/logger';
import Parent from '../../base/parent';
import { ScrollPage } from '../../scrollPage';

const debug = logger('code:');

function renderCopyButtonHTML(copyLabel: string): string {
    const escaped = escapeHTML(copyLabel);
    return `<a class="mu-code-copy" title="${escaped}" aria-label="${escaped}" contenteditable="false">${CODE_COPY_SVG}${CODE_COPIED_SVG}</a>`;
}

class Code extends Parent {
    public override parent: Nullable<CodeBlock> = null;
    // Line numbers only apply to real code blocks (`code-block`). Frontmatter,
    // math, diagram, and html containers all reuse `Code` but must not show
    // a gutter — so we gate creation on the state name, not just the option.
    private readonly _withLineNumbers: boolean;
    private readonly _copyTimers = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>();
    // Cached reference to the gutter wrapper so CodeBlockContent.update() does
    // not pay a querySelector on every keystroke.
    public lineNumbersWrapper: HTMLElement | null = null;

    static override blockName = 'code';

    static create(muya: Muya, state: CodeContentState) {
        const code = new Code(muya, state.name === 'code-block');

        code.append(ScrollPage.loadBlock('codeblock.content').create(muya, state));

        return code;
    }

    override get path() {
        const { path: pPath } = this.parent!;

        return [...pPath];
    }

    constructor(muya: Muya, withLineNumbers: boolean = false) {
        super(muya);
        this.tagName = 'code';
        this.classList = ['mu-code'];
        this.attributes = { spellcheck: 'false' };
        this._withLineNumbers = withLineNumbers;
        this.createDomNode();
        this._createCopyNode();
        this._listen();
    }

    override getState(): TState {
        debug.warn('You can never call `getState` in code');
        return {} as TState;
    }

    // Create the copy button at the top-right; when codeBlockLineNumbers is on
    // AND this Code is hosted inside a real code-block (not frontmatter / math /
    // diagram / html), also create an empty line-numbers wrapper and cache
    // its element so CodeBlockContent.update() can sync rows without a
    // querySelector per keystroke.
    private _createCopyNode() {
        const { i18n, options } = this.muya;
        const withLineNumbers = options.codeBlockLineNumbers && this._withLineNumbers;
        let html = renderCopyButtonHTML(i18n.t('Copy content'));
        if (withLineNumbers)
            html += lineNumbersWrapperHTML();
        this.domNode!.innerHTML = html;
        this.lineNumbersWrapper = withLineNumbers
            ? this.domNode!.querySelector<HTMLElement>(`.${LINE_NUMBERS_ROWS_CLASS}`)
            : null;
    }

    private _listen() {
        const { editor, i18n } = this.muya;

        if (this.domNode == null)
            return;

        const copyButton = this.domNode.firstElementChild as HTMLElement | null;
        if (!copyButton)
            return;

        // Copy code content to clipboard.
        const clickHandler = (event: Event) => {
            event.preventDefault();
            event.stopPropagation();

            const codeContent = this.firstContentInDescendant();

            if (codeContent == null) {
                debug.error('Has no code content');
                return;
            }

            editor.clipboard.copy(CopyType.COPY_CODE_CONTENT, codeContent.text);
            markCodeCopyButtonCopied(copyButton, i18n.t('Copy content'), i18n.t('Copied'), this._copyTimers);
        };

        const mousedownHandler = (event: Event) => {
            event.preventDefault();
        };

        const clickObservable = fromEvent(copyButton, 'click');
        clickObservable.subscribe(clickHandler);

        const mousedownObservable = fromEvent(copyButton, 'mousedown');
        mousedownObservable.subscribe(mousedownHandler);
    }
}

export default Code;
