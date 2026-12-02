import {MqttSubscriber} from './mqtt-client.js';
import {LocalSubscriber} from './local-client.js';
import {PARAMS,parseTelemetry,statusCopy,makeCsv} from './telemetry.js';
import {SessionAnalytics,seconds,peakText,incidentCsv} from './analytics.js';
import {reportMarkup} from './report.js';
import {healthBreakdown,drawHealthChart} from './health.js';
const $=id=>document.getElementById(id);
const analytics=new SessionAnalytics();
let current=null,lastReceived=0,history=[],events=[],session=null,lastSequence=-1,lastState=null,lastMicro=false,connection='Disconnected';
const retiredSessions=new Set();
function time(ms){return new Date(ms).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit',second:'2-digit'});}
function logEvent(title,detail,d,received){events.unshift({title,detail,uptime:d.uptime_ms,received});if(events.length>200)events.pop();renderEvents();}
function renderEvents(){
  $('events').replaceChildren();
  for(const e of events){const tr=document.createElement('tr');for(const v of [time(e.received),(e.uptime/1000).toFixed(0)+' s',e.title,e.detail]){const td=document.createElement('td');td.textContent=v;tr.append(td);} $('events').append(tr);}
  $('event-count').textContent=events.length+' events';
  $('recent-events').replaceChildren();
  for(const e of events.slice(0,4)) {
    const row=document.createElement('div');row.className='recent-event';
    const dot=document.createElement('span');dot.className='event-dot';
    const copy=document.createElement('div'),title=document.createElement('strong'),detail=document.createElement('small');
    title.textContent=e.title;detail.textContent=(e.uptime/1000).toFixed(0)+' s simulation · '+time(e.received);
    copy.append(title,detail);row.append(dot,copy);$('recent-events').append(row);
  }
}
function receive(text,retained){
  if(retained){$('connect-message').textContent='Ignored a retained message. Waiting for a fresh ESP32 sample.';return;}
  let d;try{d=parseTelemetry(text);}catch(error){$('connect-message').textContent='Ignored an invalid message: '+error.message;return;}
  if(retiredSessions.has(d.session))return;
  const received=Date.now();
  const newSession=d.session!==session;
  if(d.session!==session){if(session)retiredSessions.add(session);session=d.session;lastSequence=-1;lastState=null;lastMicro=false;logEvent('Circuit session started','ESP32 monitoring resumed.',d,received);}
  if(d.seq<=lastSequence)return;
  lastSequence=d.seq;
  analytics.ingest(d,received);
  if(d.state!==lastState){const copy=statusCopy(d);logEvent(copy[0],copy[1],d,received);lastState=d.state;}
  if(d.microbiological&&!lastMicro)logEvent('Microbiological test recommended','Persistent abnormalities across multiple parameters. Separate validated testing is recommended.',d,received);
  lastMicro=Boolean(d.microbiological);
  current=d;lastReceived=received;history.push({d,received});if(history.length>3600)history.shift();
  $('export').disabled=false;$('connect-message').textContent='Receiving real samples from the simulated ESP32. Adjust sensor controls in Wokwi.';
  render();drawChart();drawHealthHistory();renderAnalytics(newSession);
}
function render(){
  $('dashboard-clock').textContent=new Date().toLocaleDateString([], {day:'numeric',month:'long',year:'numeric'})+' · '+time(Date.now());
  const fresh=current&&connection==='Connected'&&Date.now()-lastReceived<8000;
  $('connection').textContent=fresh?'Live from ESP32':connection==='Connected'?'Connected · waiting for data':connection;
  $('connection').className='connection'+(fresh?' live':'');
  if(!current)return;
  if(!fresh){$('status').className='status';$('status-title').textContent='Live readings unavailable';$('status-detail').textContent='The values below are the last received samples. No current normal status can be confirmed until fresh data arrives.';$('test-status').textContent='Last received state: '+current.state;}
  else{const copy=statusCopy(current);$('status').className='status '+current.state.toLowerCase();$('status-title').textContent=copy[0];$('status-detail').textContent=copy[1];$('test-status').textContent=current.microbiological?'MICROBIOLOGICAL TEST RECOMMENDED':'Status decided by ESP32';}
  $('updated').textContent='Last update '+time(lastReceived)+(fresh?'':' · stale');
  PARAMS.forEach((p,i)=>{
    const v=current.values[i],bad=Boolean(current.out[i]),confirmed=Boolean(current.confirmed[i]);
    $('value-'+i).textContent=v===null?'—':v.toFixed(p.digits);
    $('limit-'+i).textContent='Configured range: '+current.limits.lower[i]+'–'+current.limits.upper[i]+' '+p.unit;
    $('card-'+i).className='reading'+(fresh&&bad?' out':'')+(fresh&&confirmed?' confirmed':'');
    $('flag-'+i).textContent=!fresh?'Last sample':v===null?'Unavailable':confirmed?'Confirmed':bad?'Outside limits':'Within limits';
    $('timer-'+i).textContent=!fresh?'Waiting for fresh data':v===null?'Sensor inspection required':bad?(current.elapsed_ms[i]/1000).toFixed(0)+' s outside limits'+(confirmed?' · attention':' / '+current.limits.confirm_ms/1000+' s'):'No abnormal timer running';
    const baseline=current.baseline?.[i];
    $('base-'+i).textContent=baseline===undefined?'Recording normal baseline':v===null?'Baseline '+baseline.toFixed(p.digits):'Baseline '+baseline.toFixed(p.digits)+' · Δ '+(v-baseline>=0?'+':'')+(v-baseline).toFixed(p.digits);
    $('bar-'+i).style.width=bad?Math.min(100,current.elapsed_ms[i]/current.limits.confirm_ms*100)+'%':fresh&&v!==null?'100%':'0%';
  });
  renderHealth(fresh);
}
function renderHealth(fresh) {
  const h=healthBreakdown(current), known=h.available&&h.consistent;
  const labels={NORMAL:'All readings in range',MONITORING:'Monitoring a change',ATTENTION:'Attention required',RECOVERING:'Recovery in progress',SENSOR_ERROR:'Sensor reading missing'};
  $('health-card').className='panel health-card '+(fresh?current.state.toLowerCase():'stale');
  $('health-score').textContent=h.score===null?'—':h.score;
  $('health-tag').textContent=fresh?labels[current.state]:'Last received score';
  $('health-meter-fill').style.width=h.score===null?'0%':h.score+'%';
  $('health-loss-total').textContent=known?h.totalLost+' pts':'—';
  $('deduction-equation').textContent=known?'100 − '+h.totalLost+' = '+h.score:'Breakdown unavailable';
  let detail;
  if(!fresh) detail='Last received score. Fresh readings are needed to confirm current health.';
  else if(!h.available) detail='A sensor reading is missing. The overall health index is unavailable.';
  else if(!h.consistent) detail='The received score uses a different rule. Parameter deductions cannot be reconciled.';
  else if(current.state==='RECOVERING') detail='Points restored. The alert clears after '+(current.limits.recovery_ms/1000)+' stable seconds; '+(current.recovery_ms/1000).toFixed(0)+' s completed.';
  else if(h.totalLost) detail=h.losses.filter(x=>x>0).length+' confirmed parameter'+(h.losses.filter(x=>x>0).length===1?'':'s')+' · '+h.totalLost+' points deducted.';
  else if(current.state==='MONITORING') detail='An excursion is being monitored. No points are deducted before confirmation.';
  else if(current.attention) detail='No current confirmed deductions. The attention status remains active until stable recovery.';
  else detail='All four monitored parameters are within their configured limits.';
  $('health-detail').textContent=detail;
  PARAMS.forEach((p,i)=>{
    const loss=h.consistent?h.losses[i]:null;
    $('penalty-'+i).textContent=loss===null?'—':loss?('−'+loss+' pts'):'0 pts';
    $('impact-bar-'+i).style.width=loss===null?'0%':loss/25*100+'%';
    $('impact-row-'+i).className='impact-row'+(!fresh?' stale':loss?' deducted':current.out[i]?' pending':'');
    $('impact-state-'+i).textContent=!fresh?'Last received contribution':loss===null?'Reading unavailable':loss?'Confirmed outside limits':current.out[i]?'Monitoring · '+(current.elapsed_ms[i]/1000).toFixed(0)+'/'+(current.limits.confirm_ms/1000)+' s':'Within limits · no deduction';
  });
}
function drawHealthHistory() {
  const rows=history.filter(row=>row.d.session===session);
  const series=drawHealthChart($('health-chart'),rows,Number($('health-window').value));
  $('health-samples').textContent=series.length+' received samples · state strip follows ESP32 status · gaps mark missing data';
}
function selectedSummary(){return analytics.snapshot($('summary-session').value);}
function tableCell(row,text){const td=document.createElement('td');td.textContent=text;row.append(td);return td;}
function renderAnalytics(selectCurrent=false){
  const selected=selectCurrent?analytics.current.session:$('summary-session').value||analytics.current.session;
  $('summary-session').replaceChildren();
  for(const run of [...analytics.runs].reverse()){
    const option=document.createElement('option');option.value=run.session;
    option.textContent=run.session+' · '+time(run.firstReceived)+(run===analytics.current?' · current':' · earlier');
    $('summary-session').append(option);
  }
  $('summary-session').value=analytics.runs.some(r=>r.session===selected)?selected:analytics.current.session;
  const s=selectedSummary();if(!s)return;
  $('report-print').disabled=false;$('incidents-export').disabled=false;
  $('summary-samples').textContent=s.samples;
  $('summary-incidents').textContent=s.incidentCount;
  $('summary-normal').textContent=s.observedMs?(s.normalMs/s.observedMs*100).toFixed(1)+'%':'—';
  $('summary-time').textContent=seconds(s.observedMs);
  $('summary-coverage').textContent='ESP32 time '+seconds(s.start)+' → '+seconds(s.end)+'. '+seconds(s.unobservedMs)+' excluded due to missing messages; '+s.gaps+' detected gaps. Statistics use received samples. Reloading clears this browser session.';
  $('statistics').replaceChildren();
  s.stats.forEach((p,i)=>{
    const row=document.createElement('tr'),format=v=>v===null?'—':v.toFixed(PARAMS[i].digits);
    for(const value of [PARAMS[i].name+' ('+PARAMS[i].unit+')',s.limits.lower[i]+'–'+s.limits.upper[i],
      format(p.min),format(p.max),format(p.average),p.count,seconds(p.outsideMs),p.incidents])tableCell(row,value);
    $('statistics').append(row);
  });
  $('incident-rows').replaceChildren();
  if(!s.incidents.length){const row=document.createElement('tr');const cell=tableCell(row,'No confirmed incidents. Brief excursions are not counted.');cell.colSpan=6;cell.className='empty';$('incident-rows').append(row);}
  for(const incident of [...s.incidents].reverse()){
    const row=document.createElement('tr');tableCell(row,'#'+incident.id);
    const parameters=tableCell(row,'');
    if(!incident.parameters.length)parameters.textContent='Cause unavailable: joined during attention';
    for(const p of incident.parameters){const peak=peakText(p),name=PARAMS[p.index],line=document.createElement('div');
      line.textContent=name.name+': '+peak.direction+' '+peak.value.toFixed(name.digits)+' '+name.unit;
      const detail=document.createElement('small');detail.textContent='Abnormal range '+p.min.toFixed(name.digits)+'–'+p.max.toFixed(name.digits)+'; limits '+p.lower+'–'+p.upper+'; confirmed at '+seconds(p.confirmedAt);
      line.append(detail);parameters.append(line);
    }
    tableCell(row,seconds(incident.firstAbnormal));tableCell(row,seconds(incident.confirmedAt));tableCell(row,seconds(incident.durationMs));
    const outcome=tableCell(row,incident.outcome+(incident.partial?' · partial observation':''));
    const detail=document.createElement('small');detail.textContent=incident.outcome==='Recovered'?
      'Recovered at '+seconds(incident.end)+'; stable recovery '+seconds(incident.recoveryMs):
      incident.outcome==='Recovering'?'Stable since '+seconds(incident.recoveryStart):'Last observed at '+seconds(incident.end??s.end);
    outcome.append(detail);$('incident-rows').append(row);
  }
  $('incident-count').textContent=s.incidentCount+' confirmed · '+s.incidents.length+' retained';
}
function svg(name,attributes,text){const e=document.createElementNS('http://www.w3.org/2000/svg',name);for(const [key,v]of Object.entries(attributes))e.setAttribute(key,v);if(text!==undefined)e.textContent=text;return e;}
function drawChart(){
  if(!current)return;
  const i=Number($('parameter').value),p=PARAMS[i],rows=history.filter(x=>x.d.session===session).slice(-180),root=$('chart');root.replaceChildren();
  const lo=current.limits.lower[i],hi=current.limits.upper[i],values=rows.map(x=>x.d.values[i]).filter(x=>x!==null);
  let ymin=Math.min(lo,...values),ymax=Math.max(hi,...values),pad=Math.max(.1,(ymax-ymin)*.12);ymin-=pad;ymax+=pad;
  const left=64,right=778,top=15,bottom=218;
  const y=v=>bottom-(v-ymin)/(ymax-ymin)*(bottom-top);
  const begin=rows[0]?.d.uptime_ms??0,end=rows.at(-1)?.d.uptime_ms??begin,span=Math.max(1000,end-begin);
  const x=t=>left+(t-begin)/span*(right-left);
  root.append(svg('rect',{x:left,y:y(hi),width:right-left,height:y(lo)-y(hi),fill:'#26392b'}));
  for(let n=0;n<=4;n++){const v=ymin+(ymax-ymin)*n/4,yy=y(v);root.append(svg('line',{x1:left,y1:yy,x2:right,y2:yy,stroke:'#41473c','stroke-dasharray':'3 5'}));root.append(svg('text',{x:left-9,y:yy+4,'text-anchor':'end',fill:'#a1aaa0','font-size':11},v.toFixed(i===0?0:1)));}
  for(const v of [lo,hi])root.append(svg('line',{x1:left,y1:y(v),x2:right,y2:y(v),stroke:'#58986a','stroke-dasharray':'5 5'}));
  let path='',drawing=false;
  for(const row of rows){const v=row.d.values[i];if(v===null){drawing=false;continue;}path+=(drawing?' L ':' M ')+x(row.d.uptime_ms).toFixed(2)+' '+y(v).toFixed(2);drawing=true;}
  if(path)root.append(svg('path',{d:path,fill:'none',stroke:'#58c77a','stroke-width':2.5,'stroke-linejoin':'round'}));
  if(rows.length===1&&values.length)root.append(svg('circle',{cx:left,cy:y(values[0]),r:3,fill:'#58c77a'}));
  root.append(svg('text',{x:left,y:244,fill:'#a1aaa0','font-size':11},(begin/1000).toFixed(0)+' s'));
  root.append(svg('text',{x:right,y:244,'text-anchor':'end',fill:'#a1aaa0','font-size':11},(end/1000).toFixed(0)+' s · ESP32 time'));
  root.setAttribute('aria-label',p.name+' history in '+p.unit+'. Configured range '+lo+' to '+hi+'.');$('sample-count').textContent=rows.length+' samples';
}
function connectionStatus(status,detail){connection=status;const active=status!=='Disconnected';$('connect').disabled=active;$('disconnect').disabled=!active;$('connect-message').textContent=detail||(status==='Connected'?'Subscribed. Waiting for fresh ESP32 samples.':status);render();}
const localClient=new LocalSubscriber({onStatus:connectionStatus,onMessage:receive});
const mqttClient=new MqttSubscriber({onStatus:connectionStatus,onMessage:receive});
let client=localClient;
function connectCircuit(){
  localClient.disconnect();mqttClient.disconnect();
  client=$('source').value==='mqtt'?mqttClient:localClient;
  $('mqtt-settings').hidden=client!==mqttClient;
  try{client.connect($('broker').value.trim(),$('topic').value.trim());}
  catch(error){$('connect-message').textContent=error.message;}
}
$('connect-form').addEventListener('submit',e=>{e.preventDefault();connectCircuit();});
$('source').addEventListener('change',connectCircuit);
$('disconnect').addEventListener('click',()=>client.disconnect());
$('parameter').addEventListener('change',drawChart);
$('health-window').value='180000';
$('health-window').addEventListener('change',drawHealthHistory);
$('export').addEventListener('click',()=>{const url=URL.createObjectURL(new Blob([makeCsv(history)],{type:'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download='water-health-readings.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);});
$('summary-session').addEventListener('change',()=>renderAnalytics());
$('incidents-export').addEventListener('click',()=>{
  const s=selectedSummary();if(!s)return;
  const url=URL.createObjectURL(new Blob([incidentCsv(s,PARAMS)],{type:'text/csv;charset=utf-8'}));
  const a=document.createElement('a');a.href=url;a.download='water-health-incidents.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
});
$('report-print').addEventListener('click',()=>{
  const s=selectedSummary();if(!s)return;
  $('print-report').innerHTML=reportMarkup(s);
  const oldTitle=document.title;document.title='Water_Health_Summary_'+s.session.replace(/[^a-zA-Z0-9_-]/g,'');
  window.addEventListener('afterprint',()=>{document.title=oldTitle;},{once:true});window.print();
});
window.addEventListener('beforeprint',()=>{
  const s=selectedSummary();
  $('print-report').innerHTML=s?reportMarkup(s):'<h1>Water Health — Session Summary</h1><p>No controller data has been received. Start Wokwi and connect the circuit before creating a report.</p>';
});
if(typeof IntersectionObserver==='function') {
  const links=[...document.querySelectorAll('.nav-link')];
  const observer=new IntersectionObserver(entries=>{
    const active=entries.filter(entry=>entry.isIntersecting).sort((a,b)=>a.boundingClientRect.top-b.boundingClientRect.top)[0];
    if(!active)return;
    links.forEach(link=>link.classList.toggle('active',link.getAttribute('href')==='#'+active.target.id));
  },{rootMargin:'-5% 0px -65% 0px'});
  for(const link of links){const section=document.querySelector(link.getAttribute('href'));if(section)observer.observe(section);}
}
setInterval(render,1000);
render();
connectCircuit();
