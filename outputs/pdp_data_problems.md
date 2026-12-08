# PDP rebuild — §5 data problems (report only, not fixed in code)

These are **content/data** issues surfaced while building the templates. They live in
product metafields / collections / Admin, not in the theme code, so they're listed here
for Phil rather than patched in the PR.

## FIXED in this PR (Dec 2026)

- **2 missing world collections** → created URL redirects (matching the hotel-lobby pattern):
  `/collections/woodland-retreat → /collections/woodland-retreat-collection` and
  `/collections/wild-flowers → /collections/wild-flowers-collection`. All 6 world links
  now resolve. (The `{world}-collection` collections already existed; only the base-handle
  routes were missing.)
- **Discount wording (Phil's no-discount rule)** removed from the refill banners and gift
  value line across deo / active / scent / gift templates + the section defaults
  ("Save 20% per refill", "save $16"). The deo refill also said "stick" on a spray — the
  headline/body are now neutral ("Bring the empties back.") since the deo template serves
  both sprays and sticks. NOTE: the subscribe option still shows the subscription % (the
  selling-plan saving) — that's structural, not promotional; flag if you want it hidden too.

## Observed directly during build

1. **2 of 6 world collections are missing.** `/collections/hotel-lobby`, `/collections/moon-bloom`,
   `/collections/library-nest`, `/collections/bath-house` return 200, but **`/collections/woodland-retreat`
   and `/collections/wild-flowers` 404.** The world lockup eyebrow and the breadcrumb link to
   `/collections/{world}`, so products in those two worlds get a dead world link. Fix = create the two
   collections (or alias them). The breadcrumb already *hides* a world crumb whose collection is missing;
   the lockup eyebrow still renders the link.

2. **Deo refill copy says "stick" on a spray.** On `hotel-lobby-natural-deodorant-spray` the refill banner
   reads "BRING THAT STICK BACK" — the product is a *spray*. The refill-banner copy is a per-product
   metafield; the serum correctly says "bottle", so this is a data entry, not a template bug.

3. **Breadcrumb world crumb inconsistent.** Even where the world collection exists (hotel-lobby),
   the Liquid `collections[handle]` lookup resolves empty for some worlds, so the world crumb is
   sometimes dropped. Worth confirming each world's collection handle matches `world.name | handleize`.

## Flagged in the brief (to confirm in Admin)

4. **"Hesperedic" misspelling** in `custom.scent_family` (should be "Hesperidic").
5. **Placeholder ingredients / benefits** on some products (INCI lists and benefit cards that read as
   lorem/placeholder rather than real data).
6. **INCI disagreements** — the ingredient metafield and the on-pack INCI don't always match.
7. **Shared gift FAQ** — several gift products point at the same FAQ metaobject, so answers are generic.
8. **Out-of-date refill copy** beyond the stick/spray case above.

## Template-suffix mapping (§6)

See `outputs/pdp_template_suffix_proposal.csv` — every active product with its current suffix (all empty)
and a proposed family suffix. **Nothing is applied in Admin until Phil approves.** Rows needing a judgment
call are marked `review` in the `note` column. Proposed counts: default 134, bar 54, scent 42, gift 37,
deo 27, shampoo 22, wash 21, active 10 (347 active products).
