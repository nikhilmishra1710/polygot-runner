const BASE64_CHUNK_SIZE = 0x8000;

export function encodeBase64Utf8(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = "";

  for (let i = 0; i < bytes.length; i += BASE64_CHUNK_SIZE) {
    binary += String.fromCharCode(
      ...bytes.subarray(i, i + BASE64_CHUNK_SIZE),
    );
  }

  return btoa(binary);
}

export function decodeBase64ToBytes(value: string): Uint8Array {
  if (!value) return new Uint8Array();

  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);

  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }

  return bytes;
}

export function decodeBase64Utf8(value: string): string {
  return new TextDecoder().decode(decodeBase64ToBytes(value));
}
