// S25 Semiconductor Cleanroom  -  ESP32-S3 + DHT22  ->  Azure IoT Hub (MQTT over TLS)
//
// Reference sketch for the Wokwi project. If your own SenseCloud_IoTHub.ino from the IoT Hub lab already works,
// you do NOT need this file: apply the four edits listed in device/README.md to your sketch instead.
//
// What this sketch does
//   1. connects to WiFi (Wokwi-GUEST) and sets the clock from NTP (needed for the SAS token and TLS)
//   2. connects to IoT Hub with MQTT over TLS as device s25-2026512858 (SAS token made from the device key)
//   3. every 20 seconds reads the DHT22 and publishes JSON
//        {"deviceId":"s25-2026512858","scenario":"S25","temperature":22.0,"humidity":40.0,"msgCount":7,"timestamp":1794200000}
//      to  devices/<deviceId>/messages/events/$.ct=application%2Fjson&$.ce=utf-8
//      The "$.ct=application/json" part makes IoT Hub treat the body as JSON, which Event Grid needs to
//      filter on data.body.temperature.
//
// SECURITY: DEVICE_KEY is a secret. Paste it into Wokwi only. Never commit the real key to GitHub.

#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <PubSubClient.h>
#include "DHTesp.h"            // library "DHT sensor library for ESPx" (reliable timing on ESP32)
#include <time.h>
#include "mbedtls/md.h"
#include "mbedtls/base64.h"
#include "root_ca.h"

// ---- 1. your settings ------------------------------------------------------------------------------
const char* WIFI_SSID     = "Wokwi-GUEST";
const char* WIFI_PASSWORD = "";
const char* IOT_HUB_HOST  = "s25-iot-hub-2858.azure-devices.net";  // IoT Hub > Overview > Hostname
const char* DEVICE_ID     = "s25-2026512858";                         // scenario card S25
const char* DEVICE_KEY    = "BMnSgPRUyC5Dq0BZddMlsIQKgxL03+ZfoybkWHUOg+U=";           // IoT Hub > Devices > your device > Primary key        // IoT Hub > Devices > your device > Primary key
const char* SCENARIO      = "S25";                                    // scenario card S25: field in every message
const unsigned long SEND_INTERVAL_MS = 20000;                         // scenario card S25: 20 seconds

const int DHT_PIN = 4;          // must match the pin of the DHT22 SDA wire in YOUR Wokwi circuit

// Set to 1 only if the TLS handshake fails (state = -2) and you need to get on; it skips certificate checking.
#define ALLOW_INSECURE_TLS 0
// -----------------------------------------------------------------------------------------------------

WiFiClientSecure tlsClient;
PubSubClient mqtt(tlsClient);
DHTesp dht;

unsigned long lastSend = 0;
bool firstSend = true;
unsigned long msgCount = 0;

// Percent-encode everything except letters, digits and - _ . ~
String urlEncode(const String& in) {
  String out;
  char buf[4];
  for (size_t i = 0; i < in.length(); i++) {
    unsigned char c = (unsigned char)in[i];
    if (isalnum(c) || c == '-' || c == '_' || c == '.' || c == '~') {
      out += (char)c;
    } else {
      snprintf(buf, sizeof(buf), "%%%02X", c);
      out += buf;
    }
  }
  return out;
}

// SAS token = SharedAccessSignature sr=<host/devices/id>&sig=<HMAC-SHA256 signature>&se=<expiry>
String makeSasToken(uint32_t expiry) {
  String encodedUri = urlEncode(String(IOT_HUB_HOST) + "/devices/" + DEVICE_ID);
  String stringToSign = encodedUri + "\n" + String(expiry);

  unsigned char key[64];
  size_t keyLen = 0;
  mbedtls_base64_decode(key, sizeof(key), &keyLen, (const unsigned char*)DEVICE_KEY, strlen(DEVICE_KEY));

  unsigned char hmac[32];
  mbedtls_md_context_t ctx;
  mbedtls_md_init(&ctx);
  mbedtls_md_setup(&ctx, mbedtls_md_info_from_type(MBEDTLS_MD_SHA256), 1);
  mbedtls_md_hmac_starts(&ctx, key, keyLen);
  mbedtls_md_hmac_update(&ctx, (const unsigned char*)stringToSign.c_str(), stringToSign.length());
  mbedtls_md_hmac_finish(&ctx, hmac);
  mbedtls_md_free(&ctx);

  unsigned char b64[64];
  size_t b64Len = 0;
  mbedtls_base64_encode(b64, sizeof(b64) - 1, &b64Len, hmac, sizeof(hmac));
  b64[b64Len] = 0;

  return "SharedAccessSignature sr=" + encodedUri + "&sig=" + urlEncode(String((const char*)b64)) + "&se=" + String(expiry);
}

void connectWifi() {
  Serial.print("WiFi");
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD, 6);
  while (WiFi.status() != WL_CONNECTED) {
    delay(250);
    Serial.print(".");
  }
  Serial.println(" connected");
}

void syncClock() {
  configTime(0, 0, "pool.ntp.org", "time.nist.gov");
  Serial.print("Clock");
  int tries = 0;
  while (time(nullptr) < 1700000000 && tries++ < 80) {
    delay(250);
    Serial.print(".");
  }
  Serial.println(" synced");
}

bool connectMqtt() {
  String user = String(IOT_HUB_HOST) + "/" + DEVICE_ID + "/?api-version=2021-04-12";
  String sas = makeSasToken((uint32_t)time(nullptr) + 24UL * 3600UL);
  Serial.print("Connecting to IoT Hub ... ");
  if (mqtt.connect(DEVICE_ID, user.c_str(), sas.c_str())) {
    Serial.println("connected!");
    return true;
  }
  Serial.printf("failed, state = %d\n", mqtt.state());   // 5 = wrong DEVICE_ID or DEVICE_KEY, -2 = no network / wrong host / TLS
  return false;
}

void sendReading() {
  // The DHT22 can miss a read while WiFi/TLS is busy: try up to 5 times, 2.5 s apart (sensor minimum is 2 s).
  float t = NAN, h = NAN;
  for (int attempt = 0; attempt < 5 && (isnan(t) || isnan(h)); attempt++) {
    if (attempt > 0) { delay(2500); mqtt.loop(); }
    TempAndHumidity th = dht.getTempAndHumidity();
    t = th.temperature;
    h = th.humidity;
  }
  if (isnan(t) || isnan(h)) {
    Serial.println("[ERROR] DHT22 read failed, nothing sent");
    return;
  }
  msgCount++;

  char payload[200];
  snprintf(payload, sizeof(payload),
           "{\"deviceId\":\"%s\",\"scenario\":\"%s\",\"temperature\":%.1f,\"humidity\":%.1f,\"msgCount\":%lu,\"timestamp\":%lu}",
           DEVICE_ID, SCENARIO, t, h, msgCount, (unsigned long)time(nullptr));

  String topic = String("devices/") + DEVICE_ID + "/messages/events/$.ct=application%2Fjson&$.ce=utf-8";
  if (mqtt.publish(topic.c_str(), payload)) {
    Serial.printf("[SENT] %s\n", payload);
  } else {
    Serial.println("[ERROR] publish failed");
  }
}

void setup() {
  Serial.begin(115200);
  dht.setup(DHT_PIN, DHTesp::DHT22);
  connectWifi();
  syncClock();
#if ALLOW_INSECURE_TLS
  tlsClient.setInsecure();
#else
  tlsClient.setCACert(ROOT_CA);
#endif
  mqtt.setServer(IOT_HUB_HOST, 8883);
  mqtt.setBufferSize(512);
  mqtt.setKeepAlive(60);
}

void loop() {
  if (!mqtt.connected()) {
    if (!connectMqtt()) {
      delay(5000);
      return;
    }
  }
  mqtt.loop();

  unsigned long now = millis();
  if (firstSend || now - lastSend >= SEND_INTERVAL_MS) {
    firstSend = false;
    lastSend = now;
    sendReading();
  }
}
