# Offline synthetic iPhone workbook handoff

This is a **local prototype**, not a live workbook, migration, integration, verified opportunity, purchase approval, or source of real evidence. No actual Google Sheets document has been read or changed. `fixture.json` is a synthetic header-and-row matrix; the `synthetic:` values are placeholders, not evidence. `offline-handoff.js` validates and maps the matrix into the existing iPhone calculator; `handoff.test.js` also invokes the repository's real analysis and verdict builder using in-memory sheet stubs. There are no live providers, triggers, or network calls. Run from the repository root:

```sh
node tests/workbook/handoff.test.js
node tests/iphone-costs.test.js
git diff --check
```

This does **not** exercise `TM_syncImportSheets` or a real Sheets API. The local adapter models a proposed handoff: actual `TM_normalizeImportRow`, `TM_createMasterRow`, `TM_HEADERS_MASTER`, and `TM_HEADERS_VERDICT` do not carry these new fields. The existing verdict row has no independent downside ceiling or these five classifications. The local result and legacy verdict can differ: in the sample the local classification is conditional, while the existing analyzer says candidate for review because its downside only needs to be positive. Do not rebuild or deploy a live workbook as a result of this prototype.

## Column contract and crosswalk

Status is relative to repository constants and functions at starting commit `aae8d5430912e61caea4e6d6741d39fc9d518e01`, **not** actual Sheets. `Existing` means named in `TM_config.gs`; `Changed` means an existing column/output would require a new meaning, mapping, validation, or propagation; `New` means absent from the named repo header arrays. All changes described below are proposals, not migrations.

| Local column(s) | Repo status and proposed handoff |
|---|---|
| `Platform`, `Listing URL`, `Device Type`, `Model`, `Storage`, `Condition (Raw)`, `Asking Price` | Existing import and master headers. Changed validation: require explicit values; actual ask must be positive and source-linked. Normalization can currently guess device/condition and parse absent price as zero; neither is evidence. |
| `ID`, `Variant` | Existing master headers; `ID` is generated and variant guessed by current sync, not imported from matching headers. Proposed adapter requires explicit exact variant as well as model/storage. |
| `Asking Price Source` | New. Explicit provenance for actual ask; `Listing URL` alone is not sufficient confirmation of price or timing. |
| `SKU Verified`, `Condition Verified`, `Ownership Verified`, `Financing Verified`, `Activation Lock Verified`, `Blacklist Verified`; corresponding `<name> Evidence Source` | New. Human-reviewed booleans plus explicit sources, each required. Financing, lock and blacklist `Verified: true` specifically means checked and clear, not merely checked; contrary or uncertain evidence must remain false. Existing calculator aliases last three to `Financing Clear`, `Activation Lock Clear`, `Blacklist Clear`. `Final Grade`, `Device Flags`, and listing text do not prove any of these. |
| `Comparable Sales Verified`, `Comparable Sales Count`, `Comparable Sales Evidence Source` | New. Require true, integer count >= 3, and source; assertion and provenance are not independent validation of comparability or completed sales. |
| `Expected Sale Proceeds`, `Downside Sale Proceeds`, both `... Source` | New. Scenario proceeds retained by seller before separately listed costs; exclude buyer tax remitted by a platform. Require positive values, downside no greater than expected. Existing `Estimated Resale Value` and `Matched Buyback Value` are not interchangeable evidence or scenario inputs. |
| `Purchase Tax Rate`, `Downside Purchase Tax Rate`, both `... Source` | New. Decimal rate on acquisition price; rates and assumptions explicitly supplied. Current legacy `Seller Taxes` is a separate nonrecoverable seller transaction tax amount, not purchase tax. |
| `Inbound Freight`, `Outbound Freight`, `Repair`, `Parts`, `Accessories`, `Marketplace Fees`, `Payment Fees`, `Packaging`, `Transport`, `Seller Taxes`, `Labor`, `Return Reserve`, `Warranty Reserve` | New workbook columns, with a `Downside ` counterpart and a `<column> Source` for every scenario amount. Include justified zero explicitly. Fees are precomputed at the scenario's correct fee base, not calculated by the prototype. The adapter maps freight to `Inbound Shipping`/`Outbound Shipping`; fees to `Selling Fees`; repair/parts/accessories to `Inspection and Repair`; labor/packaging/transport to `Labor`; return/warranty reserves to `Return Reserve`; seller taxes stay `Seller Taxes`. These aggregate names exist as object inputs to `TM_analyzeIphoneCosts` since aae8d54 but not as import/master headers. Do not double-count refunds, fees, shipping or repairs in reserves. |
| `Expected Profit`, `Profit Margin %`, `MAO`, `Offer Target`, `Deal Class`, `Deal Score`, `Action` | Existing master/verdict headers (not all are in both). Changed semantics or use: expected profit is net after listed costs, margin is net / retained proceeds, and legacy MAO is **expected** $100 ceiling only. The local classification is not the legacy deal class/action and is not written into any repository sheet. Legacy heuristic score ranks separately and never overrides evidence or either financial ceiling. |
| `expectedNet`, `downsideNet`, `expectedCeiling`, `downsideCeiling`, `breakEvenBuyPrice`, `roi`, `margin`, `classification`, `missing` | New proposed local output names, not sheet columns. `expectedNet`/`margin` correspond conceptually to changed legacy fields above; the two independent ceilings and five-state classification are not persisted by current verdict code. |

The format deliberately requires monetary amounts as nonnegative USD strings with exactly two decimal places, and tax rates as decimal strings with at most four decimal places, between 0 and 1. Every cost, including zero, requires a source. This permits exact cent comparisons rather than treating blank as zero. The arithmetic uses exact integer sub-cent tax until reporting, and floors each buy ceiling to cents, including negative ceilings. Limits and formats are fixture choices, not claims about any Sheets locale or currency settings.

## Calculation and decisions

For each scenario, net = retained proceeds − actual ask × (1 + scenario purchase tax rate) − sum of that scenario's other costs. ROI is expected net / **all expected acquisition and disposition costs**; margin is expected net / expected retained proceeds. Expected break-even buy price = floor-to-cent `(expected proceeds − expected other costs) / (1 + expected tax rate)`. Each independent $100 ceiling is floor-to-cent `(scenario proceeds − scenario other costs − 100) / (1 + scenario tax rate)`. A negative ceiling means no nonnegative ask meets that scenario's $100 target. Nonrecoverable taxes, all costs and reserves must cover the chosen scenario; this is before income taxes. Additional purchase-price-dependent costs beyond the tax rate are not modeled, so the calculation is unsuitable if those costs are material.

All classifications are **internal review labels**, not permission to buy or contact a seller:

- `insufficient`: missing/invalid amount, rate, required source, identifier, comparable assertion/count, or required clear evidence; no numbers or qualified purchase returned.
- `reject`: expected net is negative at the ask or no nonnegative ask meets the expected $100 target.
- `renegotiate`: expected net is nonnegative but below $100, or downside is negative, provided the reject rule did not apply.
- `conditional`: expected net is at least $100 and downside net is nonnegative but below $100.
- `conservative`: both expected and downside net are at least $100.

The score is calculated separately by the legacy analyzer and never changes these labels. No label establishes that a device is safe or a deal is profitable in reality. Source strings and booleans are asserted, not authenticated; evidence quality and adverse facts need human review.

## Fixture result and remaining live gaps

For the synthetic row: ask $300; expected proceeds $600, $30 purchase tax and $150 other costs produce **$120 expected net**; downside proceeds $550, $36 purchase tax and $180 other costs produce **$34 downside net**. Expected ceiling $318.18; downside ceiling $241.07; break-even $409.09; ROI 25% of total expected costs, margin 20% of proceeds. These are estimates on invented values, not transactions. The exact tax arithmetic and a one-cent-above test prove both ceilings, including cases exactly equal to $100.

Before any live integration, authorized inspection must establish actual sheet names, headers, locale/types, formulas, existing data, permissions, trigger behavior and deployment version. Design approved field storage, provenance and reviewer workflow, scenario costs and fee-base rules, locks/ownership verification, output columns, UI and any migration; test in a separately authorized isolated workbook with providers and triggers disabled. In particular, current import normalization drops the proposed data and existing verdict rebuild persists neither downside net/ceiling nor these classifications. None of that live compatibility was tested here.
