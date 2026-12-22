'use strict';
const CandleSettings = {
  units: [1, 2, 3, 5, 10, 15, 20, 30, 45, 60, 90, 120, 180, 240, 360, 720]
    .map((n) => [n + 'm', n % 60 ? n + '분' : n / 60 + '시간'])
    .concat([
      ['1d', '일봉'],
      ['1w', '주봉'],
      ['1mo', '월봉'],
      ['3mo', '분기봉'],
      ['1y', '연봉'],
    ]),
  averages: [5, 10, 20, 60, 120],
  colors: ['#e59212', '#11a58d', '#9362e1', '#d45998', '#4876a1'],
  date(t = Date.now()) {
    return new Date(t + 32400000).toISOString().slice(0, 10);
  },
  shift(date, days) {
    return this.date(Date.parse(date + 'T00:00:00+09:00') + days * 86400000);
  },
  stamp(t, unit) {
    const d = new Date(Date.parse(t) + 32400000).toISOString();
    return unit.endsWith('m')
      ? d.slice(0, 16).replace('T', ' ')
      : unit === '1y'
        ? d.slice(0, 4)
        : unit.endsWith('mo')
          ? d.slice(0, 7)
          : d.slice(0, 10);
  },
  step(t, unit, n) {
    if (unit.endsWith('m')) return t + n * parseInt(unit, 10) * 60000;
    if (unit === '1d' || unit === '1w') return t + n * (unit === '1d' ? 1 : 7) * 86400000;
    const d = new Date(t + 32400000);
    return (
      Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n * { '1mo': 1, '3mo': 3, '1y': 12 }[unit], 1) - 32400000
    );
  },
};
if (typeof module !== 'undefined') module.exports = CandleSettings;
