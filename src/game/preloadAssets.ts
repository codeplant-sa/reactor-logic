import codeplantLogoUrl from "../../public/codeplant.png";
import titleImageUrl from "../../public/title.jpg";

export interface PreloadProgress {
  loaded: number;
  total: number;
  label: string;
}

// Warm only the two briefing images. Missing decorations do not prevent
// entry. Scene textures load inside the 3D error boundary on deployment.
const briefingImages = [titleImageUrl, codeplantLogoUrl];

const warmImage = (src: string): Promise<void> =>
  new Promise((resolve) => {
    const image = new Image();
    const timeout = window.setTimeout(resolve, 3000);
    image.onload = image.onerror = () => {
      window.clearTimeout(timeout);
      resolve();
    };
    image.src = src;
  });

export const preloadGameAssets = async (
  onProgress: (progress: PreloadProgress) => void
) => {
  let loaded = 0;
  const report = () => onProgress({
    loaded,
    total: briefingImages.length,
    label: "Loading briefing images"
  });
  report();
  await Promise.all(briefingImages.map(async (src) => {
    await warmImage(src);
    loaded++;
    report();
  }));
};
