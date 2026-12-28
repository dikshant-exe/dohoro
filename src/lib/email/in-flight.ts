// Review drafts whose email is going out right now. Nothing may change them until the send has finished.
export const sendingDrafts = ((globalThis as typeof globalThis & { __dohoroInbox?: Set<string> }).__dohoroInbox ??= new Set<string>());
