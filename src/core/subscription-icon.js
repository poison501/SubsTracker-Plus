// 表单将图标重绘为 96px 的 PNG。写入和恢复时只接受有尺寸上限的小图。
const prefix = 'data:image/png;base64,';

export function validSubscriptionIcon(value) {
  if (value == null) return true;
  if (typeof value !== 'string' || value.length > 65536 || !value.startsWith(prefix)) return false;
  const encoded = value.slice(prefix.length);
  if (encoded.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) return false;
  try {
    const bytes = atob(encoded);
    if (bytes.length < 57 || !bytes.startsWith('\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR') ||
        !bytes.endsWith('\x00\x00\x00\x00IEND\xae\x42\x60\x82')) return false;
    const dimensions = new DataView(Uint8Array.from(bytes.slice(16, 24), c => c.charCodeAt(0)).buffer);
    const width = dimensions.getUint32(0);
    const height = dimensions.getUint32(4);
    return width > 0 && width <= 96 && height > 0 && height <= 96 && bytes.includes('IDAT', 33);
  } catch {
    return false;
  }
}
