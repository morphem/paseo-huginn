import { describe, expect, it } from "vitest";
import { resamplePcm16, toHuginnPcm } from "./resample";

function bytesOf(samples: number[]): Uint8Array {
  const buffer = new ArrayBuffer(samples.length * 2);
  const view = new DataView(buffer);
  samples.forEach((sample, i) => view.setInt16(i * 2, sample, true));
  return new Uint8Array(buffer);
}

function samplesOf(buffer: ArrayBuffer): number[] {
  const view = new DataView(buffer);
  return Array.from({ length: buffer.byteLength / 2 }, (_, i) => view.getInt16(i * 2, true));
}

describe("resamplePcm16", () => {
  it("passes audio at the same rate through", () => {
    const input = Int16Array.from([1, 2, 3]);
    expect(resamplePcm16(input, 16_000, 16_000)).toBe(input);
  });

  it("downsamples 48 kHz to 16 kHz by a factor of three", () => {
    const input = Int16Array.from([0, 300, 600, 900, 1200, 1500]);
    expect(Array.from(resamplePcm16(input, 48_000, 16_000))).toEqual([0, 900]);
  });

  it("upsamples 8 kHz to 16 kHz with linear interpolation", () => {
    const input = Int16Array.from([0, 1000, -1000]);
    expect(Array.from(resamplePcm16(input, 8_000, 16_000))).toEqual([
      0, 500, 1000, 0, -1000, -1000,
    ]);
  });

  it("keeps the duration within one sample for 44.1 kHz", () => {
    const input = new Int16Array(44_100);
    expect(Math.abs(resamplePcm16(input, 44_100, 16_000).length - 16_000)).toBeLessThanOrEqual(1);
  });

  it("refuses a rate of zero", () => {
    expect(() => resamplePcm16(Int16Array.from([1]), 0, 16_000)).toThrow(RangeError);
  });
});

describe("toHuginnPcm", () => {
  it("copies 16 kHz little-endian bytes into an exact-size buffer", () => {
    const pooled = new Uint8Array(16);
    pooled.set(bytesOf([258, -2]), 4);
    const view = pooled.subarray(4, 8);
    const frame = toHuginnPcm(view, 16_000);
    expect(frame.byteLength).toBe(4);
    expect(samplesOf(frame)).toEqual([258, -2]);
  });

  it("resamples another rate to 16 kHz int16 little-endian", () => {
    const frame = toHuginnPcm(bytesOf([0, 300, 600, 900, 1200, 1500]), 48_000);
    expect(samplesOf(frame)).toEqual([0, 900]);
  });
});
