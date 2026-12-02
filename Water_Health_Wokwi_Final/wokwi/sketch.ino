// SMART WATER COOLER HEALTH MONITORING - circuit simulation
// Four physical parameters controlled by sliders and presets inside the Wokwi page.
// Their linear mappings are demonstration models, NOT real sensor calibrations.
#include <WiFi.h>
#include <PubSubClient.h>
#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>
#include <freertos/FreeRTOS.h>
#include <freertos/queue.h>
#include "monitor.h"
#include "control-protocol.h"

const int TDS_PIN=34, TURB_PIN=35, PH_PIN=32, TEMP_PIN=39;
const int RED_PIN=25, GREEN_PIN=26, BLUE_PIN=27;
const char* BROKER="broker.emqx.io";
const char* TOPIC="water-health/sit-demo-d44c7a91/telemetry";
const char* CONTROL_BASE="water-health/sit-demo-d44c7a91/simulation-control/";
char controlTopic[96];
const char* APPLIED_TOPIC="water-health/sit-demo-d44c7a91/simulation-applied";

WiFiClient transport;
PubSubClient mqtt(transport);
Adafruit_SSD1306 oled(128,64,&Wire,-1);
WaterMonitor monitor;
float readings[4]={200,.3,7.2,15};
float baseline[4]={}, baselineSum[4]={};
uint8_t baselineSamples=0;
bool baselineReady=false, oledReady=false;
uint32_t lastSample=0, lastConnect=0, sequence=0;
char session[20];
struct Outbound { uint32_t sampledAt; char text[1500]; };
QueueHandle_t outboundQueue,controlQueue,appliedQueue;
struct Applied {char text[220];};
Control pendingControl;
bool controlPending=false;
uint32_t lastControlSend=0;
char consoleLine[128];unsigned consoleUsed=0;bool consoleOverflow=false;
char coolerLine[80];unsigned coolerUsed=0;bool coolerOverflow=false;
void receiveControl(char* topic, byte* payload, unsigned int length) {
  if(strcmp(topic,controlTopic) || !length || length>=128) return;
  char line[128]; memcpy(line,payload,length);line[length]=0;
  if(memchr(line,0,length))return;
  Control command;
  if(parse_control(line,&command))xQueueOverwrite(controlQueue,&command);
}
void serviceCooler(uint32_t now) {
  while(Serial.available()) {
    char ch=Serial.read();
    if(ch=='\r')continue;
    if(ch=='\n') {
      consoleLine[consoleUsed]=0;
      Control manual;
      if(!consoleOverflow && parse_control(consoleLine,&manual))xQueueOverwrite(controlQueue,&manual);
      else Serial.println("# Invalid SET command");
      consoleUsed=0;consoleOverflow=false;
    } else if(consoleUsed<sizeof consoleLine-1 && !consoleOverflow)consoleLine[consoleUsed++]=ch;
    else consoleOverflow=true;
  }
  Control cmd;
  if(xQueueReceive(controlQueue,&cmd,0)==pdTRUE) {
    pendingControl=cmd;controlPending=true;lastControlSend=now-2000;
  }
  if(controlPending && uint32_t(now-lastControlSend)>=2000) {
    lastControlSend=now;
    Serial2.printf("SET %s %lu %.2f %.2f %.2f %.2f\n",pendingControl.client,
      (unsigned long)pendingControl.sequence,pendingControl.value[0],pendingControl.value[1],pendingControl.value[2],pendingControl.value[3]);
  }
  while(Serial2.available()) {
    char ch=Serial2.read();
    if(ch=='\n') {
      if(!coolerOverflow) {
        coolerLine[coolerUsed]=0;char id[9];unsigned long seq;int end=0;
        if(sscanf(coolerLine,"OK %8s %lu %n",id,&seq,&end)==2 && end && !coolerLine[end]
           && controlPending && !strcmp(id,pendingControl.client) && seq==pendingControl.sequence) {
          controlPending=false;
          Applied a;
          snprintf(a.text,sizeof a.text,"{\"session\":\"%s\",\"client\":\"%s\",\"seq\":%lu,\"values\":[%.2f,%.2f,%.2f,%.2f]}",session,id,seq,
            pendingControl.value[0],pendingControl.value[1],pendingControl.value[2],pendingControl.value[3]);
          xQueueOverwrite(appliedQueue,&a);
          Serial.printf("# Input applied: %s %lu\n",id,seq);
        }
      }
      coolerUsed=0;coolerOverflow=false;
    } else if(coolerUsed<sizeof coolerLine-1 && !coolerOverflow) coolerLine[coolerUsed++]=ch;
    else coolerOverflow=true;
  }
}
struct Record { uint32_t time; float values[4]; WaterState state; };
Record history[60];
uint8_t historyHead=0;

float rounded(float x, int digits) {
  float scale = digits == 0 ? 1 : digits == 1 ? 10 : 100;
  return roundf(x*scale)/scale;
}
void led(uint8_t r,uint8_t g,uint8_t b) {
  analogWrite(RED_PIN,r); analogWrite(GREEN_PIN,g); analogWrite(BLUE_PIN,b);
}
void showDisplay() {
  if (!oledReady) return;
  oled.clearDisplay(); oled.setTextColor(SSD1306_WHITE); oled.setTextSize(1);
  oled.setCursor(0,0); oled.println("WATER HEALTH MONITOR");
  oled.setCursor(0,12); oled.print("TDS:"); oled.print(readings[0],0); oled.println(" mg/L");
  oled.print("Turb:"); oled.print(readings[1],2); oled.println(" NTU");
  oled.print("pH:"); oled.print(readings[2],2);
  oled.print(" T:");
  if(monitor.valid[3]) oled.print(readings[3],1); else oled.print("ERR");
  oled.println(" C");
  oled.setCursor(0,39);
  if (monitor.state==NORMAL) oled.println("NORMAL / IN LIMITS");
  else if (monitor.state==MONITORING) oled.println("MONITORING CHANGE");
  else if (monitor.state==ATTENTION) oled.println("ATTENTION REQUIRED");
  else if (monitor.state==RECOVERING) oled.println("RECOVERING...");
  else oled.println("SENSOR ERROR");
  oled.setCursor(0,51);
  if(monitor.microbiological) oled.print("MICROBIO TEST ADVISED");
  else if(monitor.recovering) {
    oled.print("Stable ");oled.print(monitor.recoveryElapsed/1000);oled.print("/5s");
  } else {
    uint32_t longest=0;
    for(int i=0;i<4;i++) if(monitor.elapsed[i]>longest) longest=monitor.elapsed[i];
    if(monitor.state==MONITORING) {oled.print("Outside ");oled.print(longest/1000);oled.print("/10s");}
    else oled.print(baselineReady ? "Baseline recorded" : "Recording baseline");
  }
  oled.display();
}
void publishReadings(uint32_t now) {
  Outbound outbound; outbound.sampledAt=now;
  char temp[24], base[140];
  if(monitor.valid[3]) snprintf(temp,sizeof(temp),"%.2f",readings[3]);
  else strcpy(temp,"null");
  if(baselineReady) snprintf(base,sizeof(base),"[%.2f,%.2f,%.2f,%.2f]",baseline[0],baseline[1],baseline[2],baseline[3]);
  else strcpy(base,"null");
  snprintf(outbound.text,sizeof(outbound.text),
    "{\"version\":1,\"session\":\"%s\",\"seq\":%lu,\"uptime_ms\":%lu,"
    "\"values\":[%.0f,%.2f,%.2f,%s],\"state\":\"%s\","
    "\"out\":[%d,%d,%d,%d],\"confirmed\":[%d,%d,%d,%d],"
    "\"elapsed_ms\":[%lu,%lu,%lu,%lu],\"attention\":%d,\"microbiological\":%d,"
    "\"recovery_ms\":%lu,\"health_index\":%d,\"baseline\":%s,\"ack_count\":%lu,"
    "\"limits\":{\"lower\":[100,0,6.5,5],\"upper\":[300,1,8.5,30],\"confirm_ms\":10000,\"recovery_ms\":5000}}",
    session,(unsigned long)sequence,(unsigned long)now,
    readings[0],readings[1],readings[2],temp,monitor.stateName(),
    monitor.out[0],monitor.out[1],monitor.out[2],monitor.out[3],
    monitor.confirmed[0],monitor.confirmed[1],monitor.confirmed[2],monitor.confirmed[3],
    (unsigned long)monitor.elapsed[0],(unsigned long)monitor.elapsed[1],
    (unsigned long)monitor.elapsed[2],(unsigned long)monitor.elapsed[3],
    monitor.attention,monitor.microbiological,(unsigned long)monitor.recoveryElapsed,
    monitor.healthIndex,base,0UL); // Legacy schema field; no acknowledgement control.
  // Forward the same real controller telemetry to the local dashboard link.
  // Sampling/status/health decisions stay in the ESP32, independent of MQTT.
  Serial.print("# TELEMETRY "); Serial.println(outbound.text);
  xQueueOverwrite(outboundQueue,&outbound);
}
void takeSample(uint32_t now) {
  // 12-bit ESP32 ADC mapping, with values rounded before threshold comparison.
  readings[0]=rounded(analogRead(TDS_PIN)*1000.0f/4095.0f,0);
  readings[1]=rounded(analogRead(TURB_PIN)*10.0f/4095.0f,2);
  readings[2]=rounded(analogRead(PH_PIN)*14.0f/4095.0f,2);
  readings[3]=rounded(analogRead(TEMP_PIN)*50.0f/4095.0f,1);
  monitor.update(readings,now);
  Serial2.printf("STATE %d\n",int(monitor.state));
  if(!baselineReady) {
    bool normal=true;
    for(int i=0;i<4;i++) if(!monitor.valid[i]||monitor.out[i]) normal=false;
    if(normal) {
      for(int i=0;i<4;i++) baselineSum[i]+=readings[i];
      if(++baselineSamples==5) {
        for(int i=0;i<4;i++) baseline[i]=baselineSum[i]/5;
        baselineReady=true;
      }
    } else {baselineSamples=0;for(int i=0;i<4;i++)baselineSum[i]=0;}
  }
  Record& r=history[historyHead]; r.time=now;r.state=monitor.state;
  for(int i=0;i<4;i++)r.values[i]=readings[i];
  historyHead=(historyHead+1)%60;
  if(monitor.state==SENSOR_ERROR||monitor.attention) led(255,0,0);
  else if(monitor.state==MONITORING) led(255,180,0);
  else led(0,255,0);
  showDisplay();
  ++sequence;
  Serial.printf("%lu,%.0f,%.2f,%.2f,%.2f,%s,%d\n",(unsigned long)now,
    readings[0],readings[1],readings[2],readings[3],monitor.stateName(),monitor.microbiological);
  publishReadings(now);
}
void networkTask(void*) {
  // Network waits never block sampling, display updates, or persistence timers.
  Outbound message;Applied applied;
  int lastWifiStatus=-1;
  uint32_t lastPublishLog=0;
  for(;;) {
    uint32_t now=millis();
    int wifiStatus=WiFi.status();
    if(wifiStatus!=lastWifiStatus) {
      lastWifiStatus=wifiStatus;
      if(wifiStatus==WL_CONNECTED) {
        Serial.print("# WiFi connected: ");Serial.println(WiFi.localIP());
      } else Serial.printf("# WiFi waiting; status=%d\n",wifiStatus);
    }
    if(WiFi.status()==WL_CONNECTED && !mqtt.connected() && uint32_t(now-lastConnect)>=5000) {
      lastConnect=now;
      char clientId[40];snprintf(clientId,sizeof(clientId),"water-%s",session);
      Serial.printf("# MQTT connecting to %s:1883\n",BROKER);
      if(mqtt.connect(clientId)) {
        if(!mqtt.subscribe(controlTopic)){
          Serial.println("# Control subscription failed; reconnecting");
          mqtt.disconnect();
        }
        
        Serial.print("# MQTT CONNECTED; topic=");Serial.println(TOPIC);
      } else {
        Serial.printf("# MQTT connection failed; code=%d\n",mqtt.state());
      }
      lastConnect=millis();
    }
    if(mqtt.connected()) {
      mqtt.loop();
      if(xQueueReceive(appliedQueue,&applied,0)==pdTRUE && !mqtt.publish(APPLIED_TOPIC,applied.text,false))
        xQueueOverwrite(appliedQueue,&applied);
      if(xQueueReceive(outboundQueue,&message,0)==pdTRUE && uint32_t(millis()-message.sampledAt)<3000) {
        bool sent=mqtt.publish(TOPIC,message.text,false);
        if(!sent)Serial.printf("# MQTT publish failed; code=%d\n",mqtt.state());
        else if(uint32_t(millis()-lastPublishLog)>=5000) {
          lastPublishLog=millis();Serial.println("# MQTT readings published");
        }
      }
    }
    vTaskDelay(pdMS_TO_TICKS(20));
  }
}
void setup() {
  Serial.begin(115200);
  Serial2.begin(115200,SERIAL_8N1,16,17);
  Serial.println("time_ms,tds_mgL,turbidity_NTU,pH,temp_C,state,microbiological_test");
  analogReadResolution(12);
  pinMode(RED_PIN,OUTPUT);pinMode(GREEN_PIN,OUTPUT);pinMode(BLUE_PIN,OUTPUT);
  Wire.begin(21,22);oledReady=oled.begin(SSD1306_SWITCHCAPVCC,0x3C);
  snprintf(session,sizeof(session),"%08lx",(unsigned long)esp_random());
  snprintf(controlTopic,sizeof controlTopic,"%s%s",CONTROL_BASE,session);
  mqtt.setServer(BROKER,1883);mqtt.setCallback(receiveControl);
  if(!mqtt.setBufferSize(1600))Serial.println("# ERROR: MQTT buffer allocation failed");
  mqtt.setSocketTimeout(15);mqtt.setKeepAlive(60);
  transport.setTimeout(15000);
  WiFi.mode(WIFI_STA);WiFi.setAutoReconnect(true);
  WiFi.begin("Wokwi-GUEST","",6);
  outboundQueue=xQueueCreate(1,sizeof(Outbound));
  controlQueue=xQueueCreate(1,sizeof(Control));appliedQueue=xQueueCreate(1,sizeof(Applied));
  xTaskCreatePinnedToCore(networkTask,"network",8192,nullptr,1,nullptr,0);
}
void loop() {
  uint32_t now=millis();
  serviceCooler(now);
  if(uint32_t(now-lastSample)>=1000){lastSample=now;takeSample(now);}
  delay(5);
}
