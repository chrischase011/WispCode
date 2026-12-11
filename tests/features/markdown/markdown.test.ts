// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { resolveLink, slug } from '@/features/markdown/links';
import { renderMarkdown } from '@/features/markdown/render';

describe('resolveLink', () => {
  it('resolves relative and root-relative files', () => {
    expect(resolveLink('docs/guide/a.md', './b.md')).toEqual({ kind: 'file', path: 'docs/guide/b.md' });
    expect(resolveLink('docs/guide/a.md', '../img/x%20y.png?raw#top')).toEqual({ kind: 'file', path: 'docs/img/x y.png' });
    expect(resolveLink('docs/a.md', '/README.md')).toEqual({ kind: 'file', path: 'README.md' });
  });

  it('classifies web links and anchors', () => {
    expect(resolveLink('a.md', 'https://example.com/x')).toEqual({ kind: 'web', url: 'https://example.com/x' });
    expect(resolveLink('a.md', '#Getting%20started')).toEqual({ kind: 'anchor', id: 'Getting started' });
  });

  it('refuses other schemes and paths that leave the workspace', () => {
    for (const href of ['javascript:alert(1)', 'file:///etc/passwd', 'vscode://x', '//host/x', '../../outside.md', '']) {
      expect(resolveLink('docs/a.md', href)).toEqual({ kind: 'none' });
    }
  });
});

describe('slug', () => {
  it('matches GitHub heading ids', () => {
    expect(slug('Getting Started!')).toBe('getting-started');
    expect(slug('API: v2 (beta)')).toBe('api-v2-beta');
  });
});

describe('renderMarkdown', () => {
  it('renders GitHub-flavoured Markdown', () => {
    const html = renderMarkdown('# Title\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n- [x] done');
    expect(html).toContain('<h1>Title</h1>');
    expect(html).toContain('<table>');
    expect(html).toContain('type="checkbox"');
  });

  it('removes scripts, handlers, frames and styles', () => {
    const html = renderMarkdown(
      '<script>alert(1)</script><img src="x.png" onerror="alert(1)"><iframe src="https://x"></iframe><p style="position:fixed">hi</p><style>body{}</style>\n\n[x](javascript:alert(1))',
    );
    expect(html).not.toMatch(/<script|onerror|<iframe|style=|<style|href="javascript:/i);
    expect(html).toContain('<img src="x.png">');
  });
});
