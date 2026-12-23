/** @type {import('next').NextConfig} */
const nextConfig = {
  // Private staff tool: tell every search engine not to list any page,
  // preview, print page or API response (Dec 2026).
  async headers() {
    return [{ source: '/:path*', headers: [{ key: 'X-Robots-Tag', value: 'noindex, nofollow, noarchive' }] }];
  },
  experimental: {
    // Tell Next.js to bundle the handoff files with the preview/print functions.
    // Without this, template.html and render.js are invisible to Netlify at runtime.
    outputFileTracingIncludes: {
      '/preview':        ['./handoff/**'],
      '/print':          ['./handoff/**'],
      '/monday-preview':  ['./handoff-monday/**'],
      '/monday-print':    ['./handoff-monday/**'],
      '/weekend-preview':  ['./handoff-weekend/**'],
      '/weekend-print':    ['./handoff-weekend/**'],
      '/chefspecials-preview':  ['./handoff-weekend/**'],
      '/chefspecials-print':    ['./handoff-weekend/**'],
      '/tueswed-preview':    ['./handoff-tueswed/**', './handoff-tueswed-v2/**'],
      '/tueswed-print':      ['./handoff-tueswed/**', './handoff-tueswed-v2/**'],
      '/happyhour-preview':  ['./handoff-happyhour/**'],
      '/happyhour-print':    ['./handoff-happyhour/**'],
      '/drinksdessert-preview': ['./handoff-drinksdessert/**'],
      '/drinksdessert-print':   ['./handoff-drinksdessert/**'],
      '/privatedining-preview': ['./handoff-privatedining/**'],
      '/privatedining-print':   ['./handoff-privatedining/**'],
      '/dessert-preview': ['./handoff-dessert/**'],
      '/dessert-print':   ['./handoff-dessert/**'],
      '/arw-preview': ['./handoff-arw/**'],
      '/arw-print':   ['./handoff-arw/**'],
      '/coursemenu-preview': ['./handoff-coursemenu/**'],
      '/coursemenu-print':   ['./handoff-coursemenu/**'],
    },
  },
};

module.exports = nextConfig;
