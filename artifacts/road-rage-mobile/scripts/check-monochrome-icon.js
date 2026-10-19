#!/usr/bin/env node

/**
 * Ensures the Android themed icon has a transparent background. Android 13
 * applies the user's accent colour to opaque monochrome icon pixels, so a
 * solid-background replacement would render as a coloured square.
 */
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");

const iconPath = path.join(
  __dirname,
  "..",
  "assets",
  "images",
  "icon-monochrome.png",
);
const MIN_TRANSPARENT_RATIO = 0.3;
const PNG_SIGNATURE = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);

function fail(message) {
  console.error(`Themed icon check failed: ${message}`);
  process.exit(1);
}

function paeth(left, above, upperLeft) {
  const prediction = left + above - upperLeft;
  const leftDistance = Math.abs(prediction - left);
  const aboveDistance = Math.abs(prediction - above);
  const upperLeftDistance = Math.abs(prediction - upperLeft);

  if (leftDistance <= aboveDistance && leftDistance <= upperLeftDistance) {
    return left;
  }
  return aboveDistance <= upperLeftDistance ? above : upperLeft;
}

function unfilterRows(data, width, height, bytesPerPixel) {
  const rowLength = width * bytesPerPixel;
  const expectedLength = height * (rowLength + 1);
  if (data.length !== expectedLength) {
    fail(
      `could not decode its pixel data (expected ${expectedLength} bytes, got ${data.length}).`,
    );
  }

  const pixels = Buffer.alloc(height * rowLength);
  let sourceOffset = 0;

  for (let row = 0; row < height; row += 1) {
    const filter = data[sourceOffset++];
    const rowOffset = row * rowLength;
    const previousRowOffset = rowOffset - rowLength;

    for (let column = 0; column < rowLength; column += 1) {
      const value = data[sourceOffset++];
      const left = column >= bytesPerPixel ? pixels[rowOffset + column - bytesPerPixel] : 0;
      const above = row > 0 ? pixels[previousRowOffset + column] : 0;
      const upperLeft =
        row > 0 && column >= bytesPerPixel
          ? pixels[previousRowOffset + column - bytesPerPixel]
          : 0;

      if (filter === 0) pixels[rowOffset + column] = value;
      else if (filter === 1) pixels[rowOffset + column] = (value + left) & 0xff;
      else if (filter === 2) pixels[rowOffset + column] = (value + above) & 0xff;
      else if (filter === 3) pixels[rowOffset + column] = (value + Math.floor((left + above) / 2)) & 0xff;
      else if (filter === 4) pixels[rowOffset + column] = (value + paeth(left, above, upperLeft)) & 0xff;
      else fail(`uses unknown PNG filter type ${filter}.`);
    }
  }

  return pixels;
}

const png = fs.readFileSync(iconPath);
if (!png.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) {
  fail("assets/images/icon-monochrome.png is not a PNG file.");
}

let offset = PNG_SIGNATURE.length;
let header;
const compressedParts = [];

while (offset < png.length) {
  const length = png.readUInt32BE(offset);
  const type = png.toString("ascii", offset + 4, offset + 8);
  const chunk = png.subarray(offset + 8, offset + 8 + length);
  offset += length + 12;

  if (type === "IHDR") header = chunk;
  if (type === "IDAT") compressedParts.push(chunk);
  if (type === "IEND") break;
}

if (!header || header.length !== 13 || compressedParts.length === 0) {
  fail("is missing required PNG image data.");
}

const width = header.readUInt32BE(0);
const height = header.readUInt32BE(4);
const bitDepth = header[8];
const colorType = header[9];
const interlaceMethod = header[12];

if (!width || !height) fail("has invalid image dimensions.");
if (interlaceMethod !== 0) fail("uses interlacing, which this asset check does not support.");

const alphaChannelByColorType = { 4: 1, 6: 3 };
const channelCountByColorType = { 4: 2, 6: 4 };
const alphaChannel = alphaChannelByColorType[colorType];
const channelCount = channelCountByColorType[colorType];

if (alphaChannel === undefined || channelCount === undefined) {
  fail(
    "has no alpha channel. The monochrome themed icon must retain a transparent background, not a solid one.",
  );
}
if (bitDepth !== 8 && bitDepth !== 16) {
  fail(`uses unsupported ${bitDepth}-bit alpha samples.`);
}

const bytesPerSample = bitDepth / 8;
const bytesPerPixel = channelCount * bytesPerSample;
const pixels = unfilterRows(
  zlib.inflateSync(Buffer.concat(compressedParts)),
  width,
  height,
  bytesPerPixel,
);

let transparentPixels = 0;
for (let pixelOffset = 0; pixelOffset < pixels.length; pixelOffset += bytesPerPixel) {
  const alphaOffset = pixelOffset + alphaChannel * bytesPerSample;
  const isTransparent =
    bytesPerSample === 1
      ? pixels[alphaOffset] === 0
      : pixels[alphaOffset] === 0 && pixels[alphaOffset + 1] === 0;
  if (isTransparent) transparentPixels += 1;
}

const totalPixels = width * height;
const transparentRatio = transparentPixels / totalPixels;
if (transparentRatio < MIN_TRANSPARENT_RATIO) {
  fail(
    `only ${(transparentRatio * 100).toFixed(1)}% of pixels are fully transparent; at least 30% is required to prevent Android 13 from rendering a solid accent-coloured square.`,
  );
}

console.log(
  `Themed icon check passed: ${(transparentRatio * 100).toFixed(1)}% of ${totalPixels.toLocaleString()} pixels are fully transparent.`,
);