/**
 * A phone's photo made small enough to send, in the browser: a JPEG at most `maxSide` across,
 * turned the way it was taken. The weekly email's photos and the "Bought at a store" page use it.
 */
export async function shrinkPhoto(file: File, maxSide: number, quality = 0.85): Promise<{ blob: Blob; w: number; h: number }> {
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new Error(`${file.name} is in a format this browser can’t open. On an iPhone, pick it in Safari; on a computer, save it as a JPEG first.`);
  }
  const k = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * k);
  const h = Math.round(bmp.height * k);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  canvas.getContext('2d')!.drawImage(bmp, 0, 0, w, h);
  bmp.close();
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', quality));
  if (!blob) throw new Error(`${file.name} couldn’t be made ready to upload.`);
  return { blob, w, h };
}

/** A file or blob as base64, read in pieces so a big one doesn't overflow the call stack. */
export async function base64Of(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

/**
 * The photo as base64 JPEG of at most `maxChars` characters (a server's limit): smaller and
 * softer each try until it fits.
 */
export async function photoAsBase64(file: File, maxChars: number): Promise<{ type: 'image/jpeg'; data: string }> {
  for (const [side, quality] of [[1400, 0.8], [1200, 0.72], [1000, 0.65], [800, 0.6]] as const) {
    const data = await base64Of((await shrinkPhoto(file, side, quality)).blob);
    if (data.length <= maxChars) return { type: 'image/jpeg', data };
  }
  throw new Error(`${file.name} is too big to send, even made smaller. Take it again.`);
}
