// The design rules, read straight from the screens' code.
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { GAPS, RADIUS, TEXT_SIZES } from '../sizes';

const root = join(__dirname, '..');
const lines = readdirSync(root)
  .filter((file) => file.endsWith('.tsx'))
  .flatMap((file) => readFileSync(join(root, file), 'utf8').split('\n').map((line, i) => ({ at: `${file}:${i + 1}`, line })));

const offScale = (property: RegExp, allowed: (value: number, line: string) => boolean) =>
  lines.flatMap(({ at, line }) => [...line.matchAll(property)].filter((found) => !allowed(Number(found[1]), line)).map((found) => `${at} ${found[0]}`));

test('text comes in a fixed list of sizes', () => {
  expect(offScale(/fontSize: (\d+)/g, (size) => TEXT_SIZES.includes(size))).toEqual([]);
});

test('gaps come from the spacing steps', () => {
  expect(offScale(/\bgap: (\d+)/g, (gap) => GAPS.includes(gap))).toEqual([]);
});

test('corners are one of the four, or fully round', () => {
  const round = (radius: number, line: string) => [...line.matchAll(/\b(?:width|height): (\d+)/g)].some((side) => Math.round(Number(side[1]) / 2) === radius);
  // 22 is the 44 pill; 40 is the soft patch behind the name on the sign-in page
  const named = [...Object.values(RADIUS), 22, 40];
  expect(offScale(/Radius: (\d+)/g, (radius, line) => /shadowRadius/.test(line) || named.includes(radius) || round(radius, line))).toEqual([]);
});

test('red, dark ink and the dimming are each named in one place', () => {
  expect(lines.filter(({ line }) => /#b3372f|#ff8a80|#161513|#00000080|#00000099|rgba\(0,0,0/.test(line)).map(({ at }) => at)).toEqual([]);
});
