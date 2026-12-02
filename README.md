# Smart Water Cooler Monitoring System

An ESP32 project that simulates water cooler monitoring in Wokwi. It tracks
total dissolved solids (TDS), turbidity, pH, and temperature. A local Python
dashboard displays live readings, sensor history, alerts, and a health score.

## How it works

The ESP32 reads four simulated sensors and sends measurements through Wokwi’s
Serial Monitor. A Tampermonkey script forwards the measurements to the local
dashboard. Its sliders and preset scenarios let you test conditions such as
high turbidity or a cooling failure.

## Run the demo

1. Follow the [Wokwi setup guide](Water_Health_Wokwi_Final/START_HERE.txt)
   to set up the ESP32 project, custom chip, and Tampermonkey script.
2. With Python 3.8 or newer, open a terminal in `Water_Health_Dashboard_V3`
   and run `python server.py`. Open the address printed in the terminal.
3. Start the Wokwi simulation and leave its Serial Monitor open. Move a
   slider or select a scenario to see the dashboard respond.

See the [dashboard setup guide](Water_Health_Dashboard_V3/START_HERE.txt)
for troubleshooting.
