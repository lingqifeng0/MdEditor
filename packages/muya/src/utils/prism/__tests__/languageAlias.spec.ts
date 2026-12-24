// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import prism, { loadLanguage, transformAliasToOrigin } from '../index';

describe('c++ language alias (#2910)', () => {
    it('resolves `c++` to the cpp grammar', () => {
        expect(transformAliasToOrigin(['c++'])[0]).toBe('cpp');
    });

    it('resolves `h++` to the cpp grammar', () => {
        expect(transformAliasToOrigin(['h++'])[0]).toBe('cpp');
    });

    it('leaves the canonical `cpp` id untouched', () => {
        expect(transformAliasToOrigin(['cpp'])[0]).toBe('cpp');
    });

    // The runtime grammar is registered under the resolved id (`cpp`), never the
    // alias, so code paths must tokenize with `transformAliasToOrigin(lang)` —
    // tokenizing with the raw `c++` grammar is `undefined` and crashes (the
    // backspaceHandler regression this alias exposed).
    it('exposes a runtime grammar for the resolved id but not the raw alias', async () => {
        await loadLanguage('c++');
        const resolved = transformAliasToOrigin(['c++'])[0];
        expect(resolved).toBe('cpp');
        expect(prism.languages[resolved]).toBeTruthy();
        expect(prism.languages['c++']).toBeUndefined();
        expect(() => prism.tokenize('int main(){}', prism.languages[resolved])).not.toThrow();
    });
});

describe('common Markdown fence aliases', () => {
    it('resolves bat/cmd/dos, ps1/pwsh, zsh, rs, and jsonc to canonical Prism grammars', () => {
        expect(transformAliasToOrigin(['bat'])[0]).toBe('batch');
        expect(transformAliasToOrigin(['cmd'])[0]).toBe('batch');
        expect(transformAliasToOrigin(['dos'])[0]).toBe('batch');
        expect(transformAliasToOrigin(['ps1'])[0]).toBe('powershell');
        expect(transformAliasToOrigin(['pwsh'])[0]).toBe('powershell');
        expect(transformAliasToOrigin(['zsh'])[0]).toBe('bash');
        expect(transformAliasToOrigin(['rs'])[0]).toBe('rust');
        expect(transformAliasToOrigin(['jsonc'])[0]).toBe('json');
    });

    it('loads the batch grammar when requested via the `bat` alias and highlights batch commands', async () => {
        await loadLanguage('bat');
        const resolved = transformAliasToOrigin(['bat'])[0];
        expect(resolved).toBe('batch');
        expect(prism.languages[resolved]).toBeTruthy();
        const highlighted = prism.highlight('@echo off\nset "DB=test.db"', prism.languages[resolved], resolved);
        expect(highlighted).toContain('class="token');
    });
});
