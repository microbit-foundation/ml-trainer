/**
 * (c) 2023, Center for Computational Thinking and Design at Aarhus University and contributors
 * Modifications (c) 2024, Micro:bit Educational Foundation and contributors
 *
 * SPDX-License-Identifier: MIT
 */
#include "MicroBit.h"
#include "MicroBitAccelerometerService.h"
#include "MicroBitButtonService.h"

MicroBit uBit;

MicroBitAccelerometerService *accel;
MicroBitButtonService *btn;

/**
 * Whether a central is connected right now.
 *
 * Asked of the Bluetooth stack rather than tracked from CONNECTED and
 * DISCONNECTED events, so the display cannot be left showing the wrong picture
 * because an event was missed, delivered late, or handled out of order.
 */
bool bleConnected() {
#ifdef CODAL_VERSION
    // V2 (CODAL): counts the SoftDevice's peripheral connections.
    return uBit.bleManager.getConnected();
#else
    // V1 (DAL/mbed BLE_API).
    return uBit.ble->gap().getState().connected;
#endif
}

const uint8_t CODEBOOK[MICROBIT_NAME_LENGTH][MICROBIT_NAME_CODE_LETTERS] = {
    {'z', 'v', 'g', 'p', 't'},
    {'u', 'o', 'i', 'e', 'a'},
    {'z', 'v', 'g', 'p', 't'},
    {'u', 'o', 'i', 'e', 'a'},
    {'z', 'v', 'g', 'p', 't'}
};

const char *const GLAD_SMILEY = "\
    000,000,000,000,000\n\
    000,070,000,070,000\n\
    000,000,000,000,000\n\
    070,000,000,000,070\n\
    000,070,070,070,000\n";

const char *const SAD_SMILEY = "\
    000,000,000,000,000\n\
    000,070,000,070,000\n\
    000,000,000,000,000\n\
    000,070,070,070,000\n\
    070,000,000,000,070\n";

void printSmiley(const char *smiley) {
    MicroBitImage img(smiley);
    uBit.display.print(img);
}

void printPairPattern() {
    ManagedString name = ManagedString(microbit_friendly_name());
    MicroBitImage image(5, 5);
    for (int i = 0; i < MICROBIT_NAME_LENGTH; i++) {
        for (int j = 0; j < MICROBIT_NAME_CODE_LETTERS; j++) {
            if (name.charAt(i) == CODEBOOK[i][j]) {
                for (int k = 0; k < j + 1; k++) {
                    image.setPixelValue(i, 4 - k, 100);
                }
            }
        }
    }
    uBit.display.image.paste(image);
}

void printPairPatternAnimated() {
    const uint8_t levels[] = {10, 40, 100};
    const uint8_t intervals[] = {80, 30, 30};
    ManagedString name = ManagedString(microbit_friendly_name());
    MicroBitImage image(5, 5);
    for (unsigned int pass = 0; pass < sizeof(levels); pass++) {
        uint8_t brightness = levels[pass];
        uint8_t sleepMs = intervals[pass];
        for (int i = 0; i < MICROBIT_NAME_LENGTH; i++) {
            for (int j = 0; j < MICROBIT_NAME_CODE_LETTERS; j++) {
                if (name.charAt(i) == CODEBOOK[i][j]) {
                    for (int k = 0; k < j + 1; k++) {
                        image.setPixelValue(i, 4 - k, brightness);
                        uBit.sleep(sleepMs);
                        uBit.display.image.paste(image);
                    }
                }
            }
        }
    }
    uBit.sleep(200);
    // Blink twice
    for (int b = 0; b < 2; b++) {
        MicroBitImage img = uBit.display.image.clone();
        uBit.display.clear();
        uBit.sleep(150);
        uBit.display.image.paste(img);
        uBit.sleep(100);
    }
}

/**
 * Owns the display for the lifetime of the program. Never returns.
 *
 * Polls the Bluetooth stack rather than reacting to events, so the screen
 * always settles on the real connection state: no event to miss, no handler
 * holding a stale snapshot, no ordering to get wrong.
 *
 * @param displayed Whether the screen already shows the connected picture.
 */
void runDisplay(bool displayed) {
    while (true) {
        bool isConnected = bleConnected();
        if (isConnected != displayed) {
            if (!isConnected) {
                printSmiley(SAD_SMILEY);
                // Hold the sad face, but abandon it the moment we reconnect:
                // iOS drops and immediately restores the link while bonding.
                for (int i = 0; i < 20 && !bleConnected(); i++) {
                    uBit.sleep(100);
                }
                isConnected = bleConnected();
                if (!isConnected) {
                    printPairPattern();
                }
            }
            if (isConnected) {
                printSmiley(GLAD_SMILEY);
            }
            // Recorded last, once we know which picture we settled on: the link
            // can come back during the wait above, and a record written before
            // that would leave the sad face up with nothing to correct it.
            displayed = isConnected;
        }
        uBit.sleep(50);
    }
}

int main() {
    uBit.init();

    uBit.bleManager.setTransmitPower(7);

    btn = new MicroBitButtonService(*uBit.ble);
    accel = new MicroBitAccelerometerService(*uBit.ble, uBit.accelerometer);

    printSmiley(GLAD_SMILEY);
    uBit.sleep(400);
    if (!bleConnected()) {
        printPairPatternAnimated();
    }
    runDisplay(false);
}
