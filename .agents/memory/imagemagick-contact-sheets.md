---
name: ImageMagick contact sheets
description: Font-free contact sheets in this environment
---

Use `+append` for each image row and `-append` for the rows when creating a contact sheet with ImageMagick here; do not rely on `montage`.

**Why:** The environment has no usable default ImageMagick font, and `montage` attempts to load one even for an unlabeled grid.

**How to apply:** For visual reviews of generated or optimized image libraries, resize and extent images in groups, append each group horizontally, then append those generated rows vertically.