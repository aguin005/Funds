// Moving data between devices without a server: the data is compressed, encoded as text,
// and carried by QR codes (or copied and pasted). It travels in the link's # part,
// which browsers never send to the website.

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

function toBase64Url(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] || 0) << 8) | (bytes[i + 2] || 0);
    out += ALPHABET[(n >> 18) & 63] + ALPHABET[(n >> 12) & 63];
    if (i + 1 < bytes.length) out += ALPHABET[(n >> 6) & 63];
    if (i + 2 < bytes.length) out += ALPHABET[n & 63];
  }
  return out;
}

function fromBase64Url(text) {
  const clean = text.replace(/[^A-Za-z0-9\-_]/g, '');
  const out = [];
  for (let i = 0; i < clean.length; i += 4) {
    const chunk = clean.slice(i, i + 4);
    const v = [...chunk].map((c) => ALPHABET.indexOf(c));
    const n = (v[0] << 18) | (v[1] << 12) | ((v[2] ?? 0) << 6) | (v[3] ?? 0);
    out.push((n >> 16) & 255);
    if (chunk.length > 2) out.push((n >> 8) & 255);
    if (chunk.length > 3) out.push(n & 255);
  }
  return new Uint8Array(out);
}

async function pipe(bytes, stream) {
  const reader = new Blob([bytes]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(reader).arrayBuffer());
}

const canCompress = () => typeof CompressionStream === 'function' && typeof DecompressionStream === 'function';

// 'z' + compressed when the browser can compress, otherwise 'j' + plain JSON.
export async function encodeData(obj) {
  const bytes = new TextEncoder().encode(JSON.stringify(obj));
  if (canCompress()) {
    try {
      return `z${toBase64Url(await pipe(bytes, new CompressionStream('deflate-raw')))}`;
    } catch { /* fall back to plain */ }
  }
  return `j${toBase64Url(bytes)}`;
}

export async function decodeData(payload) {
  const kind = payload[0];
  const bytes = fromBase64Url(payload.slice(1));
  if (kind === 'z') {
    if (!canCompress()) throw new Error('This browser cannot unpack compressed data');
    return JSON.parse(new TextDecoder().decode(await pipe(bytes, new DecompressionStream('deflate-raw'))));
  }
  if (kind === 'j') return JSON.parse(new TextDecoder().decode(bytes));
  throw new Error('Not Funds data');
}

/* ---------- links and parts ---------- */

// A link for one part: #import=<id>.<index>.<count>.<piece>
export function makeLinks(payload, base, size = 600) {
  const id = Math.random().toString(36).slice(2, 8);
  const count = Math.max(1, Math.ceil(payload.length / size));
  return Array.from({ length: count }, (_, i) => `${base}#import=${id}.${i + 1}.${count}.${payload.slice(i * size, (i + 1) * size)}`);
}

// Reads a part from a scanned link or pasted text. Returns { id, index, count, piece } or null.
export function parsePart(text) {
  const at = String(text || '').indexOf('#import=');
  const body = at >= 0 ? text.slice(at + 8) : String(text || '').trim();
  const m = /^([a-z0-9]{1,12})\.(\d{1,3})\.(\d{1,3})\.([A-Za-z0-9\-_]+)$/.exec(body);
  if (!m) return null;
  const index = Number(m[2]);
  const count = Number(m[3]);
  if (!(index >= 1 && index <= count)) return null;
  return { id: m[1], index, count, piece: m[4] };
}

// Collects parts that may arrive in any order. Returns the whole payload once every part is in.
export function addPart(collected, part) {
  const next = collected && collected.id === part.id && collected.count === part.count
    ? { ...collected, pieces: { ...collected.pieces } }
    : { id: part.id, count: part.count, pieces: {} };
  next.pieces[part.index] = part.piece;
  const have = Object.keys(next.pieces).length;
  next.have = have;
  next.payload = have === next.count
    ? Array.from({ length: next.count }, (_, i) => next.pieces[i + 1]).join('')
    : null;
  return next;
}
