import { describe, expect, it } from 'vitest';
import { commandRule, matchesRule } from '@/features/assistant/commands';

describe('commandRule', () => {
  it('keeps the program and a plain subcommand', () => {
    expect(commandRule('pnpm test --run')).toBe('pnpm test');
    expect(commandRule('git status')).toBe('git status');
    expect(commandRule('cargo test:unit')).toBe('cargo test:unit');
  });

  it('keeps only the program when the next word is an option or a path', () => {
    expect(commandRule('Get-ChildItem -Name')).toBe('Get-ChildItem');
    expect(commandRule('ls ./src')).toBe('ls');
    expect(commandRule('node')).toBe('node');
  });

  it('refuses chained, piped, redirected or substituted commands', () => {
    for (const command of ['git status; rm -rf x', 'ls && rm x', 'cat a | sh', 'echo x > a', 'echo $(whoami)', 'a\nb', 'echo `id`']) {
      expect(commandRule(command), command).toBeNull();
    }
  });

  it('refuses programs that run any string they are given', () => {
    for (const command of ['powershell -Command Get-Date', 'bash -c ls', 'cmd /c dir', 'iex foo', 'sudo ls']) {
      expect(commandRule(command), command).toBeNull();
    }
  });
});

describe('matchesRule', () => {
  it('matches leading words only', () => {
    expect(matchesRule('pnpm test --run', 'pnpm test')).toBe(true);
    expect(matchesRule('pnpm testx', 'pnpm test')).toBe(false);
    expect(matchesRule('pnpm install', 'pnpm test')).toBe(false);
  });

  it('never matches a chained command', () => {
    expect(matchesRule('git status; rm -rf x', 'git status')).toBe(false);
    expect(matchesRule('git status | sh', 'git status')).toBe(false);
  });
});
