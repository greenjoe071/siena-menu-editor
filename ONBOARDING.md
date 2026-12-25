# Siena Menu Editor — Joe's Guide

*For when you haven't touched this in a while and need a quick reminder.*

---

## What Is This?

A private web app for editing and printing Siena's menus. You make changes in the editor, it auto-saves, and you print a fresh PDF right from the app. The layouts are locked and always look exactly right — you just fill in the fields.

**The app:** https://siena-menu-editor.netlify.app
**Keep the URL private** — there's no login, so anyone with the link can edit.

---

## What Each Menu Does

| Card | What It's For |
|---|---|
| 🍽️ Dinner Menu | The main dinner menu — dishes, descriptions, prices across all sections |
| 🍹 Happy Hour | HH specials strip, small plates, cocktails (HH + regular prices), wine, beer, bar promo |
| 🍝 Monday $26 Specials | Monday night prix-fixe — hero block, two courses, weekly specials grid |
| ✨ Tue–Wed $45 Specials | Tuesday and Wednesday prix-fixe — three courses + optional add-on |
| 🌅 Weekend Specials | Thu–Sat chef's specials — changes every week, has a "New Week" button |
| 📋 Coming Soon | Reserved for a future menu |

---

## How It Works

1. Click a card on the home screen
2. Edit the fields on the left — it auto-saves as you type
3. The preview on the right updates live
4. When it looks good, click **Print Menu** in the bottom corner

**Mistakes are easy to fix** — scroll down to "Save history" in any editor to restore a previous version. Up to 10 saves are kept per menu.

---

## Who Does What

### Claude Code *(that's me — what you're reading this in)*

I design, build and maintain the app. I write all the code, handle git, and deploy to Netlify. You never need to run commands yourself — just click **Allow** when the permission dialog appears.

**When you come back after a break**, just say something like:
> *"Catch me up on the menu editor — what do we have and what can I ask you to do?"*

I'll read the project memory and give you a plain-English rundown of where everything stands.

### When you want something to look different

Just say what you'd like, or what bothers you about it. I'll make mockups with your real menu, you pick one, and I build it and put it live. This covers small spacing changes, new sections and whole new menus. (Claude Design, the separate design tool we used to use, is retired.)

---

## A Note on Editing Rules — Two Different Systems

The menus use two different approaches to keeping edits from breaking the layout:

### The Old Way *(Dinner, Monday, Weekend, Tue–Wed)*

Each field has a hard character limit. Type too much and the app blocks you from saving. This keeps the layout safe but can be frustrating when a manager wants to write a slightly longer description or add something that doesn't quite fit the limit.

### The Happy Hour Way *(layout-budget model)*

Instead of counting characters, the app measures whether the whole printed page still fits. That means:

- A description can be 1 line or 2 lines — whatever makes sense for that item
- You can make one item shorter to give another item more room
- Managers have more freedom to write naturally
- If anything overflows, you get a clear warning and the save pauses until it fits again

**This is worth considering for the other menus.** The Happy Hour model was built specifically because the old character limits were too rigid — managers would want to change a one-line description to two lines, or swap a long description for a short one, and the hard limits made that painful. The layout-budget model allows all of that while still protecting the design.

When you're ready, bring it up — say something like: *"I want to convert the Dinner menu to the Happy Hour validation model"* and Claude Code will work out a plan.

---

## Things You Can Ask Claude Code to Do

- *"Catch me up — what menus do we have and what's the status?"*
- *"Something looks broken on the Weekend preview"*
- *"I want to add a new menu card for [lunch / brunch / etc.]"*
- *"Change the icon / label on one of the cards"*
- *"The Happy Hour prices changed — walk me through updating them"*
- *"I want to convert [menu] to the Happy Hour editing model"*
- *"Show me a few design ideas for [menu]"*
- *"Restore the menu editor to how it looked last Tuesday"*

---

## What NOT to Do

- **Don't share the app URL publicly** — no login means anyone with the link can edit
- **Don't edit the design files yourself** — ask Claude Code for any visual change.
- **Don't worry about git, deploys, or code** — Claude Code handles all of it. You just click Allow.

---

## Status at Last Update *(May 2026)*

- ✅ All 5 menus live and working
- ✅ Weekend Specials: dessert section built
- ⏳ One "Coming Soon" slot on the home screen, open for a future menu

## Every menu has these two things (new menus too, unless Joe says otherwise)

1. **The allergen line on its starting page.** `MenuLanding` shows it by itself; a starting page that doesn't use `MenuLanding` adds `<AllergenNote />`.
2. **Check This Menu in its editor.** List the menu's words in `checkFields()` (see `src/lib/menu-fields.ts`), then use `useMenuCheck`, `MenuCheckProvider`, `CheckNotes` under each dish, and `CheckBar` above the footer. Print and Make Active go through `check.askOrGo()`. Any other editor is an example to copy. It asks about nuts only, never blocks, and never goes on starting pages.

Every editor also uses the big section titles that start closed: put `big-sections` on the `editor-scroll` element and wrap each part of the menu in `<BigSection>` (`src/components/BigSection.tsx`). Optional parts use its `show` / `onShow` switch.
