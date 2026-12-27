// Pure-WASM PCM (24 kHz mono 16-bit LE) -> RFC 7845 Ogg Opus (.ogg) encoder
// Produces native WhatsApp Push-to-Talk Voice Notes (audio/ogg; codecs=opus)
// so mobile WhatsApp auto-downloads them with native waveform + 1x/1.5x/2x playback.

// @ts-ignore Deno URL import
import { Encoder } from "https://unpkg.com/@evan/wasm@0.0.95/target/opus/deno.js";

// Ogg CRC-32 lookup table (polynomial 0x04c11db7, non-reflected, init 0, no final XOR)
const OGG_CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let r = i << 24;
  for (let j = 0; j < 8; j++) {
    r = (r & 0x80000000) !== 0 ? ((r << 1) ^ 0x04c11db7) >>> 0 : (r << 1) >>> 0;
  }
  OGG_CRC_TABLE[i] = r >>> 0;
}

function oggCrc32(data: Uint8Array): number {
  let crc = 0;
  for (let i = 0; i < data.length; i++) {
    crc = ((crc << 8) ^ OGG_CRC_TABLE[((crc >>> 24) ^ data[i]) & 0xff]) >>> 0;
  }
  return crc >>> 0;
}

function buildOggPage(
  packets: Uint8Array[],
  headerType: number,
  granulePos: bigint,
  serial: number,
  pageSeq: number,
): Uint8Array {
  const lacing: number[] = [];
  let payloadLen = 0;
  for (const pkt of packets) {
    payloadLen += pkt.length;
    let rem = pkt.length;
    while (rem >= 255) {
      lacing.push(255);
      rem -= 255;
    }
    lacing.push(rem);
  }

  const page = new Uint8Array(27 + lacing.length + payloadLen);
  const view = new DataView(page.buffer);

  // Capture pattern "OggS"
  page[0] = 0x4f;
  page[1] = 0x67;
  page[2] = 0x67;
  page[3] = 0x53;
  page[4] = 0; // stream_structure_version
  page[5] = headerType;
  view.setBigUint64(6, granulePos, true);
  view.setUint32(14, serial >>> 0, true);
  view.setUint32(18, pageSeq >>> 0, true);
  view.setUint32(22, 0, true); // CRC placeholder
  page[26] = lacing.length;
  page.set(lacing, 27);

  let offset = 27 + lacing.length;
  for (const pkt of packets) {
    page.set(pkt, offset);
    offset += pkt.length;
  }

  const crc = oggCrc32(page);
  view.setUint32(22, crc, true);
  return page;
}

function buildOpusHead(channels: number, sampleRate: number, preSkip48k: number): Uint8Array {
  const buf = new Uint8Array(19);
  const view = new DataView(buf.buffer);
  const magic = new TextEncoder().encode("OpusHead");
  buf.set(magic, 0);
  buf[8] = 1; // version
  buf[9] = channels;
  view.setUint16(10, preSkip48k, true);
  view.setUint32(12, sampleRate, true);
  view.setInt16(16, 0, true); // output gain
  buf[18] = 0; // channel mapping family
  return buf;
}

function buildOpusTags(vendor = "ConcreteCare Emma"): Uint8Array {
  const enc = new TextEncoder();
  const vendorBytes = enc.encode(vendor);
  const buf = new Uint8Array(8 + 4 + vendorBytes.length + 4);
  const view = new DataView(buf.buffer);
  buf.set(enc.encode("OpusTags"), 0);
  view.setUint32(8, vendorBytes.length, true);
  buf.set(vendorBytes, 12);
  view.setUint32(12 + vendorBytes.length, 0, true); // 0 user comments
  return buf;
}

/**
 * Encode raw 16-bit signed little-endian mono PCM (default 24 kHz from Gemini TTS `audio/l16`)
 * into a complete RFC 7845 Ogg Opus (.ogg) byte array suitable for WhatsApp native voice notes.
 */
export function encodePcm16MonoToOggOpus(pcmBytes: Uint8Array, sampleRate = 24000): Uint8Array {
  const encoder = new Encoder({ channels: 1, sample_rate: sampleRate, application: "voip" });
  encoder.signal = "voice";
  encoder.bitrate = 32000;
  encoder.vbr = true;

  // 20ms frame size: 480 samples (960 bytes) at 24 kHz; always 960 samples at 48 kHz granule clock
  const frameSamples = Math.round(sampleRate * 0.02);
  const frameBytes = frameSamples * 2;
  const granulePerFrame = 960n; // 20ms at 48 kHz (RFC 7845 always uses 48 kHz granule clock)
  const preSkip48k = Math.round((encoder.lookahead || 156) * (48000 / sampleRate));

  const serial = 0x454d4d41; // "EMMA"
  const pages: Uint8Array[] = [];
  let pageSeq = 0;

  // Page 0: OpusHead (BOS)
  pages.push(buildOggPage([buildOpusHead(1, sampleRate, preSkip48k)], 0x02, 0n, serial, pageSeq++));
  // Page 1: OpusTags
  pages.push(buildOggPage([buildOpusTags("ConcreteCare Emma")], 0x00, 0n, serial, pageSeq++));

  // Encode PCM in 20ms frames, grouping ~40 frames (0.8s) per Ogg page (well under 255 lacing limit)
  const opusPackets: Uint8Array[] = [];
  for (let offset = 0; offset < pcmBytes.length; offset += frameBytes) {
    let frame: Uint8Array;
    if (offset + frameBytes <= pcmBytes.length) {
      frame = pcmBytes.subarray(offset, offset + frameBytes);
    } else {
      frame = new Uint8Array(frameBytes);
      frame.set(pcmBytes.subarray(offset));
    }
    const encoded: Uint8Array = encoder.encode(frame);
    // Copy out of shared WASM buffer before next encode() call
    opusPackets.push(new Uint8Array(encoded));
  }

  const packetsPerPage = 40;
  let granule = BigInt(preSkip48k);
  for (let i = 0; i < opusPackets.length; i += packetsPerPage) {
    const chunk = opusPackets.slice(i, i + packetsPerPage);
    const isLast = i + packetsPerPage >= opusPackets.length;
    granule += BigInt(chunk.length) * granulePerFrame;
    pages.push(buildOggPage(chunk, isLast ? 0x04 : 0x00, granule, serial, pageSeq++));
  }

  let totalLen = 0;
  for (const p of pages) totalLen += p.length;
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const p of pages) {
    out.set(p, pos);
    pos += p.length;
  }
  return out;
}

export function base64ToUint8Array(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}
