// Animated cooler adapted from the supplied project.
// Inputs arrive from the Wokwi page controls through ESP32 UART.
// Wokwi virtual ADCs use a 5V full scale; this is a simulator mapping, not hardware wiring.
// The four DAC outputs are measured by ESP32 ADCs. No hidden drift or noise.
// Linear sensor mappings are simulation substitutes, not hardware calibrations.
#include "wokwi-api.h"
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
// Wokwi compiles custom chips separately: protocol embedded here.
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include <math.h>
#include <stdbool.h>
#include <ctype.h>
typedef struct { char client[9]; uint32_t sequence; float value[4]; } Control;
// A complete command changes all four values atomically. No partial frames.
static inline bool parse_control(const char *line, Control *result) {
  if(strncmp(line,"SET ",4))return false;
  const char *space=strchr(line+4,' ');
  if(!space || space-line!=12 || !isdigit((unsigned char)space[1]))return false;
  uint32_t checkedSeq=0;const char *digit=space+1;
  while(isdigit((unsigned char)*digit)) {
    uint32_t n=(uint32_t)(*digit-'0');
    if(checkedSeq>(UINT32_MAX-n)/10)return false;
    checkedSeq=checkedSeq*10+n;digit++;
  }
  if(!checkedSeq || *digit!=' ')return false;
  Control cmd; unsigned long seq; int end=0;
  if(sscanf(line,"SET %8s %lu %f %f %f %f %n",cmd.client,&seq,
      &cmd.value[0],&cmd.value[1],&cmd.value[2],&cmd.value[3],&end)!=6
      || !end || line[end] || strlen(cmd.client)!=8 || seq>UINT32_MAX || !seq) return false;
  for(int i=0;i<8;i++) if(!isxdigit((unsigned char)cmd.client[i])) return false;
  const float maxValue[4]={1000,10,14,50};
  for(int i=0;i<4;i++) if(!isfinite(cmd.value[i]) || cmd.value[i]<0 || cmd.value[i]>maxValue[i]) return false;
  cmd.sequence=(uint32_t)seq; *result=cmd; return true;
}

#define W 180
#define H 240
static inline uint32_t rgb(int r,int g,int b) {return (r&255)|((g&255)<<8)|((b&255)<<16)|0xFF000000u;}
static inline float clampf(float x,float a,float b) {return x<a?a:(x>b?b:x);}
static inline int lerpi(int a,int b,float t) {return a+(int)((b-a)*clampf(t,0,1));}
static const uint8_t FONT[64][5] = {
  {0x00,0x00,0x00,0x00,0x00},{0x00,0x00,0x5F,0x00,0x00},{0x00,0x07,0x00,0x07,0x00},{0x14,0x7F,0x14,0x7F,0x14},
  {0x24,0x2A,0x7F,0x2A,0x12},{0x23,0x13,0x08,0x64,0x62},{0x36,0x49,0x56,0x20,0x50},{0x00,0x05,0x03,0x00,0x00},
  {0x00,0x1C,0x22,0x41,0x00},{0x00,0x41,0x22,0x1C,0x00},{0x2A,0x1C,0x7F,0x1C,0x2A},{0x08,0x08,0x3E,0x08,0x08},
  {0x00,0x50,0x30,0x00,0x00},{0x08,0x08,0x08,0x08,0x08},{0x00,0x60,0x60,0x00,0x00},{0x20,0x10,0x08,0x04,0x02},
  {0x3E,0x51,0x49,0x45,0x3E},{0x00,0x42,0x7F,0x40,0x00},{0x72,0x49,0x49,0x49,0x46},{0x21,0x41,0x49,0x4D,0x33},
  {0x18,0x14,0x12,0x7F,0x10},{0x27,0x45,0x45,0x45,0x39},{0x3C,0x4A,0x49,0x49,0x31},{0x41,0x21,0x11,0x09,0x07},
  {0x36,0x49,0x49,0x49,0x36},{0x46,0x49,0x49,0x29,0x1E},{0x00,0x00,0x14,0x00,0x00},{0x00,0x40,0x34,0x00,0x00},
  {0x00,0x08,0x14,0x22,0x41},{0x14,0x14,0x14,0x14,0x14},{0x00,0x41,0x22,0x14,0x08},{0x02,0x01,0x59,0x09,0x06},
  {0x3E,0x41,0x5D,0x59,0x4E},{0x7C,0x12,0x11,0x12,0x7C},{0x7F,0x49,0x49,0x49,0x36},{0x3E,0x41,0x41,0x41,0x22},
  {0x7F,0x41,0x41,0x41,0x3E},{0x7F,0x49,0x49,0x49,0x41},{0x7F,0x09,0x09,0x09,0x01},{0x3E,0x41,0x41,0x51,0x73},
  {0x7F,0x08,0x08,0x08,0x7F},{0x00,0x41,0x7F,0x41,0x00},{0x20,0x40,0x41,0x3F,0x01},{0x7F,0x08,0x14,0x22,0x41},
  {0x7F,0x40,0x40,0x40,0x40},{0x7F,0x02,0x1C,0x02,0x7F},{0x7F,0x04,0x08,0x10,0x7F},{0x3E,0x41,0x41,0x41,0x3E},
  {0x7F,0x09,0x09,0x09,0x06},{0x3E,0x41,0x51,0x21,0x5E},{0x7F,0x09,0x19,0x29,0x46},{0x26,0x49,0x49,0x49,0x32},
  {0x03,0x01,0x7F,0x01,0x03},{0x3F,0x40,0x40,0x40,0x3F},{0x1F,0x20,0x40,0x20,0x1F},{0x3F,0x40,0x38,0x40,0x3F},
  {0x63,0x14,0x08,0x14,0x63},{0x03,0x04,0x78,0x04,0x03},{0x61,0x59,0x49,0x4D,0x43},{0x00,0x7F,0x41,0x41,0x41},
  {0x02,0x04,0x08,0x10,0x20},{0x00,0x41,0x41,0x41,0x7F},{0x04,0x02,0x01,0x02,0x04},{0x40,0x40,0x40,0x40,0x40},
};

typedef struct {
  pin_t tds,turb,ph,tempA;
  uart_dev_t uart;
  buffer_t fb;
  uint32_t pix[W*H],prev[W*H],frame;
  float tdsPpm,ntu,phVal,temp,level,dispenseLeft;
  bool pumpOn,compOn,uvOn;
  int status;
  char line[128]; unsigned used; bool overflow;
  char reply[64];
} chip_t;
static void px(chip_t *c, int x, int y, uint32_t col) {
  if (x >= 0 && x < W && y >= 0 && y < H) c->pix[y * W + x] = col;
}
static void rect(chip_t *c, int x, int y, int w, int h, uint32_t col) {
  for (int j = y; j < y + h; j++) for (int i = x; i < x + w; i++) px(c, i, j, col);
}
static void frame_(chip_t *c, int x, int y, int w, int h, uint32_t col) {
  for (int i = x; i < x + w; i++) { px(c, i, y, col); px(c, i, y + h - 1, col); }
  for (int j = y; j < y + h; j++) { px(c, x, j, col); px(c, x + w - 1, j, col); }
}
static void disc(chip_t *c, int cx, int cy, int r, uint32_t col) {
  for (int j = -r; j <= r; j++) for (int i = -r; i <= r; i++) if (i * i + j * j <= r * r) px(c, cx + i, cy + j, col);
}
static void line(chip_t *c, int x0, int y0, int x1, int y1, uint32_t col) {
  int dx = abs(x1 - x0), sx = x0 < x1 ? 1 : -1, dy = -abs(y1 - y0), sy = y0 < y1 ? 1 : -1, e = dx + dy;
  for (;;) {
    px(c, x0, y0, col);
    if (x0 == x1 && y0 == y1) break;
    int e2 = 2 * e;
    if (e2 >= dy) { e += dy; x0 += sx; }
    if (e2 <= dx) { e += dx; y0 += sy; }
  }
}
static void text(chip_t *c, int x, int y, const char *s, uint32_t col) {
  for (; *s; s++, x += 6) {
    int ch = *s;
    if (ch >= 'a' && ch <= 'z') ch -= 32;
    if (ch < 32 || ch > 95) ch = '?';
    const uint8_t *g = FONT[ch - 32];
    for (int i = 0; i < 5; i++) for (int j = 0; j < 7; j++) if (g[i] & (1 << j)) px(c, x + i, y + j, col);
  }
}
static void bar(chip_t *c, int x, int y, int w, int h, float frac, uint32_t col) {
  rect(c, x, y, w, h, rgb(55, 60, 68));
  rect(c, x, y, (int)(w * clampf(frac, 0, 1)), h, col);
}

static void outputs(chip_t *c) {
  pin_dac_write(c->tds,c->tdsPpm*5.0f/1000.0f);
  pin_dac_write(c->turb,c->ntu*5.0f/10.0f);
  pin_dac_write(c->ph,c->phVal*5.0f/14.0f);
  pin_dac_write(c->tempA,c->temp*5.0f/50.0f);
}
static void receive(void *ud,uint8_t byte) {
  chip_t *c=ud;
  if(byte=='\n') {
    if(!c->overflow) {
      c->line[c->used]=0;
      Control cmd;
      int state=-1, end=0;
      if(parse_control(c->line,&cmd)) {
        c->tdsPpm=cmd.value[0];c->ntu=cmd.value[1];c->phVal=cmd.value[2];c->temp=cmd.value[3];
        outputs(c);
        snprintf(c->reply,sizeof c->reply,"OK %s %lu\n",cmd.client,(unsigned long)cmd.sequence);
        uart_write(c->uart,(uint8_t*)c->reply,strlen(c->reply));
      } else if(sscanf(c->line,"STATE %d %n",&state,&end)==1 && end>0 && c->line[end]==0 && state>=0 && state<=4) c->status=state;
    }
    c->used=0;c->overflow=false;
  } else if(c->used<sizeof c->line-1 && !c->overflow) c->line[c->used++]=byte;
  else c->overflow=true;
}
static void animate(void *ud) {
  chip_t *c=ud;
  // Cosmetic motion never changes a physical parameter.
  c->compOn=c->temp>14;
  c->dispenseLeft=c->status==0 ? 0.8f*(1.0f-(c->frame%12)/12.0f) : 0;
}
static void on_draw(void *ud) {
  chip_t *c = (chip_t *)ud;
  c->frame++;
  bool compBroken = false;
  char s[40];

  rect(c, 0, 0, W, H, rgb(30, 34, 40));

  text(c, 4, 3, "WATER COOLER", rgb(235, 240, 245));
  // cabinet
  rect(c, 14, 14, 152, 222, rgb(196, 204, 212));
  frame_(c, 14, 14, 152, 222, rgb(120, 128, 138));
  rect(c, 14, 14, 152, 4, rgb(160, 168, 178));

  // tank window
  const int tx = 26, ty = 24, tw = 92, th = 104;
  rect(c, tx, ty, tw, th, rgb(225, 233, 240));
  float dirtiness = clampf(c->ntu / 10.0f, 0, 1);
  uint32_t water = rgb(lerpi(70, 150, dirtiness), lerpi(145, 115, dirtiness), lerpi(230, 60, dirtiness));
  int wh = (int)(th * c->level);
  rect(c, tx, ty + th - wh, tw, wh, water);
  for (int i = 0; i < tw; i += 2) px(c, tx + i, ty + th - wh, rgb(255, 255, 255));        // surface sparkle
  if (c->dispenseLeft > 0 || c->pumpOn) {                                                 // rising bubbles
    for (int k = 0; k < 6; k++) {
      int bx = tx + 10 + (k * 37 + c->frame * 3) % (tw - 20);
      int by = ty + th - 6 - (int)((c->frame * 4 + k * 23) % (wh > 10 ? wh - 6 : 1));
      if (by > ty + th - wh + 2) disc(c, bx, by, 2, rgb(220, 235, 255));
    }
  }
  if (c->uvOn) {                                                                         // UV lamp glow
    rect(c, tx + 4, ty + 2, tw - 8, 4, rgb(190, 90, 255));
    for (int i = 0; i < tw - 8; i += 6) line(c, tx + 6 + i, ty + 7, tx + 3 + i, ty + 18, rgb(170, 110, 240));
    text(c, tx + tw - 18, ty + 9, "UV", rgb(150, 60, 230));
  }
  frame_(c, tx - 1, ty - 1, tw + 2, th + 2, rgb(90, 98, 108));

  // thermometer
  const int thx = 130, thy = 26, thh = 86;
  rect(c, thx, thy, 10, thh, rgb(240, 240, 240));
  frame_(c, thx - 1, thy - 1, 12, thh + 2, rgb(90, 98, 108));
  float tf = clampf(c->temp / 40.0f, 0, 1);
  float hot = clampf((c->temp - 10.0f) / 20.0f, 0, 1);
  uint32_t tcol = rgb(lerpi(40, 230, hot), lerpi(120, 50, hot), lerpi(255, 40, hot));
  rect(c, thx + 2, thy + thh - (int)(thh * tf), 6, (int)(thh * tf), tcol);
  disc(c, thx + 5, thy + thh + 7, 7, tcol);
  snprintf(s, sizeof s, "%.1fC", c->temp);
  text(c, 124, 124, s, rgb(30, 34, 40));

  snprintf(s, sizeof s, "TDS:%4.0f  NTU:%4.2f", c->tdsPpm, c->ntu);
  text(c, 22, 136, s, rgb(40, 44, 50));
  snprintf(s, sizeof s, "PH:%4.1f TEMP:%4.1fC", c->phVal, c->temp);
  text(c, 22, 148, s, rgb(40, 44, 50));
  const char *names[] = {"NORMAL / IN LIMITS", "MONITORING CHANGE", "ATTENTION REQUIRED", "RECOVERING", "SENSOR ERROR"};
  text(c, 22, 160, names[c->status], c->status >= 2 ? rgb(190, 35, 35) : rgb(30, 110, 50));
  // tap + valve
  const int nx = 84;
  rect(c, nx - 10, 176, 20, 8, rgb(70, 76, 86));
  rect(c, nx - 3, 184, 6, 8, rgb(70, 76, 86));
  text(c, nx + 18, 181, "WATER", rgb(40, 90, 130));
  // cup + stream
  frame_(c, nx - 9, 202, 18, 20, rgb(110, 118, 128));
  if (c->dispenseLeft > 0) {
    for (int y = 192; y < 220; y++) if (((y + c->frame * 3) / 3) % 2 == 0) { px(c, nx, y, water); px(c, nx + 1, y, water); }
    rect(c, nx - 8, 222 - (int)(18 * (1.0f - c->dispenseLeft / 0.8f)), 16, (int)(18 * (1.0f - c->dispenseLeft / 0.8f)), water);
  }

  // compressor fan (bottom left)
  const int fx = 34, fy = 210;
  disc(c, fx, fy, 13, rgb(80, 86, 96));
  disc(c, fx, fy, 11, rgb(150, 158, 168));
  float ang = (c->compOn && !compBroken) ? c->frame * 0.7f : 0.3f;
  for (int k = 0; k < 3; k++) {
    float a = ang + k * 2.094f;
    line(c, fx, fy, fx + (int)(10 * cosf(a)), fy + (int)(10 * sinf(a)), rgb(50, 56, 66));
    line(c, fx + 1, fy, fx + 1 + (int)(10 * cosf(a)), fy + (int)(10 * sinf(a)), rgb(50, 56, 66));
  }
  disc(c, fx, fy, 2, rgb(40, 44, 50));
  if (compBroken && c->compOn) { line(c, fx - 9, fy - 9, fx + 9, fy + 9, rgb(220, 40, 40)); line(c, fx - 9, fy + 9, fx + 9, fy - 9, rgb(220, 40, 40)); }
  text(c, 18, 226, compBroken ? "COMP:FAULT" : (c->compOn ? "COMP:ON" : "COMP:OFF"),
       compBroken ? rgb(200, 30, 30) : rgb(40, 44, 50));

  text(c, 118, 207, "4 INPUTS", rgb(40, 44, 50));
  text(c, 118, 219, "MANUAL", rgb(40, 44, 50));
  // send only the rows that changed since the last frame (writing the whole
  // 170 KB picture every frame slows the whole simulation down)
  int y = 0;
  while (y < H) {
    if (memcmp(&c->pix[y * W], &c->prev[y * W], W * 4) == 0) { y++; continue; }
    int y0 = y;
    while (y < H && memcmp(&c->pix[y * W], &c->prev[y * W], W * 4) != 0) y++;
    buffer_write(c->fb, (uint32_t)(y0 * W * 4), &c->pix[y0 * W], (uint32_t)((y - y0) * W * 4));
    memcpy(&c->prev[y0 * W], &c->pix[y0 * W], (size_t)(y - y0) * W * 4);
  }
}

void chip_init(void) {
  chip_t *c=calloc(1,sizeof(chip_t));
  c->tds=pin_init("TDS",ANALOG);c->turb=pin_init("TURB",ANALOG);
  c->ph=pin_init("PH",ANALOG);c->tempA=pin_init("TEMP_A",ANALOG);
  uint32_t width=W,height=H;c->fb=framebuffer_init(&width,&height);
  c->tdsPpm=200;c->ntu=0.3f;c->phVal=7.2f;c->temp=15;c->level=0.92f;
  const uart_config_t cfg={.rx=pin_init("RX",INPUT),.tx=pin_init("TX",INPUT_PULLUP),.baud_rate=115200,.rx_data=receive,.user_data=c};
  c->uart=uart_init(&cfg);outputs(c);
  const timer_config_t anim={.callback=animate,.user_data=c};
  timer_start(timer_init(&anim),250000,true);
  const timer_config_t draw={.callback=on_draw,.user_data=c};
  timer_start(timer_init(&draw),250000,true);
  printf("Cooler ready: four physical inputs, no buzzer or reset button.\n");
}
