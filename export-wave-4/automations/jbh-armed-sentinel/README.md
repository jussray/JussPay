# JBH armed-state drift sentinel — exported automation

Durable repo copy under EXPORT-TO-PROJECTS (Ray, 2026-10-30). The live cron
stays registered in the Muse runtime; this export is the durable copy in the
repo so the automation survives outside the runtime.

- **Script:** `witness.py` (this directory)
- **Schedule:** Daily ~09:17 ET (cron `jbh-armed-state-sentinel`)
- **Owner:** goal shopify-inventory-picture-fix
- **Delivery:** main chat (changes-only; silence when clean unless the script's contract says otherwise)
- **Mode:** READ-ONLY witness/sentinel. Never writes production state, never prints secret values (presence only).

Per-repo slice: the sentinel's core-worker checks govern the JussPay JBH live-commerce armed state. Hub copy also lands in founder-control-room (export wave 4).
Authorship: Raylene (Juss & Co). Exported 2026-12-02, export wave 4.
