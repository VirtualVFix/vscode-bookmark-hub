// The agent bookmark's gutter icon (plan part 6): the ribbon with a sparkle in its top right corner, drawn in the
// bookmark's colors in the same 16 by 16 box. Checked through the SVG's attributes, not rendered pixels.
import * as assert from 'node:assert/strict';
import { agentIconSvg, bookmarkIconSvg, iconColors, type IconColors } from '../../../src/core/icons';
import { BOOKMARK_COLORS } from '../../../src/model';

const COLORS: IconColors = { fill: '#3794FF', border: '#112233' };
const GUTTER_DEFAULTS: IconColors = { fill: '#157EFB', border: '#157EFB' };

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

/** The SVG without its `<defs>`: what is drawn, as opposed to masks and other helpers. */
function drawnPart(svg: string): string {
  return svg.replace(/<defs>[\s\S]*?<\/defs>/g, '');
}

/** Every element tag of the drawn part, like `<path d="..." fill="..."/>`. */
function drawnTags(svg: string): string[] {
  return [...drawnPart(svg).matchAll(/<(?!\/)[a-zA-Z][^>]*>/g)].map((match) => match[0]).filter((tag) => !tag.startsWith('<svg'));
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

describe('agentIconSvg', () => {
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

  it('fills and strokes its shapes with the given fill and border colors', () => {
    const tags = drawnTags(agentIconSvg(COLORS));
    assert.ok(tags.some((tag) => attribute(tag, 'fill') === COLORS.fill), `no shape filled with ${COLORS.fill}: ${tags.join(' ')}`);
    assert.ok(tags.some((tag) => attribute(tag, 'stroke') === COLORS.border), `no shape stroked with ${COLORS.border}: ${tags.join(' ')}`);
  });

  it('draws in the given colors only, so nothing depends on the theme background', () => {
    for (const tag of drawnTags(agentIconSvg(COLORS))) {
      const fill = attribute(tag, 'fill');
      const stroke = attribute(tag, 'stroke');
      assert.ok(fill === undefined || fill === COLORS.fill || fill === 'none', `unexpected fill in ${tag}`);
      assert.ok(stroke === undefined || stroke === COLORS.border || stroke === 'none', `unexpected stroke in ${tag}`);
    }
  });

  it('uses a different fill and border when they differ, not one for both', () => {
    const svg = agentIconSvg({ fill: 'transparent', border: 'rgb(10, 20, 30)' });
    assert.match(svg, /fill="transparent"/);
    assert.match(svg, /stroke="rgb\(10, 20, 30\)"/);
    assert.doesNotMatch(drawnPart(svg), /fill="rgb\(10, 20, 30\)"/);
  });

  it('draws every bookmark color in light and dark themes in that color', () => {
    for (const color of BOOKMARK_COLORS) {
      for (const theme of ['light', 'dark'] as const) {
        const colors = iconColors(color, theme, GUTTER_DEFAULTS);
        const svg = agentIconSvg(colors);
        assert.ok(svg.includes(`fill="${colors.fill}"`), `${color} ${theme}: fill ${colors.fill} missing`);
        assert.ok(svg.includes(`stroke="${colors.border}"`), `${color} ${theme}: border ${colors.border} missing`);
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

  it('adds a shape the ribbon icon does not have', () => {
    const ribbonPaths = new Set(drawnPaths(bookmarkIconSvg(COLORS)).map((path) => path.d));
    assert.ok(
      drawnPaths(agentIconSvg(COLORS)).some((path) => !ribbonPaths.has(path.d)),
      'the agent icon draws something besides the ribbon',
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
