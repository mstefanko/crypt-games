import { STANDARD_CAMERA } from "@onepage/game-runtime-three/camera-basis";
import { Color, type Group } from "three";
import { addSnowMotes, moteProfile } from "./winter-weather";
import type { GroundLift } from "./timber-relief";

type Contact = "step" | "skid" | "landing";
interface Burst {
  x: number; y: number; tick: number; direction: number; wind: number;
}

const styles = {
  step: { limit: 24, life: 15, grains: 5, tail: 12, spread: 4.5, rise: 6.6, wake: 10 },
  skid: { limit: 16, life: 19, grains: 7, tail: 26, spread: 6.3, rise: 4.9, wake: 17 },
  landing: { limit: 8, life: 24, grains: 11, tail: 25, spread: 21, rise: 9.2, wake: 22 },
} as const;
const contacts = ["step", "skid", "landing"] as const;
const capacity = contacts.reduce((sum, kind) => sum + styles[kind].limit * (styles[kind].grains + 1), 0);
const shadow = new Color(0x63799e), ice = new Color(0x8daed9), snow = new Color(0xf4faff);

export function addBootPowder(group: Group, ground?: GroundLift) {
  const powder = addSnowMotes(group, "snowball footfall powder", capacity);
  const bursts: Record<Contact, Burst[]> = { step: [], skid: [], landing: [] };
  return {
    reset() {
      for (const kind of contacts) bursts[kind].length = 0;
      powder.finish(0);
    },
    emit(kind: Contact, burst: Burst) {
      const queue = bursts[kind];
      if (queue.length === styles[kind].limit) queue.shift();
      queue.push(burst);
    },
    draw(tick: number, basis = STANDARD_CAMERA) {
      powder.setBasis(basis);
      let index = 0;
      for (const kind of contacts) {
        const { life, grains, tail, spread, rise, wake } = styles[kind];
        const queue = bursts[kind];
        const landing = kind === "landing";
        const skid = kind === "skid";
        while (queue.length && tick - queue[0]!.tick >= life) queue.shift();
        for (const burst of queue) {
          const age = tick - burst.tick;
          const t = age / life;
          const travel = t * (2 - t);
          const alpha = (1 - t) ** (landing ? 1.25 : skid ? 1.32 : 1.65);
          const dx = Math.cos(burst.direction), dy = Math.sin(burst.direction);
          const trail = landing ? 1.2 : 2.5 + travel * tail * .34;
          // The soft blue scuff keeps the bright grains grounded on pale snow.
          const wakeX = burst.x - dx * trail, wakeY = burst.y - dy * trail;
          powder.set(index++, wakeX, wakeY, .4 + (ground?.(wakeX, wakeY) ?? 0),
            wake + travel * 4, landing ? 8.4 : skid ? 3.3 : 3.8, (landing ? Math.PI / 2 : Math.PI) - burst.direction,
            alpha * .72, shadow, landing ? moteProfile.drift : moteProfile.scuff);

          const scatter = Math.abs(Math.floor(burst.x - burst.y) + burst.tick) % 7;
          const initialSpread = landing ? .57 : .36;
          for (let i = 0; i < grains; i++) {
            const side = 2 * i / (grains - 1) - 1;
            const variation = ((i * 5 + scatter) % 7) / 6;
            const drift = side * spread * (initialSpread + travel * (1 - initialSpread));
            const back = landing
              ? (variation - .56) * tail * (.63 + travel * .37)
              : 2.8 + travel * tail * (.34 + variation * .66) + variation * 4;
            const arc = 4 * (t + .22) * (1 - t) / 1.22 ** 2;
            const lift = .6 + rise * (.37 + .63 * variation) * arc;
            // Skids lay down low, parallel streaks. Touchdowns scatter fuller
            // dabs, with the ends angled out from the contact.
            const width = (3.2 + (1 - variation) * 2.1 + travel * 1.9) * (skid ? 1.45 : 1);
            const height = (2.1 + variation * 1.55 + travel * .65) * (landing ? 1.26 : skid ? .75 : 1);
            const angle = -burst.direction + side * (landing ? 1.28 : skid ? .22 : .52);
            const x = burst.x - dx * back - dy * drift + burst.wind * age * .36;
            const y = burst.y - dy * back + dx * drift;
            powder.set(index++, x, y, lift + (ground?.(x, y) ?? 0), width, height, angle + (side < 0 || skid ? Math.PI : 0),
              alpha * (.84 + variation * .16), i % 3 === 0 ? ice : snow, skid ? moteProfile.spray : moteProfile.chip);
          }
        }
      }
      powder.finish(index);
    },
  };
}
