'use strict';
// The picture X and apps show for a shared vote page, always 1200 x 630 (the shape of X's large card).
// Wide pictures fill it. Others are shown whole: photos on a blurred, darker copy of themselves,
// see-through logos on the page's background color.
const W = 1200, H = 630;
const LIMITS = { limitInputPixels: 32 * 1024 * 1024 };
const VERSION = 1; // raise it when the look changes: every card is then made again, under a new address

// Names the card for one library image. Only images that can be see-through depend on the page's background.
function cardKey(asset, background) {
  const hex = /^#([0-9a-f]{6})$/i.exec(String(background || ''));
  return `${VERSION}${asset.ext === 'jpg' ? '' : (hex ? hex[1] : '121014').toLowerCase()}`;
}

async function makeCard(bytes, asset, background) {
  const sharp = require('sharp');
  let options = LIMITS;
  if (asset.ext === 'svg') { // draw it big enough to stay sharp
    const m = await sharp(bytes, LIMITS).metadata();
    options = { ...LIMITS, density: Math.max(1, Math.min(2400, (m.density || 72) * Math.min(W / m.width, H / m.height))) };
  }
  // Upright (phone photos carry a rotation note) and no bigger than needed.
  const base = await sharp(bytes, options).rotate().resize({ width: 2400, height: 2400, fit: 'inside', withoutEnlargement: true }).png().toBuffer({ resolveWithObject: true });
  const { width, height } = base.info, ratio = width / height;
  const opaque = (await sharp(base.data).stats()).isOpaque;
  const finish = (img) => img.flatten({ background }).jpeg({ quality: 86, chromaSubsampling: '4:4:4' }).toBuffer();
  if (opaque && ratio >= 1.6 && ratio <= 2.3 && width >= 600) return finish(sharp(base.data).resize(W, H, { fit: 'cover' }));

  const room = opaque ? [W, H] : [W * 0.8, H * 0.76]; // logos get some air around them
  const scale = Math.min(room[0] / width, room[1] / height, 2); // small pictures aren't blown up into a blur
  const front = await sharp(base.data).resize(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)), { fit: 'fill' }).png().toBuffer();
  const back = opaque
    ? sharp(await sharp(base.data).resize(W, H, { fit: 'cover' }).blur(36).modulate({ brightness: 0.55 }).png().toBuffer())
    : sharp({ create: { width: W, height: H, channels: 3, background } });
  return finish(back.composite([{ input: front, gravity: 'centre' }]));
}

module.exports = { makeCard, cardKey, W, H };
