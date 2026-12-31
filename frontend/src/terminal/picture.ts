/** A photo of a phone weighs 5 MB: an agent reads a smaller one as well. */

const LONGEST = 2000; // pixels

export async function asJpeg(file: Blob): Promise<Blob> {
  const picture = await createImageBitmap(file);
  const scale = Math.min(1, LONGEST / Math.max(picture.width, picture.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(picture.width * scale);
  canvas.height = Math.round(picture.height * scale);
  const pen = canvas.getContext("2d");
  if (pen) {
    pen.fillStyle = "#fff"; // what is transparent
    pen.fillRect(0, 0, canvas.width, canvas.height);
    pen.drawImage(picture, 0, 0, canvas.width, canvas.height);
  }
  picture.close();
  const small = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob(resolve, "image/jpeg", 0.85);
  });
  canvas.width = 0; // Safari keeps its memory otherwise
  if (!small) throw new Error("this picture cannot be read");
  return small;
}
