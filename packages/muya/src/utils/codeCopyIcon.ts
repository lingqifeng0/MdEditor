// Shared inline SVG icons and transient feedback helper for code copy buttons
// across both editable code blocks (`Code`) and collapsible `<details>` code
// previews (`HTMLPreview`).

export const CODE_COPY_SVG = '<svg class="mu-code-copy-svg mu-code-copy-svg-copy" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.5"></rect><path d="M10.5 5.5V3.75A1.25 1.25 0 0 0 9.25 2.5h-5.5A1.25 1.25 0 0 0 2.5 3.75v5.5A1.25 1.25 0 0 0 3.75 10.5H5.5"></path></svg>';

export const CODE_COPIED_SVG = '<svg class="mu-code-copy-svg mu-code-copy-svg-check" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.2 8.4l3.1 3.1 6.5-6.8"></path></svg>';

export const CODE_COPY_FEEDBACK_MS = 1500;

export function markCodeCopyButtonCopied(
    button: HTMLElement,
    copyLabel: string,
    copiedLabel: string,
    timers: WeakMap<HTMLElement, ReturnType<typeof setTimeout>>,
): void {
    const existing = timers.get(button);
    if (existing !== undefined)
        clearTimeout(existing);

    button.classList.add('mu-code-copy-copied');
    button.setAttribute('title', copiedLabel);
    button.setAttribute('aria-label', copiedLabel);

    const timer = setTimeout(() => {
        timers.delete(button);
        if (!button.isConnected)
            return;
        button.classList.remove('mu-code-copy-copied');
        button.setAttribute('title', copyLabel);
        button.setAttribute('aria-label', copyLabel);
    }, CODE_COPY_FEEDBACK_MS);

    timers.set(button, timer);
}
