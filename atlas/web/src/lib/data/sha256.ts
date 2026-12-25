// sha256 of bytes with WebCrypto (crypto.subtle), as lowercase hex. WebCrypto exists only in a secure context (https,
// or http on localhost / 127.0.0.1); elsewhere every file is refused, never used unchecked.

export function webCryptoAvailable(): boolean {
  return typeof crypto !== 'undefined' && !!crypto.subtle && typeof crypto.subtle.digest === 'function'
}

export async function sha256Hex(bytes: Uint8Array | ArrayBuffer): Promise<string> {
  if (!webCryptoAvailable()) throw new Error('WebCrypto (crypto.subtle) is not available: this page is not a secure context, so no file can be checked')
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  const digest = await crypto.subtle.digest('SHA-256', view as BufferSource)
  const out = new Uint8Array(digest)
  let s = ''
  for (let i = 0; i < out.length; i++) s += out[i].toString(16).padStart(2, '0')
  return s
}
