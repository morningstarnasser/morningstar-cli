# 1.6.0 — Browser and computer access

Morningstar now exposes a target-bound cmux browser tool and forwards validated
MCP screenshots as image attachments. Explicit browser/workspace references
select the UI workflow instead of automatic memory retrieval. Native app and
external-browser access comes from an explicitly configured computer MCP backend;
startup connections work from ordinary terminals as well as cmux.

The cmux adapter checks the requested surface and workspace, uses shell-free
arguments, translates snapshot references and bounds results. Mutations keep
normal permission gates. Missing sockets, missing targets, invalid images and
unverified actions are reported explicitly. Older tool images are omitted from
requests while the saved transcript and user uploads are preserved.

Verification on macOS included two real-model cmux form flows, two external
Safari form flows launched through Terminal.app, a local Qwen Turbo accessibility
read and a screenshot-only random-code check with a vision model. Tests also
cover target mismatch, command/URL validation, plan/deny enforcement, native and
text MCP image dispatch, image validation and bounded visual history.

The checks do not guarantee every model, app or website will work. One tested
text-only endpoint rejected images; an older vision endpoint was retired and
another model timed out. A Safari AX value write failed in an initial run; click,
type and explicit read-back completed the subsequent flows. OS computer-control
permissions and an installed backend are still required. No computer backend is
bundled or enabled automatically for public users. Windows requires its own
compatible backend; the macOS KimiCU configuration is not portable to Windows.

An additional native Calculator run hit its step limit. Another unscoped run
attempted to launch the app through a different terminal despite its prompt;
that run failed and its queued test input was removed. Prompt-only app isolation
is insufficient. App-restricted checks must use argument-scoped tool grants
and a non-bypass permission mode.
