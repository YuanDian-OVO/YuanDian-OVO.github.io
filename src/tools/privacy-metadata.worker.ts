import exifr from 'exifr';
// Keep parsing outside the UI thread and only decode fields shown on the page.
self.onmessage = async ({ data: file }: MessageEvent<File>) => {
  try {
    const data = await exifr.parse(file, {
      pick: ['Make', 'Model', 'DateTimeOriginal', 'CreateDate', 'LensModel', 'Software', 'GPSLatitude', 'GPSLongitude', 'GPSLatitudeRef', 'GPSLongitudeRef'],
      gps: true, xmp: true, silentErrors: false,
    });
    const xmp = await exifr.parse(file, { tiff: false, ifd0: false, exif: false, gps: false, xmp: true, silentErrors: false });
    const selected = Object.fromEntries(Object.entries(xmp || {}).filter(([key]) => ['Make', 'Model', 'DateTimeOriginal', 'CreateDate', 'LensModel', 'Software', 'GPSLatitude', 'GPSLongitude'].includes(key)));
    self.postMessage({ data: { ...selected, ...data } });
  } catch { self.postMessage({ error: '无法读取照片元数据' }); }
};
