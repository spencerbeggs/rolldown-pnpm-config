---
"rolldown-pnpm-config": patch
---

## Bug Fixes

* The `upgrade` table's warning for names the registry could not resolve now goes through the updated `Fmt.sanitize`, which also removes bidi controls and invisible characters from those names
* The `sync --check` remedy command names the config file through `CliPath`, so it always uses `/` separators, Windows included
