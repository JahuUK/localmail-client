/**
 * Signatures in the compose editors.
 *
 * The signature sits in its own marked block, so that it can be swapped when the
 * sending account changes without touching what the user has typed.
 */
const SIGNATURE_CLASS = "localmail_signature";
const FORWARD_CLASS = "localmail_forward";

/** What was last put in the editor: the signature, and the HTML the browser made of it. */
export type AppliedSignature = { source: string; rendered: string };

export function isBlankSignature(html: string): boolean {
  if (/<(img|hr|svg)\b/i.test(html)) return false;
  return html.replace(/<[^>]*>/g, "").replace(/&nbsp;|\s/g, "") === "";
}

/** An account with no signature of its own uses the default; an empty one of its own means none. */
export function resolveSignature(
  accounts: { id: string; signature?: string }[],
  accountId: string,
  defaultSignature: string,
): string {
  const signature = accounts.find(a => a.id === accountId)?.signature ?? defaultSignature;
  return isBlankSignature(signature) ? "" : signature;
}

/** Marks a forwarded message, so that the signature goes above it. */
export function wrapForwarded(html: string): string {
  return `<div class="${FORWARD_CLASS}">${html}</div>`;
}

function findBlock(editor: HTMLElement, rendered: string): Element | undefined {
  // A forwarded message may itself have been written in LocalMail.
  const blocks = Array.from(editor.querySelectorAll(`.${SIGNATURE_CLASS}`))
    .filter(el => !el.closest(`.${FORWARD_CLASS}`));
  return blocks.find(el => el.innerHTML === rendered) ?? blocks[0];
}

const isBreak = (node: Node | null): node is HTMLElement => node?.nodeName === "BR";

function insertBlock(editor: HTMLElement, signature: string): string {
  let before: Node | null = Array.from(editor.children).find(el => el.classList.contains(FORWARD_CLASS)) ?? null;
  if (!before) {
    // Trailing line breaks are the gap above the quoted text.
    let last = editor.lastChild;
    while (isBreak(last)) {
      before = last;
      last = last.previousSibling;
    }
  }
  const block = document.createElement("div");
  block.className = SIGNATURE_CLASS;
  block.innerHTML = signature;
  for (const node of [document.createElement("br"), document.createElement("br"), block]) {
    editor.insertBefore(node, before);
  }
  return block.innerHTML;
}

/**
 * Puts `next` in the editor in place of the signature applied before.
 * A signature the user has edited is left alone (`kept`), and one they deleted stays deleted.
 */
export function applySignature(
  editor: HTMLElement,
  previous: AppliedSignature | null,
  next: string,
): { applied: AppliedSignature; kept: boolean } {
  if (previous?.source === next) return { applied: previous, kept: false };
  if (!previous?.source) {
    return { applied: { source: next, rendered: next ? insertBlock(editor, next) : "" }, kept: false };
  }
  const block = findBlock(editor, previous.rendered);
  if (!block) return { applied: previous, kept: false };
  if (block.innerHTML !== previous.rendered) return { applied: previous, kept: true };
  if (next) {
    block.innerHTML = next;
    return { applied: { source: next, rendered: block.innerHTML }, kept: false };
  }
  for (let i = 0; i < 2 && isBreak(block.previousSibling); i++) block.previousSibling.remove();
  block.remove();
  return { applied: { source: "", rendered: "" }, kept: false };
}

/** For a body that already went through an editor (a popped-out reply, a reopened draft). */
export function adoptSignature(editor: HTMLElement, signature: string): AppliedSignature {
  const normalised = document.createElement("div");
  normalised.innerHTML = signature;
  const rendered = normalised.innerHTML;
  const block = findBlock(editor, rendered);
  return block && !signature
    ? { source: block.innerHTML, rendered: block.innerHTML }
    : { source: signature, rendered };
}
