export const maxSize = 50 * 1024 * 1024
export const maxTotal = 10 * maxSize

// Keep duplicate and Unicode filenames distinct without using user input as path segments.
export function storageName(original) {
  const bytes = new TextEncoder().encode(original)
  const encoded = btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
  return crypto.randomUUID() + '-' + encoded
}

export function displayName(key) {
  try {
    const encoded = key.slice(37).replaceAll('-', '+').replaceAll('_', '/')
    return new TextDecoder().decode(Uint8Array.from(atob(encoded), c => c.charCodeAt(0))) || key
  } catch {
    return key
  }
}
