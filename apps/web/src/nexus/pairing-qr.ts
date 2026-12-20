// The remote generates only short ASCII URLs. QR version 4-L fits 78 bytes in
// one Reed–Solomon block, so the pairing secret never has to leave this device.
const size = 33;
function multiply(a: number, b: number) {
  let product = 0;
  while (b) {
    if (b & 1) product ^= a;
    b >>= 1;
    a = (a << 1) ^ (a & 128 ? 0x11d : 0);
  }
  return product;
}

function encode(url: string) {
  const bytes = new TextEncoder().encode(url);
  if (bytes.length > 78) throw new RangeError('QR capacity');
  // Four mode bits (byte mode), eight length bits, payload, four stop bits.
  const data = [0x40 | bytes.length >> 4, (bytes.length & 15) << 4];
  for (const byte of bytes) {
    data[data.length - 1] |= byte >> 4;
    data.push((byte & 15) << 4);
  }
  for (let i = 0; data.length < 80; i++) data.push(i % 2 ? 0x11 : 0xec);

  const divisor = [1];
  let root = 1;
  for (let i = 0; i < 20; i++) {
    divisor.push(0);
    for (let j = divisor.length - 1; j > 0; j--) divisor[j] ^= multiply(divisor[j - 1], root);
    root = multiply(root, 2);
  }
  const remainder = [...data, ...Array(20).fill(0)];
  for (let i = 0; i < data.length; i++) {
    const factor = remainder[i];
    for (let j = 0; j < divisor.length; j++) remainder[i + j] ^= multiply(factor, divisor[j]);
  }
  return data.concat(remainder.slice(80));
}

export function pairingQR(url: string) {
  const cells = Array.from({ length: size }, () => new Array<boolean | undefined>(size));
  for (let i = 0; i < size; i++) cells[6][i] = cells[i][6] = i % 2 === 0;
  for (const [cx, cy] of [[3,3], [29,3], [3,29], [26,26]]) {
    const alignment = cx === 26;
    const radius = alignment ? 2 : 4;
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        const distance = Math.max(Math.abs(dx), Math.abs(dy));
        if (cells[cy + dy] && cx + dx >= 0 && cx + dx < size) {
          cells[cy + dy][cx + dx] = alignment ? distance !== 1 : distance !== 2 && distance !== 4;
        }
      }
    }
  }
  // Two copies of the QR format word for error correction L and mask 0.
  for (let i = 0; i < 15; i++) {
    const bit = !!(0x77c4 & (1 << i));
    cells[i < 6 ? i : i < 8 ? i + 1 : size - 15 + i][8] = bit;
    cells[8][i < 8 ? size - i - 1 : i === 8 ? 7 : 14 - i] = bit;
  }
  cells[size - 8][8] = true;
  const data = encode(url);
  let bit = 0, upward = true;
  for (let right = size - 1; right > 0; right -= 2) {
    if (right === 6) right--;
    for (let i = 0; i < size; i++) {
      const y = upward ? size - 1 - i : i;
      for (const x of [right, right - 1]) {
        if (cells[y][x] !== undefined) continue;
        const value = !!(data[bit >> 3] & (128 >> (bit % 8)));
        cells[y][x] = value !== ((x + y) % 2 === 0);
        bit++;
      }
    }
    upward = !upward;
  }
  return cells;
}
