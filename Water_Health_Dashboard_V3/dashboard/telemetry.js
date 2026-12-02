export const PARAMS=[{name:'TDS',unit:'mg/L',digits:0},{name:'Turbidity',unit:'NTU',digits:2},{name:'pH',unit:'pH',digits:2},{name:'Temperature',unit:'°C',digits:2}];
const states=new Set(['NORMAL','MONITORING','ATTENTION','RECOVERING','SENSOR_ERROR']);
const binary=x=>x===true||x===false||x===0||x===1;
export function parseTelemetry(text) {
  const d=JSON.parse(text);
  if(d.version!==1||typeof d.session!=='string'||d.session.length>64||!d.session||!Number.isSafeInteger(d.seq)||d.seq<0||!Number.isFinite(d.uptime_ms)||d.uptime_ms<0||!states.has(d.state))throw new Error('Unsupported telemetry');
  if(!Array.isArray(d.values)||d.values.length!==4||!d.values.every(x=>x===null||Number.isFinite(x)))throw new Error('Invalid readings');
  for(const name of ['out','confirmed'])if(!Array.isArray(d[name])||d[name].length!==4||!d[name].every(binary))throw new Error('Invalid sensor status');
  if(!Array.isArray(d.elapsed_ms)||d.elapsed_ms.length!==4||!d.elapsed_ms.every(x=>Number.isFinite(x)&&x>=0))throw new Error('Invalid timers');
  for(const name of ['attention','microbiological'])if(!binary(d[name]))throw new Error('Invalid system status');
  if(!Number.isFinite(d.recovery_ms)||d.recovery_ms<0||!Number.isSafeInteger(d.ack_count)||d.ack_count<0||!Number.isInteger(d.health_index)||d.health_index<0||d.health_index>100)throw new Error('Invalid metadata');
  if(d.baseline!==null&&(!Array.isArray(d.baseline)||d.baseline.length!==4||!d.baseline.every(Number.isFinite)))throw new Error('Invalid baseline');
  const l=d.limits;
  if(!l||!Array.isArray(l.lower)||!Array.isArray(l.upper)||l.lower.length!==4||l.upper.length!==4||!l.lower.every(Number.isFinite)||!l.upper.every(Number.isFinite)||!l.lower.every((x,i)=>x<=l.upper[i])||!Number.isFinite(l.confirm_ms)||l.confirm_ms<=0||!Number.isFinite(l.recovery_ms)||l.recovery_ms<=0)throw new Error('Invalid limits');
  return d;
}
export function statusCopy(d) {
  const abnormal=d.out.map((v,i)=>v?PARAMS[i].name:null).filter(Boolean).join(', ');
  switch(d.state){
    case 'NORMAL':return ['Normal — within configured limits','All monitored readings are within their limits. Variations inside these limits do not trigger attention.'];
    case 'MONITORING':return ['Monitoring a temporary change',abnormal+' outside limits. The ESP32 is waiting for a continuous '+(d.limits.confirm_ms/1000)+'-second excursion before confirming attention.'];
    case 'ATTENTION':return ['Attention required',abnormal?abnormal+' outside limits. A sustained abnormal condition has been confirmed.':'A confirmed condition remains active until stable recovery is complete.'];
    case 'RECOVERING':return ['Recovery in progress','Readings are back within limits. '+(d.recovery_ms/1000).toFixed(0)+' / '+(d.limits.recovery_ms/1000)+' seconds of stable recovery.'];
    default:return ['Sensor error — inspection required','A sensor reading is unavailable. The display cannot confirm a normal monitored condition.'];
  }
}
export function makeCsv(rows){
  const header='received_utc,session,sequence,esp32_time_ms,tds_mgL,turbidity_NTU,pH,temperature_C,state,microbiological_test,tds_abnormal_ms,turbidity_abnormal_ms,ph_abnormal_ms,temp_abnormal_ms';
  const quote=x=>'"'+String(x??'').replaceAll('"','""')+'"';
  return header+'\n'+rows.map(({d,received})=>[new Date(received).toISOString(),d.session,d.seq,d.uptime_ms,...d.values,d.state,Number(Boolean(d.microbiological)),...d.elapsed_ms].map(quote).join(',')).join('\n');
}
