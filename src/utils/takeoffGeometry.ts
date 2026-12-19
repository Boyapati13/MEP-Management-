export type TakeoffPoint = { x: number; y: number };
export type TakeoffKind = 'length' | 'area' | 'count';
export type TakeoffScale = { aspect_ratio: number; metres_per_height: number };

export function readTakeoffPoints(input: unknown): TakeoffPoint[] {
  if (!Array.isArray(input) || input.length === 0 || input.length > 120) {
    throw new RangeError('Select between 1 and 120 points.');
  }
  return input.map((point) => {
    if (!point || typeof point.x !== 'number' || typeof point.y !== 'number'
      || !Number.isFinite(point.x) || !Number.isFinite(point.y)
      || point.x < 0 || point.x > 1 || point.y < 0 || point.y > 1) {
      throw new RangeError('Every point must be on the drawing.');
    }
    return { x: point.x, y: point.y };
  });
}

function distance(a: TakeoffPoint, b: TakeoffPoint, aspect: number) {
  return Math.hypot((b.x - a.x) * aspect, b.y - a.y);
}

export function calibrateTakeoff(points: TakeoffPoint[], aspect: number, metres: number): TakeoffScale {
  if (points.length !== 2 || !Number.isFinite(aspect) || aspect < 0.02 || aspect > 50
    || !Number.isFinite(metres) || metres <= 0 || metres > 10000) {
    throw new RangeError('Select two points and enter a valid reference distance in metres.');
  }
  const span = distance(points[0], points[1], aspect);
  if (span < 0.0001) throw new RangeError('Choose reference points farther apart.');
  return { aspect_ratio: aspect, metres_per_height: metres / span };
}

export function measureTakeoff(kind: TakeoffKind, points: TakeoffPoint[], scale: TakeoffScale | null) {
  if (kind === 'count') return { quantity: points.length, unit: 'ea' };
  if (!scale) throw new RangeError('Calibrate this drawing page before measuring length or area.');
  if (points.length < (kind === 'area' ? 3 : 2)) {
    throw new RangeError(kind === 'area' ? 'Select at least three boundary points.' : 'Select at least two points.');
  }

  let total = 0;
  if (kind === 'length') {
    for (let i = 1; i < points.length; i++) total += distance(points[i - 1], points[i], scale.aspect_ratio);
    total *= scale.metres_per_height;
  } else {
    assertSimplePolygon(points);
    for (let i = 0; i < points.length; i++) {
      const a = points[i];
      const b = points[(i + 1) % points.length];
      total += a.x * b.y - b.x * a.y;
    }
    total = Math.abs(total) / 2 * scale.aspect_ratio * scale.metres_per_height ** 2;
  }
  const quantity = Math.round(total * 1000) / 1000;
  if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 1e9) {
    throw new RangeError('The measured quantity is outside the supported range.');
  }
  return { quantity, unit: kind === 'area' ? 'm²' : 'm' };
}

function assertSimplePolygon(points: TakeoffPoint[]) {
  const orient = (a: TakeoffPoint, b: TakeoffPoint, c: TakeoffPoint) =>
    (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  const onSegment = (a: TakeoffPoint, b: TakeoffPoint, c: TakeoffPoint) =>
    Math.min(a.x, b.x) <= c.x && c.x <= Math.max(a.x, b.x)
    && Math.min(a.y, b.y) <= c.y && c.y <= Math.max(a.y, b.y);
  const n = points.length;
  for (let i = 0; i < n; i++) {
    const a = points[i];
    const b = points[(i + 1) % n];
    if (a.x === b.x && a.y === b.y) throw new RangeError('Use distinct boundary points.');
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      const c = points[j];
      const d = points[(j + 1) % n];
      const abc = orient(a, b, c);
      const abd = orient(a, b, d);
      const cda = orient(c, d, a);
      const cdb = orient(c, d, b);
      if ((abc * abd < 0 && cda * cdb < 0)
        || (abc === 0 && onSegment(a, b, c)) || (abd === 0 && onSegment(a, b, d))
        || (cda === 0 && onSegment(c, d, a)) || (cdb === 0 && onSegment(c, d, b))) {
        throw new RangeError('The area boundary crosses or touches itself.');
      }
    }
  }
}
