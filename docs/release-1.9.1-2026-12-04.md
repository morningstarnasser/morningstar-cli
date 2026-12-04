# 1.9.1 — Complete Claude CLI model discovery

The model picker reads the installed Claude CLI control-initialization catalog,
including entries in its overflow list, instead of offering only four hardcoded
aliases. Vendor display names accompany model IDs; default and extended-context
choices retain their original routing. Each refresh replaces the old catalog.

Catalog discovery sends only an initialize control request, without a user prompt
or model inference. It uses a temporary workspace, empty native tools and MCP
configuration, bounded output and a timeout, then terminates its own subprocess.
Malformed responses and failed/empty catalogs are explicit; no static catalog is
silently substituted. Model availability and quota still require a real request.

Regression tests cover the actual catalog-to-picker path, changed/empty/failed
catalogs, overflow entries, exact IDs, split UTF-8, tool-free initialization,
process failure, timeout and cleanup. Device-specific and live-provider results
are recorded separately by the operator.

The ws dependency is updated to 8.23.1 for GHSA-37g9-w4hg-h9qr.
