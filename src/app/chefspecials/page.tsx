import { readCurrentMeta, hasPublished, hasDraft, listPublished } from '@/lib/chefspecials-menu-store';
import { formatMenuDate } from '@/lib/draft-publish';
import MenuLanding from '@/components/MenuLanding';

export const dynamic = 'force-dynamic';

export default async function ChefSpecialsLandingPage() {
  const [meta, everPublished, draftExists, published] = await Promise.all([
    readCurrentMeta(),
    hasPublished(),
    hasDraft(),
    listPublished(),
  ]);

  return (
    <MenuLanding
      menuName="Generic Chef&rsquo;s Specials"
      editHref="/chefspecials/edit"
      fixHref="/chefspecials/fix"
      apiBase="/api/chefspecials"
      previewHref="/chefspecials-preview"
      printHref="/chefspecials-print"
      currentDate={formatMenuDate(meta.publishedAt)}
      draftExists={draftExists}
      published={published.map((p) => ({ key: p.key, label: p.label, note: p.note }))}
      plainNav
      cardNav
      firstUse={!everPublished}
    />
  );
}
