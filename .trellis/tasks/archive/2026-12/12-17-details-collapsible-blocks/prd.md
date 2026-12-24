# Collapsible `<details>` blocks & Code block header/line-number enhancements

## Goal

1. Support standard CommonMark/GFM collapsible `<details><summary>...</summary>...</details>` blocks in MdEditor (collapsed by default unless `open` is set, expanding/collapsing interactively in place, rendering inner Markdown including syntax-highlighted code blocks, and offering an inline "编辑内容" source-edit button while keeping source 100% lossless).
2. Enhance code blocks across MdEditor so users can immediately see line numbers on the left (enabled by default in desktop preferences while remaining toggleable in Settings), language label, and copy button (with copied feedback) in the top-right corner — consistently for both normal code blocks and code blocks inside expanded `<details>` blocks.
3. Fix `<details>` media/list/table/inline-code scaling, direct link clicks, native preview copy, hidden `</>` handle, and Prism fence aliases (`c++`, `bat`/`cmd`, `ps1`, `zsh`, `rs`, `jsonc`).
4. Fix backward list/cross-block drag selection copy regressions (`copyData.ts`, `TextSelection.ts`, `dom.ts`).
5. Fix external disk reload false-dirty / reload-prompt loop / `autoSave` overwrite / Source Code mode dirtying (`editor.vue`, `editor.ts`).
6. Add `/` (`、`) slash quick-insert entries for `details-block` (`折叠块`) and `html-layout` (`HTML 布局`), with initial empty-canvas table placement at top `12px`.
7. Bump MdEditor to `0.31.0-toolbar.v8.45`, verify with unit/spec/E2E/packaged-executable tests, and build the Windows x64 installer + portable zip package.

## Requirements

### 1. Collapsible `<details>` blocks (Approach A: Enhanced `html-block`)

* **Cross-blank-line stitching (`MarkdownToState`)**:
  * Pair balanced `<details ...> ... </details>` tokens across blank lines and arbitrary inner Markdown tokens (fenced code blocks, paragraphs, lists, tables, blockquotes, nested `<details>`, HTML comments) into a single `html-block` state, preserving raw source byte-for-byte.
  * Never treat `</details>` inside fenced code blocks as closing tags.
  * Never cross `block-end` boundaries (e.g. inside blockquotes or list items).
  * Unclosed `<details>` must NOT swallow subsequent document blocks (falls back safely to the opening token).
  * Single-token `<details>...</details>` without blank lines continues to work uniformly.
* **Interactive collapsible preview (`HTMLPreview`)**:
  * Render `<details>` blocks as theme-aware collapsible cards (`.mu-details-block`), collapsed by default unless `<details open>` is written in source.
  * Render `<summary>` header with animated chevron, summary text (supporting inline HTML/Markdown), and a right-aligned **"编辑内容" / "Edit content"** button.
  * Render inner body Markdown after `</summary>` via `marked` + Prism syntax highlighting + DOMPurify sanitization (with `frontMatter: false`, local relative image URL resolution, and support for nested `<details>`).
  * Asynchronously load missing Prism grammars (e.g. `java`, `python`, `rust`, etc.) via `loadLanguage` and re-render cleanly when ready, preserving the user's current open/closed toggle state across async re-renders and option updates (`codeBlockLineNumbers`, `reloadImages`).
  * Clicking `<summary>` toggles expand/collapse in place as pure view state — does NOT mark the document dirty, does NOT rewrite `<details>` to `<details open>`, and does NOT move caret or jump scroll.
  * Clicking **"编辑内容"** does NOT toggle `<details>`; it enters inline `html-block` source editing (`.mu-html-container`). Blurring without edits produces zero document/history changes.
  * Suppress or redirect `PreviewToolBar` on `<details>` blocks so it never overlaps the header's **"编辑内容"** button and never opens the image/table HTML Layout Editor modal for `<details>`.
  * Code blocks inside expanded `<details>` display matching left line numbers (honoring `codeBlockLineNumbers`), top-right language badge, and top-right copy button with copied feedback.
  * Export HTML (`exportStyle.css`) includes clean styling for `<details>/<summary>`.

### 2. Built-in code block header & line numbers

* **Always-visible top-right controls on normal code blocks (`.mu-code-block`)**:
  * Show the language identifier (`.mu-language-input`) in the top-right corner next to the copy button even when the code block is not active/focused (hidden when empty and inactive; editable in place when clicked/focused with `CodeBlockLanguageSelector` popup intact).
  * Make the copy button (`.mu-code-copy`) clearly visible at the top-right corner at all times (with hover elevation and brief copied checkmark feedback on click), keeping existing `a.mu-code-copy` DOM contract (`editor.clipboard.copy(CopyType.COPY_CODE_CONTENT, text)` + `mousedown` `preventDefault`).
  * Add top padding room on `.mu-code-block` and align `.mu-line-numbers-rows` (`top`) so line 1 of code never overlaps the top-right language/copy controls and line numbers remain vertically aligned in both normal and wrapped modes.
  * Improve line-numbers gutter spacing and subtle divider so multi-digit line numbers read cleanly across all light and dark themes.
* **Desktop default for line numbers**:
  * Keep `MUYA_DEFAULT_OPTIONS.codeBlockLineNumbers = false` in `@muyajs/core` (preserving library defaults and unit tests).
  * Default `codeBlockLineNumbers: true` in `packages/desktop` (`static/preference.json`, `src/main/preferences/schema.json`, `src/renderer/src/store/preferences.ts`), keeping the existing toggle in `Settings -> Editor` (`是否显示行号`).
  * Ensure toggling `codeBlockLineNumbers` live updates both normal code blocks and `<details>` preview code blocks.

### 3. Release & Windows Packaging (`v8.45`)

* Bump version to `0.31.0-toolbar.v8.45` in root `package.json`, `packages/desktop/package.json`, and update `README.md` release summary.
* Follow `.trellis/spec/guides/windows-packaging.md` to build Windows x64 installer + portable archive (`scripts/package-portable.py`) and copy final deliverables (`MdEditor-win-x64-v8.45-setup.exe`, `MdEditor-win-x64-v8.45.zip`, `SHA256SUMS.txt`) to `MarkText-Toolbar/Windows-v8.45/` (outside Git).
* Run packaged-executable E2E smoke test via `MARKTEXT_TEST_EXECUTABLE`.

## Acceptance Criteria

* [x] Opening a Markdown note with `<details class="code-fold"><summary>...</summary>\n\n```java\n...\n```\n\n</details>` renders it collapsed by default with the summary header and "编辑内容" button.
* [x] Clicking the summary toggles open/closed in place; expanded Java code renders with Prism syntax highlighting, left line numbers (when enabled), `java` badge, and working copy button; toggling does not mark the document dirty.
* [x] Clicking "编辑内容" opens inline raw source editing; blurring without changes keeps Markdown, state, and history unchanged; editing and saving round-trips `<details class="code-fold">` and content cleanly.
* [x] Unclosed `<details>` does not swallow subsequent Markdown sections; nested `<details>` and `<details open>` behave as expected.
* [x] Normal fenced code blocks always show top-right language label (when non-empty) + copy button (with copied feedback), remain clickable to change language, and show aligned left line numbers by default in Desktop (still toggleable in Settings).
* [x] `packages/muya` unit tests, `test:spec`, `lint`, `lint:types`, `lint:css`, `check-circular` pass.
* [x] `packages/desktop` typecheck, lint, unit tests, targeted E2E tests (dev Electron + packaged `MdEditor.exe`), and Windows archive verification pass.

## Decision (ADR-lite)

* **Context**: Users need CommonMark/GFM `<details>` blocks with Markdown code blocks inside to collapse cleanly and need visible code block line numbers, language badge, and copy button without installing third-party plugins.
* **Decision**: Implement `<details>` as an enhanced `html-block` (Approach A: stitch balanced `<details>` tokens in `MarkdownToState`, render inner Markdown with async Prism highlighting and interactive summary/edit bar in `HTMLPreview`) and upgrade core `.mu-code-block` header/gutter styles + desktop `codeBlockLineNumbers: true` default.
* **Consequences**: 100% lossless source preservation for `<details>` attributes/comments/blank lines, zero OT/selection fragility, consistent code block UX inside and outside `<details>`, and zero plugin-boundary changes.

## Out of Scope

* Direct WYSIWYG editing inside expanded `<details>` without clicking "编辑内容" (Approach B).
* New SDK 2 plugin APIs for DOM injection into editor code blocks.
* Global "Expand all / Collapse all" toolbar commands (can be added later if requested).

## Technical Notes

* Muya files:
  * New: `packages/muya/src/utils/detailsHtml.ts` (balanced `<details>` scanner/stitcher + recursive `<details>` Markdown preview renderer + Prism language collector)
  * Edit: `packages/muya/src/state/markdownToState.ts`, `packages/muya/src/block/commonMark/html/htmlPreview.ts`, `packages/muya/src/block/commonMark/codeBlock/code.ts`, `packages/muya/src/ui/previewToolBar/index.ts`, `packages/muya/src/assets/styles/blockSyntax.css`, `packages/muya/src/assets/styles/exportStyle.css`, `packages/muya/src/locales/*.ts`
* Desktop files:
  * Edit: `packages/desktop/static/preference.json`, `packages/desktop/src/main/preferences/schema.json`, `packages/desktop/src/renderer/src/store/preferences.ts`, `packages/desktop/test/e2e/code-block-wrap.spec.ts`
  * New E2E: `packages/desktop/test/e2e/details-and-code-block.spec.ts`
* Packaging & release:
  * `package.json`, `packages/desktop/package.json`, `README.md`
  * `pnpm --filter marktext exec electron-builder --win --x64 --publish never`, `py -3 scripts/package-portable.py`, output to `E:\Jameson\code\markdown\MarkText-Toolbar\Windows-v8.45\`
