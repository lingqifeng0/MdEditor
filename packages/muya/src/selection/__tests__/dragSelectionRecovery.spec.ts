// @vitest-environment jsdom

import type Content from '../../block/base/content';
import type { Muya } from '../../muya';
import type TextSelection from '../TextSelection';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Muya as MuyaClass } from '../../muya';
import { resolveRangeEndpoint } from '../dom';
import { SelectionCaretType, SelectionDirection } from '../types';

vi.mock('../../utils/prism/index', () => ({
    default: {},
    walkTokens: () => null,
    loadedLanguages: new Set(),
    transformAliasToOrigin: (s: string) => s,
    loadLanguage: () => null,
    search: () => [],
}));

const bootedHosts: HTMLElement[] = [];

beforeEach(() => {
    window.MUYA_VERSION = 'test';
});

afterEach(() => {
    while (bootedHosts.length)
        bootedHosts.pop()!.remove();
    document.getSelection()?.removeAllRanges();
    vi.restoreAllMocks();
    delete (window as Partial<Window>).MUYA_VERSION;
});

function bootMuya(markdown: string): Muya {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const muya = new MuyaClass(host, { markdown } as ConstructorParameters<typeof MuyaClass>[1]);
    muya.init();
    bootedHosts.push(muya.domNode);
    return muya;
}

function makeRangeSelection(
    anchorBlock: Content,
    anchorOffset: number,
    focusBlock: Content,
    focusOffset: number,
) {
    const same = anchorBlock === focusBlock;
    return {
        anchor: { offset: anchorOffset, block: anchorBlock, path: anchorBlock.path },
        focus: { offset: focusOffset, block: focusBlock, path: focusBlock.path },
        isCollapsed: same && anchorOffset === focusOffset,
        isSelectionInSameBlock: same,
        direction: same
            ? (anchorOffset <= focusOffset ? SelectionDirection.FORWARD : SelectionDirection.BACKWARD)
            : SelectionDirection.BACKWARD,
        type: SelectionCaretType.RANGE,
    };
}

describe('textSelection drag recovery and container boundary endpoints', () => {
    it('does not snap back to a previous line on mouseup when a drag briefly crosses blocks then returns', () => {
        const muya = bootMuya('- prev line\n- next line\n');
        const scrollPage = muya.editor.scrollPage!;
        const prevLine = scrollPage.firstContentInDescendant()!;
        const nextLine = scrollPage.lastContentInDescendant()!;

        let live = makeRangeSelection(nextLine, nextLine.text.length, prevLine, 4);
        const textSel = muya.editor.selection.current as TextSelection;
        vi.spyOn(textSel, 'getSelection').mockImplementation(() => live);
        const setSelSpy = vi.spyOn(textSel, 'setSelection').mockImplementation(() => {});

        // 1. Left-button drag starts on nextLine and briefly crosses up onto prevLine.
        muya.domNode.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
        muya.domNode.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, button: 0 }));

        // 2. Pointer returns to nextLine before mouseup (now a single-block selection).
        live = makeRangeSelection(nextLine, 0, nextLine, nextLine.text.length);
        muya.domNode.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, button: 0 }));
        muya.domNode.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }));

        expect(setSelSpy).not.toHaveBeenCalled();
    });

    it('still guards against stale cross-block cache even if mouseup fires before a final same-block mousemove', () => {
        const muya = bootMuya('- prev line\n- next line\n');
        const scrollPage = muya.editor.scrollPage!;
        const prevLine = scrollPage.firstContentInDescendant()!;
        const nextLine = scrollPage.lastContentInDescendant()!;

        let live = makeRangeSelection(nextLine, nextLine.text.length, prevLine, 4);
        const textSel = muya.editor.selection.current as TextSelection;
        vi.spyOn(textSel, 'getSelection').mockImplementation(() => live);
        const setSelSpy = vi.spyOn(textSel, 'setSelection').mockImplementation(() => {});

        muya.domNode.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
        muya.domNode.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, button: 0 }));

        // Live selection returns to nextLine right as mouseup fires without an intervening mousemove.
        live = makeRangeSelection(nextLine, 0, nextLine, nextLine.text.length);
        muya.domNode.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }));

        expect(setSelSpy).not.toHaveBeenCalled();
    });

    it('ignores right-click mousedown so opening a context menu never triggers drag selection replay', () => {
        const muya = bootMuya('- prev line\n- next line\n');
        const scrollPage = muya.editor.scrollPage!;
        const prevLine = scrollPage.firstContentInDescendant()!;
        const nextLine = scrollPage.lastContentInDescendant()!;

        const live = makeRangeSelection(nextLine, nextLine.text.length, prevLine, 4);
        const textSel = muya.editor.selection.current as TextSelection;
        vi.spyOn(textSel, 'getSelection').mockImplementation(() => live);
        const setSelSpy = vi.spyOn(textSel, 'setSelection').mockImplementation(() => {});

        muya.domNode.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 2 }));
        muya.domNode.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, button: 2 }));
        muya.domNode.dispatchEvent(new MouseEvent('mouseleave', { bubbles: true }));

        expect(setSelSpy).not.toHaveBeenCalled();
    });

    it('resolves selection endpoints landing on <p>/<li> container boundaries to the adjacent .mu-content block', () => {
        const muya = bootMuya('- prev line\n- next line\n');
        const scrollPage = muya.editor.scrollPage!;
        const nextLine = scrollPage.lastContentInDescendant()!;
        const nextParagraph = nextLine.domNode!.parentElement!;
        const nextListItem = nextParagraph.parentElement!;

        const atStart = resolveRangeEndpoint(nextListItem, 0);
        expect(atStart?.block).toBe(nextLine);
        expect(atStart?.offset).toBe(0);

        const atEnd = resolveRangeEndpoint(nextParagraph, nextParagraph.childNodes.length);
        expect(atEnd?.block).toBe(nextLine);
        expect(atEnd?.offset).toBe(nextLine.text.length);
    });
});
