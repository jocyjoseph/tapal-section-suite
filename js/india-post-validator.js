const S10_WEIGHTS = [8, 6, 4, 2, 3, 5, 9, 7];
const S10_IN_REGEX = /^[A-Z]{2}\d{9}IN$/;
const S10_ANY_COUNTRY_REGEX = /^[A-Z]{2}\d{9}[A-Z]{2}$/;

/**
 * Strips whitespace, hyphens, and Code 39 start/stop asterisks.
 */
export function normalizeBarcode(rawValue) {
  if (!rawValue) return '';
  return String(rawValue)
    .trim()
    .toUpperCase()
    .replace(/^\*+|\*+$/g, '')
    .replace(/[\s-]+/g, '');
}

/**
 * Computes the UPU S10 Modulo 11 check digit from an 8-digit serial string.
 */
export function calculateS10CheckDigit(serial8) {
  let sum = 0;
  for (let i = 0; i < 8; i++) {
    sum += Number(serial8[i]) * S10_WEIGHTS[i];
  }
  const raw = 11 - (sum % 11);
  if (raw === 10) return 0;
  if (raw === 11) return 5;
  return raw;
}

/**
 * Best-effort service label from the first letter of an India Post S10 code.
 * Never rejects an otherwise valid IN barcode if a prefix is uncommon.
 */
export function classifyIndiaPostPrefix(code) {
  const first = code[0];
  if (first === 'E') return 'Speed Post';
  if (first === 'R') return 'Registered Post';
  if (first === 'C') return 'Parcel';
  if (first === 'B') return 'Business / Express';
  if (first === 'V') return 'Insured / VPP';
  if (first === 'L') return 'Tracked Packet';
  return 'India Post S10';
}

/**
 * Validates strictly against India Post 13-character S10 format + check digit.
 * Set options.requireIN = false only if you later want foreign S10 articles.
 */
export function validateIndiaPostBarcode(rawValue, options = {}) {
  const { requireIN = true } = options;
  const code = normalizeBarcode(rawValue);

  if (!code) {
    return { valid: false, code: '', reason: 'Empty value' };
  }

  if (requireIN) {
    if (!S10_IN_REGEX.test(code)) {
      if (S10_ANY_COUNTRY_REGEX.test(code)) {
        return { valid: false, code, reason: `Non-India suffix (${code.slice(11)})` };
      }
      return { valid: false, code, reason: 'Not a 13-character India Post S10 code' };
    }
  } else if (!S10_ANY_COUNTRY_REGEX.test(code)) {
    return { valid: false, code, reason: 'Not a valid S10 code' };
  }

  const serial8 = code.slice(2, 10);
  const actualDigit = Number(code[10]);
  const expectedDigit = calculateS10CheckDigit(serial8);

  if (actualDigit !== expectedDigit) {
    return {
      valid: false,
      code,
      reason: `Check digit mismatch (read ${actualDigit}, expected ${expectedDigit})`
    };
  }

  return {
    valid: true,
    code,
    serviceType: classifyIndiaPostPrefix(code),
    reason: ''
  };
}