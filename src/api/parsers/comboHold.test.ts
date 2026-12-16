import { describe, expect, test, vi } from "vitest";
import {
  COMBO_HOLD_COMMAND,
  COMBO_HOLD_NOT_RESTORED,
  ComboHoldBackupError,
  backupComboHoldTime,
  comboHoldFilteredWarning,
  COMBO_STATE_COMMAND,
  ComboHoldDevice,
  comboWindowMin,
  formatChordGap,
  hasComboHoldCommand,
  parseComboChordDiag,
  parseComboHoldTime,
  readComboChordDiag,
  readComboHoldTime,
  saveComboHoldTime,
} from "./comboHold";

/* Store each command's payload and reply with it, or reply `error` to every write when `reject` is set */
const fakeDevice = (initial: Record<string, string> = {}, reject = false) => {
  const keyboard: Record<string, string> = { [COMBO_HOLD_COMMAND]: "150", [COMBO_STATE_COMMAND]: "0 50 0 0 0 100 0 0 0", ...initial };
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
  const device: ComboHoldDevice = { noCacheCommand };
  return { device, keyboard, noCacheCommand };
};

describe("hasComboHoldCommand", () => {
  test("finds the command line in help", () => {
    expect(hasComboHoldCommand("combos.map\r\ncombos.window\r\ncombos.idleTime\r\ncombos.holdTime\r\ncombos.state")).toBe(true);
    expect(hasComboHoldCommand("combos.map\ncombos.holdTime \n")).toBe(true);
  });

  test("is false without the line, for a longer name and for a failed read", () => {
    expect(hasComboHoldCommand("combos.map\r\ncombos.window\r\ncombos.idleTime\r\ncombos.state")).toBe(false);
    expect(hasComboHoldCommand("combos.holdTimeout")).toBe(false);
    expect(hasComboHoldCommand(undefined)).toBe(false);
    expect(hasComboHoldCommand(new Error("timeout"))).toBe(false);
  });
});

describe("comboWindowMin", () => {
  test("is 1 ms with must hold and 5 ms without", () => {
    expect(comboWindowMin(true)).toBe(1);
    expect(comboWindowMin(false)).toBe(5);
  });
});

describe("parseComboHoldTime", () => {
  test.each([
    ["150", 150],
    [" 50\r\n", 50],
    ["1000", 1000],
    ["49", null], // Below the minimum
    ["1001", null], // Above the maximum
    ["-100", null],
    ["15.5", null],
    ["150 0", null],
    ["", null],
  ])("parses %j as %j", (raw, expected) => {
    expect(parseComboHoldTime(raw)).toBe(expected);
  });

  test("is null for a reply that is not a string", () => {
    expect(parseComboHoldTime(undefined)).toBeNull();
    expect(parseComboHoldTime(150)).toBeNull();
  });
});

describe("parseComboChordDiag", () => {
  test("reads the chord counter, the gap and same scan from fields 6 to 8", () => {
    expect(parseComboChordDiag("3 50 0 0 0 100 12 4250 0")).toEqual({ chords: 12, gapUs: 4250, sameScan: false });
    expect(parseComboChordDiag("3 1 0 0 0 0 65535 0 1\r\n")).toEqual({ chords: 65535, gapUs: 0, sameScan: true });
  });

  test("accepts fields a later firmware appends", () => {
    expect(parseComboChordDiag("3 50 0 0 0 100 1 800 0 7")).toEqual({ chords: 1, gapUs: 800, sameScan: false });
  });

  test("is null for the six fields of older firmware and for malformed replies", () => {
    expect(parseComboChordDiag("3 50 0 0 0 100")).toBeNull();
    expect(parseComboChordDiag("3 50 0 0 0 100 1 -800 0")).toBeNull();
    expect(parseComboChordDiag("3 50 0 0 0 100 1 800 2")).toBeNull();
    expect(parseComboChordDiag("")).toBeNull();
    expect(parseComboChordDiag(undefined)).toBeNull();
  });
});

describe("keyboard I/O", () => {
  test("readComboHoldTime reads uncached and is null for a reply out of range or a failed read", async () => {
    const { device, noCacheCommand } = fakeDevice();

    expect(await readComboHoldTime(device)).toBe(150);
    expect(noCacheCommand.mock.calls).toEqual([[COMBO_HOLD_COMMAND]]);
    expect(await readComboHoldTime(fakeDevice({ [COMBO_HOLD_COMMAND]: "20" }).device)).toBeNull();
    expect(await readComboHoldTime({ noCacheCommand: vi.fn().mockRejectedValue(new Error("gone")) })).toBeNull();
  });

  test("readComboChordDiag reads combos.state uncached and is null on older firmware", async () => {
    const { device, noCacheCommand } = fakeDevice({ [COMBO_STATE_COMMAND]: "1 50 0 0 0 100 2 300 1" });

    expect(await readComboChordDiag(device)).toEqual({ chords: 2, gapUs: 300, sameScan: true });
    expect(noCacheCommand.mock.calls).toEqual([[COMBO_STATE_COMMAND]]);
    expect(await readComboChordDiag(fakeDevice({ [COMBO_STATE_COMMAND]: "1 50 0 0 0 100" }).device)).toBeNull();
  });

  test("saveComboHoldTime writes the hold time, then reads it back uncached", async () => {
    const { device, keyboard, noCacheCommand } = fakeDevice();

    await saveComboHoldTime(device, 300);

    expect(keyboard[COMBO_HOLD_COMMAND]).toBe("300");
    expect(noCacheCommand.mock.calls).toEqual([[COMBO_HOLD_COMMAND, "300"], [COMBO_HOLD_COMMAND]]);
  });

  test("saveComboHoldTime throws on an error reply and refreshes the cache", async () => {
    const { device, noCacheCommand } = fakeDevice({}, true);

    await expect(saveComboHoldTime(device, 300)).rejects.toThrow("rejected");
    expect(noCacheCommand.mock.calls).toEqual([[COMBO_HOLD_COMMAND, "300"], [COMBO_HOLD_COMMAND]]);
  });

  test("saveComboHoldTime throws when the keyboard stores another value", async () => {
    /* Clamp like the firmware, which keeps a value in range but not the one sent */
    const keyboard: Record<string, string> = { [COMBO_HOLD_COMMAND]: "150" };
    const device: ComboHoldDevice = {
      noCacheCommand: vi.fn(async (cmd: string, ...args: string[]) => {
        if (args.length > 0) {
          keyboard[cmd] = "500";
          return "";
        }

        return keyboard[cmd];
      }),
    };

    await expect(saveComboHoldTime(device, 300)).rejects.toThrow("did not store");
  });

  test("saveComboHoldTime rejects a hold time out of range without sending anything", async () => {
    const { device, noCacheCommand } = fakeDevice();

    await expect(saveComboHoldTime(device, 49)).rejects.toThrow("not sent");
    await expect(saveComboHoldTime(device, 1001)).rejects.toThrow("not sent");
    await expect(saveComboHoldTime(device, 150.5)).rejects.toThrow("not sent");
    expect(noCacheCommand).not.toHaveBeenCalled();
  });

  test("saveComboHoldTime reads again for a hold time that was not read, and throws when it still cannot be read", async () => {
    const { device, noCacheCommand } = fakeDevice();

    await saveComboHoldTime(device, -1);

    expect(noCacheCommand.mock.calls).toEqual([[COMBO_HOLD_COMMAND]]);
    await expect(saveComboHoldTime(fakeDevice({ [COMBO_HOLD_COMMAND]: "" }).device, -1)).rejects.toThrow("Could not read");
  });

  test("formatChordGap shows µs with a thousands separator below 10 ms and ms with one decimal from there", () => {
    expect(formatChordGap(0)).toBe("0 µs");
    expect(formatChordGap(850)).toBe("850 µs");
    expect(formatChordGap(9999)).toBe("9,999 µs");
    expect(formatChordGap(10000)).toBe("10.0 ms");
    expect(formatChordGap(123456)).toBe("123.5 ms");
  });

  test("backupComboHoldTime returns the hold time read uncached and throws when it cannot be read", async () => {
    const { device, noCacheCommand } = fakeDevice({ [COMBO_HOLD_COMMAND]: " 300\r\n" });

    expect(await backupComboHoldTime(device)).toBe("300");
    expect(noCacheCommand.mock.calls).toEqual([[COMBO_HOLD_COMMAND]]);
    await expect(backupComboHoldTime(fakeDevice({ [COMBO_HOLD_COMMAND]: "20" }).device)).rejects.toBeInstanceOf(ComboHoldBackupError);
  });

  test("comboHoldFilteredWarning warns only for a backup with the hold time on a target whose help does not list it", () => {
    expect(comboHoldFilteredWarning(["keymap.custom", COMBO_HOLD_COMMAND], new Set(["keymap.custom"]))).toBe(COMBO_HOLD_NOT_RESTORED);
    expect(comboHoldFilteredWarning(["keymap.custom", COMBO_HOLD_COMMAND], new Set([COMBO_HOLD_COMMAND]))).toBeUndefined();
    expect(comboHoldFilteredWarning(["keymap.custom"], new Set(["keymap.custom"]))).toBeUndefined();
    expect(comboHoldFilteredWarning([COMBO_HOLD_COMMAND], null)).toBeUndefined();
  });
});
