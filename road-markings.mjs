// Road paint uses one centerline description per physical branch.
// Navigation corridors may share a tail; visual road definitions should stop at their junction.
const DASH_LENGTH = 46;
const GAP_LENGTH = 40;
const PERIOD = DASH_LENGTH + GAP_LENGTH;

function distanceToSegment(point, start, end) {
  const dx = end[0] - start[0];
  const dy = end[1] - start[1];
  const squared = dx * dx + dy * dy;
  const t = squared === 0 ? 0 : Math.max(0, Math.min(1,
    ((point[0] - start[0]) * dx + (point[1] - start[1]) * dy) / squared));
  return Math.hypot(point[0] - start[0] - dx * t, point[1] - start[1] - dy * t);
}

function pointAlong(points, distance) {
  let remaining = Math.max(0, distance);
  for (let index = 1; index < points.length; index++) {
    const start = points[index - 1];
    const end = points[index];
    const length = Math.hypot(end[0] - start[0], end[1] - start[1]);
    if (length < 0.000001) continue;
    if (remaining <= length || index === points.length - 1) {
      const t = Math.min(1, remaining / length);
      return {
        x: start[0] + (end[0] - start[0]) * t,
        y: start[1] + (end[1] - start[1]) * t,
        angle: Math.atan2(end[1] - start[1], end[0] - start[0])
      };
    }
    remaining -= length;
  }
  return null;
}

function exitGuide(roads, zone) {
  if (!zone) return { arrows: [], area: null };
  const road = roads.find(candidate => {
    const last = candidate.pts[candidate.pts.length - 1];
    return !candidate.faint && last && last[0] >= zone.x && last[0] <= zone.x + zone.w &&
      last[1] >= zone.y && last[1] <= zone.y + zone.h;
  });
  if (!road) return { arrows: [], area: null };

  let travelled = 0;
  let entranceDistance = null;
  for (let index = 1; index < road.pts.length; index++) {
    const start = road.pts[index - 1];
    const end = road.pts[index];
    const length = Math.hypot(end[0] - start[0], end[1] - start[1]);
    if (end[0] > start[0] && start[0] <= zone.x && end[0] >= zone.x) {
      const t = (zone.x - start[0]) / (end[0] - start[0]);
      const y = start[1] + (end[1] - start[1]) * t;
      if (y >= zone.y && y <= zone.y + zone.h) entranceDistance = travelled + length * t;
    }
    travelled += length;
  }
  if (entranceDistance === null) return { arrows: [], area: null };
  const arrows = [90, 180, 270, 360].map(offset => pointAlong(road.pts, entranceDistance - offset));
  const entrance = pointAlong(road.pts, entranceDistance);
  return {
    arrows,
    area: {
      left: Math.min(...arrows.map(arrow => arrow.x)) - 50,
      right: zone.x + zone.w,
      top: Math.min(entrance.y, ...arrows.map(arrow => arrow.y)) - 70,
      bottom: Math.max(entrance.y, ...arrows.map(arrow => arrow.y)) + 70
    }
  };
}

function markingIsClear(start, end, roadIndex, roads, guide) {
  const samples = [start, [(start[0] + end[0]) / 2, (start[1] + end[1]) / 2], end];
  if (guide.area && samples.some(([x, y]) =>
    x >= guide.area.left && x <= guide.area.right && y >= guide.area.top && y <= guide.area.bottom)) {
    return false;
  }
  for (let otherIndex = 0; otherIndex < roads.length; otherIndex++) {
    if (otherIndex === roadIndex) continue;
    const other = roads[otherIndex];
    for (let index = 1; index < other.pts.length; index++) {
      const a = other.pts[index - 1];
      const b = other.pts[index];
      // Shared or near-identical centerlines have one owner.
      const coincident = distanceToSegment(start, a, b) < 0.5 && distanceToSegment(end, a, b) < 0.5;
      if (coincident) {
        if (otherIndex < roadIndex) return false;
        continue;
      }
      // Leave the paved intersection clear instead of painting crossing centerlines.
      if (samples.some(point => distanceToSegment(point, a, b) < other.width / 2 + 8)) return false;
    }
  }
  return true;
}

export function createRoadMarkings(roads, zone) {
  const guide = exitGuide(roads, zone);
  const segments = [];
  roads.forEach((road, roadIndex) => {
    if (road.faint) return;
    let travelled = 0;
    for (let index = 1; index < road.pts.length; index++) {
      const start = road.pts[index - 1];
      const end = road.pts[index];
      const dx = end[0] - start[0];
      const dy = end[1] - start[1];
      const length = Math.hypot(dx, dy);
      if (length < 0.000001) continue;
      const finish = travelled + length;
      for (let dash = Math.floor(travelled / PERIOD); dash * PERIOD < finish; dash++) {
        const from = Math.max(travelled, dash * PERIOD);
        const to = Math.min(finish, dash * PERIOD + DASH_LENGTH);
        if (to - from < 0.000001) continue;
        const a = [start[0] + dx * (from - travelled) / length, start[1] + dy * (from - travelled) / length];
        const b = [start[0] + dx * (to - travelled) / length, start[1] + dy * (to - travelled) / length];
        if (markingIsClear(a, b, roadIndex, roads, guide)) segments.push({ start: a, end: b, roadIndex });
      }
      travelled = finish;
    }
  });
  return { segments, arrows: guide.arrows, exitArea: guide.area };
}
