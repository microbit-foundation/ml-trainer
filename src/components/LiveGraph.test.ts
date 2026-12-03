/**
 * (c) 2026, Micro:bit Educational Foundation and contributors
 *
 * SPDX-License-Identifier: MIT
 */
import { describe, expect, it } from "vitest";
import { Dasher } from "./LiveGraph";

type Point = [number, number];

/**
 * Records the dashes a Dasher draws, one array of points per sub-path.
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
  const dasher = new Dasher(ctx, pattern, phase);
  dasher.moveTo(...points[0]);
  for (const p of points.slice(1)) dasher.lineTo(...p);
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

describe("Dasher", () => {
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
