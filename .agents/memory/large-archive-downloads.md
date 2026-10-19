---
name: Large archive downloads
description: Replit preview behavior and the reliable browser download pattern for very large archives
---

Large `.tar.gz` files served directly by a Replit preview can be unreliable: the proxy may add `Content-Encoding: gzip`, and a single request around 1.4 GB can be dropped even when small range requests work.

**Why:** The browser can show the download as started and then report the site as unavailable when the long transfer is disconnected. An opaque transfer extension avoids the proxy treating the already-compressed archive as HTTP content, while byte ranges keep each request short.

**How to apply:** Serve the same bytes through an opaque extension with `application/octet-stream`, verify `206` and `Content-Range`, and use a service worker to stream sequential 8 MiB ranges into a normal browser download. Do not invoke `showSaveFilePicker` from a Replit preview because it is a cross-origin iframe. Keep the original `.tar.gz` name in `Content-Disposition`.