import type { Matrix4 } from "three";
import type { SnowballSkin } from "../../protocol";
import type { SportId } from "../contract";
import type { AthleteBatch } from "./athlete-batch";
import type { AthleteMotion } from "./athlete-motion";

export const ink = 0x19162c;
export const brass = 0xffba48;
export const snow = 0xffe7bd;
const sides = [-1, 1] as const;

export interface Costume {
  shoulders: number;
  coat: number;
  edge: number;
  leather: number;
  skin: number;
  hair: number;
}
export const costumes: Record<SnowballSkin, Costume> = {
  knight:        { shoulders: 21, coat: 0x36416a, edge: 0xc8d9ff, leather: 0x303056, skin: 0xe79a66, hair: 0x361e38 },
  keeper:        { shoulders: 17, coat: 0x144341, edge: 0x4e907c, leather: 0x2c263b, skin: 0x331f36, hair: 0x171426 },
  groundskeeper: { shoulders: 22, coat: 0x553335, edge: 0xea9032, leather: 0x462439, skin: 0xcf7951, hair: 0xffe2bd },
  cowboy:        { shoulders: 18, coat: 0x782039, edge: 0xff9852, leather: 0x502739, skin: 0xdd8852, hair: 0x301a32 },
  pilot:         { shoulders: 16, coat: 0x713039, edge: 0xffdb9c, leather: 0x472339, skin: 0xef9a5e, hair: 0xff4919 },
  gentleman:     { shoulders: 17, coat: 0x282038, edge: 0xffcd69, leather: 0x3c2745, skin: 0xffc99a, hair: 0xffe6c4 },
  witch:         { shoulders: 15, coat: 0x4d2064, edge: 0xb457cc, leather: 0x311938, skin: 0xffab83, hair: 0xe32d22 },
  captain:       { shoulders: 20, coat: 0x252560, edge: 0xffbd4b, leather: 0x3c233c, skin: 0xc97545, hair: 0x24152e },
};

// Keep the team sash visible between the upper silhouette and the coat tails.
export function drawMantle(b: AthleteBatch, h: Matrix4, skin: SnowballSkin, c: Costume, motion: AthleteMotion) {
  const wave = motion.scarf;
  const split = skin === "gentleman" || skin === "captain";
  const fitted = skin === "witch" || skin === "pilot";
  // Gather the coat beneath the belt as the hips drop in a crouch or slide.
  const length = Math.min(motion.hip + 1, split ? 14 : 13);
  for (const s of sides) {
    const point = skin === "witch" ? length - (s > 0 ? 1.5 : 0) : length;
    const roll = Math.PI + s * (split ? .30 : fitted ? .24 : .45);
    const flare = .25 + wave * .48;
    if (skin !== "keeper") {
      b.part(h, "point", c.coat, s * 6.1, 3 - point * .35, -3, split ? 9.4 : fitted ? 8.5 : 10, point, 8, flare, s * .2, roll);
    }
    if (split || skin === "witch") {
      b.part(h, "point", c.edge, s * 8.3, 3 - point * .31, -2, 2.35, point * .69, 2, flare, s * .38, roll);
    }
  }
  switch (skin) {
    case "knight":
      b.part(h, "point", c.edge, 0, 12.2, 4.6, 18.5, 15, 5.5, -.06, 0, Math.PI);
      for (const s of sides) {
        b.part(h, "point", snow, s * 3.8, 14, 6.6, 4.2, 11, 2.5, 0, s * .19, Math.PI - s * .97);
        b.part(h, "point", c.edge, s * 5.3, .3, .15, 7.5, 10.5, 10, .19, 0, Math.PI + s * .43);
      }
      b.part(h, "box", brass, 0, 12.6, 7.42, 3.5, 3.5, 1, 0, 0, .78);
      b.part(h, "bevel", ink, -9.4, 16.6, 0, 11.3, 11.4, 11.9, 0, 0, .38);
      b.part(h, "bevel", c.edge, -9.4, 17.8, 0, 10.9, 10.4, 11.4, 0, 0, .38);
      b.part(h, "bevel", brass, -9.8, 15.5, 0, 11.5, 2, 11.9, 0, 0, .38);
      b.part(h, "point", brass, -9.9, 18.2, 4.95, 4, 5.7, 1.5, -.3, -.2, .56);
      break;
    case "keeper":
      for (const s of sides) {
        b.part(h, "point", c.edge, s * 6.35, 18.05, .3, 6.8, 9.1, 7.7, -.28, 0, s * 2.12);
        b.part(h, "point", c.coat, s * 4.8, .25 - length * .26, -5.1, 7.7, length, 4.6, .38 + wave * .2, 0, s * 2.88);
        b.part(h, "point", c.edge, s * 4.6, 16, 3.9, 3.6, 7.1, 2.6, 0, 0, -s * 2.45);
      }
      b.part(h, "bevel", brass, -3.9, 15.4, 5.75, 2.2, 3.2, 1.6);
      break;
    case "groundskeeper":
      for (const s of sides) {
        b.part(h, "bevel", c.edge, s * 6.8, 18.65, 0, 11.25, 7.5, 11.8, 0, 0, -s * .42);
        for (let j = 0; j < 3; j++) {
          b.part(h, "point", j === 1 ? 0xffba51 : c.edge, s * (6.5 + j), 18.7 - j * .45, j * 3.7 - 3,
            5.8, 7.6, 6.1, 0, 0, s * (1.6 + j * .35));
        }
      }
      for (const s of sides) b.part(h, "box", brass, s * 5.8, 11, 6, 2, 2.3, 1.1, 0, 0, s * .24);
      break;
    case "cowboy":
      b.part(h, "bevel", c.leather, 0, 9.1, .1, 16, 16.8, 12);
      b.part(h, "point", c.edge, 7.7, 16.25, 4.2, 12.7, 8.5, 6.7, 0, 0, -2.34);
      b.part(h, "point", 0xac2439, 7.5, 17.25, 4.5, 12.2, 8.6, 6.8, 0, 0, -2.34);
      b.part(h, "point", c.coat, 8.5, 16.9, -4.35, 9.2, 7.2, 4.6, .28, 0, -2.57);
      break;
    case "pilot":
      for (const s of sides) {
        b.part(h, "bevel", c.edge, s * 4.7, 18.5, .95, 6, 5.2, 9.6, 0, 0, -s * .45);
      }
      break;
    case "witch":
      for (const s of sides) {
        b.part(h, "point", c.edge, s * 4.55, 17, 3.9, 2.7, 8.9, 2.65, 0, s * .22, Math.PI - s * .46);
      }
      break;
    case "gentleman":
    case "captain":
      for (const s of sides) {
        b.part(h, "point", c.coat, s * 7.6, 18, -1, 8.7, 12, 9.5, -.1, 0, -s * .68);
        b.part(h, "point", c.edge, s * 3.5, 12.3, 5.7, 3.25, 15, 2.8, 0, s * .22, Math.PI - s * .46);
        if (skin === "captain") {
          b.part(h, "bevel", brass, s * 9.6, 17.9, .6, 7.5, 4, 9.8, 0, 0, -s * .32);
          b.part(h, "bevel", snow, s * 9.45, 19, .6, 6.5, 2.4, 8.5, 0, 0, -s * .32);
        }
      }
      b.part(h, "point", snow, 0, 14, 5.9, 7, 10, 4, 0, 0, Math.PI);
      break;
  }
}

// The eyes sit in a single dark, angled brow plane. A narrow light wedge
// stays readable when the entire face is only a few pixels across.
function face(b: AthleteBatch, h: Matrix4, m: AthleteMotion, c: Costume, patch: boolean) {
  const fine = c === costumes.pilot || c === costumes.witch || c === costumes.gentleman;
  b.part(h, "tailored", c.skin, 0, 3.6, .48, fine ? 9.45 : 10.5, 11.8, 10.4);
  b.part(h, "bevel", c.skin, 0, 1.43, 2.99, fine ? 6.1 : 7.4, 5.35, 4.6, -.16);
  b.part(h, "bevel", c.hair, 0, 5.25, -1.7, 11.3, 10.9, 9.8);
  for (const s of sides) {
    b.part(h, "point", c.hair, s * 4.25, 3.3, .76, 3.5, 9.7, 6.7, .07, 0, Math.PI - s * .14);
    b.part(h, "bevel", ink, s * 2.1, 4.65, 5, 4.45, 1.5, 1.35, .07, s * .3, s * (m.exert ? .42 : .24));
    if (patch && s === -1) {
      b.part(h, "bevel", ink, -2.2, 3.9, 5.35, 4.4, 4, 1.2, 0, -.3, .15);
    } else if (!m.blink) {
      b.part(h, "bevel", 0xfff2bf, s * 2.04, 4.1, 5.54, 2.85, 1.2, .68, 0, s * .35, s * .23);
    }
  }
  b.part(h, "point", c.skin, 0, 3.39, 5, fine ? 1.32 : 1.75, 3.1, 2.2, -.28);
  b.part(h, "box", fine ? 0x9e3042 : 0x5e2337, .12, 1.48, 5.17, 2.7, m.exert ? 1.1 : .37, .4, 0, 0, .08);
}

export function drawHead(b: AthleteBatch, h: Matrix4, m: AthleteMotion, skin: SnowballSkin, c: Costume,
  team: number, winter: boolean, sport: SportId, keeper: boolean,
) {
  if (skin !== "keeper") face(b, h, m, c, skin === "captain");
  if (!winter && sport !== "cryptball" && sport !== "crypt-guardian") {
    if (sport === "cryptcheck") {
      b.part(h, "bevel", ink, 0, 6.5, -.1, 12.5, 9, 12.6);
      b.part(h, "bevel", team, 0, 7.65, -.1, 13, 8, 13);
      b.part(h, "bevel", snow, 0, 9.7, 0, 2.2, 4, 12.5);
      for (const s of sides) b.part(h, "bevel", team, s * 5, 3.5, 0, 3.3, 8.6, 9);
      b.part(h, "box", c.edge, 0, 1.8, 6, 10, .8, .7);
      for (const x of [-4.5, -1.5, 1.5, 4.5]) b.part(h, "box", c.edge, x, 3.5, 6, .65, 4, .65);
    } else {
      for (const s of sides) {
        b.part(h, "point", c.hair, s * 2.5, 8, -1.35, 8, 14, 9, -1.22, -s * .4, .1);
      }
      b.part(h, "bevel", team, 0, 6.7, .25, 13.5, 4.2, 12.3, -.1, 0, .12);
      b.part(h, "point", keeper ? snow : team, -5.5, 5.8, -6.7, 5, 13.5, 3.1, -1.71 + m.scarf, 0, .48);
    }
    return;
  }
  switch (skin) {
    case "knight":
      b.part(h, "bevel", c.edge, 0, 7.3, -.2, 13, 9, 13, -.1);
      b.part(h, "point", brass, 0, 8.6, 5.55, 4.1, 9, 3.5, -.07);
      for (const s of sides) {
        b.part(h, "point", c.edge, s * 4.8, 3.4, 1.95, 3.4, 12.3, 6, -.22, 0, Math.PI);
        b.part(h, "bevel", brass, s * 5.8, 5.3, .2, 3.4, 4.5, 4.6);
        for (let i = 0; i < 3; i++) {
          b.part(h, "point", i === 1 ? 0x859acf : c.edge, s * (7.6 + i * (winter ? .31 : .6)), 6.3 + i * 2.4,
            winter ? -4.1 : -2.1, 3.9, 12.1, 5.7, winter ? -.77 : -.56, 0, -s * (1.26 - i * .33));
        }
      }
      break;
    case "keeper":
      b.part(h, "point", c.edge, 0, 6.3, -1.95, 17, 19, 15, -.25);
      b.part(h, "bevel", ink, 0, 4.3, 2.5, 11, 12.7, 6.45);
      for (const s of sides) {
        b.part(h, "point", c.coat, s * 5.45, 4.7, 2.2, 5.2, 15.3, 8, -.15, 0, s * .46);
        b.part(h, "bevel", 0xffcb3e, s * 2.3, 4.2, 5.92, 3.4, m.blink ? .38 : 1.42, 1, 0, s * .1, s * .36);
        b.part(h, "bevel", brass, s * 7.4, 8.2, -1.9, 9, 1.85, 2.4, -.2, 0, s * .7);
        b.part(h, "point", brass, s * 11.1, 12.4, -2.6, 2.8, 8.4, 3, -.18, 0, -s * .24);
        b.part(h, "point", brass, s * 8.65, 10.5, -.3, 1.95, 6.6, 2.2, -.2, 0, s * .18);
      }
      break;
    case "groundskeeper":
      for (let i = -2; i <= 2; i++) {
        b.part(h, "point", c.hair, i * 2.3, 8.2 - Math.abs(i) * 1.3, -2.1, 6.5, 15.3, 9, -1.22, -i * .26, .08);
        b.part(h, "point", c.hair, i * 1.6, -.45 + Math.abs(i) * .9, 3.85, 4.5, 9, 4.25, -.28, 0, Math.PI - i * .17);
      }
      break;
    case "cowboy":
    case "gentleman": {
      const tall = skin === "gentleman";
      b.part(h, "brim", c.leather, 0, 6.85, .2, tall ? 19 : winter ? 25.5 : 28.5, tall ? 3.4 : 9, tall ? 16 : winter ? 19.8 : 21, tall ? -.09 : -.24, 0, tall ? -.16 : .09);
      b.part(h, "bevel", c.leather, .35, tall ? 11.4 : 9.1, -.25, 13, tall ? 12.5 : 8.7, 11.6, .04, 0, -.1);
      b.part(h, "bevel", tall ? brass : c.coat, 0, 8.3, -.1, 13.8, 2.75, 12.3, .04, 0, -.1);
      b.part(h, "point", brass, -2.5, 9, 5.55, 2.8, 5.3, 1.9, .1, 0, .66);
      if (tall) {
        b.part(h, "bevel", ink, .8, 15, -.35, 13.3, 3.4, 12.5, .04, 0, -.1);
        b.part(h, "point", c.hair, -5.1, 4.3, -3.5, 6.5, 14.5, 7.5, -1.67, .36);
      }
      break;
    }
    case "pilot":
      b.part(h, "bevel", c.hair, 0, 7.35, -.4, 12.2, 8, 12);
      b.part(h, "bevel", brass, -2, 9, -4.3, 6, 5, 6);
      if (winter) {
        b.part(h, "bevel", c.hair, -6.5, 13.2, -7.2, 4.3, 9.7, 4, -.34, 0, .97);
        b.part(h, "point", c.hair, -11.6, 10.4, -10.3, 4.35, 11, 4.8, .23 + m.scarf * .2, .3, 2.71);
        b.part(h, "bevel", 0xc12024, -8.4, 7.4, -9.1, 3.25, 9.4, 3.1, -.5, 0, 1.68);
      } else {
        b.part(h, "point", c.hair, -5.5, 9, -6.7, 10.1, 17, 8.8, -1.75 + m.scarf * .48, .42);
        b.part(h, "point", 0xc12024, -9, 4, -9.5, 8, 14, 8, -2.54 + m.scarf * .7, .24);
      }
      for (const s of sides) {
        b.part(h, "bevel", brass, s * 2.86, 7.4, 4.65, 6.4, 6, 3.6, -.32, s * .36);
        b.part(h, "bevel", ink, s * 3, 7.72, 5.54, 4.9, 4.45, 3.4, -.32, s * .36);
        b.part(h, "box", 0xa9ffff, s * 3, 8.1, 6.82, 2.6, .9, .55, -.32, s * .36, .56);
      }
      break;
    case "witch":
      for (const s of sides) {
        b.part(h, "point", c.hair, s * 5.8, -.9 - s, -4.8, 6.55, 17, 7.6, .61, 0, Math.PI + s * .24);
        b.part(h, "point", 0xff5521, s * 4.85, 1.3, .4, 3.9, 11.6, 5.1, .52, 0, Math.PI + s * .23);
      }
      b.part(h, "brim", c.coat, 0, 7.1, -.2, 26, 5.4, 21.8, -.22, .1, .18);
      b.part(h, "point", c.coat, -.75, 11, -.25, 16, 14, 14, 0, 0, .28);
      b.part(h, "point", c.coat, -5.7, 14.35, -.3, 6.2, 10, 6, 0, 0, 1.81);
      b.part(h, "bevel", c.edge, 0, 7.7, 0, 16.85, 3.35, 14.3, -.08, 0, .18);
      b.part(h, "box", brass, 1.4, 8.1, 6.64, 3.4, 3.4, 1, 0, 0, .8);
      break;
    case "captain":
      b.part(h, "bevel", c.coat, 0, 7.45, -1, 16, 10.5, 14);
      b.part(h, "brim", c.coat, 0, 7.8, -.45, 27, 9, 19, -.22);
      for (const s of sides) {
        b.part(h, "bevel", c.coat, s * 5.3, 8.5, 3.9, 14.2, 7.9, 6.4, 0, s * .43, -s * .41);
        b.part(h, "bevel", brass, s * 5.6, 11, 4.6, 14.8, 1.95, 6.1, 0, s * .43, -s * .41);
      }
      b.part(h, "point", snow, winter ? -6.5 : -7, winter ? 13.1 : 12.8,
        winter ? -4.6 : -.75, winter ? 5.5 : 6, winter ? 12.5 : 15, 5, winter ? -.88 : -.33, .18, 1.45);
      b.part(h, "bevel", brass, -4.7, 1.6, 2, 2, 3.6, 2);
      break;
  }
}
