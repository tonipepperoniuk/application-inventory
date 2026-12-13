# Listi UK Grocery Catalog — Guidelines

The catalog (`app/src/main/assets/grocery_catalog_uk.json`) is compiled deterministically from version-controlled JSON source files committed in Git — never hand-edit the generated asset or hardcode product lists in Python scripts.

**Source of Truth (Committed JSONs in Git):**
- `tools/catalog/curated_base.json` (core UK flagship items & head synonyms)
- `tools/catalog/expansion/multilocale_uk_ie.json` (UK & Ireland regional items)
- `tools/catalog/expansion/multilocale_us_ca.json` (USA & Canada regional items)
- `tools/catalog/expansion/multilocale_au_nz.json` (Australia & New Zealand regional items)
- `tools/catalog/expansion/open_datasets_sanitized.json` (sanitised open-dataset inventory refreshed on demand via `python3 tools/catalog/ingest_open_datasets.py`)

Pipeline: `curated_base.json` + `expansion/*.json` → `python3 tools/catalog/rebuild_catalog.py` → `app/src/main/assets/grocery_catalog_uk.json`.

## Entry schema
```json
{"name": "Chicken Thighs", "category": "Meat", "unit": "kg", "synonyms": ["chicken thigh", "bone-in chicken thighs"]}
```
* `name`: Title Case, a real shopping-list product (generic staple or recognisable UK branded product). Max 48 chars.
  No quantities/digits, no recipe wording ("Of", "To", "Chopped", "Cubed", "Scoops", "Ounce"…), no " or ".
* `category`: exactly one of: Produce, Bakery, Dairy, Meat, Pantry, Breakfast, Snacks, Drinks, Frozen, Household, Personal Care, Baby & Pet.
* `unit`: one of pcs, bottle, kg, pack, pot, box, loaf, can, bag, jar, tub, punnet, block, roll, carton, multipack, tube, bunch, wedge, bar, pouch, ball, spray, pair, tin, tray, sachet.
* `synonyms`: lowercase, ≥1. Singular/plural forms, UK/US alternates (courgette/zucchini), common misspellings people really type,
  the brand name alone **only if** it unambiguously identifies this product.

## How the app uses it (why synonyms matter)
The matcher is: exact name → exact synonym → longest multi-word phrase contained in the input → single-word token contained in the input.
So a one-word synonym such as `oil`, `sauce`, `cream`, `butter`, `milk`, `tea` will hijack *every* input containing that word.
Rules:
1. A synonym string may belong to **one** product only (the pipeline keeps the first owner and drops the rest — so choose carefully).
2. Do not use ultra-generic single words as synonyms (see `GENERIC_SYNONYM_BLOCKLIST` in `catalog_lib.py`).
3. Prefer specific multi-word phrases. A one-word synonym is fine when it is genuinely unique to the product (`crumpets`, `halloumi`, `marmite`).
4. A more specific product must exist for modified variants so the longest-phrase rule works
   (e.g. "frozen peas" → Frozen, "peas" → Produce/Pantry as appropriate).

## Category policy (decisions for ambiguous items)
| Item type | Category |
|---|---|
| Fresh fruit, vegetables, salad, fresh herbs, fresh garlic/ginger/chilli, fresh mushrooms | **Produce** |
| Tinned/jarred/dried vegetables & fruit (canned tomatoes, sweetcorn, dried apricots) | **Pantry** |
| Bread, rolls, wraps, bagels, pittas, cakes, pastries, pies, in-store/ambient baked goods, breadcrumbs, stuffing, pizza bases, chilled pastry sheets | **Bakery** |
| Milk, plant milks, butter, spreads, eggs, cheese, yoghurt, cream, chilled desserts, chilled dips (hummus, tzatziki), fresh pasta/sauces, tofu/Quorn/meat-free chilled | **Dairy** |
| Fresh/chilled raw meat, poultry, sausages, bacon, deli/cooked meats, fresh fish & shellfish, smoked fish, pâté, pork pies, scotch eggs | **Meat** |
| Tinned fish (tuna, sardines, salmon) — including generic "tuna" | **Pantry** |
| Oils, vinegars, flour, sugar, baking, herbs & spices (dried), seasoning, stock, sauces, condiments, jams/honey/spreads, pasta, rice, noodles, pulses, tins & jars, world foods, soups, nuts/seeds/dried fruit used for cooking/baking, baking chocolate & chips, cooking kits | **Pantry** |
| Cereal, porridge, muesli, tea, coffee, hot chocolate/malt drinks, breakfast bars/pastries (ambient) | **Breakfast** |
| Crisps, biscuits, chocolate bars/blocks, sweets, popcorn, snack nuts, crackers, cereal/snack/protein bars, cakes bars (Mr Kipling-style multipacks) | **Snacks** |
| Soft drinks, juice, squash, water, mixers, energy drinks, wine, beer, cider, spirits, liqueurs, alcohol-free | **Drinks** |
| Anything sold frozen (veg, meat, fish, pizza, chips, ice cream, frozen pastry, frozen desserts) — name it "Frozen …" or use a clearly frozen product | **Frozen** |
| Cleaning, laundry, paper goods, foil/film/bags, batteries, bulbs, candles, party/seasonal consumables | **Household** |
| Toiletries, haircare, oral care, shaving, feminine care, medicines, first aid, vitamins, sun care, cosmetics | **Personal Care** |
| Nappies, baby wipes/food/formula/toiletries, all pet food/litter/treats/pet care | **Baby & Pet** |

## Quality bar
* No duplicates (case-insensitive) within or across files; check against the current catalog before adding.
* Cover the long tail real shoppers type: UK supermarket own-brand-style generics ("Mature Cheddar", "Chicken Breast Fillets")
  **and** well-known brands (Heinz, Warburtons, Cadbury, Walkers, Innocent, Fairy, Persil, Dove, Pedigree…).
* Names describe a product, not a recipe step or a cooked dish quantity.

## Validate before you finish
```bash
python3 tools/catalog/validate_expansion.py tools/catalog/expansion/<your_file>.json
```
Fix every ERROR. Review every WARNING (category disagreement with the keyword classifier is often a real mistake, sometimes a justified
exception — if justified, leave it). Target counts are in your brief; more *distinct, correct* items is better than padding.
