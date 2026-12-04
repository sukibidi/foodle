# Review record: Foodle redesign, catalog and presentation work

Reviewed 2026-11-20 against the deliverable in this folder. There is no Kanban board on this machine (`kanban_list` returned zero tasks), so this is an ad-hoc independent review rather than a review-lane verdict. It was run with a cold-artifact lens first, then an execution lens.

## Acceptance criteria and evidence

| Criterion | Evidence | Result |
|---|---|---|
| Customer link shows ordering and tracking only | `/order#admin` in a browser with a saved Admin session: no operator nav, no identity, no login, `Table,Menu,Cart,Track order` | Pass |
| Guest requests carry no operator token | `tests/entry.test.mjs` asserts the guest branch of the auth header; API probe confirms no `Authorization` use | Pass |
| Staff and Admin sign in separately on one PC | `sessionStorage` scoped per role; browser showed Admin and Staff sessions coexisting | Pass |
| Two-column minimalist layout | `grid-template-columns` 2 columns at 1440/820 px, 1 at 390 px, asserted in browser | Pass |
| Food photos, not generated | 5 Wikimedia Commons photographs served locally with a credits page; all decoded (`naturalWidth > 0`) | Pass |
| Category filters | `Beverages`, `Roti Canai`, `Kitchen`, `Desserts & Kuih`, each holding items | Pass |
| Staff and Admin CRUD | Staff created an item in the UI; Admin edited then archived it; guest menu dropped it; restore re-enabled ordering | Pass |
| Backend connected end to end | 43/43 HTTP checks on a fresh database, including isolation and money rules | Pass |
| Design documented | `DESIGN.md` records the palette, shell and reference limits | Pass |

## Defects found and fixed during review

1. **Duplicate empty categories.** The first catalog migration inserted `Beverages` and `Desserts & Kuih` without renaming the legacy `Coffee`, `Tea and Local` and `Dessert` rows that still held the products, so four of seven categories were empty. Fixed by reusing the legacy category row when a renamed target does not exist, deleting only now-empty legacy categories, and bumping the migration marker.
2. **Incomplete migration on an already-seeded database.** The one-shot marker meant the fixed logic would not re-run on existing demo data. Resolved by the new `illustrated-catalog-v2` marker and re-verification on the live demo database.

## Remaining limits (not blocking)

- Photos cover 5 of 19 items; the rest show text-only cards by design.
- The photo library is a fixed list; there is no image upload or storage pipeline.
- Restocking still uses the separate stock-movement route; the menu editor changes price, category, photo, availability and archival only.
- Not deployed. LAN presentation on physical iPad and phone is designed and gated but has not been rehearsed on those devices.
- Reports intentionally show no profit; no expense model is agreed (decision D09).

## Verification commands

```bash
node --test tests/entry.test.mjs tests/presentation.test.mjs tests/redesign.test.mjs \
  tests/workspace.test.mjs tests/guided.test.mjs tests/landing.test.mjs   # 14 checks
python tests/check-local.py         # 43 HTTP checks + catalog CRUD + adversarial probes
```

`tests/e2e.test.mjs` runs through `check-local.py` against a live server; running it directly with `node --test` fails because it needs a running instance.

## Verdict

Approved for the local coursework demo. The two defects above were found by this review and corrected, then re-verified with real execution.
