// Base58 编解码（Bitcoin 字母表），标准算法的自研实现。
//
// 用途：配置订阅（卡 12）的载荷编码——官方 LunaTV 的订阅链接就是
// 「完整配置 JSON 的 Base58 编码经 HTTP 提供」，解码思路按其 README
// 与 fetch 路由适配重写（CC BY-NC-SA 4.0 署名见仓内 NOTICE）。
// 不引入 bs58 依赖：算法本身只有几十行，自维护更可控。

const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const ALPHABET_MAP: Record<string, number> = {};
for (let i = 0; i < ALPHABET.length; i++) {
  ALPHABET_MAP[ALPHABET[i]] = i;
}

/** Base58 解码为 UTF-8 文本；含非法字符时抛错 */
export function base58DecodeToString(input: string): string {
  const str = input.trim();
  if (!str) throw new Error('Base58 内容为空');

  // 前导 '1' 对应前导零字节
  let leadingZeros = 0;
  while (leadingZeros < str.length && str[leadingZeros] === '1') {
    leadingZeros++;
  }

  // 大数进制转换：base58 -> base256
  const bytes: number[] = [];
  for (let i = leadingZeros; i < str.length; i++) {
    const value = ALPHABET_MAP[str[i]];
    if (value === undefined) {
      throw new Error(`Base58 包含非法字符: ${str[i]}`);
    }
    let carry = value;
    for (let j = bytes.length - 1; j >= 0; j--) {
      const acc = bytes[j] * 58 + carry;
      bytes[j] = acc & 0xff;
      carry = acc >> 8;
    }
    while (carry > 0) {
      bytes.unshift(carry & 0xff);
      carry >>= 8;
    }
  }

  const full = new Uint8Array(leadingZeros + bytes.length);
  full.set(bytes, leadingZeros);
  return new TextDecoder('utf-8', { fatal: true }).decode(full);
}

/** UTF-8 文本编码为 Base58（用于本地生成测试订阅与回滚校验） */
export function base58EncodeString(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let leadingZeros = 0;
  while (leadingZeros < bytes.length && bytes[leadingZeros] === 0) {
    leadingZeros++;
  }

  const digits: number[] = [];
  for (let i = leadingZeros; i < bytes.length; i++) {
    let carry = bytes[i];
    for (let j = digits.length - 1; j >= 0; j--) {
      const acc = digits[j] * 256 + carry;
      digits[j] = acc % 58;
      carry = Math.floor(acc / 58);
    }
    while (carry > 0) {
      digits.unshift(carry % 58);
      carry = Math.floor(carry / 58);
    }
  }

  let out = '1'.repeat(leadingZeros);
  for (const d of digits) out += ALPHABET[d];
  return out;
}
