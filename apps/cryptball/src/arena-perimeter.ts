import { Container, Graphics, Texture } from "@onepage/game-runtime/pixi";
import { TilingSprite } from "pixi.js";
import type { ViewportRect } from "./viewport";

function masonryTexture() {
  const tile = document.createElement("canvas");
  tile.width = 96;
  tile.height = 64;
  const paint = tile.getContext("2d")!;
  paint.fillStyle = "#211b28";
  paint.fillRect(0, 0, 96, 64);
  const shades = ["#322837", "#352a3a", "#302735", "#382c3e"];
  for (let row = 0; row < 4; row++) {
    for (let col = -1; col < 3; col++) {
      const x = col * 32 + (row % 2) * 16, y = row * 16;
      const shade = (row * 5 + ((col + 3) % 3) * 3) % shades.length;
      paint.fillStyle = shades[shade]!;
      paint.fillRect(x + 1, y + 1, 30, 14);
      paint.fillStyle = "#403249";
      paint.fillRect(x + 1, y + 1, 30, 1);
      paint.fillStyle = "#2b232e";
      paint.fillRect(x + 2, y + 14, 29, 1);
      for (let fleck = 0; fleck < 7; fleck++) {
        paint.fillStyle = fleck % 2 ? "#3b2f41" : "#2e2533";
        paint.fillRect(x + 3 + (fleck * 11 + shade * 4) % 26, y + 3 + (fleck * 7) % 10, fleck % 3 + 1, 1);
      }
    }
  }
  const texture = Texture.from(tile);
  texture.source.scaleMode = "nearest";
  return texture;
}

/** A recessed masonry surround fills the visible perimeter around the plate.
 * The court and its foreground cutouts retain their original art coordinates. */
export class ArenaPerimeter {
  readonly layer = new Container();
  private readonly texture = masonryTexture();
  private readonly wall = new TilingSprite({ texture: this.texture, roundPixels: true });
  private readonly trim = new Graphics();
  private lastArea = "";

  constructor() {
    this.layer.addChild(this.wall, this.trim);
  }

  cover(view: ViewportRect, width: number, height: number) {
    const x = Math.min(0, Math.floor(view.x)), y = Math.min(0, Math.floor(view.y));
    const right = Math.max(width, Math.ceil(view.x + view.width) + 1);
    const bottom = Math.max(height, Math.ceil(view.y + view.height) + 1);
    const area = `${x}:${y}:${right}:${bottom}`;
    if (area === this.lastArea) return;
    this.lastArea = area;
    this.wall.position.set(x, y);
    this.wall.tilePosition.set(-x, -y);
    this.wall.width = right - x;
    this.wall.height = bottom - y;
    this.trim.clear()
      .rect(-6, -6, width + 12, height + 12).stroke({ color: 0x201923, width: 6 })
      .rect(-2, -2, width + 4, height + 4).stroke({ color: 0x5b485a, width: 2 });
  }

  dispose() {
    this.layer.destroy({ children: true });
    this.texture.destroy(true);
  }
}
