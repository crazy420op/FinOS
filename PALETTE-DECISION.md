# Yellow-free palette — 11 November 2026

User request: improve graph colors, remove all yellow from the website, use JEV and non-Codex agents.

Called evaluate() from C:/Users/harsh/.claude/skills/jev-decision-skill/jev-engine.js with BrandFit 0.30, SeriesSeparation 0.30, LightDarkReadability 0.25, NoYellow 0.15 (all maximized). Result order:

1. Emerald / sapphire / violet / slate / rose: 1.107
2. Emerald / teal / indigo / lavender / slate: 1.099
3. Emerald / blue / cyan / purple / rose: 1.045

The supplied engine is explicitly a mock using string hashes; scores are not perceptual quality or confidence measurements. Its summary average is invalid, so it is not reported. No claim that this is an intelligent visual evaluation. An independent Antigravity design agent inspected source and recommended the first palette for category separation and brand fit. Its characterization of the mock as accounting logic was inaccurate; it is a generic name-hash simulator.

## Implementation

Shared chart tokens now use emerald, sapphire, violet, slate and rose in light and dark themes. These update Dashboard, Reports and PartnerPortal charts wherever those surfaces use the shared tokens. Sales/collections keep emerald/sapphire with restrained 20%-to-2% area fills. Dashboard aging maps Current to emerald, 1–30 sapphire, 31–60 slate, 61–90 violet attention, 90+ destructive red.

The warning token is violet globally: pending/partial badges, stock alerts, unmatched bank rows, receivables, GST preparation and other attention controls inherit the replacement without changing status semantics. Print accents and neutral surfaces no longer use warm yellow hues. PartnerPortal's internal `amber` enum is preserved as a data identifier; it renders through the violet warning token and is never shown as an amber color.

## Verification

The new real-browser test failed on the original light warning hue, then passed after the palette change. All five Edge tests pass. The color test renders CSS tokens through the browser's canvas color conversion and checks warning text contrast >=4.5:1, solid chart contrast >=3:1 against the page background, and no yellow/amber hue (30–80 degrees HSL) in either theme. This is not a full color-vision or accessibility audit. Source search found no yellow CSS utilities or warm-yellow OKLCH tokens remaining in src/public.

No financial behavior, API contracts or layouts changed in this palette slice. No commit created.

## Independent implementation review

OpenCode's initial review scored 8/10 and identified small legend text inheriting category colors as a required accessibility fix. Legend labels now use neutral muted-foreground while their swatches retain category colors. The browser test checks actual rendered legend labels at >=4.5:1 on card surfaces and checks all palette tokens against both page and card backgrounds. The seeded view's existing legends passed before this override (they use the first three series); the override also protects charts using the fourth/fifth colors rather than claiming that the seeded test reproduced those unused categories.

Final independent OpenCode recheck: approved at 9.5/10, no blockers. Reviewer reran all five Edge tests successfully (8.7 seconds), verified the actual CSS override and real rendered legend assertions, and independently computed legend/card contrast at 5.99:1 light and 6.53:1 dark. Reports legend is protected by the same global rule but is not directly exercised by the home-page color test. Changes remain uncommitted.
