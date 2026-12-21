export interface PreparedImage {
  id: string;
  name: string;
  /** JPEG の base64（data: の接頭辞なし） */
  base64: string;
  /** プレビュー用の object URL */
  previewUrl: string;
  width: number;
  height: number;
  bytes: number;
}

/** 長辺の上限（手書き文字が読める解像度を保つ） */
export const MAX_LONG_SIDE = 2000;
/** 1枚あたりの上限（API の画像サイズ上限 5MB より余裕を持たせる） */
const MAX_BYTES = 3.75 * 1024 * 1024;

async function loadBitmap(file: Blob): Promise<{ source: CanvasImageSource; width: number; height: number; close: () => void }> {
  if (typeof createImageBitmap === 'function') {
    try {
      // EXIF の向きを反映して読み込む
      const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
      return { source: bmp, width: bmp.width, height: bmp.height, close: () => bmp.close() };
    } catch {
      // 一部ブラウザ・形式では失敗するので <img> で読み直す
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    return { source: img, width: img.naturalWidth, height: img.naturalHeight, close: () => {} };
  } catch {
    throw new Error('画像を読み込めませんでした。JPEG・PNG などの画像を選んでください。');
  } finally {
    URL.revokeObjectURL(url);
  }
}

function canvasToBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('画像の圧縮に失敗しました。'))), 'image/jpeg', quality);
  });
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result);
      resolve(result.slice(result.indexOf(',') + 1));
    };
    reader.onerror = () => reject(new Error('画像の変換に失敗しました。'));
    reader.readAsDataURL(blob);
  });
}

/** 画像を長辺2000px程度の JPEG に圧縮する */
export async function prepareImage(file: File, id: string): Promise<PreparedImage> {
  const bmp = await loadBitmap(file);
  try {
    let scale = Math.min(1, MAX_LONG_SIDE / Math.max(bmp.width, bmp.height));
    let quality = 0.88;
    for (let attempt = 0; attempt < 6; attempt++) {
      const w = Math.max(1, Math.round(bmp.width * scale));
      const h = Math.max(1, Math.round(bmp.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('画像の処理に対応していないブラウザです。');
      ctx.fillStyle = '#fff'; // 透過PNGの背景を白にする
      ctx.fillRect(0, 0, w, h);
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(bmp.source, 0, 0, w, h);
      const blob = await canvasToBlob(canvas, quality);
      canvas.width = canvas.height = 0; // iOS のメモリ解放
      if (blob.size <= MAX_BYTES || attempt === 5) {
        return {
          id,
          name: file.name,
          base64: await blobToBase64(blob),
          previewUrl: URL.createObjectURL(blob),
          width: w,
          height: h,
          bytes: blob.size,
        };
      }
      // 大きすぎる場合は少しずつ画質・サイズを下げる
      if (quality > 0.75) quality -= 0.06;
      else scale *= 0.85;
    }
    throw new Error('画像の圧縮に失敗しました。');
  } finally {
    bmp.close();
  }
}

export function releaseImage(img: PreparedImage): void {
  URL.revokeObjectURL(img.previewUrl);
}
