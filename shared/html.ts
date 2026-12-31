const HTML_TAG = /<\/?(?:html|body|div|p|br|span|table|tr|td|ul|ol|li|b|i|u|strong|em|font|h[1-6]|blockquote|pre|hr|center)(?:\s+[a-z-]+\s*=[^<>]*|\s*)\/?>|<(?:a|img)\s[^<>]*=[^<>]*>/i;

/** Whether text without a separate HTML version is HTML. "<https://...>" and "<bob@example.com>" are not. */
export const looksLikeHtml = (text: string) => HTML_TAG.test(text);
