import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { existsSync } from 'node:fs';
import { WeekendMenuSchema, WeekendDraftSchema, type WeekendMenuData } from './weekend-schema';
import { menuBlobStore } from './blob-store';
import { allowBlanks } from './allow-blanks';
import { createDraftPublish } from './draft-publish';

// Generic Chef's Specials (Dec 2026): same data shape and design as Weekend
// Specials, but its own saved menu, drafts, past menus and versions.
const SaveSchema = allowBlanks(WeekendMenuSchema);

const BLOB_STORE   = 'menu-editor';
const BLOB_CURRENT = 'chefspecials-menu-data';
const LOCAL_DIR    = join(process.cwd(), '.menu-kv');                    // local dev only
const LOCAL_PATH   = join(LOCAL_DIR, BLOB_CURRENT + '.json');

// The first draft starts from this. It never becomes a Past Menu.
const SAMPLE: WeekendMenuData = {
  sections: {
    starters: { title: 'Antipasti', items: [
      { id: 'd-cs1', name: 'Insalata', desc: 'Cold Grilled Asparagus Salad, Goat Cheese, Tomatoes, Balsamic Vinaigrette, Walnuts', price: '$15' },
    ] },
    entrees: { title: 'Secondi', items: [
      { id: 'd-cs2', name: 'Gamberoni', desc: 'Pan Seared Hawaiian Saltwater Prawns, Fresh Tagliatelle Pasta, Garlic, White Wine, Lemon Juice and Lemon Breadcrumbs', price: '$34' },
      { id: 'd-cs3', name: 'Osso Buco', desc: 'White Wine Braised Beef Shank, Lemon White Wine Risotto, Au Jus', price: '$53' },
    ] },
  },
  dessert: {"title": "Dolci", "name": "Tiramisu", "desc": "Liqueur-soaked genoise, mascarpone, chocolate sauce, toasted almonds", "price": "$10"},
  weekly: {
    enabled: true,   // Joe (Dec 23 2026): on by default on every menu
    rows: [
      { id: 'w-mon', day_label: 'Mondays',    headline: '$26 for 26 Years',      detail: 'Two course meal $26: Choose a Caesar or soup and then 1 of 4 pastas.' },
      { id: 'w-tue', day_label: 'Tuesdays',   headline: 'Tuesday at the Bar',    detail: '$5 house wines and $10 premium wines, 4:30–6:30 in the bar and patio.' },
      { id: 'w-wed', day_label: 'Wednesdays', headline: 'Wine Lovers Wednesday', detail: '25% off all bottles of wine — and we mean all of them.' },
      { id: 'w-thu', day_label: 'Thursdays',  headline: 'Thirsty Thursday',      detail: '$10 signature cocktails, all night long.' },
    ],
  },
  policy_line: '<strong>Sorry, no split orders.</strong> &nbsp;·&nbsp; <strong>Standard gratuity 22% for parties of 6 or more.</strong>',
};

const UNAVAILABLE = Symbol();
async function blobsRead(key: string): Promise<string | null | typeof UNAVAILABLE> {
  try { return await menuBlobStore(BLOB_STORE).get(key, { type: 'text' }); }
  catch (err) {
    if (process.env.NODE_ENV === 'production') throw err;   // never show the sample in place of the real menu
    return UNAVAILABLE;
  }
}

export async function readChefSpecialsMenu(): Promise<WeekendMenuData> {
  let raw = await blobsRead(BLOB_CURRENT);
  if (raw === UNAVAILABLE) raw = existsSync(LOCAL_PATH) ? await readFile(LOCAL_PATH, 'utf8') : null;
  return raw ? SaveSchema.parse(JSON.parse(raw as string)) : structuredClone(SAMPLE);
}

/** Writes the active menu directly — "Make a Change" (/api/chefspecials/fix). */
export async function writeChefSpecialsMenu(data: WeekendMenuData): Promise<void> {
  SaveSchema.parse(data);
  const json = JSON.stringify(data, null, 2);
  try {
    await menuBlobStore(BLOB_STORE).set(BLOB_CURRENT, json);
  } catch (err) {
    if (process.env.NODE_ENV === 'production') throw err;   // never pretend a live save worked
    if (!existsSync(LOCAL_DIR)) await mkdir(LOCAL_DIR, { recursive: true });
    await writeFile(LOCAL_PATH, json, 'utf8');
  }
}

export const chefspecialsDP = createDraftPublish<WeekendMenuData>({
  currentKey:      BLOB_CURRENT,
  draftKey:        'chefspecials-menu-draft',
  metaKey:         'chefspecials-menu-meta',
  publishedPrefix: 'chefspecials-published-',
  schema:          SaveSchema,
  draftSchema:     allowBlanks(WeekendDraftSchema),
  readCurrent:     readChefSpecialsMenu,
  defaultPublishedAt: Date.parse('2026-12-23T18:00:00Z'),
  sampleUntilPublished: true,
});

export const readCurrentMeta = chefspecialsDP.readCurrentMeta;
export const hasPublished    = chefspecialsDP.hasPublished;
export const hasDraft        = chefspecialsDP.hasDraft;
export const listPublished   = chefspecialsDP.listPublished;
export const readMenuBySrc   = chefspecialsDP.readMenuBySrc;
