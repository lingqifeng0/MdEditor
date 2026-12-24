# Quality Guidelines

> Code quality standards and executable contracts for `@muyajs/core` (`packages/muya`).

---

## Collapsible `<details>` HTML blocks

### Signatures & ownership

- `packages/muya/src/utils/detailsHtml.ts`:
  - `stitchDetailsHtmlBlock(token, tokens): string | null` — called from `MarkdownToState`'s `htmlBlockText` to stitch balanced `<details>...</details>` split by blank lines into one lossless `html-block`.
  - `isDetailsHtmlBlock(html): boolean` — fence-aware balance check used by `HTMLPreview` and `PreviewToolBar`.
  - `collectDetailsCodeLanguages(html): string[]` — returns canonical Prism grammar names (excluding diagram languages) for async loading.
  - `renderDetailsPreviewHtml(html, options): string` — recursively renders `<details>` summary inline Markdown and body Markdown via `getHighlightHtml(..., { frontMatter: false, resolveAliases: true, silentMissingGrammar: true })`.

### Contracts & invariants

- Never cross `block-end` sentinels or swallow trailing content when `<details>` is unclosed.
- Never let literal `</details>` lines inside fenced code blocks close an outer `<details>` block.
- Sanitize rendered `<details>` HTML via `sanitize(..., PREVIEW_DOMPURIFY_CONFIG, disableHtml)` **before** decorating with trusted editor chrome (chevron, outermost edit button, code actions, line numbers).
- Toggling `<details>` open/closed is pure view state: never emit `json-change` or rewrite source `open` attributes. Preserve DOM `open` state across async Prism reloads and `reloadImages()`.
- Suppress `PreviewToolBar` hover overlay and `ParagraphFrontButton` (`</>`) handle on `<details>` preview blocks (restoring `ParagraphFrontButton` when `.mu-active` inline source editing is open), and route `edit` on `<details>` to inline block source editing rather than the image/table HTML layout editor.
- Route primary clicks on `.mu-details-block a[href]` (when selection is collapsed) through `format-click` (`formatType: 'link'`, `data.direct: true`) with `stopPropagation()` so desktop `editor.vue` opens external URLs and `#anchor` links without duplicating `linkMouseEvents` on Ctrl/Cmd-click.
- Register missing Prism fence aliases (`c++`/`h++`, `bat`/`cmd`/`dos`, `ps1`/`pwsh`, `zsh`, `rs`, `jsonc`) idempotently in `packages/muya/src/utils/prism/loadLanguage.ts` so both direct `loadLanguage.ts` callers and `prism/index.ts` resolve them consistently.
- Constrain rich media inside `.mu-details-body` (`img`, `video`, `svg` with `max-width: 100%; height: auto;`, lists with `padding-inline-start`, tables with `overflow-x: auto`) so wide screenshots (e.g. 1920×1080) inside `<details>` scale proportionally instead of clipping against `details.mu-details-block { overflow: hidden }`.
- Keep `getHighlightHtml`'s `resolveAliases` and `silentMissingGrammar` flags opt-in (`false` by default) so `renderToStaticHTML` and `test/spec` CommonMark/GFM conformance counts stay untouched.
- Slash quick-insert (`MENU_CONFIG` in `packages/muya/src/ui/paragraphQuickInsertMenu/config.ts` and `packages/muya/src/block/blockTransforms.ts`) provides `details-block` (`折叠块`, keywords `details`/`summary`/`fold`/`zhedie`, inserts a balanced `<details>` template with pre-selected `<summary>` placeholder and trailing empty paragraph when at document end) and `html-layout` (`HTML 布局`, keywords `layout`/`buju`/`canvas`, clears the `/…` trigger text and emits `edit-html-layout` on a heighted `position: relative` root `<div>` so Cancel leaves a clean empty paragraph and Apply inserts the new `html-block` as one undo step).

---

## Code block header & line numbers

- Keep `MUYA_DEFAULT_OPTIONS.codeBlockLineNumbers = false` in `@muyajs/core` (desktop defaults to `true` in `packages/desktop/static/preference.json`, `schema.json`, and `store/preferences.ts`).
- Keep `pre.mu-code-block` `padding-top` and `.mu-line-numbers-rows` `top` identical (`2.2em`) so line 1 stays flush with row 1.
- Position `.mu-code-copy` and `.mu-language-input` with fixed pixel right offsets (`right: 8px` and `right: 38px`) rather than `em` on an `0.8em`-scaled language badge so they never overlap across `codeFontSize` values.
- Programmatic `Clipboard.copy(CopyType.COPY_CODE_CONTENT, text)` must fall back to `navigator.clipboard.writeText` when `document.execCommand('copy')` is skipped (e.g. clicking a copy button inside non-editable `<details>` preview or while unfocused).
- `copyData.ts` `resolveSelectionOrder` must compare DOM order (`compareParagraphsOrder`) or `selection.direction` whenever `anchorOutMostBlock === focusOutMostBlock` (e.g. backward selection across items of the same list/blockquote), and `buildRangeContainerState` omits zero-character truncated edge items (`startOffset === text.length` or `endOffset === 0` on non-empty items) so drags never emit stray empty bullets.
- `TextSelection` mouse drag tracking must only arm on primary button (`button === 0`), clear `_selectInfo.selection` when `mousemove` returns to a single block, and re-check live `getSelection()` on `mouseup`/`mouseleave` so stale cross-block snapshots never overwrite single-block selections.
- `resolveRangeEndpoint` (used only for non-collapsed range selections in `TextSelection.getSelection()`, leaving `resolveEndpoint` strict for `lineAtPoint` on tables/checkboxes) resolves container-element boundary offsets (`<p>`, `<li>`, `<ul>`, etc., outside non-editable previews and hidden source buffers) to the nearest visible `.mu-content` edge, and `Clipboard` `copyCutHandler` leaves native browser copy intact when the selection lives inside `.mu-html-preview`.
- External disk reload (`isReload` in `packages/desktop/src/renderer/src/components/editorWithTabs/editor.vue`) must pre-parse `nextState = jsonState.markdownToState(newMarkdown)` and seed `resetSyntheticHistory(id, jsonState.getMarkdownFromState(nextState))` **before** calling `replaceContent(nextState)` (which synchronously emits `json-change`), skip mutating hidden Muya while `sourceCode.value` is true, and drop cached per-tab history on background reloads (`tab-reloaded-in-background`) so canonicalization (e.g. GFM table padding) never falsely dirties tabs or triggers `autoSave` overwrites.

---

## Forbidden Patterns & Common Pitfalls

### Node-unsafe Prism imports

- **Wrong**: Importing `transformAliasToOrigin` from `utils/prism/index.ts` inside Node-tested modules (`markdownToState.ts`, `detailsHtml.ts`, `getHighlightHtml.ts`) — `prism/index.ts` loads browser plugins.
- **Correct**: Import `transformAliasToOrigin` from `utils/prism/loadLanguage.ts`, and guard `window.Prism` in `utils/prism/index.ts`.

### `happy-dom` + `DOMPurify 3.x` root element stripping

- **Symptom**: `DOMPurify.sanitize('<details>...</details>', ...)` strips the root element under `// @vitest-environment happy-dom` because `happy-dom`'s `Node.prototype.nodeName` getter returns `''`.
- **Correct**: Use `// @vitest-environment jsdom` for unit tests exercising `HTMLPreview` + `DOMPurify` sanitization (matching `htmlPreviewTransform.spec.ts` and `htmlPreviewSources.spec.ts`).

---

## Testing Requirements

- Muya parser/preview changes: `pnpm -C packages/muya lint:types`, `lint`, `lint:css`, `check-circular`, `test`, and `test:spec`.
- Desktop integration changes: `pnpm typecheck`, `pnpm test:unit`, targeted Playwright Electron E2E tests (both dev build and packaged `MdEditor.exe` via `MARKTEXT_TEST_EXECUTABLE`).
