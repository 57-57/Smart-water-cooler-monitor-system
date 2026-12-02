// Small, dependency-free MQTT 3.1.1 subscriber over secure WebSockets.
const enc = new TextEncoder(), dec = new TextDecoder();
export function mqttString(text) {
  const bytes=enc.encode(text);
  if(bytes.length>65535) throw new Error('MQTT string is too long');
  return new Uint8Array([bytes.length>>8,bytes.length&255,...bytes]);
}
export function mqttPacket(header, body) {
  const size=[];let n=body.length;
  do {let digit=n%128;n=Math.floor(n/128);if(n)digit|=128;size.push(digit);}while(n);
  return new Uint8Array([header,...size,...body]);
}
export function extractPackets(buffer) {
  const packets=[];let offset=0;
  while(offset<buffer.length) {
    let n=0,m=1,p=offset+1,digit,count=0;
    do {
      if(p>=buffer.length)return {packets,remainder:buffer.slice(offset)};
      digit=buffer[p++];n+=(digit&127)*m;m*=128;
      if(++count>4)throw new Error('Malformed MQTT packet');
    }while(digit&128);
    if(n>65536)throw new Error('MQTT packet exceeds the dashboard limit');
    if(p+n>buffer.length)break;
    packets.push({header:buffer[offset],body:buffer.slice(p,p+n)});offset=p+n;
  }
  return {packets,remainder:buffer.slice(offset)};
}
export class MqttSubscriber {
  constructor({onStatus,onMessage}) {this.onStatus=onStatus;this.onMessage=onMessage;this.generation=0;this.closed=true;}
  connect(url,topic) {
    if(!url.startsWith('wss://'))throw new Error('Use a secure wss:// broker URL.');
    const address=new URL(url);
    if(!address.hostname)throw new Error('Enter a complete secure broker address.');
    if(!topic||/[+#\u0000]/.test(topic))throw new Error('Use one specific telemetry topic, without wildcards.');
    mqttString(topic);
    this.disconnect();this.url=url;this.topic=topic;this.closed=false;this.lastFailure='';this.open();
  }
  open() {
    const generation=++this.generation;
    this.onStatus('Connecting',this.lastFailure?'Retrying the broker connection. Previous attempt: '+this.lastFailure:'Opening the secure broker connection.');
    this.buffer=new Uint8Array();
    let socket,finished=false,stage='WebSocket',receivedPong=Date.now();
    const active=()=>!finished&&generation===this.generation&&!this.closed;
    const finish=reason=>{
      if(!active())return;
      finished=true;clearTimeout(this.handshake);clearInterval(this.ping);
      this.socket=null;this.lastFailure=reason;
      this.onStatus('Reconnecting',reason+' Retrying in 5 seconds. You can press Disconnect to stop.');
      this.retry=setTimeout(()=>this.open(),5000);
    };
    const fail=reason=>{
      if(!active())return;
      finish(reason);
      try{socket?.close();}catch{}
    };
    const armTimeout=()=>{
      clearTimeout(this.handshake);
      this.handshake=setTimeout(()=>fail(stage==='WebSocket'?
        'The secure WebSocket did not open within 15 seconds. Check the broker address and try another network, such as your phone hotspot.':
        'The broker transport opened, but MQTT connection/subscription did not complete within 15 seconds.'),15000);
    };
    try{socket=this.socket=new WebSocket(this.url,'mqtt');socket.binaryType='arraybuffer';}
    catch(error){finish('Could not open the broker connection: '+error.message);return;}
    // Start the timeout before onopen: blocked WebSockets must not hang forever.
    armTimeout();
    socket.onopen=()=>{
      if(!active())return;
      stage='MQTT';armTimeout();
      this.onStatus('Connecting','Broker transport opened. Waiting for the MQTT subscription.');
      try{
        const id='water-dash-'+crypto.randomUUID().slice(0,12);
        socket.send(mqttPacket(0x10,new Uint8Array([...mqttString('MQTT'),4,2,0,30,...mqttString(id)])));
      }catch(error){fail('Could not start MQTT: '+error.message);}
    };
    socket.onmessage=(event)=>{
      if(!active())return;
      try {
        const bytes=new Uint8Array(event.data);
        this.buffer=new Uint8Array([...this.buffer,...bytes]);
        const result=extractPackets(this.buffer);this.buffer=result.remainder;
        for(const packet of result.packets) {
          const type=packet.header>>4,b=packet.body;
          if(type===2) {
            if(b.length!==2||b[1]!==0)throw new Error('The broker rejected the connection.');
            socket.send(mqttPacket(0x82,new Uint8Array([0,1,...mqttString(this.topic),0])));
          } else if(type===9) {
            if(b.length!==3||b[0]!==0||b[1]!==1||b[2]!==0)throw new Error('The broker rejected the subscription.');
            clearTimeout(this.handshake);stage='Subscribed';receivedPong=Date.now();this.lastFailure='';this.onStatus('Connected');
            this.ping=setInterval(()=>{
              if(!active())return;
              if(Date.now()-receivedPong>45000){fail('The broker stopped answering keep-alive requests.');return;}
              try{if(socket.readyState===WebSocket.OPEN)socket.send(new Uint8Array([0xc0,0]));}
              catch(error){fail('Could not send a keep-alive request: '+error.message);}
            },15000);
          } else if(type===13)receivedPong=Date.now();
          else if(type===3) {
            if(b.length<2)throw new Error('Invalid telemetry packet');
            const length=(b[0]<<8)|b[1],qos=(packet.header>>1)&3;
            if(qos!==0||2+length>b.length)throw new Error('Unexpected telemetry encoding');
            const topic=dec.decode(b.slice(2,2+length));
            if(topic===this.topic)this.onMessage(dec.decode(b.slice(2+length)),Boolean(packet.header&1));
          }
        }
      }catch(error){fail('MQTT connection error: '+error.message);}
    };
    socket.onerror=()=>fail('The secure broker connection failed. Check the broker address, internet connection or network restrictions.');
    socket.onclose=event=>{
      if(!active())return;
      finish(stage==='Subscribed'?'The broker connection closed (code '+event.code+').':'The broker connection closed before subscription (code '+event.code+').');
    };
  }
  disconnect() {
    this.closed=true;++this.generation;clearTimeout(this.retry);clearTimeout(this.handshake);clearInterval(this.ping);
    if(this.socket){this.socket.onclose=null;this.socket.close();this.socket=null;}
    this.onStatus('Disconnected');
  }
}
