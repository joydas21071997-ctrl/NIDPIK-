/**
 * Frontend URL sanitization helpers to prevent javascript:/data: injection
 * on outbound affiliate links, dynamic images, and window.open calls.
 */

export function sanitizeExternalUrl(rawUrl?: string | null): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function safeOpenExternal(rawUrl?: string | null): boolean {
  const safeUrl = sanitizeExternalUrl(rawUrl);
  if (!safeUrl) return false;
  window.open(safeUrl, '_blank', 'noopener,noreferrer');
  return true;
}

export function sanitizeImageSrc(rawSrc?: string | null, fallback: string = ''): string {
  if (!rawSrc || typeof rawSrc !== 'string') return fallback;
  const trimmed = rawSrc.trim();
  if (!trimmed) return fallback;

  // Safe local relative paths (reject protocol-relative '//')
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return trimmed;
  }

  // Safe raster data URLs (never SVG, which can carry scripts)
  if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
    return trimmed;
  }

  const safeHttp = sanitizeExternalUrl(trimmed);
  return safeHttp || fallback;
}
