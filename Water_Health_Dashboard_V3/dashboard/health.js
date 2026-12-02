// Matches monitor.h: 25 points per continuously confirmed abnormal parameter.
// This is an illustrative water-parameter index, not a mechanical diagnostic.
export const POINTS_PER_PARAMETER = 25;
export const STATE_COLORS = {
  NORMAL: '#58c77a', MONITORING: '#e0bd55', ATTENTION: '#ee7773',
  RECOVERING: '#e0bd55', SENSOR_ERROR: '#b99be6'
};

export function healthBreakdown(d) {
  const losses = d.values.map((v, i) => v === null ? null : d.confirmed[i] ? POINTS_PER_PARAMETER : 0);
  const totalLost = losses.reduce((sum, points) => sum + (points ?? 0), 0);
  const available = losses.every(x => x !== null) && d.state !== 'SENSOR_ERROR';
  const consistent = d.health_index === 100 - totalLost;
  return {losses, totalLost, available, consistent, score: available ? d.health_index : null};
}

export function simulationTime(ms) {
  const seconds = Math.floor(ms / 1000), minutes = Math.floor(seconds / 60);
  return minutes >= 60
    ? Math.floor(minutes / 60) + ':' + String(minutes % 60).padStart(2, '0') + ':' + String(seconds % 60).padStart(2, '0')
    : minutes + ':' + String(seconds % 60).padStart(2, '0');
}

export function healthSeries(rows, windowMs = 180000) {
  let previous = null, clock = 0;
  const series = rows.map(({d}) => {
    const delta = previous ? (d.uptime_ms - previous.uptime_ms) >>> 0 : 0;
    clock = previous ? clock + delta : d.uptime_ms;
    const joined = Boolean(previous && d.seq === previous.seq + 1 && delta > 0 && delta <= 2500);
    const item = {time: clock, score: healthBreakdown(d).score, state: d.state, joined};
    previous = d;
    return item;
  });
  const end = series.at(-1)?.time ?? 0;
  return windowMs ? series.filter(x => x.time >= end - windowMs) : series;
}

function element(name, attrs, text) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', name);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  if (text !== undefined) node.textContent = text;
  return node;
}

export function drawHealthChart(root, rows, windowMs) {
  const series = healthSeries(rows, windowMs);
  root.replaceChildren();
  if (!series.length) {
    root.append(element('text', {x: 400, y: 130, 'text-anchor': 'middle', fill: '#a1aaa0', 'font-size': 14}, 'Your first ESP32 sample starts the health history.'));
    root.setAttribute('aria-label', 'Waiting for cooler health history');
    return series;
  }
  const left = 50, right = 780, top = 18, bottom = 207;
  const first = series[0].time, end = series.at(-1).time, span = Math.max(1000, end - first);
  const x = t => left + (t - first) / span * (right - left);
  const y = score => bottom - score / 100 * (bottom - top);
  for (const [low, high, fill] of [[0, 40, '#382a28'], [40, 80, '#353326'], [80, 100, '#26392b']]) {
    root.append(element('rect', {x: left, y: y(high), width: right - left, height: y(low) - y(high), fill}));
  }
  for (const score of [0, 25, 50, 75, 100]) {
    root.append(element('line', {x1: left, y1: y(score), x2: right, y2: y(score), stroke: '#495045', 'stroke-dasharray': '3 5'}));
    root.append(element('text', {x: left - 12, y: y(score) + 4, 'text-anchor': 'end', fill: '#a1aaa0', 'font-size': 11}, score));
  }
  let path = '', previous = null;
  series.forEach(row => {
    if (row.score === null) {previous = null; return;}
    const xx = x(row.time).toFixed(2), yy = y(row.score).toFixed(2);
    if (previous && row.joined) path += ' H ' + xx + ' V ' + yy;
    else {
      path += ' M ' + xx + ' ' + yy;
      root.append(element('circle', {cx: xx, cy: yy, r: 2.5, fill: '#e6eee3'}));
    }
    previous = row;
  });
  if (path) root.append(element('path', {d: path, fill: 'none', stroke: '#e6eee3', 'stroke-width': 2.5, 'stroke-linejoin': 'round'}));
  root.append(element('rect', {x: left, y: 225, width: right - left, height: 10, rx: 3, fill: '#393e35'}));
  for (let i = 0; i < series.length - 1; i++) {
    const row = series[i], next = series[i + 1];
    if (!next.joined) continue;
    const piece = element('rect', {x: x(row.time), y: 225, width: Math.max(.7, x(next.time) - x(row.time)), height: 10, fill: STATE_COLORS[row.state]});
    piece.append(element('title', {}, row.state + ' · ' + simulationTime(row.time)));
    root.append(piece);
  }
  root.append(element('circle', {cx: x(end), cy: 230, r: 4, fill: STATE_COLORS[series.at(-1).state]}));
  root.append(element('text', {x: left, y: 256, fill: '#a1aaa0', 'font-size': 11}, simulationTime(first)));
  root.append(element('text', {x: right, y: 256, 'text-anchor': 'end', fill: '#a1aaa0', 'font-size': 11}, simulationTime(end) + ' · simulation time'));
  root.setAttribute('aria-label', 'Cooler health index from ' + simulationTime(first) + ' to ' + simulationTime(end) + '. Last score ' + (series.at(-1).score ?? 'unavailable') + ' out of 100. Gaps indicate missing readings.');
  return series;
}
