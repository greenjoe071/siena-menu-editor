import localFont from 'next/font/local';

// The two faces of the home screen's "Sera" look (Oct 2026), shared with the
// landing pages and editors. The files live in src/fonts (Dec 2026): fetching
// them from Google on every build made builds fail whenever Google answered
// with font links Next can't read. Both fonts are open source (SIL OFL).
export const playfair = localFont({
  src: [{ path: '../fonts/playfair-display-600-italic-latin.woff2', weight: '600', style: 'italic' }],
  variable: '--font-playfair',
  adjustFontFallback: 'Times New Roman',
});
export const montserrat = localFont({
  src: [{ path: '../fonts/montserrat-latin.woff2', weight: '400 700', style: 'normal' }],
});
