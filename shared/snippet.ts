const CSS_PROPERTY = /\b(?:font|color|width|height|max-|min-|margin|padding|display|border|background|text-|line-|mso-|-webkit-)[\w-]*\s*:/i;

/**
 * Some senders' text version starts with the styles of their HTML version, such as
 * "96 td, th, div, p { font-family: Arial; }". The 96 is a setting for Outlook.
 */
export function withoutLeadingCss(text: string): string {
  let rest = text.replace(/^\s*96\s+(?=[^{}]{1,500}\{)/, "");
  for (;;) {
    const open = rest.indexOf("{");
    // What comes before the braces has to be a list of selectors, not a sentence
    if (open < 1 || open > 500 || !/^[\s\w.#*,:>@()\-[\]="']+$/.test(rest.slice(0, open))) break;
    let depth = 0;
    let close = open;
    for (; close < rest.length; close++) {
      if (rest[close] === "{") depth++;
      else if (rest[close] === "}" && --depth === 0) break;
    }
    if (depth !== 0 || !CSS_PROPERTY.test(rest.slice(open, close + 1))) break;
    rest = rest.slice(close + 1);
  }
  return rest;
}

/**
 * The first words of a message, for the list. The text version of an HTML email
 * spells out every picture and link as "[https://...]", which says nothing.
 */
export function makeSnippet(text: string, length = 150): string {
  return withoutLeadingCss(text.slice(0, 20_000))
    // The last one may be cut short, in previews stored by older versions
    .replace(/\[(?:https?:\/\/|cid:|data:|\/\/)[^\]\s]*(?:\]|$)/gi, " ")
    .replace(/<(?:https?:\/\/|mailto:)[^>\s]*(?:>|$)/gi, " ")
    // Invisible padding that senders use to fill the preview
    .replace(/[\u034f\u00ad\u200b-\u200f\u2060\ufeff]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, length);
}
