# 1.9.0 — CLI provider discovery

The terminal model picker now discovers installed CLI providers instead of
always advertising fixed Claude/Codex rows. It refreshes on open, every 30
seconds while open, and on Ctrl+R. Uninstalled CLIs and removed catalog models
are removed from the selection; refresh preserves the active model.

AGY, Kimi Code, Qwen Code and Gemini CLI have text bridges alongside the existing
Claude, Codex and OpenCode integrations. Native tools stay disabled or denied;
Morningstar executes its own tool protocol through its normal permission layer.
Login checks and installed-but-unverified states are distinct. CLI defaults,
AGY's live account catalog, Codex's vendor-maintained local cache, and Kimi/Qwen
configuration aliases are labelled according to their actual source.

Additional known CLIs are discovered with an explicit missing-adapter state,
without fake model choices. The resolver supports common per-user paths and
Windows npm JavaScript entry points without a command shell. Requests have
bounded output, cancellation and cleanup; invalid JSON, unexpected native tools
and vendor failures are not accepted as successful responses.

Validation covers install/uninstall/reinstall, login/logout, changing/empty/failed
catalogs, concurrent refresh, model routing, Windows resolution, parser failures,
credential redaction and real subprocess cancellation. Real-provider and device
results are recorded separately in the operator's private release evidence.
The standalone Telegram gateway's separate model menu is unchanged.
