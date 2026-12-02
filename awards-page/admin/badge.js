'use strict';
// Draws an award badge on a canvas: laurel wreath + medal (or own emblem) + nomination text.
// Layout is designed on a 1000-unit-wide grid (plus padding) and scaled to the requested width.
// Fonts and images must already be loaded; the builder (admin.js) takes care of that.
window.Badge = (() => {
  const FINISHES = {
    //      outline    dark       light      mid        deep
    gold:   ['#6E4512', '#C3922F', '#F8E68C', '#D9AB40', '#8A5A1D'],
    silver: ['#4A4D53', '#9CA2AA', '#F6F8FA', '#BCC1C8', '#62666E'],
    bronze: ['#4A2610', '#A2602A', '#ECB57F', '#BC773B', '#5F3215'],
  };
  const HEX = /^#[0-9a-f]{6}$/i;

  // Leaf shapes: width (of length), control points along the leaf, how full the tip side is.
  const LEAVES = {
    classic: { w: 0.37, a: 0.22, b: 0.72, bw: 0.95 },
    slim:    { w: 0.2,  a: 0.26, b: 0.7,  bw: 0.85 },
    round:   { w: 0.52, a: 0.12, b: 0.86, bw: 0.92 },
    pointed: { w: 0.36, a: 0.08, b: 0.42, bw: 0.7 },
  };
  // How far the branches reach around (degrees; 90 = bottom, 180 = left, 270 = top).
  const ARCS = { classic: [116, 244], tall: [104, 262], short: [126, 222] };
  const WIDTH = { narrow: 0.9, normal: 1, wide: 1.08 };
  const SIZE = { s: 0.82, m: 1, l: 1.18 };
  const TEXT_SIZE = { s: 0.8, m: 1, l: 1.2, xl: 1.4 }; // medal text size settings

  // Mix a #RRGGBB color toward black (amt < 0) or white (amt > 0).
  function shade(hex, amt) {
    const n = parseInt(hex.slice(1), 16);
    const t = amt < 0 ? 0 : 255, p = Math.abs(amt);
    const ch = (v) => Math.round(v + (t - v) * p);
    return `rgb(${ch(n >> 16)},${ch((n >> 8) & 255)},${ch(n & 255)})`;
  }
  function paletteOf(finish, color) {
    if (finish === 'custom') {
      const c = HEX.test(color || '') ? color : '#D9B25F';
      return [shade(c, -0.6), shade(c, -0.12), shade(c, 0.6), shade(c, 0.08), shade(c, -0.42)];
    }
    return FINISHES[finish] || FINISHES.gold;
  }
  // A part (laurels, medal) can follow the main finish or have its own.
  function partPalette(b, finishKey, colorKey) {
    const f = b[finishKey];
    return !f || f === 'match' ? paletteOf(b.finish, b.color) : paletteOf(f, b[colorKey]);
  }
  // Polished-metal gradient across a box.
  function metal(ctx, p, x0, y0, x1, y1) {
    const g = ctx.createLinearGradient(x0, y0, x1, y1);
    g.addColorStop(0, p[1]); g.addColorStop(0.38, p[2]); g.addColorStop(0.62, p[3]); g.addColorStop(1, p[4]);
    return g;
  }
  const font = (weight, size, name) => `${weight} ${size}px "${name}", "Arial Black", Impact, sans-serif`;

  // Text with an optional dark outline, centered at (x, y).
  function outlinedText(ctx, str, x, y, { fill, stroke, lw, spacing = 0 }) {
    if ('letterSpacing' in ctx) ctx.letterSpacing = `${spacing}px`;
    if (lw > 0) {
      ctx.lineJoin = 'round';
      ctx.lineWidth = lw;
      ctx.strokeStyle = stroke;
      ctx.strokeText(str, x, y);
    }
    ctx.fillStyle = fill;
    ctx.fillText(str, x, y);
    if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
  }
  // Font size (<= max) that makes the widest line fit in maxWidth.
  function fitSize(ctx, lines, weight, max, name, maxWidth, spacing = 0) {
    ctx.font = font(weight, max, name);
    if ('letterSpacing' in ctx) ctx.letterSpacing = `${spacing}px`;
    const widest = Math.max(1, ...lines.map((l) => ctx.measureText(l).width));
    if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
    return Math.min(max, (max * maxWidth) / widest);
  }

  // ---------- laurels ----------
  function leaf(ctx, p, shape, x, y, ang, len, s) {
    const wid = len * shape.w;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(ang);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.bezierCurveTo(len * shape.a, -wid, len * shape.b, -wid * shape.bw, len, 0);
    ctx.bezierCurveTo(len * shape.b, wid * shape.bw, len * shape.a, wid, 0, 0);
    ctx.closePath();
    ctx.fillStyle = metal(ctx, p, 0, -wid, len * 0.6, wid);
    ctx.fill();
    ctx.lineWidth = 2.6 * s;
    ctx.strokeStyle = p[0];
    ctx.stroke();
    // soft vein highlight
    ctx.beginPath();
    ctx.moveTo(len * 0.12, 0);
    ctx.quadraticCurveTo(len * 0.5, -wid * 0.14, len * 0.88, -wid * 0.04);
    ctx.lineWidth = 2 * s;
    ctx.strokeStyle = 'rgba(255,255,255,.38)';
    ctx.stroke();
    ctx.restore();
  }

  function wreathGeometry(b) {
    const [d0, d1] = ARCS[b.wreathShape] || ARCS.classic;
    return {
      cx: 500, cy: 410,
      R: 398 * (WIDTH[b.wreathWidth] || 1),
      a0: (d0 * Math.PI) / 180, a1: (d1 * Math.PI) / 180,
      ls: SIZE[b.leafSize] || 1,
    };
  }

  // Left branch: leaves along an arc from the bottom up, pointing toward the tip.
  function branch(ctx, p, b, s) {
    const g = wreathGeometry(b);
    const shape = LEAVES[b.wreathStyle] || LEAVES.classic;
    const n = Number(b.leaves) || 11;
    const cx = g.cx * s, cy = g.cy * s, R = g.R * s;
    const step = (g.a1 - g.a0) / (n - 0.5);
    const at = (th) => ({ x: cx + R * Math.cos(th), y: cy + R * Math.sin(th), tan: Math.atan2(Math.cos(th), -Math.sin(th)) });
    const spread = shape === LEAVES.slim ? 0.6 : 0.72; // slim leaves sit closer to the stem
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      const len = (124 - 52 * t) * g.ls * s;
      const outer = at(g.a0 + step * i);
      const inner = at(g.a0 + step * (i + 0.5));
      const off = 4 * s;
      leaf(ctx, p, shape, outer.x + Math.cos(outer.tan - Math.PI / 2) * off, outer.y + Math.sin(outer.tan - Math.PI / 2) * off,
        outer.tan - spread, len, s);
      leaf(ctx, p, shape, inner.x - Math.cos(inner.tan - Math.PI / 2) * off, inner.y - Math.sin(inner.tan - Math.PI / 2) * off,
        inner.tan + spread, len * 0.86, s);
    }
    const tip = at(g.a1);
    leaf(ctx, p, shape, tip.x, tip.y, tip.tan, 64 * g.ls * s, s);
  }

  // ---------- medal ----------
  // Outline of the medal shape, centered at (cx, cy), fitting a circle of radius r.
  function shapePath(ctx, shape, cx, cy, r) {
    ctx.beginPath();
    if (shape === 'rosette') {
      const N = 28, steps = 336;
      for (let i = 0; i <= steps; i++) {
        const th = (i / steps) * Math.PI * 2;
        const rr = r * (0.962 + 0.038 * Math.cos(N * th));
        const x = cx + rr * Math.cos(th), y = cy + rr * Math.sin(th);
        i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
      }
    } else if (shape === 'hexagon') {
      for (let i = 0; i < 6; i++) {
        const th = -Math.PI / 2 + (i * Math.PI) / 3;
        const x = cx + r * Math.cos(th), y = cy + r * Math.sin(th);
        i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
      }
    } else if (shape === 'shield') {
      const w = 0.88 * r;
      ctx.moveTo(cx - w, cy - 0.8 * r);
      ctx.quadraticCurveTo(cx, cy - 1.02 * r, cx + w, cy - 0.8 * r);
      ctx.lineTo(cx + w, cy + 0.06 * r);
      ctx.bezierCurveTo(cx + w, cy + 0.6 * r, cx + 0.36 * r, cy + 0.86 * r, cx, cy + 1.04 * r);
      ctx.bezierCurveTo(cx - 0.36 * r, cy + 0.86 * r, cx - w, cy + 0.6 * r, cx - w, cy + 0.06 * r);
    } else {
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
    }
    ctx.closePath();
  }

  function drawImageFit(ctx, img, cx, cy, maxW, maxH) {
    const k = Math.min(maxW / img.naturalWidth, maxH / img.naturalHeight);
    const w = img.naturalWidth * k, h = img.naturalHeight * k;
    ctx.drawImage(img, cx - w / 2, cy - h / 2, w, h);
  }

  function medal(ctx, b, s, logoImg, weights) {
    const p = partPalette(b, 'medalFinish', 'medalColor');
    const shape = b.medalShape || 'circle';
    const cx = 500 * s, cy = 380 * s, R = 262 * s;
    // outer rim
    shapePath(ctx, shape, cx, cy, R);
    ctx.fillStyle = metal(ctx, p, cx - R, cy - R, cx + R, cy + R); ctx.fill();
    ctx.lineWidth = 4 * s; ctx.strokeStyle = p[0]; ctx.stroke();
    // light ring
    if (b.medalRing !== false) {
      shapePath(ctx, shape, cx, cy, R * 0.935);
      ctx.lineWidth = 7 * s; ctx.strokeStyle = 'rgba(255,255,255,.9)'; ctx.stroke();
    }
    // inner face: metal, or a solid color with a soft sheen
    shapePath(ctx, shape, cx, cy, R * 0.9);
    if (b.medalFill === 'color' && HEX.test(b.medalBg || '')) {
      ctx.fillStyle = b.medalBg; ctx.fill();
      const sheen = ctx.createRadialGradient(cx - R * 0.3, cy - R * 0.4, 0, cx, cy, R);
      sheen.addColorStop(0, 'rgba(255,255,255,.16)'); sheen.addColorStop(0.6, 'rgba(255,255,255,0)');
      ctx.fillStyle = sheen; ctx.fill();
    } else {
      ctx.fillStyle = metal(ctx, p, cx + R, cy - R, cx - R, cy + R); ctx.fill();
    }
    ctx.lineWidth = 2.5 * s; ctx.strokeStyle = p[0]; ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const fill = HEX.test(b.medalTextColor || '') ? b.medalTextColor : '#FFFFFF';
    const txt = { fill, stroke: p[0], lw: 7 * s };
    const fw = weights[b.font] || 400, mw = 600;
    // Size settings for the year, the middle text/logo and the two lines (Medium = 1).
    const ys = TEXT_SIZE[b.yearSize] || 1, ts = TEXT_SIZE[b.titleSize] || 1, ls = TEXT_SIZE[b.linesSize] || 1;
    const round = shape === 'circle' || shape === 'rosette';
    if (b.year) {
      // still kept inside the medal if it gets wide
      const size = fitSize(ctx, [b.year], fw, 64 * s * ys, b.font, R * 1.3, 8 * s);
      ctx.font = font(fw, size, b.font);
      outlinedText(ctx, b.year, cx, cy - R * 0.56, { ...txt, spacing: 8 * s });
    }
    if (logoImg) {
      drawImageFit(ctx, logoImg, cx, cy - R * 0.08, Math.min(R * 1.42 * ts, R * 1.7), R * 0.6 * ts);
    } else if (b.title) {
      const size = fitSize(ctx, [b.title], fw, 128 * s * ts, b.font, Math.min(R * (round ? 1.45 : 1.35) * ts, R * 1.7));
      ctx.font = font(fw, size, b.font);
      outlinedText(ctx, b.title, cx, cy - R * 0.08, { ...txt, lw: 8 * s });
    }
    const lines = [b.line1, b.line2].filter(Boolean);
    if (lines.length) {
      const size = fitSize(ctx, lines, mw, 50 * s * ls, b.medalFont, Math.min(R * (shape === 'shield' ? 1.1 : 1.25) * ls, R * (shape === 'shield' ? 1.3 : 1.5)), 9 * s);
      ctx.font = font(mw, size, b.medalFont);
      const gap = 0.22 * (size / (50 * s)); // line spacing follows the actual size
      lines.forEach((l, i) => outlinedText(ctx, l, cx, cy + R * (lines.length === 1 ? 0.46 : 0.36 + i * gap), { ...txt, lw: 5 * s, spacing: 9 * s }));
    }
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  /**
   * Draw a badge.
   * @param canvas  target canvas (resized to fit)
   * @param b       badge settings
   * @param opts    { width, images: { logo, image }, weights: { fontName: headingWeight } }
   */
  function draw(canvas, b, { width = 1000, images = {}, weights = {} } = {}) {
    const ctx = canvas.getContext('2d');
    const lines = String(b.text || '').split('\n').map((l) => l.trim()).filter(Boolean);
    const fw = weights[b.font] || 400;
    const ts = SIZE[b.textSize] || 1;

    // Nomination text sits under the medal, between the wreath's ends.
    const textSize = lines.length ? fitSize(ctx, lines, fw, 104 * ts, b.font, 700 * Math.min(ts, 1.08)) : 0;
    const lineH = textSize * 1.02;
    const textTop = b.wreath !== false ? 812 : 690; // without laurels, the text moves up under the medal

    // Room around the 1000-wide grid so the outermost leaves aren't cut off.
    // (Negative padding crops: without laurels the badge is trimmed to the medal and text.)
    const medalTop = 380 - 262 * 1.04;
    let padX = -110, padY = 24 - medalTop, bottom = lines.length ? textTop + lineH * lines.length + 30 : 690;
    if (b.wreath !== false) {
      const g = wreathGeometry(b);
      const big = 124 * g.ls;
      padX = Math.max(40, g.R + big * 0.92 - 500 + 18);
      const topY = g.cy + g.R * Math.sin(g.a1) - 70 * g.ls;
      padY = 24 - Math.min(topY, medalTop);
      bottom = Math.max(bottom, g.cy + g.R * Math.sin(g.a0) + big * 0.75);
    }
    const k = width / (1000 + padX * 2); // canvas px per grid unit
    canvas.width = Math.round(width);
    canvas.height = Math.ceil((bottom + padY) * k);
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    if (b.bgStyle === 'color' && HEX.test(b.bgColor || '')) {
      roundRect(ctx, 0, 0, canvas.width, canvas.height, Math.min(canvas.width, canvas.height) * 0.06);
      ctx.fillStyle = b.bgColor;
      ctx.fill();
    }

    ctx.save();
    ctx.translate(padX * k, padY * k);
    const s = k;

    if (b.wreath !== false) {
      const p = partPalette(b, 'wreathFinish', 'wreathColor');
      branch(ctx, p, b, s);
      ctx.save(); ctx.translate(1000 * s, 0); ctx.scale(-1, 1); branch(ctx, p, b, s); ctx.restore();
    }

    if (b.mode === 'image') {
      if (images.image) drawImageFit(ctx, images.image, 500 * s, 380 * s, 600 * s, 600 * s);
    } else {
      medal(ctx, b, s, images.logo, weights);
    }

    if (lines.length) {
      const p = paletteOf(b.finish, b.color);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = font(fw, textSize * s, b.font);
      const top = textTop * s, end = (textTop + lineH * lines.length) * s;
      let fill;
      if (b.textStyle === 'color' && HEX.test(b.textColor || '')) {
        fill = b.textColor;
      } else {
        fill = ctx.createLinearGradient(0, top, 0, end);
        fill.addColorStop(0, p[2]); fill.addColorStop(0.55, p[3]); fill.addColorStop(1, p[1]);
      }
      const lw = b.textOutline === false ? 0 : 7 * s;
      lines.forEach((l, i) => outlinedText(ctx, l, 500 * s, top + (i + 0.5) * lineH * s, { fill, stroke: p[0], lw }));
    }
    ctx.restore();
  }

  return { draw };
})();
