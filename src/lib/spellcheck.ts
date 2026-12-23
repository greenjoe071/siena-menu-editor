import Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod/v4';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { createHash } from 'node:crypto';
import { menuBlobStore } from './blob-store';
import { isSafetyClaim, type MenuQuestion } from './menu-notes';

// ══════════════════════════════════════════════════════════════════════════
// AI spelling + polish check (Oct 2026, Generic menu first).
// ══════════════════════════════════════════════════════════════════════════
// The editor sends a menu's words, each labelled ("Course II dish name"),
// plus the house word list. Claude returns only real problems:
//   misspelled — a wrong spelling ("Barbabieto" → "Barbabietole")
//   style      — understandable but usually written another way
//                ("Sauteed" → "Sautéed", "Mash Potatoes" → "Mashed Potatoes")
// Since Dec 2026 it also asks questions about each dish: an allergen the
// description may have left out, a pasta with no noodle, a missing main
// ingredient, a name that doesn't match its description.
// It never changes anything; the editor shows suggestions and Chef chooses.
// Results are cached by content, so an unchanged menu isn't re-checked.

const MODEL = 'claude-opus-5-6';
const PROMPT_VERSION = 'v3';
const STORE = 'menu-editor';
const HOUSE_KEY = 'spell-house-words';
const CACHE_PREFIX = 'spell-cache-';

export interface SpellField { id: string; label: string; text: string }
export interface SpellSuggestion { fieldId: string; original: string; suggestion: string; kind: 'misspelled' | 'style'; why: string }

const TOPICS = ['nuts', 'peanuts', 'shellfish', 'fish', 'dairy', 'eggs', 'sesame', 'soy', 'wheat', 'noodle', 'main ingredient', 'sauce', 'cooking method', 'name'] as const;
export interface MenuCheck { suggestions: SpellSuggestion[]; questions: MenuQuestion[] }

const ResultSchema = z.object({
  questions: z.array(z.object({
    fieldId: z.string(),
    kind: z.enum(['allergy', 'noodle', 'missing', 'mismatch']),
    topic: z.enum(TOPICS),
    question: z.string(),
    why: z.string(),
    choices: z.array(z.string()),
  })),
  suggestions: z.array(z.object({
    fieldId: z.string(),
    original: z.string(),
    suggestion: z.string(),
    kind: z.enum(['misspelled', 'style']),
    why: z.string(),
  })),
});

const SYSTEM = `You proofread printed menus for Siena Ristorante Toscana, an Italian (Tuscan) restaurant in Austin, Texas. Guests read these menus, so the goal is a polished menu with no mistakes.

Dish names are usually Italian; descriptions are usually English; some text may be Spanish. Treat correct Italian, Spanish, and English as correct — including proper accents and culinary terms (e.g. Pèsca, Cinghiale, Labneh, Casarecce, Pomodoro).

PART 1 — suggestions. Report two kinds of problems:
- "misspelled": a word that is spelled wrong in its language, or the wrong word for this spot on the menu (for example a section heading for a list of several side dishes should be the plural "Contorni", not "Contorno").
- "style": spelled acceptably but usually written differently on a polished menu — missing accents (Sauteed → Sautéed, Creme Fraiche → Crème Fraîche), "Mash Potatoes" → "Mashed Potatoes", an Italian dish name that isn't how Italian menus write that dish (Pollo Parmesano → Pollo alla Parmigiana; Shrimp Scampi Linguini → Linguine agli Scampi), or the same item spelled two different ways in different places.

Rules:
- Only report real problems. Do not rewrite for taste, change capitalization style, reorder words, or comment on prices or layout.
- Never report a word that is on the house word list — the restaurant spells those that way on purpose.
- "original" must be copied exactly as it appears in that field (same letters and accents), and should be the shortest phrase that needs changing. "suggestion" is the replacement for exactly that phrase.
- "why" is one short, plain sentence a non-technical cook would understand.
- For a dish name that should be worded differently, "original" is the whole dish name.
- If nothing is wrong, return an empty list.

PART 2 — questions. The chef writes quickly and sometimes leaves out things guests need. For each dish (its name and description together), ask about what looks left out. You can't see the recipe, so ask; never state what is in the dish.
- "allergy": the most important one. Ask when the dish, as named or described, is commonly made with a common or dangerous allergen that the words on the menu don't make plain to an ordinary guest. Nuts, peanuts, shellfish, fish and sesame matter most; also ask about dairy, eggs, soy and wheat when a guest wouldn't expect them. Examples: pesto (pine nuts or other nuts), romesco, amaretto, frangipane, mortadella (pistachio), Caesar or puttanesca (anchovy), a seafood broth or fumetto (shellfish), a creamy sauce or soup with no dairy named, tiramisù (eggs). Don't ask about an allergen the menu already names or obviously implies: walnuts, Parmesan, cream and prawns speak for themselves, and pasta or bread means wheat. When unsure about nuts, peanuts or shellfish, ask.
- "noodle": the dish seems to be a pasta but never says so, or doesn't say which noodle.
- "missing": an important part of the dish is absent, such as the main ingredient or how it is cooked. Skip small details, and skip dishes that read fine.
- "mismatch": the name and the description disagree (the name says shrimp, the description says scallops).
Rules for questions:
- "fieldId" is the id of that dish's description, or of its name if it has no description. Ask only about dishes, never about the menu name, the line under it, or a drink pairing.
- One question per topic per dish. "question" is one short, plain question. "why" is at most one short sentence.
- "choices" is 1 to 6 short, likely answers written exactly as they'd be added to the description ("Pine Nuts", "Linguine", "Grilled Chicken"), for the chef to pick from. Only list things that may be IN the dish. Never offer a "free" or "without" choice ("Nut-Free Pesto", "Served without Pasta"): that would print an allergy promise nobody checked, and the chef already has a "no" button. Use an empty list for "mismatch".
- If nothing is missing, return an empty list.`;

function client(): Anthropic | null {
  return process.env.ANTHROPIC_API_KEY ? new Anthropic() : null;
}

function store() { return menuBlobStore(STORE); }

export async function readHouseWords(): Promise<string[]> {
  try {
    const raw = await store().get(HOUSE_KEY, { type: 'text' });
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.filter((w) => typeof w === 'string') : [];
  } catch { return []; }
}

export async function addHouseWord(word: string): Promise<string[]> {
  const w = word.trim();
  const list = await readHouseWords();
  if (w && !list.some((x) => x.toLowerCase() === w.toLowerCase())) {
    list.push(w);
    list.sort((a, b) => a.localeCompare(b));
    await store().set(HOUSE_KEY, JSON.stringify(list));
  }
  return list;
}

export function spellcheckConfigured(): boolean {
  return !!process.env.ANTHROPIC_API_KEY;
}

export async function checkMenu(menuName: string, fields: SpellField[]): Promise<MenuCheck> {
  const c = client();
  if (!c) throw new Error('not-configured');
  const usable = fields.filter((f) => f.text && f.text.trim());
  if (!usable.length) return { suggestions: [], questions: [] };
  const house = await readHouseWords();

  const payload = JSON.stringify({ menu: menuName, houseWords: house, fields: usable });
  const key = CACHE_PREFIX + createHash('sha256').update(`${MODEL}|${PROMPT_VERSION}|${payload}`).digest('hex').slice(0, 40);
  try {
    const hit = await store().get(key, { type: 'text' });
    if (hit) return JSON.parse(hit) as MenuCheck;
  } catch { /* no cache (local dev) — fine */ }

  const response = await c.beta.messages.parse({
    model: MODEL,
    max_tokens: 16000,
    // A refusal falls back automatically (very unlikely for menus).
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    system: SYSTEM,
    messages: [{
      role: 'user',
      content: `Menu: ${menuName}\nHouse word list (spelled this way on purpose): ${house.length ? house.join(', ') : '(none)'}\n\nFields (JSON):\n${JSON.stringify(usable, null, 2)}`,
    }],
    output_config: { effort: 'low', format: zodOutputFormat(ResultSchema) },
  });

  // Anything but a complete answer is a failed check, never "nothing found" —
  // Chef would read that as "no allergies missing".
  if (response.stop_reason !== 'end_turn' || !response.parsed_output) throw new Error('incomplete-check');
  const byId = new Map(usable.map((f) => [f.id, f.text]));
  const houseLower = new Set(house.map((w) => w.toLowerCase()));
  // Keep only suggestions that point at text that's really there and differ.
  const suggestions = response.parsed_output.suggestions.filter((s) => {
    const text = byId.get(s.fieldId);
    return !!text && s.original && text.includes(s.original) && s.original !== s.suggestion && !houseLower.has(s.original.trim().toLowerCase());
  });
  const questions = response.parsed_output.questions
    .filter((q) => byId.has(q.fieldId))
    .map((q) => ({ ...q, choices: q.choices.map((x) => x.trim()).filter((x) => x && !isSafetyClaim(x)).slice(0, 6) }));
  const out: MenuCheck = { suggestions, questions };
  try { await store().set(key, JSON.stringify(out)); } catch { /* no cache — fine */ }
  return out;
}
