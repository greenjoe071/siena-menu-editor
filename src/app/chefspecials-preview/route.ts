import { readMenuBySrc } from '@/lib/chefspecials-menu-store';
import { makeWeekendPreview, chefSpecialsTemplate } from '@/lib/weekend-pages';

export const dynamic = 'force-dynamic';

// Shared with Weekend Specials — see src/lib/weekend-pages.ts.
export const GET = makeWeekendPreview({ readMenuBySrc, adaptTemplate: chefSpecialsTemplate, printKey: 'siena-chefspecials-print-data', home: '/chefspecials' });
