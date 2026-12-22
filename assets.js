import { createDefaultSprites, createPaperTexture } from './drawing-render.js';

let defaultSprites = null;
let paperTexture = null;

export function getDefaultSprites() {
  if (!defaultSprites) defaultSprites = createDefaultSprites();
  return defaultSprites;
}

export function getPaperTexture() {
  if (!paperTexture) paperTexture = createPaperTexture(768);
  return paperTexture;
}
