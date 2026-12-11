/** "Allow similar" rules for assistant commands: a program and an optional subcommand, matched as leading words. */

/** Chaining, pipes, redirection and substitution would let a matching prefix carry another command. */
const CHAINING = /[;&|<>`\n\r]|\$\(/;
/** Programs that run whatever string they are given; a rule for them would allow anything. */
const RUNS_ANY = new Set(['cmd', 'cmd.exe', 'powershell', 'powershell.exe', 'pwsh', 'pwsh.exe', 'bash', 'sh', 'zsh', 'env', 'sudo', 'eval', 'exec', 'xargs', 'iex', 'invoke-expression', 'start-process', 'invoke-command']);
const SUBCOMMAND = /^[A-Za-z][\w:.-]*$/;

function words(command: string): string[] {
  return command.trim().split(/\s+/);
}

/** The rule "allow similar" would add for this command, or null when it is not a single plain command. */
export function commandRule(command: string): string | null {
  const text = command.trim();
  if (text === '' || CHAINING.test(text)) return null;
  const [program, next] = words(text);
  if (!program || /["'$@{}()]/.test(program) || RUNS_ANY.has(program.toLowerCase())) return null;
  return next !== undefined && SUBCOMMAND.test(next) ? `${program} ${next}` : program;
}

export function matchesRule(command: string, rule: string): boolean {
  const text = command.trim();
  if (CHAINING.test(text)) return false;
  const tokens = words(text);
  return words(rule).every((word, i) => tokens[i] === word);
}
