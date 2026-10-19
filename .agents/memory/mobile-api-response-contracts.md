---
name: Mobile API response contracts
description: Runtime-validation and failure-feedback rule for successful mobile API responses.
---

Treat a 2xx JSON response as successful only after validating the complete wire contract, including allowed enum values, finite numbers, required strings, and optional-field types. Checking only that a nested object exists is not sufficient.

**Why:** A syntactically valid but schema-drifted mutation response can otherwise be treated as success or collapse into a silent null, leaving the driver unsure whether the action was saved.

**How to apply:** For mobile API mutation helpers, parse into `unknown`, validate the full result, log malformed successful responses, return the existing safe fallback, and ensure the caller surfaces that fallback to the user.