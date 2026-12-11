const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i;

/** Why a file or folder name cannot be used, or null when it is fine. Mirrors the backend's rule. */
export function nameProblem(name: string): string | null {
  const value = name.trim();
  if (!value) return 'Enter a name.';
  if (value === '.' || value === '..') return 'That name is reserved.';
  if (/[/\\:*?"<>|]/.test(value)) return 'Names cannot contain / \\ : * ? " < > |';
  for (let i = 0; i < value.length; i++) if (value.charCodeAt(i) < 0x20) return 'Names cannot contain control characters.';
  if (/[. ]$/.test(value)) return 'Names cannot end with a dot or a space.';
  if (RESERVED.test(value)) return 'That name is reserved by Windows.';
  if (Array.from(value).length > 255) return 'Names can be at most 255 characters.';
  return null;
}
