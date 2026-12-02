#pragma once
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
