---
name: RevenueCat package selection
description: External catalog constraint for choosing the intended monthly package when a legacy annual package also exists.
---

The RevenueCat default offering contains both a legacy annual package and the active monthly package. Client paywalls must select `$rc_monthly` by identifier rather than using the first available package. Do not delete or detach the legacy annual package without first confirming it has no existing subscribers.

**Why:** RevenueCat returned the annual package first even though the intended live plan is monthly, so order-based selection would sell the wrong plan. The legacy package is external billing state and could have subscriber history.

**How to apply:** Any new purchase surface should find `$rc_monthly` explicitly, derive its display price from that package, and treat a missing monthly package as unavailable instead of falling back to another package.