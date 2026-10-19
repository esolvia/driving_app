---
name: Navigator-grade basemap
description: Map uses a light-blue daytime style while preserving Google-like detail; dark styling was explicitly rejected
---

The map should stay light and Google-like at street level, with POI icons, business names, transit stations, and building footprints. A newer light-blue daytime tint supersedes the earlier stock-light decision; do not treat the old dark-style guard as authoritative.

**Why:** The user rejected both decluttered and dark styling, then requested a light-blue visual identity without sacrificing daytime readability or map detail.

**How to apply:** preserve a light daytime palette and do not re-add dark styling or hide POI icons/businesses without asking. Tapping a POI routes to it; async POI route writes must re-check destination, drive mode, and travel mode before committing.
