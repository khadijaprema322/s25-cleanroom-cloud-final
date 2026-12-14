# Device: ESP32-S3 + DHT22 in Wokwi

The device must send, every **20 seconds**, a JSON message that contains `"scenario":"S25"`, as the device
`s25-2026512858`. There are two ways to get there. If your sketch from the IoT Hub lab already works, use **A**.

## A. Patch your own `SenseCloud_IoTHub.ino` (four edits)

Your lab sketch already signs in, publishes to the topic that ends with `$.ct=application%2Fjson&$.ce=utf-8`, and
prints `[SENT]` lines. Change only these four things:

| # | Change | Why |
|---|---|---|
| 1 | `DEVICE_ID` to `"s25-2026512858"` | the card; it is case-sensitive and must match the device in IoT Hub |
| 2 | `DEVICE_KEY` to the primary key of that device | see below |
| 3 | The sending interval from 30 seconds to **20 seconds** (`30000` becomes `20000`, or whatever your sketch uses for the wait) | the card |
| 4 | Add `"scenario":"S25"` to the JSON the sketch builds | the card: the field is in every message |

Edit 4. Find the line that builds the JSON text. It looks something like the first example (yours may differ); add the
`scenario` part and one more `%s` and argument:

```cpp
// before (example)
snprintf(payload, sizeof(payload),
  "{\"deviceId\":\"%s\",\"temperature\":%.1f,\"humidity\":%.1f,\"msgCount\":%lu,\"timestamp\":%lu}",
  DEVICE_ID, t, h, msgCount, (unsigned long)time(nullptr));

// after
snprintf(payload, sizeof(payload),
  "{\"deviceId\":\"%s\",\"scenario\":\"S25\",\"temperature\":%.1f,\"humidity\":%.1f,\"msgCount\":%lu,\"timestamp\":%lu}",
  DEVICE_ID, t, h, msgCount, (unsigned long)time(nullptr));
```

The JSON must stay valid and **temperature must stay a number** (not a string), otherwise the Event Grid filter on
`data.body.temperature` cannot read it.

**Get the device key.** In Cloud Shell, from the repository folder:

```
bash infra/02-register-device.sh              # creates the device s25-2026512858 if it does not exist
SHOW_KEY=1 bash infra/02-register-device.sh   # prints the primary key once
```

or in the portal: IoT Hub > Device management > Devices > `s25-2026512858` > Primary key. Paste it into `DEVICE_KEY`
**in Wokwi only**. Never put it in a file that goes to GitHub, a screenshot or a chat.

**Check it works.** Start the simulation and open the Serial Monitor. You should see `connected!` and then a `[SENT]`
line every 20 seconds, and the line must contain `"scenario":"S25"`. In Cloud Shell you can also watch the messages:

```
az iot hub monitor-events --hub-name <your-hub> --device-id s25-2026512858
```

The old lab device (`esp32s3-dht22`) stays registered but silent while you do not run it. Do not run two sketches at
once for the final demo: both would fill the same Cosmos DB container (only the S25 device is shown and checked).

## B. Reference sketch `S25_Cleanroom_IoTHub.ino`

A complete, working sketch that already contains all four points. Use it if you start a new Wokwi project.

1. Put `S25_Cleanroom_IoTHub.ino` (rename it to `sketch.ino` in Wokwi) and `root_ca.h` in the project.
2. Add the libraries listed in `libraries.txt` (`PubSubClient`, `DHT sensor library for ESPx`; the sketch uses `DHTesp`, which reads the DHT22 reliably on the ESP32-S3 in Wokwi) in Wokwi's library manager.
3. Fill in `IOT_HUB_HOST` (IoT Hub > Overview > Hostname, ends with `.azure-devices.net`) and `DEVICE_KEY`.
4. `DHT_PIN` (4) must be the pin your DHT22 data wire uses in your circuit. The circuit file (`diagram.json`) is not part
   of this repository on purpose: reuse the circuit from your IoT Hub lab.

What it does, in order: connects to the `Wokwi-GUEST` WiFi, sets the clock from NTP (the SAS token and TLS need the
time), builds a SAS token from the device key (HMAC-SHA256, valid 24 hours), connects to IoT Hub with MQTT over TLS on
port 8883, and publishes the JSON every 20 seconds, the first one right after connecting. If the connection drops it
reconnects with a new token.

`root_ca.h` holds the two root certificates that IoT Hub's certificate chains to (DigiCert Global Root G2 and
Microsoft RSA Root CA 2017), so the sketch verifies the server instead of trusting everyone. They are public
certificates, not secrets.

## Troubleshooting (Serial Monitor)

| You see | Meaning and fix |
|---|---|
| `failed, state = 5` | `DEVICE_ID` or `DEVICE_KEY` is wrong (also: the device is disabled in IoT Hub) |
| `failed, state = -2` | hostname wrong, port 8883 blocked, or (reference sketch) the TLS certificate check failed. To find out, set `ALLOW_INSECURE_TLS` to `1`, run once, and set it back to `0` |
| `[ERROR] DHT22 read failed, nothing sent` | the DHT22 is not connected to `DHT_PIN` in the circuit |
| `[SENT]` lines, but nothing in Azure | check `az iot hub monitor-events`; then the daily limit of the Free hub (8,000 messages; 20 s needs 4,320) |
| No email for readings outside 20 to 24 °C | the topic must end with `$.ct=application%2Fjson&$.ce=utf-8` and `temperature` must be a JSON number |

Wokwi stops the simulation when the browser tab is closed or the computer sleeps. A stopped device is exactly what the
silent-device alert is for: you will get that email after 5 minutes.
