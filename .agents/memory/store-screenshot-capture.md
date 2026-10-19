---
name: Store screenshot capture timing
description: Reliable capture guidance for store screenshots rendered through the Expo web preview.
---

Expo web screenshot requests can complete before a newly restarted Metro bundle, custom fonts, modal content, or local images finish their first render. A blank or partially styled first capture does not prove the route is broken.

**Why:** Store screenshots repeatedly froze entrance animations or captured layout before text and images appeared, even though subsequent captures rendered correctly.

**How to apply:** Use deterministic development-only screen states, disable entrance animations for capture, warm each route after Metro restarts, and visually inspect the final exported files rather than trusting the first screenshot request.