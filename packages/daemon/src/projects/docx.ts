import mammoth from "mammoth";
import { HttpError } from "./errors.js";

// Mammoth escapes text and writes double-quoted attributes. Rebuild its small
// HTML vocabulary, never forwarding an original tag, style or arbitrary URL.
const allowed = new Set("p br hr h1 h2 h3 h4 h5 h6 strong b em i u s del sup sub code pre ol ul li blockquote table thead tbody tr th td a img".split(" "));

export function cleanDocxHtml(html: string): string {
  return html.replace(/<[^<>]*>|</g, tag => {
    const match = /^<(\/?)([a-z0-9]+)(?:\s|\/?>)/.exec(tag);
    if (!match || !allowed.has(match[2])) return "";
    const [, close, name] = match;
    if (close) return "</" + name + ">";
    if (name === "img") {
      const src = /\ssrc="(data:image\/(?:png|jpeg|gif|webp);base64,[a-zA-Z0-9+/]+=*)"/.exec(tag)?.[1];
      return src ? '<img alt="" src="' + src + '">' : "";
    }
    if (name === "a") {
      const href = /\shref="(https?:\/\/[^\s"<>]+)"/i.exec(tag)?.[1];
      return href ? '<a href="' + href + '" target="_blank" rel="noopener noreferrer">' : "<a>";
    }
    if (name === "td" || name === "th") {
      const spans = [...tag.matchAll(/\s((?:row|col)span="[1-9]\d{0,2}")/g)].map(m => " " + m[1]).join("");
      return "<" + name + spans + ">";
    }
    return "<" + name + ">";
  });
}

export async function convertDocx(buffer: Buffer) {
  try {
    const { value } = await mammoth.convertToHtml({ buffer }, {
      externalFileAccess: false,
      includeEmbeddedStyleMap: false,
    });
    return { html: cleanDocxHtml(value) };
  } catch {
    throw new HttpError(422, "cannot convert document");
  }
}
