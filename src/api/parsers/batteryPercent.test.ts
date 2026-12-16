import { describe, expect, test, vi } from "vitest";
import {
  BATTERY_PERCENT_COMMAND,
  BATTERY_PERCENT_DEFAULTS,
  BATTERY_PERCENT_LEDS,
  BATTERY_PERCENT_NOT_RESET,
  BATTERY_PERCENT_NOT_RESTORED,
  BATTERY_PERCENT_OFF,
  BatteryPercentDevice,
  BatteryPercentSettings,
  BatteryPercentBackupError,
  backupBatteryPercent,
  batteryPercentDefaults,
  batteryPercentFilteredWarning,
  digitRoles,
  hasBatteryPercentCommand,
  needsBatteryPercentReset,
  parseBatteryPercent,
  positionToLed,
  previewColormap,
  readBatteryPercent,
  resetBatteryPercent,
  restoreBatteryPercent,
  sameBatteryPercent,
  saveBatteryPercent,
  serializeBatteryPercent,
  validateBatteryPercent,
  writeBatteryPercent,
} from "./batteryPercent";

const DEFAULTS = "10 1 2 3 4 5 6 7 8 9 8 5 2 16";

/* Digit 0 on the thumb key at position 57, the rest on the number row, tens 0, ones 1, both 2, background 3 */
const CUSTOM: BatteryPercentSettings = { positions: [57, 1, 2, 3, 4, 5, 6, 7, 8, 9], tens: 0, ones: 1, both: 2, background: 3 };
const CUSTOM_RAW = "57 1 2 3 4 5 6 7 8 9 0 1 2 3";

/* Store the payload of each write and reply with it, or reply `error` to every write when `reject` is set */
const fakeDevice = (initial: string = DEFAULTS, reject = false) => {
  const keyboard: Record<string, string> = { [BATTERY_PERCENT_COMMAND]: initial };
  const noCacheCommand = vi.fn(async (cmd: string, ...args: string[]): Promise<unknown> => {
    if (args.length > 0) {
      if (reject) {
        return "error";
      }

      keyboard[cmd] = args.join(" ");
      return "";
    }

    return keyboard[cmd] ?? "";
  });
  const device: BatteryPercentDevice = { noCacheCommand };
  return { device, keyboard, noCacheCommand };
};

describe("hasBatteryPercentCommand", () => {
  test("needs the exact command line in help", () => {
    expect(hasBatteryPercentCommand("version\r\nbattery.percent\r\nhelp")).toBe(true);
    expect(hasBatteryPercentCommand("version\nbattery.percent ")).toBe(true);
    expect(hasBatteryPercentCommand("version\r\nbattery.percentX\r\nwireless.battery.left.level")).toBe(false);
    expect(hasBatteryPercentCommand(undefined)).toBe(false);
  });
});

describe("parseBatteryPercent and serializeBatteryPercent", () => {
  test("read the defaults", () => {
    expect(parseBatteryPercent(DEFAULTS)).toEqual(BATTERY_PERCENT_DEFAULTS);
    expect(serializeBatteryPercent(batteryPercentDefaults())).toBe(DEFAULTS);
  });

  test("read a reply with extra spaces and a trailing line break in the keyboard's form", () => {
    const settings = parseBatteryPercent(` ${CUSTOM_RAW.replace(" ", "   ")}\r\n`);

    expect(settings).toEqual(CUSTOM);
    expect(serializeBatteryPercent(settings as BatteryPercentSettings)).toBe(CUSTOM_RAW);
  });

  test.each([
    ["an empty reply", ""],
    ["an error reply", "error"],
    ["a non-string", 7],
    ["13 values", "10 1 2 3 4 5 6 7 8 9 8 5 2"],
    ["15 values", `${DEFAULTS} 0`],
    ["a non-number", "10 1 2 3 4 5 6 7 8 x 8 5 2 16"],
    ["a negative value", "10 1 2 3 4 5 6 7 8 9 8 5 2 -1"],
    ["a line break inside", "10 1 2 3 4 5 6\r\n7 8 9 8 5 2 16"],
    ["a position above 59", "60 1 2 3 4 5 6 7 8 9 8 5 2 16"],
    ["the thumb gap position 52", "52 1 2 3 4 5 6 7 8 9 8 5 2 16"],
    ["the thumb gap position 55", "55 1 2 3 4 5 6 7 8 9 8 5 2 16"],
    ["a duplicate position", "10 1 2 3 4 5 6 7 8 1 8 5 2 16"],
    ["a tens colour above 15", "10 1 2 3 4 5 6 7 8 9 16 5 2 16"],
    ["a ones colour above 15", "10 1 2 3 4 5 6 7 8 9 8 16 2 16"],
    ["a both colour above 15", "10 1 2 3 4 5 6 7 8 9 8 5 16 16"],
    ["a background of 17", "10 1 2 3 4 5 6 7 8 9 8 5 2 17"],
  ])("reject %s", (_, raw) => {
    expect(parseBatteryPercent(raw)).toBeNull();
  });

  test("accept the thumb positions 56 and 59, equal colours and a palette background", () => {
    expect(parseBatteryPercent("56 1 2 3 4 5 6 7 8 59 4 4 4 15")).toEqual({
      positions: [56, 1, 2, 3, 4, 5, 6, 7, 8, 59],
      tens: 4,
      ones: 4,
      both: 4,
      background: 15,
    });
  });
});

describe("validateBatteryPercent", () => {
  test("names the first problem", () => {
    expect(validateBatteryPercent(CUSTOM)).toBeNull();
    expect(validateBatteryPercent({ ...CUSTOM, positions: [1, 2, 3] })).toMatch("not 10 digit keys");
    expect(validateBatteryPercent({ ...CUSTOM, positions: [53, 1, 2, 3, 4, 5, 6, 7, 8, 9] })).toMatch("digit 0: the position 53");
    expect(validateBatteryPercent({ ...CUSTOM, positions: [57, 1, 2, 3, 4, 5, 6, 7, 8, 57] })).toMatch(
      "digit 9: repeats the position 57",
    );
    expect(validateBatteryPercent({ ...CUSTOM, ones: 1.5 })).toMatch("the ones colour");
    expect(validateBatteryPercent({ ...CUSTOM, background: 17 })).toMatch("the background 17");
    expect(validateBatteryPercent({ ...CUSTOM, background: BATTERY_PERCENT_OFF })).toBeNull();
  });
});

describe("sameBatteryPercent", () => {
  test("compares keys and colours", () => {
    expect(sameBatteryPercent(CUSTOM, { ...CUSTOM, positions: [...CUSTOM.positions] })).toBe(true);
    expect(sameBatteryPercent(CUSTOM, { ...CUSTOM, background: 4 })).toBe(false);
  });
});

describe("digitRoles", () => {
  test.each([
    ["0 % lights key 0 in the both colour", 0, [{ digit: 0, role: "both" }]],
    [
      "5 % lights key 0 in the tens colour and key 5 in the ones colour",
      5,
      [
        { digit: 0, role: "tens" },
        { digit: 5, role: "ones" },
      ],
    ],
    ["44 % lights key 4 in the both colour", 44, [{ digit: 4, role: "both" }]],
    ["99 % lights key 9 in the both colour", 99, [{ digit: 9, role: "both" }]],
    [
      "100 % lights key 1 in the tens colour and key 0 in the both colour",
      100,
      [
        { digit: 1, role: "tens" },
        { digit: 0, role: "both" },
      ],
    ],
    [
      "57 % lights key 5 in the tens colour and key 7 in the ones colour",
      57,
      [
        { digit: 5, role: "tens" },
        { digit: 7, role: "ones" },
      ],
    ],
  ])("%s", (_, percent, roles) => {
    expect(digitRoles(percent)).toEqual(roles);
  });

  test("clamps values outside 0..100 as the firmware does", () => {
    expect(digitRoles(150)).toEqual(digitRoles(100));
    expect(digitRoles(-3)).toEqual(digitRoles(0));
  });
});

describe("positionToLed", () => {
  test.each([
    [0, 0],
    [10, 10],
    [51, 51],
    [56, 52],
    [59, 55],
  ])("maps position %i to LED %i", (position, led) => {
    expect(positionToLed(position)).toBe(led);
  });

  test.each([52, 55, 60, -1])("has no LED for position %i", position => {
    expect(positionToLed(position)).toBeNull();
  });
});

describe("previewColormap", () => {
  test("lights the digit keys and gives every other LED the background", () => {
    const colormap = previewColormap(5, CUSTOM);

    const expected = new Array(BATTERY_PERCENT_LEDS).fill(3);
    // Digit 0 sits on the thumb position 57, LED 53
    expected[53] = 0;
    expected[5] = 1;
    expect(colormap).toEqual(expected);
  });

  test("keeps Off as index 16 and shows 44 % in the both colour", () => {
    const colormap = previewColormap(44, batteryPercentDefaults());

    const expected = new Array(BATTERY_PERCENT_LEDS).fill(BATTERY_PERCENT_OFF);
    expected[4] = 2;
    expect(colormap).toEqual(expected);
  });

  test("shows 100 % with key 1 in the tens colour and key 0 in the both colour", () => {
    const colormap = previewColormap(100, batteryPercentDefaults());

    const expected = new Array(BATTERY_PERCENT_LEDS).fill(BATTERY_PERCENT_OFF);
    expected[1] = 8;
    // Digit 0 is the 0 key at position 10
    expected[10] = 2;
    expect(colormap).toEqual(expected);
  });
});

describe("needsBatteryPercentReset", () => {
  const supported = new Set(["keymap.custom", BATTERY_PERCENT_COMMAND]);

  test("resets only when the keyboard lists the command and the original backup lacks it", () => {
    expect(needsBatteryPercentReset(["keymap.custom"], supported)).toBe(true);
    expect(needsBatteryPercentReset(["keymap.custom", BATTERY_PERCENT_COMMAND], supported)).toBe(false);
    expect(needsBatteryPercentReset(["keymap.custom"], new Set(["keymap.custom"]))).toBe(false);
    expect(needsBatteryPercentReset([], null)).toBe(false);
  });
});

describe("batteryPercentFilteredWarning", () => {
  test("warns only when the keyboard lacks the command the backup has", () => {
    expect(batteryPercentFilteredWarning(["keymap.custom", BATTERY_PERCENT_COMMAND], new Set(["keymap.custom"]))).toBe(
      BATTERY_PERCENT_NOT_RESTORED,
    );
    expect(
      batteryPercentFilteredWarning(["keymap.custom", BATTERY_PERCENT_COMMAND], new Set([BATTERY_PERCENT_COMMAND])),
    ).toBeUndefined();
    expect(batteryPercentFilteredWarning(["keymap.custom"], new Set(["keymap.custom"]))).toBeUndefined();
    expect(batteryPercentFilteredWarning([BATTERY_PERCENT_COMMAND], null)).toBeUndefined();
  });
});

describe("readBatteryPercent", () => {
  test("reads the keyboard's settings uncached", async () => {
    const { device, noCacheCommand } = fakeDevice(CUSTOM_RAW);

    expect(await readBatteryPercent(device)).toEqual(CUSTOM);
    expect(noCacheCommand.mock.calls).toEqual([[BATTERY_PERCENT_COMMAND]]);
  });

  test("returns null on a failed read", async () => {
    const noCacheCommand = async () => {
      throw new Error("closed");
    };

    expect(await readBatteryPercent({ noCacheCommand })).toBeNull();
    expect(await readBatteryPercent({ noCacheCommand: async () => "error" })).toBeNull();
  });
});

describe("writeBatteryPercent", () => {
  test("writes the settings, then reads them back uncached", async () => {
    const { device, keyboard, noCacheCommand } = fakeDevice();

    await writeBatteryPercent(device, CUSTOM);

    expect(noCacheCommand.mock.calls).toEqual([[BATTERY_PERCENT_COMMAND, CUSTOM_RAW], [BATTERY_PERCENT_COMMAND]]);
    expect(keyboard[BATTERY_PERCENT_COMMAND]).toBe(CUSTOM_RAW);
  });

  test("throws on an error reply and reads the keyboard's settings again for the cache", async () => {
    const { device, noCacheCommand } = fakeDevice(DEFAULTS, true);

    await expect(writeBatteryPercent(device, CUSTOM)).rejects.toThrow("rejected");
    expect(noCacheCommand.mock.calls).toEqual([[BATTERY_PERCENT_COMMAND, CUSTOM_RAW], [BATTERY_PERCENT_COMMAND]]);
  });

  test("throws when the read-back differs, without a second read", async () => {
    const noCacheCommand = vi.fn(async (_cmd: string, ...args: string[]): Promise<unknown> => (args.length > 0 ? "" : DEFAULTS));

    await expect(writeBatteryPercent({ noCacheCommand }, CUSTOM)).rejects.toThrow("did not store");
    expect(noCacheCommand.mock.calls).toEqual([[BATTERY_PERCENT_COMMAND, CUSTOM_RAW], [BATTERY_PERCENT_COMMAND]]);
  });

  test.each([
    ["a failed request", new Error("timeout"), "timeout"],
    ["an error reply", "error", "did not store"],
    ["an empty reply", "", "did not store"],
    ["a malformed reply", "1 2 3", "did not store"],
  ])("reads again for the cache when the read-back is %s", async (_, first, message) => {
    let reads = 0;
    const noCacheCommand = vi.fn(async (_cmd: string, ...args: string[]): Promise<unknown> => {
      if (args.length > 0) {
        return "";
      }

      reads += 1;
      return reads === 1 ? first : DEFAULTS;
    });

    await expect(writeBatteryPercent({ noCacheCommand }, CUSTOM)).rejects.toThrow(message);
    expect(noCacheCommand.mock.calls).toEqual([
      [BATTERY_PERCENT_COMMAND, CUSTOM_RAW],
      [BATTERY_PERCENT_COMMAND],
      [BATTERY_PERCENT_COMMAND],
    ]);
  });

  test("reads again for the cache when the write request fails", async () => {
    const noCacheCommand = vi.fn(
      async (_cmd: string, ...args: string[]): Promise<unknown> => (args.length > 0 ? new Error("timeout") : DEFAULTS),
    );

    await expect(writeBatteryPercent({ noCacheCommand }, CUSTOM)).rejects.toThrow("timeout");
    expect(noCacheCommand.mock.calls).toEqual([[BATTERY_PERCENT_COMMAND, CUSTOM_RAW], [BATTERY_PERCENT_COMMAND]]);
  });

  test("keeps the write's error when the cache read also fails", async () => {
    const noCacheCommand = vi.fn(async (_cmd: string, ...args: string[]): Promise<unknown> => {
      if (args.length > 0) {
        return "error";
      }

      throw new Error("closed");
    });

    await expect(writeBatteryPercent({ noCacheCommand }, CUSTOM)).rejects.toThrow("rejected");
  });

  test("rejects invalid settings without sending anything", async () => {
    const { device, noCacheCommand } = fakeDevice();

    await expect(writeBatteryPercent(device, { ...CUSTOM, positions: [54, 1, 2, 3, 4, 5, 6, 7, 8, 9] })).rejects.toThrow(
      "not sent",
    );
    await expect(writeBatteryPercent(device, { ...CUSTOM, positions: [1, 1, 2, 3, 4, 5, 6, 7, 8, 9] })).rejects.toThrow(
      "not sent",
    );
    await expect(writeBatteryPercent(device, { ...CUSTOM, background: 17 })).rejects.toThrow("not sent");
    await expect(writeBatteryPercent(device, { ...CUSTOM, tens: 16 })).rejects.toThrow("not sent");
    expect(noCacheCommand).not.toHaveBeenCalled();
  });
});

describe("restoreBatteryPercent", () => {
  test("writes a backup entry and reads it back", async () => {
    const { device, keyboard } = fakeDevice();

    await restoreBatteryPercent(device, CUSTOM_RAW);

    expect(keyboard[BATTERY_PERCENT_COMMAND]).toBe(CUSTOM_RAW);
  });

  test("rejects a malformed entry without sending anything", async () => {
    const { device, noCacheCommand } = fakeDevice();

    await expect(restoreBatteryPercent(device, "10 1 2 3 4 5 6 7 8 9 8 5 2 17")).rejects.toThrow("Malformed");
    expect(noCacheCommand).not.toHaveBeenCalled();
  });
});

describe("resetBatteryPercent", () => {
  test("writes the defaults and returns no warning", async () => {
    const { device, keyboard } = fakeDevice(CUSTOM_RAW);

    expect(await resetBatteryPercent(device)).toBeUndefined();
    expect(keyboard[BATTERY_PERCENT_COMMAND]).toBe(DEFAULTS);
  });

  test("returns a warning instead of throwing when the keyboard rejects the defaults", async () => {
    const { device } = fakeDevice(CUSTOM_RAW, true);

    expect(await resetBatteryPercent(device)).toBe(BATTERY_PERCENT_NOT_RESET);
  });
});

describe("saveBatteryPercent", () => {
  test("sends nothing when the settings equal the saved ones", async () => {
    const { device, noCacheCommand } = fakeDevice(CUSTOM_RAW);

    const wrote = await saveBatteryPercent(device, { ...CUSTOM }, CUSTOM);

    expect(wrote).toBe(false);
    expect(noCacheCommand).not.toHaveBeenCalled();
  });

  test("writes changed settings, and settings with no saved baseline", async () => {
    const { device, keyboard } = fakeDevice();

    expect(await saveBatteryPercent(device, CUSTOM, batteryPercentDefaults())).toBe(true);
    expect(keyboard[BATTERY_PERCENT_COMMAND]).toBe(CUSTOM_RAW);
    expect(await saveBatteryPercent(device, batteryPercentDefaults(), null)).toBe(true);
    expect(keyboard[BATTERY_PERCENT_COMMAND]).toBe(DEFAULTS);
  });
});

describe("backupBatteryPercent", () => {
  test("returns the keyboard's settings in canonical form", async () => {
    const { device } = fakeDevice(` ${CUSTOM_RAW}\r\n`);

    expect(await backupBatteryPercent(device)).toBe(CUSTOM_RAW);
  });

  test("throws when the settings can not be read", async () => {
    const { device } = fakeDevice("");

    const read = backupBatteryPercent(device);

    await expect(read).rejects.toThrow("Could not read battery.percent for the backup");
    await expect(read).rejects.toBeInstanceOf(BatteryPercentBackupError);
  });
});
