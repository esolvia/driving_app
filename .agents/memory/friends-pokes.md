---
name: Friends list + pokes
description: Enemies rebranded to Friends; poke delivery design and wire-compat rules
---
- UI says "Friends/Poke" but the wire keeps enemy naming: `/api/enemies*` routes, `rr_enemies` table, `enemyId` params. Don't rename endpoints — old installed clients depend on them. Legacy insult endpoints kept for wire-compat, stripped from UI.
- Pokes (`rr_pokes`) store only sender + optional note; the RECIPIENT's app generates the spoken line via the `friend_poke` quip event with its own characterHint — never pre-generate text at send time.
- **Delivery must be claimed atomically**: `PUT /api/pokes/:id/delivered` returns `claimed`; only the caller with `claimed:true` speaks. A local busy-ref can't prevent double delivery across two logged-in devices.
- Daily poke cap enforced in a transaction with `pg_advisory_xact_lock(sender, recipient)` — count-then-insert without it races past the cap.
- Friend notes are untrusted UGC: kid-safe companions (kid/dragon/bad_kid/catladies) never relay them (client omits from context); prompt marks notes as untrusted quoted data and forbids following instructions in them.
