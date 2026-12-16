import fs from "fs";
import os from "os";
import path from "path";
import { ipcRenderer } from "electron";
import { afterEach, describe, expect, test, vi } from "vitest";
import Backup, { backupFileName, fitCommandToDevice } from "./Backup";
import Device from "../comms/Device";
import { MACROS_NOT_RESTORED } from "../parsers/macros";
import { HOLD_MODS_NORMALIZED, HOLD_MODS_NOT_RESTORED } from "../parsers/holdMods";
import { DOMINANT_NOT_RESTORED } from "../parsers/dominant";
import { BATTERY_PERCENT_NOT_RESET, BATTERY_PERCENT_NOT_RESTORED } from "../parsers/batteryPercent";
import { COMBO_HOLD_NOT_RESTORED } from "../parsers/comboHold";

vi.mock("electron", () => ({ ipcRenderer: { invoke: vi.fn(), send: vi.fn(), on: vi.fn() } }));

vi.mock("electron-log/renderer", () => ({
  default: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), verbose: vi.fn(), debug: vi.fn() },
}));

const settings = vi.hoisted(() => ({ backupFolder: undefined as string | undefined }));

vi.mock("../../renderer/utils/Store", () => ({
  default: {
    getStore: () => ({
      get: vi.fn((key: string) => (key === "settings.backupFolder" ? settings.backupFolder : undefined)),
      set: vi.fn(),
    }),
  },
}));

/* Stand in for the serial device, whose module graph needs the native serial port */
vi.mock("../comms/Device", () => ({ default: class {} }));

describe("Backup.Commands", () => {
  test("leaves out the read-only state markers and keeps the configuration", async () => {
    const device = {
      command: async () => "keymap.custom\r\nswaphands.state\r\nlayerhold.state\r\nqukeys.holdTimeout",
    } as unknown as Device;

    const commands = await Backup.Commands(device);

    expect(commands).toContain("keymap.custom");
    expect(commands).toContain("qukeys.holdTimeout");
    expect(commands).not.toContain("swaphands.state");
    expect(commands).not.toContain("layerhold.state");
  });

  test("leaves out the macro state and keeps the macros", async () => {
    const device = { command: async () => "macros.map\r\nmacros.state\r\nmacros.memory" } as unknown as Device;

    const commands = await Backup.Commands(device);

    expect(commands).toContain("macros.map");
    expect(commands).not.toContain("macros.state");
  });

  test("leaves out the Repeat key state", async () => {
    const device = { command: async () => "keymap.custom\r\nrepeatkey.state\r\naltrepeat.map" } as unknown as Device;

    const commands = await Backup.Commands(device);

    expect(commands).toContain("altrepeat.map");
    expect(commands).not.toContain("repeatkey.state");
  });

  test("keeps the held modifiers of partial layer holds", async () => {
    const device = { command: async () => "keymap.custom\r\nlayerhold.state\r\nholdmods.map" } as unknown as Device;

    const commands = await Backup.Commands(device);

    expect(commands).toContain("holdmods.map");
  });

  test("leaves out the macro step limit", async () => {
    const device = { command: async () => "macros.map\r\nmacros.state\r\nmacros.steps" } as unknown as Device;

    const commands = await Backup.Commands(device);

    expect(commands).toContain("macros.map");
    expect(commands).not.toContain("macros.steps");
  });

  test("leaves out the unique Superkeys marker and keeps the Superkeys", async () => {
    const device = { command: async () => "superkeys.map\r\nsuperkeys.unique\r\nsuperkeys.waittime" } as unknown as Device;

    const commands = await Backup.Commands(device);

    expect(commands).toContain("superkeys.map");
    expect(commands).toContain("superkeys.waittime");
    expect(commands).not.toContain("superkeys.unique");
  });

  test("keeps the combo hold time and leaves out the combo state", async () => {
    const device = {
      command: async () => "combos.map\r\ncombos.window\r\ncombos.idleTime\r\ncombos.holdTime\r\ncombos.state",
    } as unknown as Device;

    const commands = await Backup.Commands(device);

    expect(commands).toEqual(expect.arrayContaining(["combos.map", "combos.window", "combos.idleTime", "combos.holdTime"]));
    expect(commands).not.toContain("combos.state");
  });
});

/* A Sonsei that stores each command it is sent and replies with it, as the firmware with the dual-function commands does */
const sonsei = (stored: Record<string, string>) => {
  const keyboard: Record<string, string> = {
    help: "keymap.custom\r\nqukeys.dualFunction\r\nqukeys.perKey",
    "keymap.custom": "0",
    ...stored,
  };
  const reply = async (cmd: string, ...args: string[]): Promise<unknown> => {
    if (args.length > 0) {
      keyboard[cmd] = args.join(" ");
      return "";
    }

    return keyboard[cmd] ?? "";
  };
  const noCacheCommand = vi.fn(reply);
  const device = {
    device: { info: { product: "Sonsei" }, keyboard: { rows: 5, columns: 12 } },
    noCacheCommand,
    command: vi.fn(reply),
  } as unknown as Device;
  return { device, keyboard, noCacheCommand };
};

const SET_OPTIONS = "2 1 1 0 100 1 109";
const SET_TABLE = "1 8 250 65535 255 3 3 3 3";
const BACKUP_OPTIONS = "1 0 0 0 0 1 0";
const BACKUP_TABLE = "1 40 65535 65535 255 1 3 3 3";

describe("Backup restore of the dual-function options", () => {
  test("restoreBackup turns the options off and clears the table for a backup that predates them", async () => {
    const { device, keyboard } = sonsei({ "qukeys.dualFunction": SET_OPTIONS, "qukeys.perKey": SET_TABLE });

    const restored = await Backup.restoreBackup([], "neuron", [{ command: "keymap.custom", data: "1" }] as never, device);

    expect(restored).toBe(true);
    expect(keyboard["qukeys.dualFunction"]).toBe("0 0 0 0 0 0 0");
    expect(keyboard["qukeys.perKey"]).toBe("0");
  });

  test("restoreBackup restores the backup's options and table and clears nothing", async () => {
    const { device, keyboard, noCacheCommand } = sonsei({ "qukeys.dualFunction": SET_OPTIONS, "qukeys.perKey": SET_TABLE });
    const backup = [
      { command: "keymap.custom", data: "1" },
      { command: "qukeys.dualFunction", data: BACKUP_OPTIONS },
      { command: "qukeys.perKey", data: BACKUP_TABLE },
    ];

    const restored = await Backup.restoreBackup([], "neuron", backup as never, device);

    expect(restored).toBe(true);
    expect(keyboard["qukeys.dualFunction"]).toBe(BACKUP_OPTIONS);
    expect(keyboard["qukeys.perKey"]).toBe(BACKUP_TABLE);
    expect(noCacheCommand.mock.calls.filter(call => call.length > 1).map(call => call[0])).toEqual([
      "qukeys.dualFunction",
      "qukeys.perKey",
    ]);
  });

  test("restoreVirtual turns the options off and clears the table for a file that predates them", async () => {
    const { device, keyboard } = sonsei({ "qukeys.dualFunction": SET_OPTIONS, "qukeys.perKey": SET_TABLE });
    const virtual = { device: { info: { product: "Sonsei" } }, virtual: { "keymap.custom": { data: "1", eraseable: true } } };

    const restored = await Backup.restoreVirtual(virtual as never, device);

    expect(restored).toBe(true);
    expect(keyboard["qukeys.dualFunction"]).toBe("0 0 0 0 0 0 0");
    expect(keyboard["qukeys.perKey"]).toBe("0");
  });

  test("restoreVirtual restores the file's options and table and clears nothing", async () => {
    const { device, keyboard, noCacheCommand } = sonsei({ "qukeys.dualFunction": SET_OPTIONS, "qukeys.perKey": SET_TABLE });
    const virtual = {
      device: { info: { product: "Sonsei" } },
      virtual: {
        "keymap.custom": { data: "1", eraseable: true },
        "qukeys.dualFunction": { data: BACKUP_OPTIONS, eraseable: true },
        "qukeys.perKey": { data: BACKUP_TABLE, eraseable: true },
      },
    };

    const restored = await Backup.restoreVirtual(virtual as never, device);

    expect(restored).toBe(true);
    expect(keyboard["qukeys.dualFunction"]).toBe(BACKUP_OPTIONS);
    expect(keyboard["qukeys.perKey"]).toBe(BACKUP_TABLE);
    expect(noCacheCommand.mock.calls.filter(call => call.length > 1).map(call => call[0])).toEqual([
      "qukeys.dualFunction",
      "qukeys.perKey",
    ]);
  });
});

describe("Backup restore of the custom LED effects", () => {
  const LED_HELP = "keymap.custom\r\nled.custom";

  test("Commands keeps led.custom in the backup", async () => {
    const device = { command: async () => LED_HELP } as unknown as Device;

    expect(await Backup.Commands(device)).toContain("led.custom");
  });

  test("restoreBackup clears the table for a backup that predates it", async () => {
    const { device, keyboard } = sonsei({ help: LED_HELP, "led.custom": "1 1 255 0 0 0" });

    const restored = await Backup.restoreBackup([], "neuron", [{ command: "keymap.custom", data: "1" }] as never, device);

    expect(restored).toBe(true);
    expect(keyboard["led.custom"]).toBe("0");
  });

  test("restoreBackup restores the backup's table", async () => {
    const { device, keyboard } = sonsei({ help: LED_HELP, "led.custom": "1 1 255 0 0 0" });
    const backup = [
      { command: "keymap.custom", data: "1" },
      { command: "led.custom", data: "2 0 0 0 0 0 5 0 0 0 0" },
    ];

    const restored = await Backup.restoreBackup([], "neuron", backup as never, device);

    expect(restored).toBe(true);
    expect(keyboard["led.custom"]).toBe("2 0 0 0 0 0 5 0 0 0 0");
  });

  test("restoreVirtual clears the table for a file that predates it", async () => {
    const { device, keyboard } = sonsei({ help: LED_HELP, "led.custom": "1 1 255 0 0 0" });
    const virtual = { device: { info: { product: "Sonsei" } }, virtual: { "keymap.custom": { data: "1", eraseable: true } } };

    const restored = await Backup.restoreVirtual(virtual as never, device);

    expect(restored).toBe(true);
    expect(keyboard["led.custom"]).toBe("0");
  });

  test("restoreVirtual restores the file's table", async () => {
    const { device, keyboard } = sonsei({ help: LED_HELP, "led.custom": "0" });
    const virtual = {
      device: { info: { product: "Sonsei" } },
      virtual: {
        "keymap.custom": { data: "1", eraseable: true },
        "led.custom": { data: "1 2 0 0 0 120", eraseable: true },
      },
    };

    const restored = await Backup.restoreVirtual(virtual as never, device);

    expect(restored).toBe(true);
    expect(keyboard["led.custom"]).toBe("1 2 0 0 0 120");
  });
});

describe("Backup restore of macros with new steps", () => {
  const HELP = "keymap.custom\r\nmacros.map\r\nqukeys.dualFunction\r\nqukeys.perKey";
  const UPGRADED = "14 140 8 4 0 0";
  const LAYER_OFF = "14 140 8 4 17 0 0";
  const ON_KEYBOARD = "8 5 0 0";

  test("restoreBackup skips only macros.map without the marker and collects one warning", async () => {
    const { device, keyboard } = sonsei({ help: HELP, "macros.map": ON_KEYBOARD });
    const backup = [
      { command: "keymap.custom", data: "1 2 3" },
      { command: "macros.map", data: UPGRADED },
    ];

    const restored = await Backup.restoreBackup([], "neuron", backup as never, device);

    expect(restored).toBe(true);
    expect(keyboard["keymap.custom"]).toBe("1 2 3");
    expect(keyboard["macros.map"]).toBe(ON_KEYBOARD);
    expect(Backup.takeRestoreWarnings()).toEqual([MACROS_NOT_RESTORED]);
  });

  test("restoreVirtual skips only macros.map without the marker and collects one warning", async () => {
    const { device, keyboard } = sonsei({ help: HELP, "macros.map": ON_KEYBOARD });
    const virtual = {
      device: { info: { product: "Sonsei" } },
      virtual: {
        "keymap.custom": { data: "1 2 3", eraseable: true },
        "macros.map": { data: UPGRADED, eraseable: true },
      },
    };

    const restored = await Backup.restoreVirtual(virtual as never, device);

    expect(restored).toBe(true);
    expect(keyboard["keymap.custom"]).toBe("1 2 3");
    expect(keyboard["macros.map"]).toBe(ON_KEYBOARD);
    expect(Backup.takeRestoreWarnings()).toEqual([MACROS_NOT_RESTORED]);
  });

  test("restoreBackup sends the macros when help lists the marker", async () => {
    const { device, keyboard } = sonsei({ help: `${HELP}\r\nmacros.state`, "macros.map": ON_KEYBOARD });

    await Backup.restoreBackup([], "neuron", [{ command: "macros.map", data: UPGRADED }] as never, device);

    expect(keyboard["macros.map"]).toBe(UPGRADED);
    expect(Backup.takeRestoreWarnings()).toEqual([]);
  });

  test("restoreBackup skips a layer off marker on firmware with the marker alone", async () => {
    const { device, keyboard } = sonsei({ help: `${HELP}\r\nmacros.state`, "macros.map": ON_KEYBOARD });

    await Backup.restoreBackup([], "neuron", [{ command: "macros.map", data: LAYER_OFF }] as never, device);

    expect(keyboard["macros.map"]).toBe(ON_KEYBOARD);
    expect(Backup.takeRestoreWarnings()).toEqual([MACROS_NOT_RESTORED]);
  });

  test("restoreBackup sends a layer off marker when macros.steps replies 17", async () => {
    const { device, keyboard } = sonsei({
      help: `${HELP}\r\nmacros.state\r\nmacros.steps`,
      "macros.steps": "17",
      "macros.map": ON_KEYBOARD,
    });

    await Backup.restoreBackup([], "neuron", [{ command: "macros.map", data: LAYER_OFF }] as never, device);

    expect(keyboard["macros.map"]).toBe(LAYER_OFF);
    expect(Backup.takeRestoreWarnings()).toEqual([]);
  });
});

describe("Backup restore of partial layer holds", () => {
  // Cmd+Shift+Tab with Cmd held, and its plain shortcut
  const PARTIAL = 0x982b;
  const PLAIN = 0x182b;
  const HELP = "keymap.custom\r\naltrepeat.map\r\nholdmods.map";
  const OLD_TABLE = `1 ${PARTIAL} 8`;
  const TABLE = `1 ${PARTIAL} 16`;
  const KEYMAP = `41 ${PARTIAL}`;
  const RULES = `1 2 23 ${PLAIN} ${PARTIAL}`;

  /* A Sonsei that logs every write. `help` replies in turn and repeats the last one. `failWrite` makes that command's write return an Error */
  const holdSonsei = ({ help = [HELP], failWrite }: { help?: unknown[]; failWrite?: string } = {}) => {
    const keyboard: Record<string, string> = { "keymap.custom": "0", "altrepeat.map": "0", "holdmods.map": OLD_TABLE };
    const helpReplies = [...help];
    const writes: string[][] = [];
    const reply = async (cmd: string, ...args: string[]): Promise<unknown> => {
      if (cmd === "help") {
        return helpReplies.length > 1 ? helpReplies.shift() : helpReplies[0];
      }

      if (args.length === 0) {
        return keyboard[cmd] ?? "";
      }

      writes.push([cmd, args.join(" ")]);

      if (cmd === failWrite) {
        return new Error("timeout");
      }

      keyboard[cmd] = args.join(" ");
      return "";
    };
    const device = {
      device: { info: { product: "Sonsei" }, keyboard: { rows: 5, columns: 12 } },
      noCacheCommand: vi.fn(reply),
      command: vi.fn(reply),
    } as unknown as Device;
    return { device, keyboard, writes };
  };

  const restoreBoth = [
    [
      "restoreBackup",
      (device: Device, entries: { command: string; data: string }[]) =>
        Backup.restoreBackup([], "neuron", entries as never, device),
    ],
    [
      "restoreVirtual",
      (device: Device, entries: { command: string; data: string }[]) =>
        Backup.restoreVirtual(
          {
            device: { info: { product: "Sonsei" } },
            virtual: Object.fromEntries(entries.map(e => [e.command, { data: e.data, eraseable: true }])),
          } as never,
          device,
        ),
    ],
  ] as const;

  test.each(restoreBoth)(
    "%s empties the table first and installs the backup's table after the loop and the rule clear",
    async (_, restore) => {
      const { device, keyboard, writes } = holdSonsei();

      // The table comes before the keymap in the backup, and the backup has no rules
      const restored = await restore(device, [
        { command: "holdmods.map", data: TABLE },
        { command: "keymap.custom", data: KEYMAP },
      ]);

      expect(restored).toBe(true);
      expect(writes).toEqual([
        ["holdmods.map", "0"],
        ["keymap.custom", KEYMAP],
        ["altrepeat.map", "0"],
        ["holdmods.map", TABLE],
      ]);
      expect(keyboard["holdmods.map"]).toBe(TABLE);
      expect(Backup.takeRestoreWarnings()).toEqual([]);
    },
  );

  test.each(restoreBoth)("%s leaves the table empty when it fails before the rules are replaced", async (_, restore) => {
    const { device, keyboard, writes } = holdSonsei({ failWrite: "altrepeat.map" });

    const restored = await restore(device, [
      { command: "holdmods.map", data: TABLE },
      { command: "keymap.custom", data: KEYMAP },
      { command: "altrepeat.map", data: RULES },
    ]);

    expect(restored).toBe(false);
    expect(writes).toEqual([
      ["holdmods.map", "0"],
      ["keymap.custom", KEYMAP],
      ["altrepeat.map", RULES],
    ]);
    expect(keyboard["holdmods.map"]).toBe("0");
  });

  test.each(restoreBoth)("%s stops before the table when the keymap write returns an Error", async (_, restore) => {
    const { device, keyboard, writes } = holdSonsei({ failWrite: "keymap.custom" });

    const restored = await restore(device, [
      { command: "keymap.custom", data: KEYMAP },
      { command: "holdmods.map", data: TABLE },
    ]);

    expect(restored).toBe(false);
    expect(writes).toEqual([
      ["holdmods.map", "0"],
      ["keymap.custom", KEYMAP],
    ]);
    expect(keyboard["holdmods.map"]).toBe("0");
  });

  test.each(restoreBoth)("%s leaves the table empty for a backup without one", async (_, restore) => {
    const { device, keyboard } = holdSonsei();

    const restored = await restore(device, [
      { command: "keymap.custom", data: KEYMAP },
      { command: "altrepeat.map", data: RULES },
    ]);

    expect(restored).toBe(true);
    expect(keyboard["holdmods.map"]).toBe("0");
    expect(keyboard["altrepeat.map"]).toBe(RULES);
  });

  test.each(restoreBoth)("%s makes partial holds plain on a target without the table and writes no table", async (_, restore) => {
    const { device, keyboard, writes } = holdSonsei({ help: ["keymap.custom\r\naltrepeat.map"] });

    const restored = await restore(device, [
      { command: "holdmods.map", data: TABLE },
      { command: "keymap.custom", data: KEYMAP },
      { command: "altrepeat.map", data: RULES },
    ]);

    expect(restored).toBe(true);
    expect(writes.filter(([cmd]) => cmd === "holdmods.map")).toEqual([]);
    expect(keyboard["keymap.custom"]).toBe(`41 ${PLAIN}`);
    expect(keyboard["altrepeat.map"]).toBe(`1 2 23 ${PLAIN} ${PLAIN}`);
    expect(Backup.takeRestoreWarnings()).toEqual([HOLD_MODS_NORMALIZED]);
  });

  test("restoreBackup counts help as unreadable for the whole restore when it fails at the start", async () => {
    // The restore reads help once at the start, and every later read would list the table
    const { device, keyboard, writes } = holdSonsei({ help: [new Error("timeout"), new Error("timeout"), HELP] });

    const restored = await Backup.restoreBackup(
      [],
      "neuron",
      [
        { command: "keymap.custom", data: KEYMAP },
        { command: "holdmods.map", data: TABLE },
      ] as never,
      device,
    );

    expect(restored).toBe(true);
    expect(writes.filter(([cmd]) => cmd === "holdmods.map")).toEqual([]);
    expect(keyboard["holdmods.map"]).toBe(OLD_TABLE);
    expect(keyboard["keymap.custom"]).toBe(`41 ${PLAIN}`);
    expect(Backup.takeRestoreWarnings()).toEqual([HOLD_MODS_NORMALIZED, HOLD_MODS_NOT_RESTORED]);
  });

  test("restoreBackup reads help again for the partial holds when the first read fails", async () => {
    const { device, keyboard, writes } = holdSonsei({ help: [new Error("timeout"), HELP] });

    const restored = await Backup.restoreBackup(
      [],
      "neuron",
      [
        { command: "keymap.custom", data: KEYMAP },
        { command: "holdmods.map", data: TABLE },
      ] as never,
      device,
    );

    expect(restored).toBe(true);
    expect(writes.filter(([cmd]) => cmd === "holdmods.map")).toEqual([
      ["holdmods.map", "0"],
      ["holdmods.map", TABLE],
    ]);
    expect(keyboard["keymap.custom"]).toBe(KEYMAP);
    expect(Backup.takeRestoreWarnings()).toEqual([]);
  });

  test("restoreBackup reads help again for an empty table and a plain keymap when the first read fails", async () => {
    const { device, keyboard, writes } = holdSonsei({ help: [new Error("timeout"), HELP] });

    const restored = await Backup.restoreBackup(
      [],
      "neuron",
      [
        { command: "keymap.custom", data: "41 42" },
        { command: "holdmods.map", data: "0" },
      ] as never,
      device,
    );

    expect(restored).toBe(true);
    // Empty the old table first, check the keymap write, then install the backup's empty table
    expect(writes).toEqual([
      ["holdmods.map", "0"],
      ["keymap.custom", "41 42"],
      ["holdmods.map", "0"],
    ]);
    expect(keyboard["holdmods.map"]).toBe("0");
    expect(Backup.takeRestoreWarnings()).toEqual([]);
  });

  test("restoreVirtual counts help as unreadable for the whole restore when it fails at the start", async () => {
    const { device, keyboard, writes } = holdSonsei({ help: [new Error("timeout"), HELP] });
    const virtual = {
      device: { info: { product: "Sonsei" } },
      virtual: {
        "keymap.custom": { data: KEYMAP, eraseable: true },
        "holdmods.map": { data: TABLE, eraseable: true },
      },
    };

    const restored = await Backup.restoreVirtual(virtual as never, device);

    expect(restored).toBe(true);
    expect(writes.filter(([cmd]) => cmd === "holdmods.map")).toEqual([]);
    expect(keyboard["holdmods.map"]).toBe(OLD_TABLE);
    expect(keyboard["keymap.custom"]).toBe(`41 ${PLAIN}`);
    expect(Backup.takeRestoreWarnings()).toEqual([HOLD_MODS_NORMALIZED, HOLD_MODS_NOT_RESTORED]);
  });
});

describe("Backup restore of the dominant layer", () => {
  const DOMINANT_HELP = "keymap.custom\r\ndominant.map\r\ndominant.timeout";
  const SET = { help: DOMINANT_HELP, "dominant.map": "1 3 2", "dominant.timeout": "120" };
  const restoreBoth = [
    [
      "restoreBackup",
      (device: Device, entries: { command: string; data: string }[]) =>
        Backup.restoreBackup([], "neuron", entries as never, device),
    ],
    [
      "restoreVirtual",
      (device: Device, entries: { command: string; data: string }[]) =>
        Backup.restoreVirtual(
          {
            device: { info: { product: "Sonsei" } },
            virtual: Object.fromEntries(entries.map(e => [e.command, { data: e.data, eraseable: true }])),
          } as never,
          device,
        ),
    ],
  ] as const;

  const helpReads = (noCacheCommand: ReturnType<typeof vi.fn>) =>
    noCacheCommand.mock.calls.filter(call => call[0] === "help").length;

  test.each(restoreBoth)("%s reads help once", async (_, restore) => {
    const { device, noCacheCommand } = sonsei(SET);

    const restored = await restore(device, [
      { command: "keymap.custom", data: "1" },
      { command: "dominant.map", data: "1 51 1" },
    ]);

    expect(restored).toBe(true);
    expect(helpReads(noCacheCommand)).toBe(1);
  });

  test.each(restoreBoth)(
    "%s clears the map and resets the timeout on a listed target for a backup that predates them",
    async (_, restore) => {
      const { device, keyboard } = sonsei(SET);

      const restored = await restore(device, [{ command: "keymap.custom", data: "1" }]);

      expect(restored).toBe(true);
      expect(keyboard["dominant.map"]).toBe("0");
      expect(keyboard["dominant.timeout"]).toBe("60");
    },
  );

  test.each(restoreBoth)("%s restores the backup's map and timeout and resets nothing", async (_, restore) => {
    const { device, keyboard, noCacheCommand } = sonsei(SET);

    const restored = await restore(device, [
      { command: "keymap.custom", data: "1" },
      { command: "dominant.map", data: "1 51 1" },
      { command: "dominant.timeout", data: "80" },
    ]);

    expect(restored).toBe(true);
    expect(keyboard["dominant.map"]).toBe("1 51 1");
    expect(keyboard["dominant.timeout"]).toBe("80");
    expect(noCacheCommand.mock.calls.filter(call => call.length > 1).map(call => call[0])).toEqual([
      "dominant.map",
      "dominant.timeout",
    ]);
  });

  test.each(restoreBoth)("%s sends and resets nothing on a target that does not list them", async (_, restore) => {
    const { device, noCacheCommand } = sonsei({ help: "keymap.custom" });

    const restored = await restore(device, [
      { command: "keymap.custom", data: "1" },
      { command: "dominant.map", data: "1 51 1" },
    ]);

    expect(restored).toBe(true);
    expect(noCacheCommand.mock.calls.some(call => String(call[0]).startsWith("dominant."))).toBe(false);
  });

  test.each(restoreBoth)("%s decides the resets from the backup before the filter removes a command", async (_, restore) => {
    // List the map but not the timeout, so the filter drops the backup's timeout and the map stays as the backup has it
    const { device, keyboard, noCacheCommand } = sonsei({ ...SET, help: "keymap.custom\r\ndominant.map" });

    const restored = await restore(device, [
      { command: "keymap.custom", data: "1" },
      { command: "dominant.map", data: "1 51 1" },
      { command: "dominant.timeout", data: "80" },
    ]);

    expect(restored).toBe(true);
    expect(keyboard["dominant.map"]).toBe("1 51 1");
    expect(keyboard["dominant.timeout"]).toBe("120");
    expect(noCacheCommand.mock.calls.filter(call => call.length > 1).map(call => call[0])).toEqual(["dominant.map"]);
  });

  test.each(restoreBoth)("%s records one warning when the target does not list a backup entry", async (_, restore) => {
    const { device } = sonsei({ help: "keymap.custom" });

    const restored = await restore(device, [
      { command: "keymap.custom", data: "1" },
      { command: "dominant.map", data: "1 51 1" },
      { command: "dominant.timeout", data: "80" },
    ]);

    expect(restored).toBe(true);
    expect(Backup.takeRestoreWarnings()).toEqual([DOMINANT_NOT_RESTORED]);
  });

  test.each(restoreBoth)("%s records no warning when the target lists the entries", async (_, restore) => {
    const { device } = sonsei(SET);

    await restore(device, [
      { command: "keymap.custom", data: "1" },
      { command: "dominant.map", data: "1 51 1" },
    ]);

    expect(Backup.takeRestoreWarnings()).toEqual([]);
  });
});

describe("Backup of the battery percentage settings", () => {
  const PERCENT_HELP = "keymap.custom\r\nbattery.percent";
  const DEFAULTS = "10 1 2 3 4 5 6 7 8 9 8 5 2 16";
  const SET = { help: PERCENT_HELP, "battery.percent": "57 1 2 3 4 5 6 7 8 9 0 1 2 3" };
  const restoreBoth = [
    [
      "restoreBackup",
      (device: Device, entries: { command: string; data: string }[]) =>
        Backup.restoreBackup([], "neuron", entries as never, device),
    ],
    [
      "restoreVirtual",
      (device: Device, entries: { command: string; data: string }[]) =>
        Backup.restoreVirtual(
          {
            device: { info: { product: "Sonsei" } },
            virtual: Object.fromEntries(entries.map(e => [e.command, { data: e.data, eraseable: true }])),
          } as never,
          device,
        ),
    ],
  ] as const;

  /* Reply `reply` to uncached reads and `stale` to cached ones, so the backup shows which read it used */
  const connected = (reply: unknown) => {
    const noCacheCommand = vi.fn(async () => reply);
    const device = {
      file: false,
      device: { info: { product: "Sonsei" } },
      noCacheCommand,
      command: vi.fn(async (cmd: string) => (cmd === "version" ? "v1.2.22 0 0" : "stale")),
    } as unknown as Device;
    return { device, noCacheCommand };
  };

  test("DoBackup reads battery.percent uncached and stores it in the keyboard's form", async () => {
    const { device, noCacheCommand } = connected(" 57  1 2 3 4 5 6 7 8 9 0 1 2 3\r\n");

    const backup = await new Backup().DoBackup(["keymap.custom", "battery.percent"], "neuron", device);

    expect(backup.backup).toEqual([
      { command: "keymap.custom", data: "stale" },
      { command: "battery.percent", data: "57 1 2 3 4 5 6 7 8 9 0 1 2 3" },
    ]);
    expect(noCacheCommand.mock.calls).toEqual([["battery.percent"]]);
  });

  test.each([
    ["an empty reply", ""],
    ["an error reply", "error"],
    ["a failed request", new Error("timeout")],
    ["invalid settings", "10 1 2 3 4 5 6 7 8 10 8 5 2 16"],
  ])("DoBackup throws on %s", async (_, reply) => {
    const { device } = connected(reply);

    await expect(new Backup().DoBackup(["keymap.custom", "battery.percent"], "neuron", device)).rejects.toThrow(
      "Could not read battery.percent for the backup",
    );
  });

  test.each(restoreBoth)("%s writes the defaults on a listed target for a backup that predates them", async (_, restore) => {
    const { device, keyboard } = sonsei(SET);

    const restored = await restore(device, [{ command: "keymap.custom", data: "1" }]);

    expect(restored).toBe(true);
    expect(keyboard["battery.percent"]).toBe(DEFAULTS);
    expect(Backup.takeRestoreWarnings()).toEqual([]);
  });

  test.each(restoreBoth)("%s finishes the restore with a warning when the defaults are rejected", async (_, restore) => {
    const { device, keyboard, noCacheCommand } = sonsei(SET);
    const reply = noCacheCommand.getMockImplementation() as (cmd: string, ...args: string[]) => Promise<unknown>;
    noCacheCommand.mockImplementation(async (cmd: string, ...args: string[]) =>
      cmd === "battery.percent" && args.length > 0 ? "error" : reply(cmd, ...args),
    );

    const restored = await restore(device, [{ command: "keymap.custom", data: "1" }]);

    expect(restored).toBe(true);
    expect(keyboard["battery.percent"]).toBe(SET["battery.percent"]);
    expect(Backup.takeRestoreWarnings()).toEqual([BATTERY_PERCENT_NOT_RESET]);
  });

  test.each(restoreBoth)("%s restores the backup's settings and resets nothing", async (_, restore) => {
    const { device, keyboard, noCacheCommand } = sonsei({ ...SET, "battery.percent": DEFAULTS });

    const restored = await restore(device, [
      { command: "keymap.custom", data: "1" },
      { command: "battery.percent", data: "57 1 2 3 4 5 6 7 8 9 0 1 2 3" },
    ]);

    expect(restored).toBe(true);
    expect(keyboard["battery.percent"]).toBe("57 1 2 3 4 5 6 7 8 9 0 1 2 3");
    expect(noCacheCommand.mock.calls.filter(call => call.length > 1).map(call => call[0])).toEqual(["battery.percent"]);
  });

  test.each(restoreBoth)("%s sends nothing and warns once on a target that does not list it", async (_, restore) => {
    const { device, noCacheCommand } = sonsei({ help: "keymap.custom" });

    const restored = await restore(device, [
      { command: "keymap.custom", data: "1" },
      { command: "battery.percent", data: "57 1 2 3 4 5 6 7 8 9 0 1 2 3" },
    ]);

    expect(restored).toBe(true);
    expect(noCacheCommand.mock.calls.some(call => call[0] === "battery.percent")).toBe(false);
    expect(Backup.takeRestoreWarnings()).toEqual([BATTERY_PERCENT_NOT_RESTORED]);
  });

  test.each(restoreBoth)("%s fails on a backup entry the keyboard would reject", async (_, restore) => {
    const { device, keyboard } = sonsei(SET);

    const restored = await restore(device, [
      { command: "keymap.custom", data: "1" },
      { command: "battery.percent", data: "53 1 2 3 4 5 6 7 8 9 0 1 2 3" },
    ]);

    expect(restored).toBe(false);
    expect(keyboard["battery.percent"]).toBe(SET["battery.percent"]);
  });
});

describe("Backup of the combo hold time", () => {
  const HOLD_HELP = "keymap.custom\r\ncombos.holdTime";
  const SET = { help: HOLD_HELP, "combos.holdTime": "150" };
  const restoreBoth = [
    [
      "restoreBackup",
      (device: Device, entries: { command: string; data: string }[]) =>
        Backup.restoreBackup([], "neuron", entries as never, device),
    ],
    [
      "restoreVirtual",
      (device: Device, entries: { command: string; data: string }[]) =>
        Backup.restoreVirtual(
          {
            device: { info: { product: "Sonsei" } },
            virtual: Object.fromEntries(entries.map(e => [e.command, { data: e.data, eraseable: true }])),
          } as never,
          device,
        ),
    ],
  ] as const;

  /* Reply `reply` to uncached reads and `stale` to cached ones, so the backup shows which read it used */
  const connected = (reply: unknown) => {
    const noCacheCommand = vi.fn(async () => reply);
    const device = {
      file: false,
      device: { info: { product: "Sonsei" } },
      noCacheCommand,
      command: vi.fn(async (cmd: string) => (cmd === "version" ? "v1.2.23 0 0" : "stale")),
    } as unknown as Device;
    return { device, noCacheCommand };
  };

  test("DoBackup reads combos.holdTime uncached and stores it in the keyboard's form", async () => {
    const { device, noCacheCommand } = connected(" 300\r\n");

    const backup = await new Backup().DoBackup(["keymap.custom", "combos.holdTime"], "neuron", device);

    expect(backup.backup).toEqual([
      { command: "keymap.custom", data: "stale" },
      { command: "combos.holdTime", data: "300" },
    ]);
    expect(noCacheCommand.mock.calls).toEqual([["combos.holdTime"]]);
  });

  test.each([
    ["an empty reply", ""],
    ["an error reply", "error"],
    ["a failed request", new Error("timeout")],
    ["a hold time out of range", "20"],
  ])("DoBackup throws on %s", async (_, reply) => {
    const { device } = connected(reply);

    await expect(new Backup().DoBackup(["keymap.custom", "combos.holdTime"], "neuron", device)).rejects.toThrow(
      "Could not read combos.holdTime for the backup",
    );
  });

  test.each(restoreBoth)("%s restores the backup's hold time checked", async (_, restore) => {
    const { device, keyboard, noCacheCommand } = sonsei(SET);

    const restored = await restore(device, [
      { command: "keymap.custom", data: "1" },
      { command: "combos.holdTime", data: "300" },
    ]);

    expect(restored).toBe(true);
    expect(keyboard["combos.holdTime"]).toBe("300");
    expect(noCacheCommand.mock.calls.filter(call => call[0] === "combos.holdTime")).toEqual([["combos.holdTime", "300"], ["combos.holdTime"]]);
    expect(Backup.takeRestoreWarnings()).toEqual([]);
  });

  test.each(restoreBoth)("%s sends nothing and warns once on a target that does not list it", async (_, restore) => {
    const { device, noCacheCommand } = sonsei({ help: "keymap.custom" });

    const restored = await restore(device, [
      { command: "keymap.custom", data: "1" },
      { command: "combos.holdTime", data: "300" },
    ]);

    expect(restored).toBe(true);
    expect(noCacheCommand.mock.calls.some(call => call[0] === "combos.holdTime")).toBe(false);
    expect(Backup.takeRestoreWarnings()).toEqual([COMBO_HOLD_NOT_RESTORED]);
  });

  test.each(restoreBoth)("%s sends nothing and warns when help cannot be read", async (_, restore) => {
    const { device, noCacheCommand } = sonsei(SET);
    const reply = noCacheCommand.getMockImplementation() as (cmd: string, ...args: string[]) => Promise<unknown>;
    noCacheCommand.mockImplementation(async (cmd: string, ...args: string[]) => (cmd === "help" ? new Error("timeout") : reply(cmd, ...args)));

    await restore(device, [
      { command: "keymap.custom", data: "1" },
      { command: "combos.holdTime", data: "300" },
    ]);

    expect(noCacheCommand.mock.calls.some(call => call[0] === "combos.holdTime")).toBe(false);
    expect(Backup.takeRestoreWarnings()).toContain(COMBO_HOLD_NOT_RESTORED);
  });

  test.each(restoreBoth)("%s fails on a backup entry the keyboard would reject", async (_, restore) => {
    const { device, keyboard } = sonsei(SET);

    const restored = await restore(device, [
      { command: "keymap.custom", data: "1" },
      { command: "combos.holdTime", data: "2000" },
    ]);

    expect(restored).toBe(false);
    expect(keyboard["combos.holdTime"]).toBe("150");
  });
});

describe("Backup.SaveFirstBackup", () => {
  const NEURON_ID = "cdb6de468e6fb2d8";

  const createKeyboard = () =>
    ({
      file: false,
      device: { info: { product: "Sonsei", keyboardType: "wireless" } },
      command: vi.fn(async (cmd: string) => ({ help: "keymap.custom", "keymap.custom": "41 30", version: "v1.2.15" })[cmd] ?? ""),
    }) as unknown as Device;

  const useBackupFolder = () => {
    settings.backupFolder = fs.mkdtempSync(path.join(os.tmpdir(), "bazecor-backups-"));
    return path.join(settings.backupFolder, "Sonsei", NEURON_ID);
  };

  afterEach(() => {
    fs.rmSync(settings.backupFolder, { recursive: true, force: true });
    settings.backupFolder = undefined;
    vi.mocked(ipcRenderer.send).mockClear();
  });

  test("KeyboardWithoutBackup_BackupSavedAndLensNotified", async () => {
    const keyboardFolder = useBackupFolder();

    const saved = await Backup.SaveFirstBackup(NEURON_ID, createKeyboard());

    const files = fs.readdirSync(keyboardFolder);
    const backup = JSON.parse(fs.readFileSync(path.join(keyboardFolder, files[0]), "utf-8"));
    expect(saved).toBe(true);
    expect(files).toHaveLength(1);
    // Expect led.brightnessUG too, since Commands always backs it up
    expect(backup.backup).toEqual([
      { command: "keymap.custom", data: "41 30" },
      { command: "led.brightnessUG", data: "" },
    ]);
    expect(ipcRenderer.send).toHaveBeenCalledWith("lens:backup-saved", {
      backupFolder: settings.backupFolder,
      neuronID: NEURON_ID,
      product: "Sonsei",
      keyboardType: "wireless",
    });
  });

  test("KeyboardWithBackup_NothingSaved", async () => {
    const keyboardFolder = useBackupFolder();
    fs.mkdirSync(keyboardFolder, { recursive: true });
    fs.writeFileSync(path.join(keyboardFolder, "20261105120000-NoName.json"), "{}");
    const keyboard = createKeyboard();

    const saved = await Backup.SaveFirstBackup(NEURON_ID, keyboard);

    expect(saved).toBe(false);
    expect(fs.readdirSync(keyboardFolder)).toEqual(["20261105120000-NoName.json"]);
    expect(keyboard.command).not.toHaveBeenCalled();
  });
});

describe("backupFileName", () => {
  // Month 10 is November, since Date months start at 0
  const date = new Date(2026, 10, 10, 9, 5, 7, 42);

  test("NameWithSymbols_SymbolsDropped", () => {
    expect(backupFileName(date, "My Sonsei!")).toBe("20261110090507-My Sonsei.json");
  });

  test("NoName_FallbackName", () => {
    expect(backupFileName(date, "")).toBe("20261110090507-NoName.json");
  });
});

describe("fitCommandToDevice", () => {
  const SEPARATED = "4 224 1 1 1 0 5 1 1 1 1 0 0";

  test("writes a Superkey table as all 129 padded rows for a Sonsei", () => {
    const fitted = fitCommandToDevice("superkeys.map", SEPARATED, "Sonsei");

    expect(fitted.split(" ")).toHaveLength(129 * 6);
    expect(fitted.startsWith("4 224 1 1 1 0 5 1 1 1 1 0 65535")).toBe(true);
  });

  test("writes a padded Superkey table in the old shape for other keyboards", () => {
    const padded = fitCommandToDevice("superkeys.map", SEPARATED, "Sonsei");

    expect(fitCommandToDevice("superkeys.map", padded, "Defy")).toBe(SEPARATED);
    expect(fitCommandToDevice("superkeys.map", padded, "Raise2")).toBe(SEPARATED);
  });

  test("leaves unparsable Superkey data, other commands and an unknown target unchanged", () => {
    expect(fitCommandToDevice("superkeys.map", "4 x 0", "Sonsei")).toBe("4 x 0");
    expect(fitCommandToDevice("keymap.custom", SEPARATED, "Sonsei")).toBe(SEPARATED);
    expect(fitCommandToDevice("superkeys.map", SEPARATED, undefined)).toBe(SEPARATED);
  });
});
