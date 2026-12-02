// ==UserScript==
// @name         Water Cooler - Wokwi Controls
// @namespace    water-cooler-demonstration
// @version      1.2.0
// @description  Four sliders, five presets and a local link for actual ESP32 telemetry.
// @match        https://wokwi.com/projects/*
// @run-at       document-idle
// @noframes
// @sandbox      DOM
// @grant        GM_addStyle
// @grant        GM_xmlhttpRequest
// @connect      localhost
// @connect      127.0.0.1
// ==/UserScript==
(function () {
  'use strict';
  if (document.getElementById('water-cooler-controls')) return;
  const PARAMETERS = [
    {name:'TDS', unit:'mg/L', max:1000, step:5, digits:0, low:100, high:300, color:'#38bdf8'},
    {name:'Turbidity', unit:'NTU', max:10, step:0.05, digits:2, low:0, high:1, color:'#a78bfa'},
    {name:'pH', unit:'', max:14, step:0.1, digits:1, low:6.5, high:8.5, color:'#2dd4bf'},
    {name:'Temperature', unit:'°C', max:50, step:0.5, digits:1, low:5, high:30, color:'#fb923c'}
  ];
  const SCENARIOS = [
    {name:'Normal water', values:[200,0.30,7.2,15]},
    {name:'Dirty water', values:[450,6.50,6.0,22]},
    {name:'High minerals', values:[650,0.40,7.5,18]},
    {name:'Acidic water', values:[240,0.60,4.8,20]},
    {name:'Cooling failure', values:[220,0.40,7.3,38]}
  ];
  const host = document.createElement('div');
  host.id = 'water-cooler-controls';
  const root = host.attachShadow({mode:'open'});
  root.innerHTML = `
  <style>
    :host {display:block; min-width:0; color:#e5edf8; font:13px Arial,sans-serif; color-scheme:dark}
    * {box-sizing:border-box}
    .panel {margin:8px; padding:15px; border:1px solid #2c3b51; border-radius:16px; background:linear-gradient(135deg,#111c2e,#0b1220); box-shadow:0 6px 20px #0003}
    header {display:flex; gap:8px; align-items:center; justify-content:space-between; margin-bottom:12px}
    h2 {margin:0; font-size:16px; letter-spacing:.2px}
    #connection {font-size:11px; color:#94a3b8; text-align:right}
    .scenarios {display:grid; grid-template-columns:repeat(5,minmax(0,1fr)); gap:7px; margin-bottom:12px}
    button {border:1px solid #33445e; border-radius:9px; padding:9px 5px; background:#18253a; color:#dce8f8; font:600 11px Arial,sans-serif; min-height:38px; cursor:pointer; transition:background .15s}
    button:hover {background:#253b58; border-color:#6a94be}
    button[aria-pressed=true] {background:#0e4160; border-color:#38bdf8; color:#e0f5ff}
    button:focus-visible,input:focus-visible {outline:2px solid #e2e8f0; outline-offset:3px}
    .sliders {display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:10px}
    .card {min-width:0; background:#101b2d; border:1px solid #24334a; border-radius:11px; padding:11px}
    .card.outside {border-color:#8c502e}
    .label {display:flex; align-items:baseline; justify-content:space-between; gap:8px}
    label {font-weight:600; font-size:12px}
    output {font-weight:700; color:var(--accent); white-space:nowrap; font-size:15px}
    .unit {font-size:10px; color:#94a3b8; margin-left:3px; font-weight:400}
    input[type=range] {appearance:none; -webkit-appearance:none; width:100%; height:7px; margin:17px 0 10px; border-radius:10px; cursor:pointer; background:linear-gradient(to right,var(--accent) 0%,var(--accent) var(--fill),#344155 var(--fill),#344155 100%)}
    input[type=range]::-webkit-slider-thumb {appearance:none; width:18px; height:18px; background:#e8f2fc; border:3px solid var(--accent); border-radius:50%; box-shadow:0 0 0 4px #ffffff09}
    input[type=range]::-moz-range-thumb {width:13px; height:13px; background:#e8f2fc; border:3px solid var(--accent); border-radius:50%}
    .limits {display:flex; justify-content:space-between; gap:5px; color:#92a6bf; font-size:10px}
    .range-state {color:#5cdbad}
    .outside .range-state {color:#fdba74}
    footer {display:flex; flex-wrap:wrap; gap:5px 14px; justify-content:space-between; padding-top:11px; font-size:11px; color:#94a3b8}
    #water-state {color:#c4d3e9; font-weight:600}
    @media(min-width:950px) {.sliders {grid-template-columns:repeat(4,minmax(0,1fr))}}
    @media(max-width:400px) {header {align-items:flex-start} h2 {font-size:13px} .panel {padding:10px} .scenarios {gap:4px} button {font-size:10px} .sliders {gap:6px} .card {padding:8px} output {font-size:13px}}
  </style>
  <section class="panel" aria-label="Water conditions controls">
    <header><h2>Water conditions</h2><span id="connection" role="status">Press Play</span></header>
    <div class="scenarios" aria-label="Water scenarios">${SCENARIOS.map((s,i)=>`<button type="button" data-scenario="${i}" aria-pressed="false">${s.name}</button>`).join('')}</div>
    <div class="sliders">${PARAMETERS.map((p,i)=>`
      <div class="card" id="card-${i}" style="--accent:${p.color}">
        <div class="label"><label for="slider-${i}">${p.name}</label><div><output id="value-${i}" for="slider-${i}"></output><span class="unit">${p.unit}</span></div></div>
        <input id="slider-${i}" type="range" min="0" max="${p.max}" step="${p.step}" aria-describedby="limits-${i}">
        <div class="limits"><span id="limits-${i}">Normal: ${p.low}–${p.high}${p.unit ? ' '+p.unit : ''}</span><span class="range-state" id="range-${i}"></span></div>
      </div>`).join('')}</div>
    <footer><span id="delivery" role="status">Start Wokwi and keep its Serial Monitor open.</span><span id="water-state">Water status: waiting</span><span id="dashboard-link" role="status">Dashboard link: waiting for ESP32 telemetry</span></footer>
  </section>`;

  const get = id => root.getElementById(id);
  const buttons = [...root.querySelectorAll('[data-scenario]')];
  let values = [...SCENARIOS[0].values], activePreset = -1;
  let sequence = 0, pending = null, sending = false, debounce = 0;
  let lastFrame = '', lastSampleTime = null, lastSeen = 0;
  const clientId = [...crypto.getRandomValues(new Uint8Array(4))]
    .map(x => x.toString(16).padStart(2, '0')).join('');
  const pauseButton = () => document.querySelector('button[aria-label="Pause"]');
  const stopButton = () => document.querySelector('button[aria-label="Stop the simulation"]');
  const serialPanel = () => document.querySelector('#simple-tabpanel-0');
  const serialInput = () => document.querySelector(
    '#simple-tabpanel-0 input:not([type="checkbox"]):not([type="range"]), ' +
    '[class*="serial-monitor_serialControls"] input'
  );
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  let receivers=[],discovering=false,lastDiscovery=-10000,relayFrame=null,lastTelemetryKey='';
  const relayRequests=new Set();
  let unloading=false;

  function bridgeRequest(method,url,payload) {
    return new Promise(resolve=>{
      let complete=false,request;
      const finish=value=>{if(complete)return;complete=true;clearTimeout(watchdog);if(request)relayRequests.delete(request);resolve(value);};
      const watchdog=setTimeout(()=>{try{request?.abort();}catch{}finish(null);},1800);
      try {
        request=GM_xmlhttpRequest({method,url,timeout:1500,responseType:'json',nocache:true,
          ...(payload?{headers:{'Content-Type':'application/json'},data:JSON.stringify(payload)}:{}),
          onload:response=>finish(response),onerror:()=>finish(null),ontimeout:()=>finish(null),onabort:()=>finish(null)});
        if(!complete&&request)relayRequests.add(request);
      }catch{finish(null);}
    });
  }

  async function discoverReceivers() {
    if(discovering||unloading||Date.now()-lastDiscovery<8000)return;
    discovering=true;lastDiscovery=Date.now();
    const old=new Map(receivers.map(x=>[x.url,x]));
    const found=await Promise.all(Array.from({length:11},async(_,i)=>{
      const url='http://127.0.0.1:'+(8765+i);
      const response=await bridgeRequest('GET',url+'/api/bridge-info');
      const info=response?.response;
      if(response?.status!==200||info?.bridge!=='water-health-local-v1'||typeof info.token!=='string')return null;
      const previous=old.get(url);
      return previous?.token===info.token?previous:{url,token:info.token,busy:false,lastKey:''};
    }));
    if(!unloading) {
      receivers=found.filter(Boolean);
      if(!receivers.length)get('dashboard-link').textContent='Dashboard link: start the V3 localhost server; allow Tampermonkey access to localhost';
      forwardTelemetry();
    }
    discovering=false;
  }

  function forwardTelemetry() {
    if(unloading||!relayFrame||Date.now()-relayFrame.seenAt>=8000||!pauseButton())return;
    if(typeof GM_xmlhttpRequest!=='function') {
      get('dashboard-link').textContent='Dashboard link: install/enable userscript 1.2.0 with localhost permission';return;
    }
    discoverReceivers();
    for(const receiver of receivers) {
      if(receiver.busy||receiver.lastKey===relayFrame.key)continue;
      receiver.busy=true;
      const sent=relayFrame;
      bridgeRequest('POST',receiver.url+'/api/telemetry',{token:receiver.token,frame:sent.frame}).then(response=>{
        receiver.busy=false;
        if(unloading)return;
        if(response?.status===200&&response.response?.ok&&response.response.session===sent.frame.session&&response.response.seq===sent.frame.seq) {
          receiver.lastKey=sent.key;
          get('dashboard-link').textContent='Dashboard link: sending actual ESP32 samples locally';
        }else {
          receivers=receivers.filter(x=>x!==receiver);
          lastDiscovery=-10000;
          get('dashboard-link').textContent='Dashboard link: receiver unavailable; checking the local server';
        }
      });
    }
  }

  function readTelemetry(text) {
    const records=[...text.matchAll(/# TELEMETRY\s+(\{[^\r\n]+\})/g)];
    const latest=records.at(-1);
    if(!latest) {get('dashboard-link').textContent='Dashboard link: update sketch.ino to emit # TELEMETRY packets';return;}
    let frame;try{frame=JSON.parse(latest[1]);}catch{return;}
    if(frame.version!==1||typeof frame.session!=='string'||!Number.isSafeInteger(frame.seq))return;
    const key=frame.session+':'+frame.seq;
    if(key!==lastTelemetryKey) {
      // Observe one change before forwarding, so an old monitor buffer is not live data.
      if(!lastTelemetryKey){lastTelemetryKey=key;get('dashboard-link').textContent='Dashboard link: waiting for the next ESP32 sample';return;}
      lastTelemetryKey=key;relayFrame={frame,key,seenAt:Date.now()};
    }
    forwardTelemetry();
  }

  function render() {
    PARAMETERS.forEach((p, i) => {
      get('slider-' + i).value = values[i];
      get('slider-' + i).style.setProperty('--fill', 100 * values[i] / p.max + '%');
      get('value-' + i).textContent = values[i].toFixed(p.digits);
      get('slider-' + i).setAttribute('aria-valuetext', values[i].toFixed(p.digits) + ' ' + p.unit);
      const outside = values[i] < p.low || values[i] > p.high;
      get('card-' + i).classList.toggle('outside', outside);
      get('range-' + i).textContent = outside ? 'Outside limits' : 'In range';
    });
    buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(i === activePreset)));
  }

  function writeInput(input, text) {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(input, text);
    input.dispatchEvent(new Event('input', {bubbles: true}));
    input.dispatchEvent(new Event('change', {bubbles: true}));
  }

  async function transmit() {
    if (!pending || sending || debounce) return;
    if (!pauseButton()) {
      get('delivery').textContent = stopButton()
        ? 'Resume Wokwi to apply this change.' : 'Press Play to apply this change.';
      return;
    }
    const input = serialInput();
    if (!input || input.disabled || !input.getClientRects().length) {
      get('delivery').textContent = 'Open the SERIAL MONITOR tab and expand it.';
      return;
    }
    if (document.activeElement === input && input.value.trim()) {
      get('delivery').textContent = 'Finish or clear the text in the Serial Monitor input.';
      return;
    }
    const command = pending;
    if (command.attempts >= 3) {
      get('delivery').textContent = 'No cooler acknowledgement. Check the Serial Monitor.';
      return;
    }
    sending = true;
    command.attempts++;
    command.sentAt = Date.now();
    const line = `SET ${clientId} ${command.seq} ${command.values.map(v => v.toFixed(2)).join(' ')}`;
    const previousText = input.value;
    try {
      writeInput(input, line);
      await sleep(40);
      if (pending !== command || !pauseButton() || !input.isConnected) {
        if (input.isConnected && input.value === line) writeInput(input, previousText);
        return;
      }
      get('delivery').textContent = 'Sending to ESP32 · waiting for cooler acknowledgement…';
      const key = {key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true};
      input.dispatchEvent(new KeyboardEvent('keydown', key));
      await sleep(25);
      // Wokwi versions may handle Enter in keydown or keypress.
      if (input.value === line) input.dispatchEvent(new KeyboardEvent('keypress', key));
      input.dispatchEvent(new KeyboardEvent('keyup', key));
    } catch (error) {
      get('delivery').textContent = 'Serial input error: ' + error.message;
      console.error('Water cooler controls:', error);
    } finally {
      sending = false;
    }
  }

  function change(next, preset, delayed) {
    values = [...next];
    activePreset = preset;
    pending = {seq: ++sequence, values: [...values], attempts: 0, sentAt: 0};
    render();
    clearTimeout(debounce);
    debounce = 0;
    get('delivery').textContent = 'Input changed · not applied yet';
    if (delayed) debounce = setTimeout(() => {debounce = 0; transmit();}, 180);
    else transmit();
  }

  buttons.forEach((b, i) => b.addEventListener('click', () => change(SCENARIOS[i].values, i, false)));
  PARAMETERS.forEach((p, i) => {
    get('slider-' + i).addEventListener('input', event => {
      const next = [...values];
      next[i] = Number(event.target.value);
      change(next, -1, true);
    });
    get('slider-' + i).addEventListener('change', () => {
      clearTimeout(debounce); debounce = 0; transmit();
    });
  });
  // Let native sliders work without forwarding their gestures to Wokwi's canvas.
  ['pointerdown', 'pointermove', 'pointerup', 'mousedown', 'mousemove', 'mouseup',
   'touchstart', 'touchmove', 'touchend', 'click', 'keydown', 'keyup'].forEach(name => {
    root.addEventListener(name, event => event.stopPropagation());
  });

  function poll() {
    if (!pauseButton()) {
      get('connection').textContent = stopButton() ? 'Simulation paused' : 'Press Play';
      get('water-state').textContent = 'Water status: waiting for running ESP32';
      return;
    }
    const panel = serialPanel();
    const input = serialInput();
    if (!panel || !input || !input.getClientRects().length) {
      get('connection').textContent = 'Open SERIAL MONITOR';
      get('water-state').textContent = 'Water status: readings unavailable';
      return;
    }
    get('connection').textContent = 'Serial control ready';
    const text = (panel.querySelector('pre')?.textContent || '').slice(-20000);
    readTelemetry(text);
    if (pending && pending.attempts) {
      const acknowledgements = [...text.matchAll(/# Input applied:\s*([0-9a-f]{8})\s+(\d+)/gi)];
      if (acknowledgements.some(m => m[1] === clientId && Number(m[2]) === pending.seq)) {
        pending = null;
        get('delivery').textContent = 'Applied to simulated sensors';
      }
    }
    const frames = [...text.matchAll(/(\d+),\s*(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?),\s*(NORMAL|MONITORING|ATTENTION|RECOVERING|SENSOR_ERROR),\s*([01])/g)];
    const frame = frames.at(-1);
    if (frame && frame[0] !== lastFrame) {
      const sampleTime = Number(frame[1]);
      const actual = frame.slice(2, 6).map(Number);
      if (actual.every((v, i) => Number.isFinite(v) && v >= 0 && v <= PARAMETERS[i].max)) {
        if (lastSampleTime !== null && sampleTime < lastSampleTime) {
          pending = null; activePreset = -1;
          values = actual; render();
          get('delivery').textContent = 'Restart detected · reading current sensor values';
        } else if (lastSampleTime === null && !pending) {
          values = actual; render();
        }
        lastSampleTime = sampleTime;
        lastFrame = frame[0]; lastSeen = Date.now();
        const labels = {NORMAL: 'Normal / in limits', MONITORING: 'Monitoring change',
          ATTENTION: 'Attention required', RECOVERING: 'Recovering', SENSOR_ERROR: 'Sensor error'};
        get('water-state').textContent = 'Water status: ' + labels[frame[6]];
      }
    }
    if (!lastSeen || Date.now() - lastSeen > 15000) {
      get('water-state').textContent = 'Water status: waiting for a new sensor sample';
    }
    if (pending && !sending && !debounce && Date.now() - pending.sentAt >= 2500) transmit();
  }

  GM_addStyle(`.water-demo-preview {display:grid !important; grid-template-rows:auto auto minmax(0,1fr) !important; min-height:0 !important}
    .water-demo-preview > [class*="simulation_container"] {height:100% !important; min-height:0 !important}
    #water-cooler-controls {min-width:0}`);
  function mount() {
    const sim = document.querySelector('[class*="simulation_container"]');
    if (!sim || !sim.parentElement) return;
    const preview = sim.parentElement;
    preview.classList.add('water-demo-preview');
    if (host.parentElement !== preview || host.nextElementSibling !== sim) preview.insertBefore(host, sim);
  }
  render(); mount();
  const observer = new MutationObserver(mount);
  observer.observe(document.body, {childList: true, subtree: true});
  const timer = setInterval(poll, 250);
  poll();
  window.addEventListener('beforeunload', () => {
    unloading=true;for(const request of relayRequests){try{request.abort();}catch{}}
    relayRequests.clear();
    clearInterval(timer); clearTimeout(debounce); observer.disconnect();
  });
})();
