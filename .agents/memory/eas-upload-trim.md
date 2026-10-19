---
name: EAS upload trimming
description: How the mobile EAS build archive was cut from 291 MB to ~42 MB
---
Rule: use only the mobile package's `eas:build:*` commands. They set `EAS_NO_VCS=1`, pass through a local pre-upload guard, and pair with the repo-root `.easignore`.

**Why:** By default EAS shallow-clones the repo, so the ~130 MB `.git` dir is uploaded and `.easignore` cannot exclude it. `EAS_NO_VCS=1` copies files directly, honoring `.easignore` (upload 291→42 MB, build verified green). A remote EAS hook is too late because it runs after upload. Also, when `.easignore` exists it REPLACES `.gitignore` for the archive, so it must repeat node_modules/keys/env rules.

**How to apply:** Keep root `.easignore` and `artifacts/road-rage-mobile/.easignore` identical (root copy is the effective one). Never document or run a bare EAS build; add or update a guarded package command instead. New large repo dirs (videos, assets, sibling artifacts) should be added to `.easignore`.
