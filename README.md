# Crypt Games

Browser sports arenas with solo play and authoritative online multiplayer. This standalone repository includes the current game, server, artwork sources, runtime assets, tests, game documentation, and the shared toolkit packages it uses.

## Run locally

Use Node.js 24 or newer.

```sh
npm ci
npm run dev
```

Open http://127.0.0.1:4223/games/cryptball/. The command starts both the browser game and multiplayer service. Choose **Play online → Play with friends**, enter your name and copy the lobby link. Group members can start any of six sports with two players, open another court, watch, or queue for the next match. Guardian is solo only.

```sh
npm run build
npm test
npm run typecheck
npm run test:cryptball:online-browser
```

Browser tests require `npx playwright install chromium` and free test ports. Existing generated artwork is included; optional asset regeneration requires Python/Pillow and the source paths described in the art recipes.

## Court view

The default **Auto** setting opens a 3D court on supported WebGL2 devices. Choose **Settings → Court view → Classic 2D** to keep the original view, or select **3D**. If the 3D scene fails to load, loses its graphics context or runs slowly for a sustained period, the game switches to Classic. Use **Retry 3D** to reload the scene. Your match continues and other players can use either view.

## Match controls

On a laptop, use WASD or the arrows to move and hold and release J or left-click for the primary action. Right-click passes in Cryptkick possession and tackles when defending. K still passes and Shift still defends. Each sport lists its actions under **Settings → Controls**.

On a touchscreen, drag on the left half to move. Tap, hold, or flick on the right half to act, even while standing still. Swap sides in Settings. In hockey, a quick tap passes with the puck or pokes without it. A directional flick now body-checks. In Dodge, touching down empty-handed starts a catch immediately.

**Snowball Fight** opens in Battle Royale. Find the gold **YOU** marker. Start with a quick throw, stop and press the same control to pack, then press again to throw. Two to eight friends can start a free-for-all. Online rooms default to human players, with an option to fill empty spots with bots. Choose your character before kickoff. Each contestant gets one of eight uniform colors when they take a seat. Everyone starts with one snowball and three lives. When empty, left-click, press J or E, tap the action half, or press A, RT or X on a standard controller to pack. You can press just before stopping. Once the snowball is packed, press again to throw. Moving, diving, crouching, or taking a hit interrupts packing. With a ball ready, tap left mouse, J, the action half, A or RT for a quick throw, or hold and release for a faster throw. Aim with the mouse while strafing, drag on the touch action half, or aim with the right stick. The cabin walls, tree trunks and snowman stop standing throws. Hold C, Duck or LB to shelter behind the snow ramp, wooden hurdle or climbing platform. Watch the ends of your cover for players coming around the side. The last survivor wins. At 90 seconds, surviving contestants rank by health, then hits, with kickoff order settling an exact tie.

Choose **Teams** online to play Rams versus Foxes in the same clearing. Players can cross midfield. Start a match when both sides have two or three players each and everyone is ready. A full 4v4 starts when everyone is ready. Online teams field only the humans who joined. A disconnected athlete stays on court and can still be hit. Rejoining during the reconnect window restores control of that athlete with their current lives. Solo **Teams** plays 4v4 and fills the other seats with bots and lets you choose either side. Online, auto-assignment balances newcomers across teams. You can request a side before joining or switch to an open seat in the waiting room. Your uniform follows your side. Rams line up on the left and Foxes on the right at the start of every round. Everyone starts each round with a snowball and packs another using the same controls as Battle Royale. A quick press and release of the throw control launches a quick toss. Hold and release for a faster throw. Each athlete has three lives, and the first team to win two rounds takes the match.

In both modes, a standing release as the charge meter crosses its halfway mark makes a **snap throw** with an ice-blue trail. It costs no special resource and deals the usual one life of damage. Keep holding for maximum speed and range.

In both Snowball modes, press F or Y or tap Fake with a second thumb during a standing charge. You keep the snowball and can keep moving. Lift all throw controls, then press again after the 200 ms recovery.

In either mode, hold a throw, start a move and release early, or tap to throw while moving. You can aim across your direction of travel. Watch the release marker and lead your target. A tap keeps its usual speed. Moving throws stop charging just short of the snap mark. If you miss the window, you keep the ball. Press again after recovery.

| Move | Keyboard and mouse | Gamepad | What to try |
| --- | --- | --- | --- |
| Dive | Right-click, Space, Shift, I or L | RB | Dodge sideways and send a short, low shot back. |
| Slide | R or K | LT | Slide feet first past a corner for more time to line up a low shot. |
| Jump | Q or U | B | Jump in place or on the move. Release on **APEX** to clear more low cover. |

Touch controls use the same move names. All three moves share a 1.1-second cooldown. Jump over low throws when your feet are high enough. Duck or time the middle of a dive or slide to get under a high jump throw. Watch for the ball coming down. A standing throw still hits you in the open. Run straight at the gold markings on the snow ramp or wooden hurdle and press **Dive** to vault. Line up with the middle of the platform steps and press **Dive** to climb over. You can carry a ball across and throw after recovery. Crouching behind low cover still stops a jump shot. After losing a life, you flash for two seconds and can absorb further hits during that time.

Snowbanks mark the edge of play. There’s room to flank behind the lodge. In a one-on-one finish, an edge marker points toward your opponent when they leave the screen. Incoming throw warnings take priority.

Tap or click the scoreboard to pause and reach Settings. Escape also opens the menu. Phones offer a closer landscape frame and a **Continue in portrait** option. Teams opens with the whole clearing visible. Enable portrait follow for Snowball Teams in Settings for a closer view with incoming throw warnings. Online Snowball Teams keeps your athlete on court with idle controls while you pause. In the other online modes, a computer covers your player until you return.

## Hosting

GitHub stores the complete source. GitHub Pages can host the browser game, but cannot run its Node.js multiplayer service. For online play without leaving your computer on, deploy the service to a cloud host supporting persistent WebSockets, then configure the browser build to connect to it.

See [the deployment guide](docs/HOSTING.md). No public multiplayer server has been provisioned. Offline modes work without one; online modes explain that an endpoint must be configured.

The shared libraries retain their original `@onepage` package names. This snapshot was extracted from the development workspace with its current uncommitted Crypt Games changes; [source metadata](docs/source-snapshot.json) records the source revision. Historical implementation reports describe the state at their respective dates, not necessarily the current release.

## Current validation status

See the [friends lobby implementation and verification](docs/crypt-games-friends-lobby-implementation-plan-2026-11-06.md) for the current multiplayer checks. The [packaging validation](docs/hosting-validation/README.md) records the earlier source extraction. Hosting and two-device playtesting are covered in the [deployment guide](docs/HOSTING.md).
