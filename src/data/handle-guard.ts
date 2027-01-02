/**
 * Some seeded social handles were overwritten with a placeholder (they all end
 * in "aboroshii", for example "@demaboroshii" for Demis Hassabis). A handle is
 * a claim about a real person, so a placeholder must never be printed or
 * linked. Until the real handle is confirmed from the person's own page, the
 * field is published as empty.
 */
const PLACEHOLDER_HANDLE = /aboroshii/i;

export function isPlaceholderHandle(value: string | null | undefined): boolean {
  return PLACEHOLDER_HANDLE.test(value ?? '');
}

/** The handle or URL if it is publishable, otherwise null. */
export function publishableHandle<T extends string | null | undefined>(value: T): T | null {
  return isPlaceholderHandle(value) ? null : value;
}
