/**
 * (c) 2026, Micro:bit Educational Foundation and contributors
 *
 * SPDX-License-Identifier: MIT
 */
import { describe, expect, it } from "vitest";
import { DashedLineDrawer, trimLineStart } from "./LiveGraph";

type Point = [number, number];

/**
 * Records the dashes a DashedLineDrawer draws, one array of points per sub-path.
 */
const recordingContext = () => {
  const dashes: Point[][] = [];
  const ctx = {
    moveTo: (x: number, y: number) => dashes.push([[x, y]]),
    lineTo: (x: number, y: number) => dashes[dashes.length - 1].push([x, y]),
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, dashes };
};

const draw = (points: Point[], pattern: number[], phase: number) => {
  const { ctx, dashes } = recordingContext();
  const drawer = new DashedLineDrawer(ctx, pattern, phase);
  drawer.moveTo(...points[0]);
  for (const p of points.slice(1)) drawer.lineTo(...p);
  return dashes;
};

const inkedLength = (dashes: number[][][]) =>
  dashes.reduce(
    (sum, d) =>
      sum +
      d
        .slice(1)
        .reduce(
          (len, [x, y], i) => len + Math.hypot(x - d[i][0], y - d[i][1]),
          0
        ),
    0
  );

const round = (dashes: Point[][]) =>
  dashes.map((d) => d.map(([x, y]) => [+x.toFixed(6), +y.toFixed(6)]));

describe("DashedLineDrawer", () => {
  it("dashes a straight line", () => {
    expect(
      draw(
        [
          [0, 0],
          [25, 0],
        ],
        [10, 5],
        0
      )
    ).toEqual([
      [
        [0, 0],
        [10, 0],
      ],
      [
        [15, 0],
        [25, 0],
      ],
    ]);
  });

  it("starts part way through the pattern given a phase", () => {
    expect(
      draw(
        [
          [0, 0],
          [20, 0],
        ],
        [10, 5],
        12
      )
    ).toEqual([
      [
        [3, 0],
        [13, 0],
      ],
      [
        [18, 0],
        [20, 0],
      ],
    ]);
  });

  it("continues a dash across vertices so it gets a join", () => {
    expect(
      draw(
        [
          [0, 0],
          [3, 0],
          [3, 4],
          [3, 20],
        ],
        [10, 5],
        0
      )
    ).toEqual([
      [
        [0, 0],
        [3, 0],
        [3, 4],
        [3, 7],
      ],
      [
        [3, 12],
        [3, 20],
      ],
    ]);
  });

  it("ignores zero-length segments", () => {
    expect(
      draw(
        [
          [0, 0],
          [0, 0],
          [4, 0],
          [4, 0],
        ],
        [2, 2],
        0
      )
    ).toEqual([
      [
        [0, 0],
        [2, 0],
      ],
    ]);
  });

  it("keeps dashes in place when the start of the line is removed and the phase advanced by its length", () => {
    // Noisy, bursty data: vertical zigzags with no horizontal movement.
    const points: Point[] = [
      [0, 50],
      [0, 40],
      [0, 60],
      [7, 45],
      [7, 55],
      [7, 41],
      [14, 70],
      [14, 30],
      [21, 50],
      [28, 52],
    ];
    const pattern = [10, 5];
    const full = round(draw(points, pattern, 3));

    const fullPoints = new Set(full.flat().map((p) => p.join()));

    let phase = 3;
    for (let removed = 1; removed < points.length - 1; removed++) {
      const [ax, ay] = points[removed - 1];
      const [bx, by] = points[removed];
      phase += Math.hypot(bx - ax, by - ay);
      const rest = round(draw(points.slice(removed), pattern, phase));
      // Every dash drawn from the shorter line must lie on the full line's
      // dashes, so nothing appears to move...
      for (const p of rest.flat()) {
        expect(fullPoints).toContain(p.join());
      }
      // ...and none may be missing: the dashes before the cut plus those
      // after it add up to the whole.
      const prefix = draw(points.slice(0, removed + 1), pattern, 3);
      expect(inkedLength(prefix) + inkedLength(rest)).toBeCloseTo(
        inkedLength(full),
        4
      );
    }
  });

  it("repeats an odd-length pattern like setLineDash", () => {
    expect(
      draw(
        [
          [0, 0],
          [12, 0],
        ],
        [3],
        0
      )
    ).toEqual([
      [
        [0, 0],
        [3, 0],
      ],
      [
        [6, 0],
        [9, 0],
      ],
    ]);
  });
});

describe("trimLineStart", () => {
  it("leaves a segment that starts on screen alone", () => {
    expect(trimLineStart(5, 1, 20, 2, -2)).toEqual({ x: 5, y: 1, trimmed: 0 });
  });

  it("leaves a segment that ends off screen alone", () => {
    expect(trimLineStart(-50, 1, -10, 2, -2)).toEqual({
      x: -50,
      y: 1,
      trimmed: 0,
    });
  });

  it("moves the start along the segment to minX", () => {
    // A 3-4-5 triangle scaled by 10, cut a quarter of the way along.
    const start = trimLineStart(-32, 0, 8, 30, -22);
    expect(start.x).toBe(-22);
    expect(start.y).toBeCloseTo(7.5);
    expect(start.trimmed).toBeCloseTo(12.5);
  });

  it("draws the same visible dashes as the untrimmed line", () => {
    const points: Point[] = [
      [-100003, 40],
      [5, 60],
      [12, 45],
      [30, 50],
    ];
    const pattern = [2, 2];
    const phase = 1.5;
    const minX = -2;
    const start = trimLineStart(...points[0], ...points[1], minX);
    const trimmed = draw(
      [[start.x, start.y], ...points.slice(1)],
      pattern,
      phase + start.trimmed
    );
    // Only the parts of the full line's dashes to the right of minX show.
    const visible = draw(points, pattern, phase).filter((d) =>
      d.some(([x]) => x > minX)
    );
    expect(trimmed.length).toBeLessThan(20);
    expect(round(trimmed).slice(1)).toEqual(round(visible).slice(1));
    // The first dash may be cut at minX; check it ends in the same place.
    const lastPoint = (dash: number[][]) => dash[dash.length - 1];
    expect(lastPoint(round(trimmed)[0])).toEqual(lastPoint(round(visible)[0]));
  });
});
