/**
 * Converts a HAFAS remark that may contain HTML into compact, single-line text.
 * List items are separated with middle dots, line breaks become spaces, and
 * formatting markup is reduced to its text content.
 *
 * @param {string} text - Remark text that may contain HTML markup.
 * @returns {string} A whitespace-normalized, single-line plain-text remark.
 */
export function formatRemarkText (text) {
  if (typeof text !== "string" || text.trim() === "") {
    return "";
  }

  const parsedDocument = new DOMParser().parseFromString(text, "text/html");

  for (const element of parsedDocument.querySelectorAll("script, style")) {
    element.remove();
  }

  for (const listItem of parsedDocument.querySelectorAll("li")) {
    listItem.before(parsedDocument.createTextNode(" · "));
  }

  for (const lineBreak of parsedDocument.querySelectorAll("br")) {
    lineBreak.replaceWith(" ");
  }

  let plainText = parsedDocument.body.textContent.trim()
    .split(/\s+/u)
    .join(" ");
  while (plainText.startsWith("· ")) {
    plainText = plainText.slice(2).trimStart();
  }

  return plainText;
}
