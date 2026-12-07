import { Request, Response, NextFunction } from 'express';

const CSP_DIRECTIVES = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://cdn.tailwindcss.com https://accounts.google.com https://cdn.jsdelivr.net https://unpkg.com",
  "script-src-attr 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://unpkg.com https://accounts.google.com https://cdn.tailwindcss.com",
  "font-src 'self' data: https://fonts.gstatic.com https://fonts.googleapis.com",
  "img-src 'self' data: blob: https://*.tile.openstreetmap.org https://unpkg.com https://images.unsplash.com https://lh3.googleusercontent.com https:",
  "connect-src 'self' https://nominatim.openstreetmap.org https://overpass-api.de https://accounts.google.com https://*.tile.openstreetmap.org https://cdn.jsdelivr.net https://unpkg.com",
  "frame-src 'self' https://accounts.google.com",
  "worker-src 'self' blob:",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'self'",
].join('; ');

/**
 * Security headers middleware equivalent to hardened Helmet defaults with tailored CSP
 * for Leaflet/OSM tiles, Google Identity Services, Tailwind CDN, Google Fonts, and Chart.js.
 */
export function securityHeadersMiddleware(req: Request, res: Response, next: NextFunction) {
  res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-DNS-Prefetch-Control', 'off');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  // Cross-Origin-Embedder-Policy intentionally omitted (crossOriginEmbedderPolicy: false)
  // so external map tiles, CDN scripts, and Google Sign-In load cleanly.
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(self)');
  res.setHeader('Content-Security-Policy', CSP_DIRECTIVES);
  next();
}
