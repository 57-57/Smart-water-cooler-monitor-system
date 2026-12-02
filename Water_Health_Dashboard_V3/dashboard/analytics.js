// Reports describe received ESP32 decisions; they never determine water status.
// Duration estimates use consecutive samples and ESP32 time, not browser time.
const UINT32 = 4294967296;
const MAX_INTERVAL_MS = 2500;
const stat = () => ({min:null,max:null,sum:0,count:0,missing:0,outsideMs:0,observedMs:0,incidents:0});

export class SessionAnalytics {
  constructor() { this.runs=[]; this.current=null; }
  ingest(d,received) {
    if(!this.current || this.current.session!==d.session) {
      if(this.current?.open) this.close(this.current,'Interrupted by circuit restart',this.current.clock,null);
      const firstClock=d.uptime_ms<Math.max(...d.elapsed_ms,d.recovery_ms)?d.uptime_ms+UINT32:d.uptime_ms;
      this.current={session:d.session,firstReceived:received,lastReceived:received,start:firstClock,clock:firstClock,
        samples:0,observedMs:0,normalMs:0,gaps:0,stats:Array.from({length:4},stat),limits:d.limits,
        previous:null,candidates:[null,null,null,null],incidents:[],incidentCount:0,open:null};
      this.runs.push(this.current); if(this.runs.length>20)this.runs.shift();
    }
    const r=this.current,p=r.previous;
    if(p && d.seq<=p.seq)return false;
    const delta=p?(d.uptime_ms-p.uptime_ms+UINT32)%UINT32:0;
    r.clock+=delta;
    const gap=Boolean(p&&(d.seq!==p.seq+1 || delta>MAX_INTERVAL_MS));
    if(gap){r.gaps++;if(r.open)r.open.partial=true;}
    if(p&&!gap) {
      r.observedMs+=delta;
      const valid=p.values.every(Number.isFinite)&&d.values.every(Number.isFinite);
      if(valid&&p.state==='NORMAL'&&!p.out.some(Boolean))r.normalMs+=delta;
      r.stats.forEach((s,i)=>{
        if(Number.isFinite(p.values[i])&&Number.isFinite(d.values[i])) {
          s.observedMs+=delta;if(p.out[i])s.outsideMs+=delta;
        }
      });
    }
    r.samples++;r.lastReceived=received;r.limits=d.limits;r.lastState=d.state;
    r.stats.forEach((s,i)=>{
      const v=d.values[i];
      if(!Number.isFinite(v)){s.missing++;return;}
      s.min=s.min===null?v:Math.min(s.min,v);s.max=s.max===null?v:Math.max(s.max,v);s.sum+=v;s.count++;
    });
    for(let i=0;i<4;i++) {
      if(d.out[i]&&Number.isFinite(d.values[i])) {
        const v=d.values[i];let c=r.candidates[i];
        if(!c || (p&&(!p.out[i] || d.elapsed_ms[i]<p.elapsed_ms[i]))) {
          c=r.candidates[i]={start:r.clock-d.elapsed_ms[i],min:v,max:v,
            partial:d.elapsed_ms[i]>0 || gap};
        } else {c.min=Math.min(c.min,v);c.max=Math.max(c.max,v);if(gap)c.partial=true;}
      } else r.candidates[i]=null;
    }
    // One incident is one system attention episode, ending only at automatic NORMAL.
    // Confirmed parameters join the episode; brief excursions do not create one.
    if(d.attention&&!r.open) {
      const incident={id:++r.incidentCount,session:r.session,firstAbnormal:null,confirmedAt:r.clock,
        end:null,recoveryStart:null,recoveryMs:null,parameters:{},outcome:'Active',
        partial:gap || !d.confirmed.some(Boolean)};
      r.open=incident;r.incidents.push(incident);if(r.incidents.length>200)r.incidents.shift();
    }
    if(r.open) {
      const incident=r.open;
      for(let i=0;i<4;i++) {
        const c=r.candidates[i];let parameter=incident.parameters[i];
        if(d.confirmed[i]&&!parameter&&c) {
          parameter=incident.parameters[i]={index:i,firstAbnormal:c.start,confirmedAt:r.clock,
            min:c.min,max:c.max,lower:d.limits.lower[i],upper:d.limits.upper[i]};
          r.stats[i].incidents++;
          incident.firstAbnormal=incident.firstAbnormal===null?c.start:Math.min(incident.firstAbnormal,c.start);
          if(c.partial)incident.partial=true;
        }
        if(parameter&&c) {parameter.min=Math.min(parameter.min,c.min);parameter.max=Math.max(parameter.max,c.max);}
      }
      if(d.state==='RECOVERING') {
        incident.outcome='Recovering';incident.recoveryStart=r.clock-d.recovery_ms;
      } else if(d.attention) {incident.outcome='Active';incident.recoveryStart=null;}
      if(!d.attention&&d.state==='NORMAL')this.close(r,'Recovered',r.clock,incident.recoveryStart);
    }
    r.previous=d;return true;
  }
  close(r,outcome,end,recoveryStart) {
    const incident=r.open;if(!incident)return;
    incident.end=end;incident.outcome=outcome;
    incident.recoveryMs=recoveryStart===null?null:Math.max(0,end-recoveryStart);
    if(outcome!=='Recovered'||recoveryStart===null)incident.partial=true;
    r.open=null;
  }
  snapshot(session=this.current?.session) {
    const r=this.runs.find(x=>x.session===session);if(!r)return null;
    return {session:r.session,firstReceived:r.firstReceived,lastReceived:r.lastReceived,samples:r.samples,
      start:r.start,end:r.clock,spanMs:r.clock-r.start,observedMs:r.observedMs,
      unobservedMs:Math.max(0,r.clock-r.start-r.observedMs),normalMs:r.normalMs,gaps:r.gaps,
      lastState:r.lastState,limits:JSON.parse(JSON.stringify(r.limits)),incidentCount:r.incidentCount,
      stats:r.stats.map(s=>({...s,average:s.count?s.sum/s.count:null})),
      incidents:r.incidents.map(i=>({...i,parameters:Object.values(i.parameters).map(p=>({...p})),
        durationMs:Math.max(0,(i.end??r.clock)-i.confirmedAt)}))};
  }
}

export function seconds(ms) {return ms===null||ms===undefined?'—':(ms/1000).toFixed(1)+' s';}
export function peakText(p) {
  // The largest distance outside either boundary is the relevant excursion.
  const low=Math.max(0,p.lower-p.min),high=Math.max(0,p.max-p.upper);
  return {value:low>high?p.min:p.max,direction:low>high?'low':'high'};
}
export function incidentCsv(s,names) {
  const columns=['session','incident','parameter','first_abnormal_esp32_ms','first_confirmed_esp32_ms',
    'observed_min','observed_max','lower_limit','upper_limit','attention_duration_ms',
    'recovery_started_esp32_ms','recovery_completed_esp32_ms','stable_recovery_ms','outcome','partial_observation'];
  const quote=v=>{let t=String(v??'');if(typeof v==='string'&&/^[=+@-]/.test(t))t="'"+t;return '"'+t.replaceAll('"','""')+'"';};
  const rows=s.incidents.flatMap(i=>(i.parameters.length?i.parameters:[null]).map(p=>[
    s.session,i.id,p?names[p.index].name:'Unknown (joined during attention)',p?.firstAbnormal??i.firstAbnormal,
    p?.confirmedAt??i.confirmedAt,p?.min,p?.max,p?.lower,p?.upper,i.durationMs,i.recoveryStart,
    i.outcome==='Recovered'?i.end:null,i.recoveryMs,i.outcome,i.partial?'yes':'no']));
  return columns.join(',')+'\n'+rows.map(r=>r.map(quote).join(',')).join('\n');
}
