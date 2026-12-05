// The agent bookmark's icon (plan part 6), shape "E3": the solid ribbon with a 4-point star and a small sparkle cut
// out of it as holes, then the ribbon outline drawn on top. It is drawn in the bookmark's colors in the same 16 by 16
// box as the ribbon icon. Checked through the SVG's text and attributes, not rendered pixels.
import * as assert from 'node:assert/strict';
import { agentIconSvg, bookmarkIconSvg, iconColors, type IconColors } from '../../../src/core/icons';
import { BOOKMARK_COLORS } from '../../../src/model';

const COLORS: IconColors = { fill: '#3794FF', border: '#112233' };
const GUTTER_DEFAULTS: IconColors = { fill: '#157EFB', border: '#157EFB' };

/** The E3 icon as designed, in #157EFB. The geometry is tuned for 16 px, so it must stay exactly as it is. */
const E3_SVG_157EFB =
  '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16"><path d="M4.5 1.5h7a1 1 0 0 1 1 1v11.6l-4.5-3.2-4.5 3.2V2.5a1 1 0 0 1 1-1zM7.5 3.5L8.35 5.65L10.5 6.5L8.35 7.35L7.5 9.5L6.65 7.35L4.5 6.5L6.65 5.65zM10.5 2.2L10.95 3.05L11.8 3.5L10.95 3.95L10.5 4.8L10.05 3.95L9.2 3.5L10.05 3.05z" fill-rule="evenodd" fill="#157EFB"/><path d="M4.5 1.5h7a1 1 0 0 1 1 1v11.6l-4.5-3.2-4.5 3.2V2.5a1 1 0 0 1 1-1z" fill="none" stroke="#157EFB" stroke-width="1" stroke-linejoin="round"/></svg>';

/** The ribbon outline, shared with the ribbon icon. */
const RIBBON_D = 'M4.5 1.5h7a1 1 0 0 1 1 1v11.6l-4.5-3.2-4.5 3.2V2.5a1 1 0 0 1 1-1z';
/** The 4-point star cut out of the ribbon. */
const STAR_D = 'M7.5 3.5L8.35 5.65L10.5 6.5L8.35 7.35L7.5 9.5L6.65 7.35L4.5 6.5L6.65 5.65z';
/** The small sparkle cut out above and to the right of the star. */
const SPARKLE_D = 'M10.5 2.2L10.95 3.05L11.8 3.5L10.95 3.95L10.5 4.8L10.05 3.95L9.2 3.5L10.05 3.05z';

/** The root `<svg ...>` tag. */
function rootTag(svg: string): string {
  const match = /^<svg\b[^>]*>/.exec(svg);
  assert.ok(match, `not an SVG: ${svg.slice(0, 60)}`);
  return match[0];
}

/** The value of `name` in one tag, or undefined. */
function attribute(tag: string, name: string): string | undefined {
  return new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];
}

/** Every element tag inside the root, like `<path d="..." fill="..."/>`. */
function drawnTags(svg: string): string[] {
  return [...svg.matchAll(/<(?!\/)[a-zA-Z][^>]*>/g)].map((match) => match[0]).filter((tag) => !tag.startsWith('<svg'));
}

/** The `d` of every drawn `<path>`. */
function drawnPaths(svg: string): { d: string; strokeWidth: number }[] {
  return drawnTags(svg)
    .filter((tag) => tag.startsWith('<path'))
    .map((tag) => ({ d: attribute(tag, 'd') ?? '', strokeWidth: Number(attribute(tag, 'stroke-width') ?? '0') }));
}

/**
 * The points a path passes through: every end point and control point, absolute. Supports the commands a small icon
 * uses (M L H V Q C A Z, either case). Arcs count their end points only, which is enough for rounded corners.
 */
function pathPoints(d: string): { x: number; y: number }[] {
  const tokens = d.match(/[a-zA-Z]|-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?/g) ?? [];
  const points: { x: number; y: number }[] = [];
  let x = 0;
  let y = 0;
  let startX = 0;
  let startY = 0;
  let command = '';
  let index = 0;
  const next = (): number => {
    const token = tokens[index++];
    const value = Number(token);
    assert.ok(token !== undefined && Number.isFinite(value), `bad number in path ${d}`);
    return value;
  };
  while (index < tokens.length) {
    const token = tokens[index];
    if (token !== undefined && /^[a-zA-Z]$/.test(token)) {
      command = token;
      index += 1;
      if (command === 'z' || command === 'Z') {
        x = startX;
        y = startY;
        continue;
      }
    }
    const relative = command === command.toLowerCase();
    const baseX = relative ? x : 0;
    const baseY = relative ? y : 0;
    switch (command.toUpperCase()) {
      case 'M':
      case 'L': {
        x = baseX + next();
        y = baseY + next();
        if (command.toUpperCase() === 'M') {
          startX = x;
          startY = y;
          // Further pairs after M are line-tos.
          command = relative ? 'l' : 'L';
        }
        break;
      }
      case 'H':
        x = (relative ? x : 0) + next();
        break;
      case 'V':
        y = (relative ? y : 0) + next();
        break;
      case 'Q': {
        points.push({ x: baseX + next(), y: baseY + next() });
        x = baseX + next();
        y = baseY + next();
        break;
      }
      case 'C': {
        points.push({ x: baseX + next(), y: baseY + next() });
        points.push({ x: baseX + next(), y: baseY + next() });
        x = baseX + next();
        y = baseY + next();
        break;
      }
      case 'A': {
        next();
        next();
        next();
        next();
        next();
        x = baseX + next();
        y = baseY + next();
        break;
      }
      default:
        assert.fail(`path command ${command} not supported by this test: ${d}`);
    }
    points.push({ x, y });
  }
  return points;
}

/** The drawn `<path>` tags, in drawing order. */
function pathTags(svg: string): string[] {
  return drawnTags(svg).filter((tag) => tag.startsWith('<path'));
}

/** The first and second drawn paths: the filled shape and the outline on top of it. */
function fillAndOutline(svg: string): { fill: string; outline: string } {
  const paths = pathTags(svg);
  assert.equal(paths.length, 2, `expected a filled path and an outline path: ${paths.join(' ')}`);
  const [fill, outline] = paths;
  assert.ok(fill !== undefined && outline !== undefined);
  return { fill, outline };
}

describe('agentIconSvg', () => {
  it('draws exactly the E3 shape for the default gutter color', () => {
    assert.equal(agentIconSvg({ fill: '#157EFB', border: '#157EFB' }), E3_SVG_157EFB);
  });

  it('draws the same E3 shape in other colors, with only the colors swapped', () => {
    const expected = E3_SVG_157EFB.replace('fill="#157EFB"', `fill="${COLORS.fill}"`).replace('stroke="#157EFB"', `stroke="${COLORS.border}"`);
    assert.equal(agentIconSvg(COLORS), expected);
  });

  it('is a 16 by 16 SVG with a 0 0 16 16 view box', () => {
    const root = rootTag(agentIconSvg(COLORS));
    assert.equal(attribute(root, 'xmlns'), 'http://www.w3.org/2000/svg');
    assert.equal(attribute(root, 'width'), '16');
    assert.equal(attribute(root, 'height'), '16');
    assert.equal(attribute(root, 'viewBox'), '0 0 16 16');
  });

  it('is one closed SVG element with nothing after it', () => {
    const svg = agentIconSvg(COLORS);
    assert.ok(svg.endsWith('</svg>'), `ends with ${svg.slice(-20)}`);
    assert.equal(svg.match(/<svg\b/g)?.length, 1, 'exactly one <svg> element, no nested view box');
  });

  it('draws two paths and nothing else: the filled shape, then the outline on top', () => {
    const tags = drawnTags(agentIconSvg(COLORS));
    assert.equal(tags.length, 2, tags.join(' '));
    assert.ok(tags.every((tag) => tag.startsWith('<path')), tags.join(' '));
  });

  it('uses no mask and no defs: the star is cut out by the fill rule', () => {
    const svg = agentIconSvg(COLORS);
    assert.doesNotMatch(svg, /<mask\b/);
    assert.doesNotMatch(svg, /\smask=/);
    assert.doesNotMatch(svg, /<defs\b/);
  });

  it('cuts the star and the sparkle out of the ribbon as subpaths of one even-odd path', () => {
    const { fill } = fillAndOutline(agentIconSvg(COLORS));
    assert.equal(attribute(fill, 'd'), RIBBON_D + STAR_D + SPARKLE_D);
    assert.equal(attribute(fill, 'fill-rule'), 'evenodd');
  });

  it('fills the cut-out ribbon with the fill color and gives it no stroke', () => {
    const { fill } = fillAndOutline(agentIconSvg(COLORS));
    assert.equal(attribute(fill, 'fill'), COLORS.fill);
    assert.equal(attribute(fill, 'stroke'), undefined, fill);
    assert.equal(attribute(fill, 'stroke-width'), undefined, fill);
  });

  it('draws the ribbon outline alone, unfilled, in the border color, 1 wide with round joins', () => {
    const { outline } = fillAndOutline(agentIconSvg(COLORS));
    assert.equal(attribute(outline, 'd'), RIBBON_D);
    assert.equal(attribute(outline, 'fill'), 'none');
    assert.equal(attribute(outline, 'stroke'), COLORS.border);
    assert.equal(attribute(outline, 'stroke-width'), '1');
    assert.equal(attribute(outline, 'stroke-linejoin'), 'round');
  });

  it('puts the fill color only on the filled path and the border color only on the outline', () => {
    const svg = agentIconSvg({ fill: 'transparent', border: 'rgb(10, 20, 30)' });
    const { fill, outline } = fillAndOutline(svg);
    assert.equal(attribute(fill, 'fill'), 'transparent');
    assert.equal(attribute(outline, 'stroke'), 'rgb(10, 20, 30)');
    assert.equal(svg.split('transparent').length - 1, 1, `the fill color shows up once: ${svg}`);
    assert.equal(svg.split('rgb(10, 20, 30)').length - 1, 1, `the border color shows up once: ${svg}`);
  });

  it('draws in the given colors only, so nothing depends on the theme background', () => {
    for (const tag of drawnTags(agentIconSvg(COLORS))) {
      const fill = attribute(tag, 'fill');
      const stroke = attribute(tag, 'stroke');
      assert.ok(fill === undefined || fill === COLORS.fill || fill === 'none', `unexpected fill in ${tag}`);
      assert.ok(stroke === undefined || stroke === COLORS.border || stroke === 'none', `unexpected stroke in ${tag}`);
    }
  });

  it('draws every bookmark color in light and dark themes in that color', () => {
    for (const color of BOOKMARK_COLORS) {
      for (const theme of ['light', 'dark'] as const) {
        const colors = iconColors(color, theme, GUTTER_DEFAULTS);
        const { fill, outline } = fillAndOutline(agentIconSvg(colors));
        assert.equal(attribute(fill, 'fill'), colors.fill, `${color} ${theme}: fill`);
        assert.equal(attribute(outline, 'stroke'), colors.border, `${color} ${theme}: border`);
      }
    }
  });

  it('differs from the ribbon icon in the same colors', () => {
    assert.notEqual(agentIconSvg(COLORS), bookmarkIconSvg(COLORS));
  });

  it('differs from the ribbon icon in every bookmark color', () => {
    for (const color of BOOKMARK_COLORS) {
      const colors = iconColors(color, 'dark', GUTTER_DEFAULTS);
      assert.notEqual(agentIconSvg(colors), bookmarkIconSvg(colors), color);
    }
  });

  it('keeps the ribbon outline, so the two icons line up in the gutter', () => {
    const [ribbon] = drawnPaths(bookmarkIconSvg(COLORS));
    assert.ok(ribbon, 'the ribbon icon has a path');
    assert.ok(
      drawnPaths(agentIconSvg(COLORS)).some((path) => path.d === ribbon.d),
      'the agent icon draws the same ribbon path as bookmarkIconSvg',
    );
  });

  it('keeps every drawn point, stroke included, inside the 0..16 view box', () => {
    const paths = drawnPaths(agentIconSvg(COLORS));
    assert.ok(paths.length > 0, 'the agent icon draws at least one path');
    for (const { d, strokeWidth } of paths) {
      const half = strokeWidth / 2;
      for (const { x, y } of pathPoints(d)) {
        assert.ok(x - half >= 0 && x + half <= 16, `x ${x} (stroke ${strokeWidth}) leaves the box in ${d}`);
        assert.ok(y - half >= 0 && y + half <= 16, `y ${y} (stroke ${strokeWidth}) leaves the box in ${d}`);
      }
    }
  });

  it('gives the same SVG for the same colors', () => {
    assert.equal(agentIconSvg({ ...COLORS }), agentIconSvg({ ...COLORS }));
  });
});
