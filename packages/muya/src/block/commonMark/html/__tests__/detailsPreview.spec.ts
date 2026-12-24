// @vitest-environment jsdom

import type HTMLBlock from '../index';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CopyType } from '../../../../clipboard/types';
import { Muya } from '../../../../muya';
import { ParagraphFrontButton } from '../../../../ui/paragraphFrontButton';
import { PreviewToolBar } from '../../../../ui/previewToolBar';
import { getBlock } from '../../../../utils/dom';

const DETAILS_MD = [
    'Before paragraph.',
    '',
    '<details class="code-fold">',
    '<summary>查看本文件完整结构与代码（LoginForm.java）</summary>',
    '',
    '```java',
    'package app.ui;',
    'public class LoginForm {',
    '    // line 3',
    '}',
    '```',
    '',
    '</details>',
    '',
    'After paragraph.',
    '',
].join('\n');

const opened: Muya[] = [];
let frames: Map<number, FrameRequestCallback>;
let frameId: number;

beforeEach(() => {
    window.MUYA_VERSION = 'test';
    frames = new Map();
    frameId = 0;
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
        frames.set(++frameId, callback);
        return frameId;
    });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
    vi.stubGlobal('ResizeObserver', class {
        observe() {}
        unobserve() {}
        disconnect() {}
    });
});

afterEach(() => {
    for (const muya of opened.splice(0)) {
        muya.destroy();
        muya.domNode.remove();
    }
    document.getSelection()?.removeAllRanges();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

function flushFrames() {
    const pending = [...frames.values()];
    frames.clear();
    for (const callback of pending)
        callback(0);
}

function boot(markdown: string, options: Record<string, unknown> = {}) {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const muya = new Muya(host, { markdown, ...options } as ConstructorParameters<typeof Muya>[1]);
    muya.init();
    opened.push(muya);
    flushFrames();
    const element = muya.domNode.querySelector<HTMLElement>('.mu-html-block')!;
    const block = getBlock(element) as HTMLBlock;
    const changed = vi.fn();
    muya.on('json-change', changed);
    return { muya, block, element, changed };
}

describe('collapsible <details> HTMLPreview', () => {
    it('renders collapsed by default with summary, edit button, language badge, copy button, and optional line numbers', () => {
        const { muya, element } = boot(DETAILS_MD, { codeBlockLineNumbers: true });
        const details = element.querySelector<HTMLDetailsElement>('details.mu-details-block')!;

        expect(details).not.toBeNull();
        expect(details.open).toBe(false);
        expect(details.classList.contains('code-fold')).toBe(true);
        expect(details.querySelector('.mu-details-summary-text')?.textContent).toBe('查看本文件完整结构与代码（LoginForm.java）');
        expect(details.querySelector('.mu-details-edit-btn')).not.toBeNull();
        expect(details.querySelector('.mu-details-code-lang')?.textContent).toBe('java');
        expect(details.querySelector('.mu-details-code-copy')).not.toBeNull();

        expect(details.querySelector('.mu-details-body')?.classList.contains('mu-details-body-code-only')).toBe(true);
        const gutter = details.querySelector('.mu-details-code-block .mu-line-numbers-rows')!;
        expect(gutter).not.toBeNull();
        expect(gutter.children.length).toBe(4);
        expect(muya.getMarkdown()).toBe(DETAILS_MD);
    });

    it('renders expanded initially when source specifies <details open>', () => {
        const openMd = DETAILS_MD.replace('<details class="code-fold">', '<details open class="code-fold">');
        const { element } = boot(openMd);
        const details = element.querySelector<HTMLDetailsElement>('details.mu-details-block')!;
        expect(details.open).toBe(true);
    });

    it('clicking the edit button enters inline source editing without toggling <details> or dirtying the document', () => {
        const { muya, block, element, changed } = boot(DETAILS_MD);
        const details = element.querySelector<HTMLDetailsElement>('details.mu-details-block')!;
        const editBtn = element.querySelector<HTMLButtonElement>('.mu-details-edit-btn')!;

        const mousedown = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
        editBtn.dispatchEvent(mousedown);
        expect(mousedown.defaultPrevented).toBe(true);

        editBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
        flushFrames();

        expect(details.open).toBe(false);
        expect(block.active).toBe(true);
        expect(element.classList.contains('mu-active')).toBe(true);

        // Leaving source mode without edits keeps document and history untouched.
        muya.blur(false, true);
        flushFrames();
        muya.flush();
        expect(block.active).toBe(false);
        expect(changed).not.toHaveBeenCalled();
        expect(muya.getMarkdown()).toBe(DETAILS_MD);
    });

    it('copies exact raw code text without trailing newline and shows copied feedback', () => {
        const { muya, element, changed } = boot(DETAILS_MD);
        const copySpy = vi.spyOn(muya.editor.clipboard, 'copy').mockImplementation(() => {});
        const copyBtn = element.querySelector<HTMLButtonElement>('.mu-details-code-copy')!;

        copyBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

        expect(copySpy).toHaveBeenCalledTimes(1);
        expect(copySpy).toHaveBeenCalledWith(
            CopyType.COPY_CODE_CONTENT,
            'package app.ui;\npublic class LoginForm {\n    // line 3\n}',
        );
        expect(copyBtn.classList.contains('mu-code-copy-copied')).toBe(true);
        expect(changed).not.toHaveBeenCalled();
    });

    it('suppresses PreviewToolBar hover overlay on <details> blocks', () => {
        const { muya, element } = boot(DETAILS_MD);
        const toolbar = new PreviewToolBar(muya);
        const preview = element.querySelector<HTMLElement>('.mu-html-preview')!;

        document.body.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
        preview.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
        flushFrames();

        expect(toolbar.status).toBe(false);
        toolbar.destroy();
    });

    it('emits format-click once with direct=true when clicking a link inside <details> preview (plain or Ctrl-click)', () => {
        const md = [
            '<details class="help-fold" open>',
            '<summary>参考资料</summary>',
            '',
            '请查看 [官方文档](https://example.com/docs) 获取详情。',
            '',
            '</details>',
            '',
        ].join('\n');
        const { muya, element } = boot(md);
        const anchor = element.querySelector<HTMLAnchorElement>('.mu-details-body a[href]')!;
        expect(anchor).not.toBeNull();

        const handler = vi.fn();
        muya.on('format-click', handler);

        const plainClick = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
        anchor.dispatchEvent(plainClick);
        expect(plainClick.defaultPrevented).toBe(true);
        expect(handler).toHaveBeenCalledTimes(1);
        expect(handler.mock.calls[0][0].formatType).toBe('link');
        expect(handler.mock.calls[0][0].data).toMatchObject({
            href: 'https://example.com/docs',
            text: '官方文档',
            direct: true,
        });

        // Ctrl-click must also emit only once (HTMLPreview stops propagation so
        // linkMouseEvents does not duplicate the jump).
        handler.mockClear();
        const ctrlClick = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ctrlKey: true });
        anchor.dispatchEvent(ctrlClick);
        expect(handler).toHaveBeenCalledTimes(1);
    });

    it('suppresses ParagraphFrontButton on <details> preview blocks but restores it during source editing', () => {
        const { muya, block, element } = boot(DETAILS_MD);
        const frontBtn = new ParagraphFrontButton(muya);
        const wrapper = document.querySelector<HTMLElement>('.mu-front-button-wrapper')!;

        frontBtn.show(block);
        expect(wrapper.style.opacity).not.toBe('1');

        element.classList.add('mu-active');
        frontBtn.show(block);
        frontBtn.render();
        expect(element.classList.contains('mu-active')).toBe(true);

        frontBtn.destroy();
    });

    it('allows native browser copy when selecting text inside an expanded <details> preview', () => {
        const md = [
            '<details class="help-fold" open>',
            '<summary>操作提示</summary>',
            '',
            '折叠块里的说明文字。',
            '',
            '</details>',
            '',
        ].join('\n');
        const { muya, element } = boot(md);
        const paragraph = element.querySelector<HTMLElement>('.mu-details-body p')!;
        const textNode = paragraph.firstChild!;
        const range = document.createRange();
        range.setStart(textNode, 0);
        range.setEnd(textNode, 5);
        const sel = document.getSelection()!;
        sel.removeAllRanges();
        sel.addRange(range);

        vi.spyOn(muya, 'hasFocus').mockReturnValue(true);
        const copyEvent = new Event('copy', { bubbles: true, cancelable: true });
        Object.defineProperty(copyEvent, 'clipboardData', {
            value: { setData: vi.fn(), getData: vi.fn() },
        });
        document.dispatchEvent(copyEvent);

        expect(copyEvent.defaultPrevented).toBe(false);
    });
});
