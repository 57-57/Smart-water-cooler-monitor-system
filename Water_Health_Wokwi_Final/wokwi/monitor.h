#pragma once
#include <stdint.h>
#include <math.h>

// Simulation settings. Temperature is an operating band, not a potability standard.
static const float LOWER[4] = {100.0f, 0.0f, 6.5f, 5.0f};
static const float UPPER[4] = {300.0f, 1.0f, 8.5f, 30.0f};
static const uint32_t CONFIRM_MS = 10000;
static const uint32_t RECOVERY_MS = 5000;
enum WaterState { NORMAL, MONITORING, ATTENTION, RECOVERING, SENSOR_ERROR };

struct WaterMonitor {
  bool out[4] = {}, valid[4] = {}, confirmed[4] = {}, timing[4] = {};
  uint32_t started[4] = {}, elapsed[4] = {};
  bool attention = false, microbiological = false, recovering = false;
  uint32_t recoveryStarted = 0, recoveryElapsed = 0;
  WaterState state = NORMAL;
  int confirmedCount = 0, healthIndex = 100;

  void update(const float* value, uint32_t now) {
    int abnormal = 0, faults = 0;
    confirmedCount = 0;
    for (int i = 0; i < 4; ++i) {
      valid[i] = isfinite(value[i]);
      if (!valid[i]) ++faults;
      out[i] = valid[i] && (value[i] < LOWER[i] || value[i] > UPPER[i]);
      if (out[i]) {
        ++abnormal;
        if (!timing[i]) { timing[i] = true; started[i] = now; }
        elapsed[i] = uint32_t(now - started[i]);
        confirmed[i] = elapsed[i] >= CONFIRM_MS;
      } else {
        timing[i] = false; elapsed[i] = 0; confirmed[i] = false;
      }
      if (confirmed[i]) ++confirmedCount;
    }
    // A baseline deviation inside the permitted bounds never starts an alarm.
    healthIndex = 100 - confirmedCount * 25; // An illustrative index, not a safety score.
    if (confirmedCount) attention = true;
    if (confirmedCount >= 2) microbiological = true;
    if (attention && abnormal == 0 && faults == 0) {
      if (!recovering) { recovering = true; recoveryStarted = now; }
      recoveryElapsed = uint32_t(now - recoveryStarted);
      if (recoveryElapsed >= RECOVERY_MS) {
        attention = false; microbiological = false; recovering = false;
        recoveryElapsed = 0;
      }
    } else { recovering = false; recoveryElapsed = 0; }
    if (faults) state = SENSOR_ERROR;
    else if (attention) state = recovering ? RECOVERING : ATTENTION;
    else state = abnormal ? MONITORING : NORMAL;
  }
  const char* stateName() const {
    switch (state) {
      case NORMAL: return "NORMAL";
      case MONITORING: return "MONITORING";
      case ATTENTION: return "ATTENTION";
      case RECOVERING: return "RECOVERING";
      default: return "SENSOR_ERROR";
    }
  }
};
