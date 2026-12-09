function validateQtyPrecision(
  value: unknown,
  label: string,
  maxIntegerDigits: number,
  maxDecimalPlaces: number,
  allowZero: boolean
): string | null {
  const num = Number(value);
  if (value === null || value === undefined || value === '' || !Number.isFinite(num)) {
    return `${label} must be a valid number.`;
  }
  if (!allowZero && num <= 0) {
    return `${label} must be greater than 0.`;
  }
  if (allowZero && num < 0) {
    return `${label} cannot be negative.`;
  }
  const maxInt = 10 ** maxIntegerDigits - 1;
  if (Math.floor(num) > maxInt) {
    return `${label} cannot exceed ${maxIntegerDigits} integer digits.`;
  }
  const scale = 10 ** maxDecimalPlaces;
  if (Math.abs(num * scale - Math.round(num * scale)) > 1e-6) {
    return maxDecimalPlaces === 0
      ? `${label} must be a whole number (decimals are not allowed).`
      : `${label} supports at most ${maxDecimalPlaces} decimal places.`;
  }
  return null;
}

/** Validates integer-only quantities (no decimal places allowed). */
export function validateWholeQty(
  value: unknown,
  label: string,
  maxIntegerDigits = 10,
  allowZero = false
): string | null {
  return validateQtyPrecision(value, label, maxIntegerDigits, 0, allowZero);
}

/** Validates catalog/inventory quantities & rates (max 10 integer digits, 2 decimal places). */
export function validateQty2dp(value: unknown, label: string, allowZero = false): string | null {
  return validateQtyPrecision(value, label, 10, 2, allowZero);
}

/** Validates request/return quantities (max 15 integer digits, 3 decimal places). */
export function validateQty3dp(value: unknown, label: string, allowZero = false): string | null {
  return validateQtyPrecision(value, label, 15, 3, allowZero);
}

export function roundQty3dp(value: number): number {
  return Math.round((Number(value) || 0) * 1000) / 1000;
}
