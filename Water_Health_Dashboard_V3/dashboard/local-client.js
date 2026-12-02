// Reads real ESP32 packets received by the local Python server.
export class LocalSubscriber {
  constructor({onStatus,onMessage}) {
    this.onStatus=onStatus;this.onMessage=onMessage;
    this.generation=0;this.closed=true;this.cursor=null;
  }
  connect() {
    this.disconnect();this.closed=false;this.cursor=null;
    const generation=++this.generation;
    this.onStatus('Connecting','Opening the local Wokwi link.');
    this.poll(generation);
  }
  async poll(generation) {
    if(this.closed||generation!==this.generation)return;
    const abort=new AbortController();this.request=abort;
    const timeout=setTimeout(()=>abort.abort(),3000);
    let delay=500;
    try {
      const suffix=this.cursor===null?'':'?after='+this.cursor;
      const response=await fetch('/api/telemetry'+suffix,{cache:'no-store',signal:abort.signal});
      if(!response.ok)throw new Error('Local server returned '+response.status);
      const data=await response.json();
      if(this.closed||generation!==this.generation)return;
      if(data.bridge!=='water-health-local-v1'||!Array.isArray(data.frames)||!Number.isSafeInteger(data.revision))throw new Error('Open the dashboard using the new server.py.');
      this.cursor=data.revision;
      this.onStatus('Connected',data.frames.length?
        'Receiving ESP32 telemetry through the local Wokwi link.':
        data.age_ms===null?'Local server ready. Waiting for Wokwi: enable userscript 1.2.0 and keep Serial Monitor open.':
        data.age_ms>=8000?'Local link ready; waiting for a fresh ESP32 sample.':'Local link connected.');
      for(const frame of data.frames)this.onMessage(JSON.stringify(frame),false);
    } catch(error) {
      if(this.closed||generation!==this.generation)return;
      delay=2000;
      this.onStatus('Reconnecting','Cannot reach the local receiver. Keep the new Python server running. '+error.message);
    } finally {
      clearTimeout(timeout);
      if(!this.closed&&generation===this.generation)this.retry=setTimeout(()=>this.poll(generation),delay);
    }
  }
  disconnect() {
    this.closed=true;++this.generation;clearTimeout(this.retry);
    this.request?.abort();this.request=null;
    this.onStatus('Disconnected');
  }
}
