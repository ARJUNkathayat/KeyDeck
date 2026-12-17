type TesseractWorker = Awaited<ReturnType<typeof import("tesseract.js")["createWorker"]>>;

let ocrWorkerPromise: Promise<TesseractWorker> | null = null;

async function getOcrWorker(): Promise<TesseractWorker> {
  if (!ocrWorkerPromise) {
    ocrWorkerPromise = (async () => {
      const { createWorker } = await import("tesseract.js");
      return createWorker("eng");
    })().catch((err) => {
      ocrWorkerPromise = null;
      throw err;
    });
  }
  return ocrWorkerPromise;
}

export interface PixelBuffer {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

/**
 * Pure bilinear 2x upscaler for RGBA pixel buffers.
 */
export function upscaleRgba2x(
  src: Uint8ClampedArray,
  width: number,
  height: number
): PixelBuffer {
  const dstW = width * 2;
  const dstH = height * 2;
  const dst = new Uint8ClampedArray(dstW * dstH * 4);

  for (let y = 0; y < dstH; y += 1) {
    const sy = Math.min(height - 1, y * 0.5);
    const y0 = Math.floor(sy);
    const y1 = Math.min(height - 1, y0 + 1);
    const fy = sy - y0;

    for (let x = 0; x < dstW; x += 1) {
      const sx = Math.min(width - 1, x * 0.5);
      const x0 = Math.floor(sx);
      const x1 = Math.min(width - 1, x0 + 1);
      const fx = sx - x0;

      const i00 = (y0 * width + x0) * 4;
      const i10 = (y0 * width + x1) * 4;
      const i01 = (y1 * width + x0) * 4;
      const i11 = (y1 * width + x1) * 4;
      const di = (y * dstW + x) * 4;

      for (let c = 0; c < 4; c += 1) {
        const top = src[i00 + c] * (1 - fx) + src[i10 + c] * fx;
        const bot = src[i01 + c] * (1 - fx) + src[i11 + c] * fx;
        dst[di + c] = Math.round(top * (1 - fy) + bot * fy);
      }
    }
  }

  return { data: dst, width: dstW, height: dstH };
}

/**
 * Preprocesses an image pixel buffer before OCR:
 * 1) 2x upscale when width < 800px
 * 2) Grayscale conversion (BT.601 luminance)
 * 3) Contrast normalization via 2nd-98th percentile stretching
 */
export function preprocessImagePixels(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): PixelBuffer {
  const scaled =
    width < 800
      ? upscaleRgba2x(rgba, width, height)
      : { data: new Uint8ClampedArray(rgba), width, height };

  const totalPixels = scaled.width * scaled.height;
  if (totalPixels === 0) return scaled;

  const luma = new Uint8Array(totalPixels);
  const hist = new Uint32Array(256);

  for (let i = 0; i < totalPixels; i += 1) {
    const off = i * 4;
    const y = Math.round(
      0.299 * scaled.data[off] +
        0.587 * scaled.data[off + 1] +
        0.114 * scaled.data[off + 2]
    );
    luma[i] = y;
    hist[y] += 1;
  }

  const lowTarget = Math.max(1, Math.floor(totalPixels * 0.02));
  const highTarget = Math.max(1, Math.ceil(totalPixels * 0.98));
  let cumulative = 0;
  let low = 0;
  let high = 255;

  for (let v = 0; v < 256; v += 1) {
    cumulative += hist[v];
    if (cumulative >= lowTarget) {
      low = v;
      break;
    }
  }

  cumulative = 0;
  for (let v = 0; v < 256; v += 1) {
    cumulative += hist[v];
    if (cumulative >= highTarget) {
      high = v;
      break;
    }
  }

  const span = Math.max(1, high - low);
  for (let i = 0; i < totalPixels; i += 1) {
    const stretched =
      high <= low
        ? luma[i]
        : Math.max(0, Math.min(255, Math.round(((luma[i] - low) * 255) / span)));
    const off = i * 4;
    scaled.data[off] = stretched;
    scaled.data[off + 1] = stretched;
    scaled.data[off + 2] = stretched;
    scaled.data[off + 3] = 255;
  }

  return scaled;
}

async function preprocessBrowserSourceForOcr(
  source: Blob | HTMLCanvasElement | string
): Promise<HTMLCanvasElement | Blob | string> {
  if (typeof document === "undefined") return source;

  let srcCanvas: HTMLCanvasElement;

  if (typeof HTMLCanvasElement !== "undefined" && source instanceof HTMLCanvasElement) {
    srcCanvas = source;
  } else if (typeof Blob !== "undefined" && source instanceof Blob) {
    const bitmap = await createImageBitmap(source);
    try {
      srcCanvas = document.createElement("canvas");
      srcCanvas.width = bitmap.width;
      srcCanvas.height = bitmap.height;
      const sctx = srcCanvas.getContext("2d");
      if (!sctx) return source;
      sctx.drawImage(bitmap, 0, 0);
    } finally {
      bitmap.close();
    }
  } else if (typeof source === "string") {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Failed to load image for OCR."));
      el.src = source;
    });
    srcCanvas = document.createElement("canvas");
    srcCanvas.width = img.naturalWidth || img.width;
    srcCanvas.height = img.naturalHeight || img.height;
    const sctx = srcCanvas.getContext("2d");
    if (!sctx) return source;
    sctx.drawImage(img, 0, 0);
  } else {
    return source;
  }

  const targetW = srcCanvas.width < 800 ? srcCanvas.width * 2 : srcCanvas.width;
  const targetH = srcCanvas.width < 800 ? srcCanvas.height * 2 : srcCanvas.height;

  const outCanvas = document.createElement("canvas");
  outCanvas.width = targetW;
  outCanvas.height = targetH;
  const ctx = outCanvas.getContext("2d");
  if (!ctx) return srcCanvas;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(srcCanvas, 0, 0, targetW, targetH);

  const imgData = ctx.getImageData(0, 0, targetW, targetH);
  // Apply grayscale + percentile contrast normalization (width already scaled above)
  const normalized = preprocessImagePixels(
    imgData.data,
    Math.max(800, targetW),
    targetH
  );
  imgData.data.set(normalized.data);
  ctx.putImageData(imgData, 0, 0);
  return outCanvas;
}

export async function ocrImageSource(
  source: Blob | HTMLCanvasElement | string
): Promise<string> {
  const prepared = await preprocessBrowserSourceForOcr(source);
  const worker = await getOcrWorker();
  const result = await worker.recognize(prepared);
  return (result.data?.text ?? "").replace(/\n{3,}/g, "\n\n").trim();
}

export async function compressImageToDataUrl(
  file: Blob,
  maxDimension = 1500
): Promise<string> {
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(
      1,
      maxDimension / Math.max(1, bitmap.width, bitmap.height)
    );
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Unable to initialize 2D canvas for image processing.");
    }
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(bitmap, 0, 0, width, height);

    return canvas.toDataURL("image/jpeg", 0.86);
  } finally {
    bitmap.close();
  }
}
