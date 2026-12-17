import assert from 'node:assert/strict';
import { createRoadMarkings } from './road-markings.mjs';

const road = points => ({ pts: points, width: 80, dashed: true });
const plan = createRoadMarkings([road([[0, 0], [100, 0], [200, 0]])], null);
const ranges = [];
for (const segment of plan.segments) {
  const last = ranges[ranges.length - 1];
  if (last && Math.abs(last[1] - segment.start[0]) < 1e-7) last[1] = segment.end[0];
  else ranges.push([segment.start[0], segment.end[0]]);
}
assert.deepEqual(ranges, [[0, 46], [86, 132], [172, 200]], 'dash phase must continue over a road vertex');

const junction = createRoadMarkings([
  road([[0, 0], [400, 0]]),
  road([[200, -150], [200, 0]])
], null);
assert.ok(junction.segments.some(segment => segment.roadIndex === 0 && segment.end[0] < 150));
assert.ok(junction.segments.some(segment => segment.roadIndex === 0 && segment.start[0] > 250));
assert.ok(junction.segments.every(segment => {
  if (segment.roadIndex !== 0) return true;
  return segment.end[0] < 152 || segment.start[0] > 248;
}), 'junction pavement must have a clear marking gap');

const diagonal = createRoadMarkings(
  [road([[0, 0], [1000, 200]])],
  { x: 800, y: 0, w: 200, h: 300 }
);
assert.equal(diagonal.arrows.length, 4);
for (const arrow of diagonal.arrows) {
  assert.ok(Math.abs(arrow.y - arrow.x * 0.2) < 1e-8, 'exit guide must follow the actual centerline');
  assert.ok(Math.abs(arrow.angle - Math.atan2(200, 1000)) < 1e-8);
}
assert.ok(diagonal.segments.every(segment => segment.end[0] < diagonal.exitArea.left),
  'arrows replace the centerline within their reserved approach');

console.log('4 road-marking geometry checks passed');
