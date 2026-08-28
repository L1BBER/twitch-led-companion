#include <FastLED.h>

#define LED_PIN       6
#define LED_COUNT     18
#define LED_TYPE      WS2812B
#define COLOR_ORDER   GRB
#define BRIGHTNESS    100

CRGB leds[LED_COUNT];

enum Mode : uint8_t {
  MODE_OFF = 0,
  MODE_CHAT,
  MODE_MOD,
  MODE_ALERT
};

Mode mode = MODE_OFF;

// ================= REJECT overlay =================
static uint32_t rejectUntil = 0;
static void startReject(uint16_t ms = 1500) {
  rejectUntil = millis() + ms;
}

// ================= CHAT intro pulses =================
static uint8_t chatPulsesLeft = 0;
static uint32_t chatPulseUntil = 0;
static uint32_t chatPulseGapUntil = 0;

static void startChatIntro() {
  chatPulsesLeft = 2;
  chatPulseUntil = 0;
  chatPulseGapUntil = 0;
}

// ================= MOD intro pulses =================
static uint8_t modPulsesLeft = 0;
static uint32_t modPulseUntil = 0;
static uint32_t modPulseGapUntil = 0;

static void startModIntro() {
  modPulsesLeft = 2;
  modPulseUntil = 0;
  modPulseGapUntil = 0;
}

// ================= Serial =================
static char cmdBuf[24];
static uint8_t cmdLen = 0;

static inline void setModeFromCmd(const char* cmd) {
  if (!strcmp(cmd, "OFF")) {
    mode = MODE_OFF;
  } else if (!strcmp(cmd, "CHAT")) {
    mode = MODE_CHAT;
    startChatIntro();
  } else if (!strcmp(cmd, "MOD")) {
    mode = MODE_MOD;
    startModIntro();          // ✅ MOD intro pulses
  } else if (!strcmp(cmd, "ALERT")) {
    mode = MODE_ALERT;
  } else if (!strcmp(cmd, "REJECT")) {
    startReject(1500);
  }

  Serial.print("CMD=");
  Serial.println(cmd);
}

static void readSerial() {
  while (Serial.available()) {
    char c = (char)Serial.read();
    if (c == '\r') continue;

    if (c == '\n') {
      cmdBuf[cmdLen] = 0;

      while (cmdLen > 0 && (cmdBuf[cmdLen - 1] == ' ' || cmdBuf[cmdLen - 1] == '\t')) {
        cmdBuf[--cmdLen] = 0;
      }
      uint8_t start = 0;
      while (cmdBuf[start] == ' ' || cmdBuf[start] == '\t') start++;

      for (uint8_t i = start; cmdBuf[i]; i++) {
        if (cmdBuf[i] >= 'a' && cmdBuf[i] <= 'z')
          cmdBuf[i] = cmdBuf[i] - 'a' + 'A';
      }

      if (cmdBuf[start]) setModeFromCmd(cmdBuf + start);
      cmdLen = 0;
    } else {
      if (cmdLen < sizeof(cmdBuf) - 1) cmdBuf[cmdLen++] = c;
    }
  }
}

// ================= EFFECTS =================

// ALERT – жовтий + білий (як було)
static void effectAlert() {
  static uint16_t t = 0; t++;
  fadeToBlackBy(leds, LED_COUNT, 35);

  for (int i = 0; i < LED_COUNT; i++) {
    uint8_t v = sin8(t * 4 + i * 14);
    leds[i] += CHSV(45, 255, scale8(v, 180));
  }

  if (t % 60 == 0) fill_solid(leds, LED_COUNT, CRGB::White);

  for (uint8_t i = 0; i < 4; i++)
    leds[random16(LED_COUNT)] += CHSV(40, 255, 255);
}

// CHAT – 20% швидше + intro pulses
static void effectChat() {
  static uint16_t t = 0; t++;
  uint16_t tt = (t * 6) / 5;

  fadeToBlackBy(leds, LED_COUNT, 45);

  for (int i = 0; i < LED_COUNT; i++) {
    uint8_t v = sin8(tt * 3 + i * 12);
    leds[i] += CHSV(45, 220, scale8(v, 120));
  }

  if (tt % 5 == 0) leds[random16(LED_COUNT)] += CRGB(80, 80, 80);

  // intro pulses
  uint32_t now = millis();
  if (chatPulsesLeft > 0) {
    if (!chatPulseUntil && !chatPulseGapUntil) {
      chatPulseUntil = now + 70;
      fill_solid(leds, LED_COUNT, CRGB::White);
    } else if (chatPulseUntil) {
      if ((int32_t)(now - chatPulseUntil) >= 0) {
        chatPulseUntil = 0;
        chatPulseGapUntil = now + 90;
      } else {
        fill_solid(leds, LED_COUNT, CRGB::White);
      }
    } else if ((int32_t)(now - chatPulseGapUntil) >= 0) {
      chatPulseGapUntil = 0;
      chatPulsesLeft--;
      if (chatPulsesLeft > 0) {
        chatPulseUntil = now + 70;
        fill_solid(leds, LED_COUNT, CRGB::White);
      }
    }
  }
}

// MOD – тільки синій/фіолет + intro pulses
static void effectMod() {
  uint8_t b = sin8(millis() / 7);
  uint8_t vb = 70 + scale8(b, 160);

  uint8_t hue = 170 + (sin8(millis() / 25) >> 3); // 170–185
  for (int i = 0; i < LED_COUNT; i++) {
    leds[i] = CHSV(hue + (i & 1 ? 10 : 0), 255, vb);
  }

  // intro pulses
  uint32_t now = millis();
  if (modPulsesLeft > 0) {
    if (!modPulseUntil && !modPulseGapUntil) {
      modPulseUntil = now + 70;
      fill_solid(leds, LED_COUNT, CRGB::White);
    } else if (modPulseUntil) {
      if ((int32_t)(now - modPulseUntil) >= 0) {
        modPulseUntil = 0;
        modPulseGapUntil = now + 90;
      } else {
        fill_solid(leds, LED_COUNT, CRGB::White);
      }
    } else if ((int32_t)(now - modPulseGapUntil) >= 0) {
      modPulseGapUntil = 0;
      modPulsesLeft--;
      if (modPulsesLeft > 0) {
        modPulseUntil = now + 70;
        fill_solid(leds, LED_COUNT, CRGB::White);
      }
    }
  }
}

static void effectOff() {
  fill_solid(leds, LED_COUNT, CRGB::Black);
}

// REJECT overlay
static void effectRejectOverlay() {
  fadeToBlackBy(leds, LED_COUNT, 60);
  uint8_t v = scale8(sin8(millis() / 3), 220);
  fill_solid(leds, LED_COUNT, CHSV(0, 255, v));
}

// ================= SETUP / LOOP =================
void setup() {
  Serial.begin(115200);
  FastLED.addLeds<LED_TYPE, LED_PIN, COLOR_ORDER>(leds, LED_COUNT);
  FastLED.setBrightness(BRIGHTNESS);
  FastLED.setDither(false);

  effectOff();
  FastLED.show();

  Serial.println("READY");
  Serial.println("Commands: ALERT, CHAT, MOD, OFF, REJECT");
}

void loop() {
  readSerial();

  switch (mode) {
    case MODE_OFF:   effectOff();   break;
    case MODE_CHAT:  effectChat();  break;
    case MODE_MOD:   effectMod();   break;
    case MODE_ALERT: effectAlert(); break;
  }

  if (rejectUntil && (int32_t)(millis() - rejectUntil) < 0) {
    effectRejectOverlay();
  } else {
    rejectUntil = 0;
  }

  FastLED.show();
  delay(10);
}
