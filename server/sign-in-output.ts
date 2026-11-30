/**
 * The last line a sign-in CLI printed, for an error when its output could not be read: a changed
 * output format is then visible in the dialog and in server.log. One-time codes are masked.
 */
export function signInOutputHint(output: string) {
  const line =
    output
      .replace(/\x1b\[[0-9;]*m/g, '')
      .split('\n')
      .map((text) => text.trim())
      .filter(Boolean)
      .at(-1) ?? '';
  return line.replace(/\b[A-Z0-9]{4,}-[A-Z0-9]{4,}\b/g, '••••-••••').slice(0, 300);
}
