import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { withPrintGuard } from './print-warnings';

// The stop must sit right inside the real <body> of every design. (Dec 2026: on
// Drinks it landed inside a style comment that mentions "<body>", so an overfull
// menu printed anyway.)
const templates = readdirSync('.').filter((d) => /^handoff/.test(d) && !/privatedining|v2/.test(d))
  .flatMap((d) => readdirSync(d).filter((f) => /^template.*\.html$/.test(f)).map((f) => `${d}/${f}`));

describe('print stop', () => {
  it.each(templates)('%s', (file) => {
    const html = withPrintGuard(readFileSync(file, 'utf8'), 'http://x/p?src=current', [], { menu: 'dinner', data: {}, home: '/dinner' });
    expect(html).toMatch(/<\/head>\s*<body[^>]*><(script|style)/);
    expect(html.indexOf('function printGate')).toBeGreaterThan(html.search(/<\/head>\s*<body/));
    expect(html.match(/function printGate/g)).toHaveLength(1);
  });
});
