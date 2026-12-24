// utils used in selection/index.js
import type Content from '../block/base/content';
import type { IAnchorFocusInfo } from './types';
import { CLASS_NAMES } from '../config';
import { isElement, lineBounds } from '../utils';
import { getBlock } from '../utils/dom';

export function isContentDOM(element: HTMLElement) {
    return (
        element
        && element.tagName === 'SPAN'
        && element.classList.contains('mu-content')
    );
}

export function findContentDOM(node: Node | null | undefined) {
    if (!node)
        return null;

    do {
        if (node instanceof HTMLElement && isContentDOM(node))
            return node;

        node = node.parentNode;
    } while (node);

    return null;
}

function isHiddenPreviewSource(contentDOM: HTMLElement): boolean {
    const figure = contentDOM.closest('figure');
    if (!figure)
        return false;
    if (
        figure.classList.contains(CLASS_NAMES.MU_ACTIVE)
        || figure.classList.contains(CLASS_NAMES.MU_DISABLE_HTML_RENDER)
    ) {
        return false;
    }
    return !!contentDOM.closest('.mu-html-container, .mu-math-container, .mu-diagram-container');
}

function resolveBoundaryContent(container: Node, offset: number): IAnchorFocusInfo | null {
    if (
        !(container instanceof HTMLElement)
        || !container.closest('.mu-container')
        || container.closest(`.${CLASS_NAMES.MU_HTML_PREVIEW}, .mu-math-preview, .mu-diagram-preview`)
    ) {
        return null;
    }

    const resolveEdge = (root: Node, atEnd: boolean): IAnchorFocusInfo | null => {
        if (!(root instanceof HTMLElement))
            return null;
        const candidates = isContentDOM(root)
            ? [root]
            : Array.from(root.querySelectorAll<HTMLElement>('.mu-content'));
        const ordered = atEnd ? candidates.reverse() : candidates;
        for (const el of ordered) {
            if (isHiddenPreviewSource(el))
                continue;
            const block = getBlock(el);
            if (block?.isContent() && block.outMostBlock)
                return { offset: atEnd ? block.text.length : 0, block, path: block.path };
        }
        return null;
    };

    const children = container.childNodes;
    const clamped = Math.max(0, Math.min(offset, children.length));

    for (let i = clamped; i < children.length; i++) {
        const found = resolveEdge(children[i], false);
        if (found)
            return found;
    }

    for (let i = clamped - 1; i >= 0; i--) {
        const found = resolveEdge(children[i], true);
        if (found)
            return found;
    }

    return null;
}

export function resolveEndpoint(node: Node, offset: number): IAnchorFocusInfo | null {
    const contentDOM = findContentDOM(node);
    if (!contentDOM)
        return null;

    const block = getBlock(contentDOM);
    if (!block?.isContent() || !block.outMostBlock)
        return null;

    return {
        offset: getOffsetOfParagraph(node, contentDOM) + offset,
        block,
        path: block.path,
    };
}

/**
 * Resolve a non-collapsed DOM range endpoint, falling back to the nearest
 * visible `.mu-content` boundary when Chromium places the range start/end on a
 * block wrapper element (such as `<p>` or `<li>`) rather than a text node.
 */
export function resolveRangeEndpoint(node: Node, offset: number): IAnchorFocusInfo | null {
    return resolveEndpoint(node, offset) ?? resolveBoundaryContent(node, offset);
}

function caretAt(doc: Document, x: number, y: number): { node: Node; offset: number } | null {
    const position = doc.caretPositionFromPoint?.(x, y);
    if (position)
        return { node: position.offsetNode, offset: position.offset };

    const range = doc.caretRangeFromPoint?.(x, y);

    return range ? { node: range.startContainer, offset: range.startOffset } : null;
}

export function lineAtPoint(
    doc: Document,
    x: number,
    y: number,
): { block: Content; start: number; end: number } | null {
    const caret = caretAt(doc, x, y);
    const clicked = caret && resolveEndpoint(caret.node, caret.offset);
    if (!clicked)
        return null;

    const { block, offset } = clicked;
    const [start, end] = lineBounds(block.text, offset);

    return { block, start, end };
}

export function compareParagraphsOrder(paragraph1: HTMLElement, paragraph2: HTMLElement) {
    return (
        paragraph1.compareDocumentPosition(paragraph2)
        & Node.DOCUMENT_POSITION_FOLLOWING
    );
}

export function getTextContent(node: Node, blackList: string[] = []) {
    if (node.nodeType === Node.TEXT_NODE || blackList.length === 0)
        return node.textContent!;

    let text = '';
    if (
        isElement(node)
        && blackList.some(
            className => node.classList && node.classList.contains(className),
        )
    ) {
        return text;
    }

    if (node.nodeType === Node.TEXT_NODE) {
        text += node.textContent;
    }
    else if (
        isElement(node)
        && node.classList.contains(`${CLASS_NAMES.MU_INLINE_IMAGE}`)
    ) {
    // handle inline image
        const raw = node.getAttribute('data-raw');
        const imageContainer = node.querySelector(
            `.${CLASS_NAMES.MU_IMAGE_CONTAINER}`,
        );
        const hasImg = imageContainer!.querySelector('img');
        const childNodes = imageContainer!.childNodes;
        if (childNodes.length && hasImg) {
            for (const child of childNodes) {
                if (child.nodeType === Node.ELEMENT_NODE && child.nodeName === 'IMG')
                    text += raw;
                else if (child.nodeType === Node.TEXT_NODE)
                    text += child.textContent;
            }
        }
        else {
            text += raw;
        }
    }
    else {
        const childNodes = node.childNodes;

        for (const n of childNodes)
            text += getTextContent(n, blackList);
    }

    return text;
}

export function getOffsetOfParagraph(node: Node, paragraph: HTMLElement): number {
    let offset = 0;
    let preSibling: Node | null = node;

    if (node === paragraph)
        return offset;

    do {
        preSibling = preSibling.previousSibling;
        if (preSibling) {
            offset += getTextContent(preSibling, [
                CLASS_NAMES.MU_MATH_RENDER,
                CLASS_NAMES.MU_RUBY_RENDER,
            ]).length;
        }
    } while (preSibling);

    return node === paragraph || node.parentNode === paragraph
        ? offset
        : offset + getOffsetOfParagraph(node.parentNode!, paragraph);
}

export function getNodeAndOffset(
    node: Node,
    offset: number,
): { node: Node; offset: number } {
    if (node.nodeType === Node.TEXT_NODE) {
        return {
            node,
            offset,
        };
    }

    const childNodes = node.childNodes;
    const len = childNodes.length;
    let i;
    let count = 0;

    for (i = 0; i < len; i++) {
        const child = childNodes[i];
        const textContent = getTextContent(child, [
            CLASS_NAMES.MU_MATH_RENDER,
            CLASS_NAMES.MU_RUBY_RENDER,
        ]);
        const textLength = textContent.length;

        // A source boundary at the end of hidden markup belongs to the next
        // visible node, so restoring it does not place the caret inside a tag.
        const preferNext = i !== len - 1 && (/^\n$/.test(textContent)
            || (isElement(child) && child.classList.contains(CLASS_NAMES.MU_HIDE)));
        if (
            preferNext
                ? count + textLength > offset
                : count + textLength >= offset
        ) {
            if (
                isElement(child)
                && child.classList
                && child.classList.contains(`${CLASS_NAMES.MU_INLINE_IMAGE}`)
            ) {
                const imageContainer = child.querySelector(
                    `.${CLASS_NAMES.MU_IMAGE_CONTAINER}`,
                )!;
                const hasImg = imageContainer.querySelector('img');

                if (!hasImg) {
                    return {
                        node: child,
                        offset: 0,
                    };
                }

                if (count + textLength === offset) {
                    if (child.nextElementSibling) {
                        return {
                            node: child.nextElementSibling,
                            offset: 0,
                        };
                    }
                    else {
                        return {
                            node: imageContainer,
                            offset: 1,
                        };
                    }
                }
                else if (count === offset && count === 0) {
                    return {
                        node: imageContainer,
                        offset: 0,
                    };
                }
                else {
                    return {
                        node: child,
                        offset: 0,
                    };
                }
            }
            else {
                return getNodeAndOffset(child, offset - count);
            }
        }
        else {
            count += textLength;
        }
    }

    return { node, offset };
}

export function getLegalOffset(node: Node, offset: number): number {
    if (!node || typeof offset !== 'number' || !Number.isFinite(offset) || offset < 0)
        return 0;

    const max = node.nodeType === Node.TEXT_NODE
        ? (node as Text).length
        : node.childNodes.length;

    return Math.min(offset, max);
}
