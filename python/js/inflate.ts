// Reads what Python's outputs embed compressed: the engine's code and columns,
// gzip (RFC 1951 and 1952) in base64. Browsers' own DecompressionStream is asynchronous, and a
// chart must be drawn before its page's load event, which programs that
// print or photograph pages wait for.

import {
  DISTANCE_BASE,
  DISTANCE_EXTRA,
  LENGTH_BASE,
  LENGTH_EXTRA,
} from "../../packages/herceg/src/render/deflate.ts";

/** Base64's bytes, which browsers without `fromBase64` (Chrome before 140, say) read by character. */
export function decode(text: string): Uint8Array<ArrayBuffer> {
  const { fromBase64 } = Uint8Array as unknown as {
    fromBase64?: (text: string) => Uint8Array<ArrayBuffer>;
  };
  if (fromBase64) return fromBase64.call(Uint8Array, text);
  const binary = atob(text);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < out.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

/** The order a block gives the lengths of its code lengths' codes in. */
const ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

/** A Huffman code's symbols (times 16, plus their code's length) by the bits that come next. */
function decoder(lengths: Uint8Array): Uint16Array {
  const longest = Math.max(...lengths);
  const table = new Uint16Array(1 << longest);
  let code = 0;
  for (let length = 1; length <= longest; length++, code <<= 1)
    for (let symbol = 0; symbol < lengths.length; symbol++) {
      if (lengths[symbol] !== length) continue;
      // Codes arrive from their highest bit, the stream's bits from the lowest.
      let first = 0;
      for (let bit = 0; bit < length; bit++) first |= ((code >> bit) & 1) << (length - 1 - bit);
      for (let at = first; at < table.length; at += 1 << length) table[at] = (symbol << 4) | length;
      code++;
    }
  return table;
}

function fail(): never {
  throw new Error("the data embedded in this page is damaged");
}

/**
 * The bytes `data` holds: one gzip member without a name or comment, as
 * Python and Node write it. Damage that breaks its codes or its length is
 * refused. Its checksum is not compared, as that takes half as long again as
 * reading it, and base64 that is not compressed has none either.
 */
export function gunzip(data: Uint8Array): Uint8Array<ArrayBuffer> {
  // After its last block come a checksum and the length of what it holds.
  const end = data.length - 8;
  const size = new DataView(data.buffer, data.byteOffset + end).getUint32(4, true);
  const out = new Uint8Array(size);
  let at = 0;
  let next = 10;
  let held = 0;
  let count = 0;
  const bits = (wanted: number) => {
    for (; count < wanted; count += 8) held |= data[next++]! << count;
    const value = held & ((1 << wanted) - 1);
    held >>>= wanted;
    count -= wanted;
    return value;
  };
  const symbol = (table: Uint16Array) => {
    // It looks a few bits past the last one, which the trailer covers.
    if (next > data.length) fail();
    for (; count < 15; count += 8) held |= data[next++]! << count;
    const entry = table[held & (table.length - 1)]!;
    if (entry === 0) fail();
    held >>>= entry & 15;
    count -= entry & 15;
    return entry >> 4;
  };
  for (let last = 0; !last; ) {
    if (next - (count >> 3) > end) fail();
    last = bits(1);
    const kind = bits(2);
    if (kind === 3) fail();
    if (kind === 0) {
      // Stored: from the next whole byte, its length and the length's complement first.
      next -= count >> 3;
      held = count = 0;
      const length = data[next]! | (data[next + 1]! << 8);
      const complement = data[next + 2]! | (data[next + 3]! << 8);
      if ((length ^ complement) !== 0xffff || next + 4 + length > end || at + length > size) fail();
      out.set(data.subarray(next + 4, next + 4 + length), at);
      at += length;
      next += 4 + length;
      continue;
    }
    let lengths = new Uint8Array(320).fill(5);
    let literals = 288;
    if (kind === 1) lengths.fill(8, 0, 144).fill(9, 144, 256).fill(7, 256, 280).fill(8, 280, 288);
    else {
      literals = bits(5) + 257;
      const all = literals + bits(5) + 1;
      const given = bits(4) + 4;
      const codes = new Uint8Array(19);
      for (let i = 0; i < given; i++) codes[ORDER[i]!] = bits(3);
      const table = decoder(codes);
      lengths = new Uint8Array(all);
      for (let i = 0; i < all; ) {
        const code = symbol(table);
        if (code < 16) lengths[i++] = code;
        else {
          const repeated = code === 16 ? lengths[i - 1]! : 0;
          const times = code === 16 ? 3 + bits(2) : code === 17 ? 3 + bits(3) : 11 + bits(7);
          lengths.fill(repeated, i, i + times);
          i += times;
        }
      }
    }
    const literal = decoder(lengths.subarray(0, literals));
    const distance = decoder(lengths.subarray(literals));
    for (let code = symbol(literal); code !== 256; code = symbol(literal)) {
      if (code < 256) out[at++] = code;
      else {
        const length = LENGTH_BASE[code - 257]! + bits(LENGTH_EXTRA[code - 257]!);
        const far = symbol(distance);
        const back = DISTANCE_BASE[far]! + bits(DISTANCE_EXTRA[far]!);
        // Symbols of no length or distance make these NaN.
        if (!(at + length <= size && back <= at)) fail();
        for (const until = at + length; at < until; at++) out[at] = out[at - back]!;
      }
      if (at > size) fail();
    }
  }
  if (at !== size || next - (count >> 3) !== end) fail();
  return out;
}
