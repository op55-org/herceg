// Base64 for buffers embedded in HTML or passed through an embedded
// JavaScript engine, which has no `atob` or `btoa`.

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const LOOKUP = new Uint8Array(128);
for (let i = 0; i < ALPHABET.length; i++) LOOKUP[ALPHABET.charCodeAt(i)] = i;

export function decodeBase64(text: string): Uint8Array<ArrayBuffer> {
  const clean = text.replace(/=+$/, "");
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let bits = 0;
  let value = 0;
  let at = 0;
  for (let i = 0; i < clean.length; i++) {
    value = (value << 6) | LOOKUP[clean.charCodeAt(i)]!;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[at++] = (value >> bits) & 255;
    }
  }
  return out;
}

/** Characters made at once, from as many arguments of one call. */
const PART = 8192;

export function encodeBase64(bytes: Uint8Array): string {
  const parts: string[] = [];
  const codes = new Uint8Array(PART);
  let at = 0;
  for (let i = 0; i < bytes.length; i += 3) {
    const [a, b, c] = [bytes[i]!, bytes[i + 1] ?? 0, bytes[i + 2] ?? 0];
    codes[at++] = ALPHABET.charCodeAt(a >> 2);
    codes[at++] = ALPHABET.charCodeAt(((a & 3) << 4) | (b >> 4));
    codes[at++] = i + 1 < bytes.length ? ALPHABET.charCodeAt(((b & 15) << 2) | (c >> 6)) : 61;
    codes[at++] = i + 2 < bytes.length ? ALPHABET.charCodeAt(c & 63) : 61;
    if (at < PART) continue;
    parts.push(String.fromCharCode(...codes));
    at = 0;
  }
  parts.push(String.fromCharCode(...codes.subarray(0, at)));
  return parts.join("");
}
