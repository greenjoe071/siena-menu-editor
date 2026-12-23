import { readChefSpecialsMenu, writeChefSpecialsMenu, chefspecialsDP } from '@/lib/chefspecials-menu-store';
import { makeFixHandlers } from '@/lib/draft-publish';

export const dynamic = 'force-dynamic';

export const { GET, POST } = makeFixHandlers(readChefSpecialsMenu, writeChefSpecialsMenu, chefspecialsDP);
