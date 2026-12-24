// A year by itself is not a calendar anniversary.
module.exports = function anniversary(value) {
  const text = String(value || '');
  const match = text.match(/(?:^|[^0-9])(\d{4})(?:년\s*|[.-])(\d{1,2})(?:월\s*|[.-])(\d{1,2})(?:일|\b)/);
  if (!match) return null;
  const [, y, m, d] = match.map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return {
    date: date.toISOString().slice(5, 10),
    label: text.includes('첫 출전')
      ? '첫 출전 기념일'
      : text.includes('그룹 데뷔')
        ? '그룹 데뷔 기념일'
        : text.includes('데뷔')
          ? '데뷔 기념일'
          : '첫 활동 기념일',
  };
};
