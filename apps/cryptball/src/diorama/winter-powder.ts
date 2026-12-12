import { Color, type Group } from "three";
import { addSnowMotes } from "./winter-weather";

type Contact = "step" | "skid" | "landing";
interface Burst {
  x: number; y: number; tick: number; direction: number; wind: number;
}

const styles = {
  step: { limit: 24, life: 15, grains: 5, tail: 12, spread: 4.5, rise: 6.6, wake: 10 },
  skid: { limit: 16, life: 19, grains: 7, tail: 23, spread: 4.7, rise: 4.4, wake: 17 },
  landing: { limit: 8, life: 24, grains: 11, tail: 25, spread: 21, rise: 9.2, wake: 22 },
} as const;
const contacts = ["step", "skid", "landing"] as const;
const capacity = contacts.reduce((sum, kind) => sum + styles[kind].limit * (styles[kind].grains + 1), 0);
const shadow = new Color(0x596a9e), ice = new Color(0xb7cae8), snow = new Color(0xf5faff);

export function addBootPowder(group: Group) {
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
    draw(tick: number) {
      let index = 0;
      for (const kind of contacts) {
        const { life, grains, tail, spread, rise, wake } = styles[kind];
        const queue = bursts[kind];
        const landing = kind === "landing";
        while (queue.length && tick - queue[0]!.tick >= life) queue.shift();
        for (const burst of queue) {
          const age = tick - burst.tick;
          const t = age / life;
          const travel = t * (2 - t);
          const alpha = (1 - t) ** (landing ? 1.25 : 1.65);
          const dx = Math.cos(burst.direction), dy = Math.sin(burst.direction);
          const trail = landing ? 1.2 : 2.5 + travel * tail * .34;
          // The soft blue scuff keeps the bright grains grounded on pale snow.
          powder.set(index++, burst.x - dx * trail, burst.y - dy * trail, .4,
            wake + travel * 4, landing ? 7 : 3.8, (landing ? Math.PI / 2 : 0) - burst.direction,
            alpha * .78, shadow, 0);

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
            // A compact fan of uneven slivers reads as powder even at the far end
            // of the court. The heavier flecks stay close to the scuff.
            const width = (3 + (1 - variation) * 2 + travel * 1.9) * (kind === "skid" ? 1.27 : 1);
            const height = 1.75 + variation * 1.55 + travel * .65;
            powder.set(index++, burst.x - dx * back - dy * drift + burst.wind * age * .36,
              burst.y - dy * back + dx * drift, lift, width, height,
              -burst.direction + side * (landing ? 1.15 : .52), alpha * (.84 + variation * .16),
              i % 3 === 0 ? ice : snow, 0);
          }
        }
      }
      powder.finish(index);
    },
  };
}
