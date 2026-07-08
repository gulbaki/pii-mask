// Synthetic PII value generators for tests only. These build checksum-valid
// TCKN/VKN/IBAN values from the same formulas the detectors validate against,
// so tests never depend on any real person's data.

export function buildValidTckn(firstNine: number[]): string {
  if (firstNine.length !== 9 || firstNine[0] === 0) {
    throw new Error("firstNine must be 9 digits with a non-zero first digit");
  }

  const oddSum = firstNine[0] + firstNine[2] + firstNine[4] + firstNine[6] + firstNine[8];
  const evenSum = firstNine[1] + firstNine[3] + firstNine[5] + firstNine[7];
  const tenthDigit = (((oddSum * 7 - evenSum) % 10) + 10) % 10;
  const firstTen = [...firstNine, tenthDigit];
  const eleventhDigit = firstTen.reduce((sum, digit) => sum + digit, 0) % 10;

  return [...firstTen, eleventhDigit].join("");
}

export function buildValidVkn(firstNine: number[]): string {
  if (firstNine.length !== 9) {
    throw new Error("firstNine must be 9 digits");
  }

  let sum = 0;
  for (let i = 0; i < 9; i++) {
    const tmp = (firstNine[i] + (9 - i)) % 10;
    let contribution = tmp === 0 ? 9 : (tmp * 2 ** (9 - i)) % 9;
    if (contribution === 0) {
      contribution = 9;
    }
    sum += contribution;
  }

  const checkDigit = (10 - (sum % 10)) % 10;
  return [...firstNine, checkDigit].join("");
}

export function buildValidTrIban(bankCode: string, accountPart: string): string {
  if (!/^[0-9]{5}$/.test(bankCode) || !/^[0-9A-Z]{17}$/.test(accountPart)) {
    throw new Error("bankCode must be 5 digits and accountPart 17 alphanumeric chars");
  }

  const bban = bankCode + accountPart;
  const withPlaceholder = `${bban}TR00`;
  const check = String(98 - mod97(withPlaceholder)).padStart(2, "0");

  return `TR${check}${bban}`;
}

function mod97(alnum: string): number {
  let remainder = 0;

  for (const char of alnum) {
    const digits = /[0-9]/.test(char) ? char : String(char.charCodeAt(0) - 55);
    for (const digit of digits) {
      remainder = (remainder * 10 + Number(digit)) % 97;
    }
  }

  return remainder;
}
