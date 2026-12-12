interface SpritePoint {
  x: number;
  y: number;
}

/** Convert an authored pivot to the coordinates of its trimmed source rectangle. */
export function trimmedSpritePivot(pivot: SpritePoint, trim: SpritePoint): SpritePoint {
  return { x: pivot.x - trim.x, y: pivot.y - trim.y };
}

export function spriteScale(scale: number, flipX = false, flipY = false): SpritePoint {
  return { x: flipX ? -scale : scale, y: flipY ? -scale : scale };
}

/** Socket and pivot must use the same coordinate system, before or after trimming. */
export function transformSpriteSocket(
  socket: SpritePoint,
  pivot: SpritePoint,
  origin: SpritePoint,
  scale: SpritePoint,
): SpritePoint {
  const offset = trimmedSpritePivot(socket, pivot);
  return { x: origin.x + offset.x * scale.x, y: origin.y + offset.y * scale.y };
}
