import { readMenuBySrc } from '@/lib/weekend-menu-store';
import { makeWeekendPreview, WEEKEND_TEMPLATE } from '@/lib/weekend-pages';

export const dynamic = 'force-dynamic';

// Shared with Generic Chef’s Specials — see src/lib/weekend-pages.ts.
export const GET = makeWeekendPreview({ readMenuBySrc, adaptTemplate: WEEKEND_TEMPLATE, printKey: 'siena-weekend-print-data', home: '/weekend' });
