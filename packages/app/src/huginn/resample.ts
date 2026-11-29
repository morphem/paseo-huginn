import { HUGINN_SAMPLE_RATE } from "./listen-protocol";

// Huginn takes 16 kHz mono 16-bit little-endian PCM. The Android capture
// (`expo-two-way-audio` AudioEngine.kt, SAMPLE_RATE) and the web capture already give 16 kHz,
// so `toHuginnPcm` passes them through. A capture at another rate is resampled here.

/** Linear-interpolation resample of mono int16 samples. */
export function resamplePcm16(
  input: Int16Array,
  inputRate: number,
  outputRate: number,
): Int16Array {
  if (inputRate <= 0 || outputRate <= 0) {
    throw new RangeError(`Sample rates must be positive: ${inputRate} -> ${outputRate}`);
  }
  if (inputRate === outputRate || input.length === 0) {
    return input;
  }
  const ratio = inputRate / outputRate;
  const outputLength = Math.max(1, Math.round(input.length / ratio));
  const output = new Int16Array(outputLength);
  for (let i = 0; i < outputLength; i++) {
    const position = i * ratio;
    const i0 = Math.min(input.length - 1, Math.floor(position));
    const i1 = Math.min(input.length - 1, i0 + 1);
    const fraction = position - i0;
    output[i] = Math.round(input[i0] * (1 - fraction) + input[i1] * fraction);
  }
  return output;
}

function readPcm16(bytes: Uint8Array): Int16Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const samples = new Int16Array(Math.floor(bytes.byteLength / 2));
  for (let i = 0; i < samples.length; i++) {
    samples[i] = view.getInt16(i * 2, true);
  }
  return samples;
}

function writePcm16(samples: Int16Array): ArrayBuffer {
  const buffer = new ArrayBuffer(samples.length * 2);
  const view = new DataView(buffer);
  for (let i = 0; i < samples.length; i++) {
    view.setInt16(i * 2, samples[i], true);
  }
  return buffer;
}

/**
 * One capture chunk (int16 LE bytes at `inputRate`) → one binary frame for Huginn. The frame is
 * an exact-size copy: RN's `send` of a view sends the whole underlying buffer.
 */
export function toHuginnPcm(bytes: Uint8Array, inputRate: number): ArrayBuffer {
  if (inputRate === HUGINN_SAMPLE_RATE) {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    return copy.buffer;
  }
  return writePcm16(resamplePcm16(readPcm16(bytes), inputRate, HUGINN_SAMPLE_RATE));
}
