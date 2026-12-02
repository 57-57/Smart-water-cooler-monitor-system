import {PARAMS} from './telemetry.js';
import {seconds,peakText} from './analytics.js';
const escape=x=>String(x??'—').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const number=(v,i)=>v===null?'—':v.toFixed(PARAMS[i].digits);
const utc=ms=>new Date(ms).toISOString().replace('T',' ').replace('.000Z',' UTC');

export function reportMarkup(s) {
  const rows=s.stats.map((p,i)=>`<tr><th>${escape(PARAMS[i].name)} (${escape(PARAMS[i].unit)})</th>
    <td>${s.limits.lower[i]}–${s.limits.upper[i]}</td><td>${number(p.min,i)}</td><td>${number(p.max,i)}</td>
    <td>${number(p.average,i)}</td><td>${p.count}</td><td>${seconds(p.outsideMs)}</td><td>${p.incidents}</td></tr>`).join('');
  const incidents=s.incidents.map(i=>{
    const parameters=i.parameters.map(p=>{const peak=peakText(p),name=PARAMS[p.index];
      return `${escape(name.name)}: ${peak.direction} ${number(peak.value,p.index)} ${escape(name.unit)}<br>
        <small>Abnormal readings ${number(p.min,p.index)}–${number(p.max,p.index)}; limits ${p.lower}–${p.upper}; confirmed at ${seconds(p.confirmedAt)}</small>`;
    }).join('<br>')||'Original cause unavailable: joined during attention';
    return `<tr><td>#${i.id}</td><td>${parameters}</td><td>${seconds(i.firstAbnormal)}</td>
      <td>${seconds(i.confirmedAt)}</td><td>${seconds(i.durationMs)}</td><td>${escape(i.outcome)}${i.partial?' (partial observation)':''}<br>
      <small>${i.outcome==='Recovered'?'Recovered at '+seconds(i.end):'Last observed at '+seconds(i.end??s.end)};
        stable recovery ${seconds(i.recoveryMs)}</small></td></tr>`;
  }).join('');
  return `<div class="report-header"><p>MICROCONTROLLER &amp; EMBEDDED SYSTEMS PROJECT</p><h1>Water Health — Session Summary</h1>
    <p>ESP32 simulated water-parameter monitoring · Generated ${escape(utc(Date.now()))}</p></div>
    <div class="report-meta"><p><strong>Controller session:</strong> ${escape(s.session)}</p>
    <p><strong>Received data:</strong> ${escape(utc(s.firstReceived))} to ${escape(utc(s.lastReceived))}</p>
    <p><strong>ESP32 time:</strong> ${seconds(s.start)} to ${seconds(s.end)} (unwrapped across timer rollover)</p>
    <p><strong>Last received state:</strong> ${escape(s.lastState)}. This report is a snapshot of received data.</p></div>
    <div class="report-totals"><div><strong>${s.samples}</strong><span>Received samples</span></div>
    <div><strong>${s.incidentCount}</strong><span>Confirmed incidents</span></div>
    <div><strong>${s.observedMs?(s.normalMs/s.observedMs*100).toFixed(1)+'%':'—'}</strong><span>Normal during observed intervals</span></div>
    <div><strong>${seconds(s.unobservedMs)}</strong><span>Unobserved intervals</span></div></div>
    <h2>Parameter statistics</h2><table><thead><tr><th>Parameter</th><th>Configured limits</th><th>Minimum</th><th>Maximum</th>
    <th>Sample average</th><th>Valid samples</th><th>Time outside</th><th>Incidents involving parameter</th></tr></thead><tbody>${rows}</tbody></table>
    <h2>Confirmed incident register</h2><table><thead><tr><th>Incident</th><th>Parameters &amp; observed excursions</th>
    <th>First abnormal</th><th>First confirmed</th><th>Attention duration</th><th>Outcome &amp; recovery</th></tr></thead>
    <tbody>${incidents||'<tr><td colspan="6">No confirmed incidents were observed in this session.</td></tr>'}</tbody></table>
    <h2>Method and coverage</h2><p>Attention requires ${s.limits.confirm_ms/1000} continuous simulation seconds outside a limit.
    Automatic recovery requires ${s.limits.recovery_ms/1000} seconds with all readings normal. A system attention episode is counted once;
    additional confirmed parameters join that episode. Brief excursions are included in outside-time estimates, not the incident count.</p>
    <p>Minimum, maximum and average use valid received samples. Time estimates hold each previous reading until the next consecutive sample,
    with intervals longer than 2.5 simulation seconds or skipped sequence numbers excluded. Observed time: ${seconds(s.observedMs)};
    normal time: ${seconds(s.normalMs)}; detected message gaps: ${s.gaps}. Normal time requires valid readings at both interval endpoints.</p>
    <p>Incident onset is inferred from the controller's abnormal timer; confirmation and recovery are their first received observations.
    Attention duration spans confirmation through observed recovery or the last available sample. Extremes cover received abnormal readings only.
    Partial incidents may include missing data or a late connection. Restarts interrupt incidents; they do not establish recovery.</p>
    <p>Statistics cover all received samples in this retained controller session; the incident register retains its latest 200 entries.
    Browser history retains up to 20 controller sessions and is cleared when the page closes or reloads.</p>
    <p class="report-note">Normal means within configured monitored limits. TDS 100–300 mg/L is the selected project band; temperature is a demo operating band.
    These sensors do not directly detect bacteria or certify drinking-water safety. Persistent multi-parameter abnormalities recommend separate testing.</p>`;
}
