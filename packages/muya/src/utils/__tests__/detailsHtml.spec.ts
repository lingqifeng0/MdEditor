import { describe, expect, it } from 'vitest';
import { MarkdownToState } from '../../state/markdownToState';
import StateToMarkdown from '../../state/stateToMarkdown';
import {
    collectDetailsCodeLanguages,
    isDetailsHtmlBlock,
    renderDetailsPreviewHtml,
} from '../detailsHtml';

const JAVA_DETAILS = [
    '<details class="code-fold">',
    '<summary>查看本文件完整结构与代码（核对大括号层级 · LoginRules.java）</summary>',
    '',
    '```java',
    'package app.ui;',
    '',
    'public class LoginRules {',
    '    public static String check(String a) {',
    '        return a;',
    '    }',
    '}',
    '```',
    '',
    '</details>',
].join('\n');

describe('detailsHtml', () => {
    it('stitches a <details> block split by blank lines and fenced code into one html-block', () => {
        const md = `# Title\n\n${JAVA_DETAILS}\n\nAfter paragraph.\n`;
        const states = new MarkdownToState().generate(md);

        expect(states.map(s => s.name)).toEqual(['atx-heading', 'html-block', 'paragraph']);
        expect(states[1]).toEqual({ name: 'html-block', text: JAVA_DETAILS });
        expect(new StateToMarkdown().generate(states)).toBe(md);
    });

    it('preserves <details open> and custom attributes losslessly', () => {
        const block = '<details open class="code-fold" id="demo">\n<summary>Expanded</summary>\n\nParagraph inside.\n\n</details>';
        const states = new MarkdownToState().generate(`${block}\n`);

        expect(states).toEqual([{ name: 'html-block', text: block }]);
        expect(new StateToMarkdown().generate(states)).toBe(`${block}\n`);
    });

    it('does not prematurely close when a fenced code block inside <details> contains </details>', () => {
        const block = [
            '<details>',
            '<summary>HTML sample</summary>',
            '',
            '```html',
            '<details>',
            '<summary>Inner sample</summary>',
            '</details>',
            '```',
            '',
            '</details>',
        ].join('\n');
        const states = new MarkdownToState().generate(`${block}\n\nNext.\n`);

        expect(states.map(s => s.name)).toEqual(['html-block', 'paragraph']);
        expect(states[0]).toEqual({ name: 'html-block', text: block });
        expect(isDetailsHtmlBlock(block)).toBe(true);
    });

    it('handles nested <details> blocks cleanly', () => {
        const nested = [
            '<details>',
            '<summary>Outer</summary>',
            '',
            'Outer text.',
            '',
            '<details>',
            '<summary>Inner</summary>',
            '',
            'Inner text.',
            '',
            '</details>',
            '',
            '</details>',
        ].join('\n');
        const states = new MarkdownToState().generate(`${nested}\n\nTail.\n`);

        expect(states.map(s => s.name)).toEqual(['html-block', 'paragraph']);
        expect(states[0]).toEqual({ name: 'html-block', text: nested });

        const rendered = renderDetailsPreviewHtml(nested);
        expect(rendered.match(/<details/g)?.length).toBe(2);
        expect(rendered).toContain('Outer text.');
        expect(rendered).toContain('Inner text.');
    });

    it('does not swallow following content when <details> is unclosed', () => {
        const unclosed = '<details>\n<summary>Broken</summary>\n\nStill normal paragraph.\n';
        const states = new MarkdownToState().generate(unclosed);

        expect(states.map(s => s.name)).toEqual(['html-block', 'paragraph']);
        expect(states[1]).toEqual({ name: 'paragraph', text: 'Still normal paragraph.' });
        expect(isDetailsHtmlBlock('<details>\n<summary>Broken</summary>')).toBe(false);
    });

    it('keeps trailing HTML after </details> as a separate block', () => {
        const source = '<details>\n<summary>Fold</summary>\n\nBody.\n\n</details>\n<div>After</div>\n';
        const states = new MarkdownToState().generate(source);

        expect(states.map(s => s.name)).toEqual(['html-block', 'html-block']);
        expect(states[0].name === 'html-block' && states[0].text.endsWith('</details>')).toBe(true);
        expect(states[1]).toEqual({ name: 'html-block', text: '<div>After</div>' });
    });

    it('does not escape blockquote boundaries for an unclosed <details>', () => {
        const source = '> <details>\n> <summary>Quoted</summary>\n>\n> Inside quote\n\nOutside paragraph.\n';
        const states = new MarkdownToState().generate(source);

        expect(states.map(s => s.name)).toEqual(['block-quote', 'paragraph']);
        expect(states[1]).toEqual({ name: 'paragraph', text: 'Outside paragraph.' });
    });

    it('collects unique canonical Prism languages from fenced blocks inside <details>', () => {
        const sample = [
            '<details>',
            '<summary>Code</summary>',
            '',
            '```java',
            'class A {}',
            '```',
            '',
            '```py title="demo.py"',
            'print(1)',
            '```',
            '',
            '```mermaid',
            'graph TD',
            '```',
            '',
            '</details>',
        ].join('\n');

        expect(collectDetailsCodeLanguages(sample)).toEqual(['java', 'python']);
    });

    it('renders Markdown code blocks and inline summary markup inside <details>', () => {
        const rendered = renderDetailsPreviewHtml(JAVA_DETAILS);
        expect(rendered).toContain('<details class="code-fold">');
        expect(rendered).toContain('<summary>查看本文件完整结构与代码（核对大括号层级 · LoginRules.java）</summary>');
        expect(rendered).toContain('<code class="language-java">');
        expect(rendered).toContain('public class LoginRules');
    });
});
