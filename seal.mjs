// Encrypts for the family's devices only. Uses the public key, so nothing on GitHub can open what it writes.
// File layout: 384 bytes sealed one-time key, 12 bytes IV, then AES-GCM of the gzipped JSON. The name is authenticated too.
import { gzipSync } from 'node:zlib';
const { subtle } = globalThis.crypto, RSA = { name: 'RSA-OAEP', hash: 'SHA-256' };
export async function seal(name, value, open) {
  const once = await subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt']);
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const body = await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(name) }, once, gzipSync(JSON.stringify(value)));
  const key = await subtle.encrypt(RSA, await subtle.importKey('spki', Buffer.from(open, 'base64'), RSA, false, ['encrypt']), await subtle.exportKey('raw', once));
  return Buffer.concat([Buffer.from(key), iv, Buffer.from(body)]);
}
