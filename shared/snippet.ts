/**
 * The first words of a message, for the list. The text version of an HTML email
 * spells out every picture and link as "[https://...]", which says nothing.
 */
export function makeSnippet(text: string, length = 150): string {
  return text
    .slice(0, 20_000)
    // The last one may be cut short, in previews stored by older versions
    .replace(/\[(?:https?:\/\/|cid:|data:|\/\/)[^\]\s]*(?:\]|$)/gi, " ")
    .replace(/<(?:https?:\/\/|mailto:)[^>\s]*(?:>|$)/gi, " ")
    // Invisible padding that senders use to fill the preview
    .replace(/[\u034f\u00ad\u200b-\u200f\u2060\ufeff]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, length);
}
