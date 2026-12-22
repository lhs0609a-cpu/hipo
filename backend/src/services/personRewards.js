// Only split new, already earned virtual PO. The remainder is a fractional
// rounding accumulator, never a claim against the creator's wallet.
const RATE = 30;

function split(earned, market) {
  const carry = market.rate === RATE ? market.carry : 0;
  if (!Number.isSafeInteger(earned) || earned < 0 || !Number.isInteger(carry) || carry < 0 || carry >= 100)
    throw new Error('적립액 또는 소수점 이월값이 올바르지 않습니다.');
  const units = earned * RATE + carry;
  const reward = Math.floor(units / 100);
  if (!Number.isSafeInteger(units) || reward > earned) throw new Error('적립액을 초과할 수 없습니다.');
  return { reward, creator: earned - reward, carry: units % 100 };
}

module.exports = { RATE, split };
