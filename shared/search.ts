/** Used by the server to find emails and by the list to highlight what matched. */
export interface SearchQuery {
  /** Each must appear somewhere in the email, in any part and any order. A quoted phrase is one term. */
  terms: string[];
  from: string[];
  to: string[];
  subject: string[];
  filename: string[];
  hasAttachment: boolean;
}

/** Same text whatever the capitals, accents, curly quotes, invisible characters or line breaks. */
export function fold(text: string): string {
  let folded = text.toLowerCase();
  if (/[^\x00-\x7f]/.test(folded)) {
    folded = folded
      .normalize("NFKD")
      .replace(/[\p{M}\p{Cf}]/gu, "")
      .replace(/[\u2018\u2019]/g, "'")
      .replace(/[\u201c\u201d]/g, '"');
  }
  return folded.replace(/\s+/g, " ");
}

/** A loop, because a pattern for the trailing part is slow on a long run of punctuation. */
function trimPunctuation(word: string): string {
  const isPunctuation = (char: string) => ",;.!?()".includes(char);
  let start = 0;
  let end = word.length;
  while (start < end && isPunctuation(word[start])) start++;
  while (end > start && isPunctuation(word[end - 1])) end--;
  return word.slice(start, end);
}

export function parseSearchQuery(input: string): SearchQuery {
  const query: SearchQuery = { terms: [], from: [], to: [], subject: [], filename: [], hasAttachment: false };
  const token = /(?:(from|to|subject|filename|has):\s*)?(?:"([^"]*)"?|(\S+))|(?:from|to|subject|filename|has):/g;
  for (const [, operator, phrase, word] of fold(input).matchAll(token)) {
    // The comma in "smith, john" is not part of the name
    const term = phrase !== undefined
      ? phrase.trim()
      : trimPunctuation(word || "") || word;
    // An operator with nothing after it yet, or an empty pair of quotes
    if (!term || (!operator && /^(from|to|subject|filename|has):$/.test(term))) continue;
    if (operator === "has") {
      if (/^attachments?$/.test(term)) query.hasAttachment = true;
      else query.terms.push(term);
    } else {
      query[(operator || "terms") as "terms" | "from" | "to" | "subject" | "filename"].push(term);
    }
  }
  return query;
}

/** Splits text into pieces, marking the ones that match a term. */
export function markMatches(text: string, terms: string[]): { text: string; match: boolean }[] {
  // Folding can change the length, so remember which character each folded one came from
  let folded = "";
  const origin: number[] = [];
  let position = 0;
  for (const char of Array.from(text)) {
    const foldedChar = fold(char);
    for (let i = 0; i < foldedChar.length; i++) origin.push(position);
    folded += foldedChar;
    position += char.length;
  }
  origin.push(text.length);

  const marked = new Array<boolean>(text.length).fill(false);
  for (const term of terms) {
    if (!term) continue;
    for (let at = folded.indexOf(term); at !== -1; at = folded.indexOf(term, at + term.length)) {
      marked.fill(true, origin[at], Math.max(origin[at + term.length], origin[at] + 1));
    }
  }

  const pieces: { text: string; match: boolean }[] = [];
  for (let start = 0, i = 1; i <= text.length; i++) {
    if (i < text.length && marked[i] === marked[start]) continue;
    pieces.push({ text: text.slice(start, i), match: marked[start] });
    start = i;
  }
  return pieces;
}
