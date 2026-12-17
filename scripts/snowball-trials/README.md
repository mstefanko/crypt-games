# Yard Trial A

Run from the repository root with Node 24 and installed workspace dependencies. The harness uses the checkout's production simulation, protocol validator, in-memory authority and snapshot codec. Discrete steps use the production 60 Hz rules. Timings measure elapsed wall-clock time.

## Verified methodology v3

Use a Git-free copy of the frozen Yard checkout with the final harness applied. Point `E` at a fresh directory. Both capture manifests record the frozen revision, sprint patch hash, and file hashes covering the harness, parity scripts, trial tests, fixtures and configuration. Both commands use the sprint sources already present in the copy.

```sh
export TMPDIR="$HOME/Developer/scratch"
P="$HOME/Developer/artifacts/crypt-games/plans/snowball-village-2026-12-17"
E="$P/evidence/MST-201/verified-rerun"
export YARD_FROZEN_INTEGRATION="$P/evidence/integration"
mkdir -p "$E"
node "$P/evidence/verify-layouts.mjs" > "$E/sightlines.log"
node --experimental-transform-types --import ./scripts/snowball-trials/register.mjs scripts/snowball-trials/run.ts baseline "$E/baseline" > "$E/baseline.log" 2>&1
node --experimental-transform-types --import ./scripts/snowball-trials/register.mjs scripts/snowball-trials/run.ts packets "$E/packets" > "$E/packets.log" 2>&1
node --experimental-transform-types --import ./scripts/snowball-trials/register.mjs scripts/snowball-trials/verify.ts "$E/baseline" "$E/verified.json" "$E/verified-shots.json" > "$E/verify.log" 2>&1
node --experimental-transform-types --import ./scripts/snowball-trials/register.mjs scripts/snowball-trials/summarize.ts "$E" "$E/summary.json"
npm run test:cryptball -- apps/cryptball/tests/snowball-trial-replay.test.ts apps/cryptball/tests/snowball-trial-metrics.test.ts
```

The baseline contains 30 mixed eight-seat runs per mode, one stock control per mode, sparse Royale 2/4/6, four sparse Teams 2v2 and four 3v3, and two fixed-start input-seed runs per mode. Royale rotates the scripted seat by physical spawn order. Full-roster Teams uses its fixed mirrored formation and stock AI for the six unowned seats. Rotation moves the scripted role among physical slots on each side. Swapping exchanges the two policy role IDs across sides. Three Teams seeds cross two rotations and both swaps, and 18 additional seeds supply nine runs per swap. Sparse Teams passes explicit sparse rosters to the sim, which enables `humanOnly`. The harness scripts every seat in those matches. Teams evidence covers the first round.

The v2 script keeps the charge length and target ID from the accepted charging sequence. In-band selection uses a distance strictly between 225 and 465 units. If that search fails, the policy still requests full charge at its nearest fallback. The measurement records both selections separately. Each launch records its actor and controller. A known script target has a selection distance and, if still alive at aim commit, a release distance. Teams records positions before release input and Royale after movement in the release tick. The nearest-hostile launch distance remains available for comparison with older evidence. Bot targets are unknown. It tracks the same target position until release and retains its last heading if that target is eliminated. Dedicated full-charge shots use a staged, validated checkpoint on a clear Yard lane at 225, 285, 345, 405, and 465 units. Each mode tests stationary, strafing, and stationary ducking targets. The shooter remains stationary and commits aim on release. Exact staged checkpoints, validated commands, release and launch ticks, terminal contacts, and target damage are saved. Teams joins by ball ID and throw ID. Royale joins the sole launch to the splat by owner and sequence and to damage by owner and terminal tick. Separate combined press/release trials verify charge zero at both release heights in both modes.

The replay verifier feeds the tapes to the session and recomputes threat rows, exposure, pack outcomes, escape episodes, and launch metrics. It checks input, event and checkpoint hashes and verifies staged shot metrics and replay from their saved checkpoints. Reviewed v2 evidence uses its original escape eligibility and charge schema. Original v1 evidence retains its historical threat coverage check. It verifies that each fixed-start input-seed pair has matching starts and different position/velocity traces. Stock AI commands regenerate from checkpointed sim state and seed.

Sight counts center-to-center segments against tall Yard colliders with zero or three units of square padding. The threat pass uses six-tick samples, fixed Yard geometry, and frozen actor positions. It checks center aim, legal integer charge including zero, the current or hypothetical release tell and height, move-specific recovery, fixed-point flight, and Teams ally interception. The earliest arc includes readiness and flight delay. It estimates opportunities under the sampled state and current posture. The exposure denominator counts every live, vulnerable player-tick and carries each geometry sample over its six-tick bucket.

Pack attempts come from accepted gathers. Classify completion, interruption, and end-of-observation censoring separately. Interrupted packs include the observed cause when the session exposes it through events, command input or player state. Round and regulation transitions and the harness tick limit have separate censoring causes. An elimination on the final tick interrupts an open pack before remaining packs are censored. Simulation tick-limit truncation and regulation clock expiry have separate flags. Escape episodes start on a vulnerable sample that transitions to two or more loaded threats. Follow-up renewal uses the same vulnerability rule. Success needs 30 consecutive ticks out of all hostile tall-cover sight within two seconds. Follow-up tracks pack and renewed threat for five seconds, with early elimination and observation end censoring the remainder. The report gives explicit numerators, resolved and complete-follow-up denominators, and nominal Wilson intervals. Episodes share seats, rounds and crossed seeds, so those intervals are descriptive.

Packet evidence profiles five session/input seed pairs per mode in eight-player/eight-observer authority rooms. It measures actual snapshot construction, encoding, and decoding at 20 Hz plus phase transitions. Each observer snapshot is encoded once and shared by all eight watchers. Input times cover protocol object validation plus authority admission. The max-rate case uses aim-only objects and measures eight peers filling 24 future slots on the first eligible tick, adding one slot per peer per tick for the rest of the 60-tick guard window and then draining. That admits and executes 83 legal input objects per peer in one window. The authority's 90-object receive guard is a separate ceiling. A sustained stream executes one command per peer per tick. The round-trip check compares the complete envelope, events and checkpoint, allowing the codec's signed-zero normalization. The profile excludes transport and maximum concurrent projectile saturation. Timing is from the shared host.

## Original v1 goldens

The six existing fixture archives preserve four combat replays and two mound crossings. Their generation explicitly calls the original stateless policy, historically labeled `yard-command-v2`, independently of the reviewed measurement policy. Existing command tapes replay directly through the same session and restore APIs.

```sh
export TMPDIR="$HOME/Developer/scratch"
G="$(mktemp -d "$TMPDIR/snowball-trial-goldens.XXXXXX")"
node --experimental-transform-types --import ./scripts/snowball-trials/register.mjs scripts/snowball-trials/run.ts goldens "$G"
for golden in "$G"/*.json.gz; do cmp "$golden" "apps/cryptball/tests/fixtures/${golden##*/}"; done
```

Use the integrated sprint checkout for exact golden regeneration. Keep original tapes pinned when introducing per-session Yard maps. M0 evidence covers automated Yard play. Human playtests, alternative maps, the larger Teams balance gate, browser rendering and transport performance have separate evidence requirements.
