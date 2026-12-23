import { readMenuBySrc } from '@/lib/weekend-menu-store';
import { makeWeekendPrint, WEEKEND_TEMPLATE } from '@/lib/weekend-pages';

export const dynamic = 'force-dynamic';

// Shared with Generic Chef’s Specials — see src/lib/weekend-pages.ts.
export const GET = makeWeekendPrint({ readMenuBySrc, adaptTemplate: WEEKEND_TEMPLATE, printKey: 'siena-weekend-print-data', home: '/weekend' });
