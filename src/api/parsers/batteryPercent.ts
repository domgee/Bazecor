/* Bazecor
 * Copyright (C) 2026  DygmaLab SE.
 *
 * This program is free software: you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 3.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <http://www.gnu.org/licenses/>.
 */

import { VALID_POSITIONS } from "./dualFunction";

/* Handle the settings of the Sonsei firmware's battery percentage key.
 *
 * `battery.percent` reads and writes one line of 14 decimals `p0 .. p9 tens ones both background`. p0..p9 are the matrix positions
 * (row * 12 + col) of the keys that show the digits 0..9. tens, ones and both are palette indexes 0..15. background is a palette index or
 * 16 for Off. A write replaces all 14 values or none and replies `error` on rejection, an empty reply on success. The virtual keyboard
 * echoes the payload instead, so every write is read back.
 */

export const BATTERY_PERCENT_COMMAND = "battery.percent";

export const BATTERY_PERCENT_DIGITS = 10;
export const BATTERY_PERCENT_COLOR_MAX = 15;
export const BATTERY_PERCENT_OFF = 16;
export const BATTERY_PERCENT_MAX = 100;

/** The Sonsei's key LEDs. LEDs 0..51 sit under positions 0..51, LEDs 52..55 under the thumb positions 56..59. */
export const BATTERY_PERCENT_LEDS = 56;

const VALUES = BATTERY_PERCENT_DIGITS + 4;
const FIRST_THUMB_GAP = 52;
const LAST_THUMB_GAP = 55;
const THUMB_GAP_SIZE = LAST_THUMB_GAP - FIRST_THUMB_GAP + 1;

/** Warning for a battery percentage entry the restore skipped, because the keyboard does not list its command. */
export const BATTERY_PERCENT_NOT_RESTORED = "The battery percentage settings were not restored, because the keyboard does not support them.";

/** Warning for a restore that could not set the battery percentage settings to their defaults. */
export const BATTERY_PERCENT_NOT_RESET = "The battery percentage settings could not be set to their defaults.";

/** The keys of the digits 0..9 and the palette colours of the battery percentage display. */
export interface BatteryPercentSettings {
  positions: number[];
  tens: number;
  ones: number;
  both: number;
  background: number;
}

/** Mirror the firmware's defaults, the number row 1..0, colours 8, 5 and 2 and an Off background. Take a copy with batteryPercentDefaults. */
export const BATTERY_PERCENT_DEFAULTS: Readonly<BatteryPercentSettings> = {
  positions: [10, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  tens: 8,
  ones: 5,
  both: 2,
  background: BATTERY_PERCENT_OFF,
};

/** Return a fresh copy of the defaults. */
export const batteryPercentDefaults = (): BatteryPercentSettings => ({
  ...BATTERY_PERCENT_DEFAULTS,
  positions: [...BATTERY_PERCENT_DEFAULTS.positions],
});

/** Return true when the firmware's `help` reply lists the command. */
export const hasBatteryPercentCommand = (help: unknown): boolean => {
  if (typeof help !== "string") {
    return false;
  }

  return help
    .split(/\r?\n/)
    .map(line => line.trim())
    .includes(BATTERY_PERCENT_COMMAND);
};

const isIntIn = (value: unknown, min: number, max: number): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;

/* ------------------------------------------------------------------------ */
/* Settings                                                                 */
/* ------------------------------------------------------------------------ */

/** Mirror the firmware's write. Return why the keyboard would reject `settings`, or null when it accepts it. */
export const validateBatteryPercent = (settings: BatteryPercentSettings): string | null => {
  const { positions } = settings;

  if (!Array.isArray(positions) || positions.length !== BATTERY_PERCENT_DIGITS) {
    return `not ${BATTERY_PERCENT_DIGITS} digit keys`;
  }

  const seen = new Set<number>();

  for (let digit = 0; digit < positions.length; digit += 1) {
    const position = positions[digit];

    if (!VALID_POSITIONS.includes(position)) {
      return `digit ${digit}: the position ${position} is not a Sonsei key`;
    }

    if (seen.has(position)) {
      return `digit ${digit}: repeats the position ${position}`;
    }

    seen.add(position);
  }

  const colors: [string, number][] = [
    ["tens", settings.tens],
    ["ones", settings.ones],
    ["both", settings.both],
  ];

  for (let i = 0; i < colors.length; i += 1) {
    const [name, color] = colors[i];

    if (!isIntIn(color, 0, BATTERY_PERCENT_COLOR_MAX)) {
      return `the ${name} colour ${color} is not a palette index from 0 to ${BATTERY_PERCENT_COLOR_MAX}`;
    }
  }

  if (!isIntIn(settings.background, 0, BATTERY_PERCENT_OFF)) {
    return `the background ${settings.background} is not a palette index from 0 to ${BATTERY_PERCENT_COLOR_MAX} or ${BATTERY_PERCENT_OFF}`;
  }

  return null;
};

/** Serialize the settings as the keyboard sends them, so a read-back compares equal. */
export const serializeBatteryPercent = (settings: BatteryPercentSettings): string =>
  [...settings.positions, settings.tens, settings.ones, settings.both, settings.background].join(" ");

/** Return the settings in a `battery.percent` reply or backup entry, or null when they are not ones the keyboard accepts. */
export const parseBatteryPercent = (raw: unknown): BatteryPercentSettings | null => {
  if (typeof raw !== "string") {
    return null;
  }

  const text = raw.trim();

  /* Reject a line break inside the value, since the firmware reads the settings from one line */
  if (text.length === 0 || /[\r\n]/.test(text)) {
    return null;
  }

  const tokens = text.split(/\s+/);

  if (tokens.length !== VALUES || !tokens.every(token => /^\d+$/.test(token))) {
    return null;
  }

  const values = tokens.map(token => parseInt(token, 10));
  const settings: BatteryPercentSettings = {
    positions: values.slice(0, BATTERY_PERCENT_DIGITS),
    tens: values[BATTERY_PERCENT_DIGITS],
    ones: values[BATTERY_PERCENT_DIGITS + 1],
    both: values[BATTERY_PERCENT_DIGITS + 2],
    background: values[BATTERY_PERCENT_DIGITS + 3],
  };

  return validateBatteryPercent(settings) === null ? settings : null;
};

/** Return true when both hold the same keys and colours. */
export const sameBatteryPercent = (a: BatteryPercentSettings, b: BatteryPercentSettings): boolean =>
  serializeBatteryPercent(a) === serializeBatteryPercent(b);

/* ------------------------------------------------------------------------ */
/* Display                                                                  */
/* ------------------------------------------------------------------------ */

export type BatteryPercentRole = "tens" | "ones" | "both";

/** One lit digit key of the display. */
export interface BatteryPercentDigit {
  digit: number;
  role: BatteryPercentRole;
}

/** Mirror the firmware's digit rule. Clamp `percent` to 0..100. Return the lit digits, with "both" when the two digits are equal. */
export const digitRoles = (percent: number): BatteryPercentDigit[] => {
  const value = Math.min(BATTERY_PERCENT_MAX, Math.max(0, Math.floor(Number.isFinite(percent) ? percent : 0)));

  if (value === BATTERY_PERCENT_MAX) {
    return [
      { digit: 1, role: "tens" },
      { digit: 0, role: "both" },
    ];
  }

  const tens = Math.floor(value / 10);
  const ones = value % 10;

  if (tens === ones) {
    return [{ digit: tens, role: "both" }];
  }

  return [
    { digit: tens, role: "tens" },
    { digit: ones, role: "ones" },
  ];
};

/** Return the LED under a matrix position, or null for a position the Sonsei lacks. */
export const positionToLed = (position: number): number | null => {
  if (!VALID_POSITIONS.includes(position)) {
    return null;
  }

  return position < FIRST_THUMB_GAP ? position : position - THUMB_GAP_SIZE;
};

/** Return the key colormap the keyboard shows for `percent`, one palette index per LED. Off stays BATTERY_PERCENT_OFF, so a preview
 * palette needs black at that index. */
export const previewColormap = (percent: number, settings: BatteryPercentSettings): number[] => {
  const colormap = new Array<number>(BATTERY_PERCENT_LEDS).fill(settings.background);

  digitRoles(percent).forEach(({ digit, role }) => {
    const led = positionToLed(settings.positions[digit]);

    if (led !== null) {
      colormap[led] = settings[role];
    }
  });

  return colormap;
};

/* ------------------------------------------------------------------------ */
/* Restore decisions                                                        */
/* ------------------------------------------------------------------------ */

/** Return true when a restore must write the defaults, because the keyboard has the command and the original backup lacks it. */
export const needsBatteryPercentReset = (originalCommands: string[], supported: Set<string> | null): boolean =>
  supported !== null && supported.has(BATTERY_PERCENT_COMMAND) && !originalCommands.includes(BATTERY_PERCENT_COMMAND);

/** Return the warning when a restore drops the original backup's entry, because the keyboard does not list its command. */
export const batteryPercentFilteredWarning = (originalCommands: string[], supported: Set<string> | null): string | undefined =>
  originalCommands.includes(BATTERY_PERCENT_COMMAND) && supported !== null && !supported.has(BATTERY_PERCENT_COMMAND)
    ? BATTERY_PERCENT_NOT_RESTORED
    : undefined;

/* ------------------------------------------------------------------------ */
/* Keyboard I/O                                                             */
/* ------------------------------------------------------------------------ */

export interface BatteryPercentDevice {
  noCacheCommand(cmd: string, ...args: string[]): Promise<unknown>;
}

const readParsed = async (device: BatteryPercentDevice): Promise<BatteryPercentSettings | null> => {
  try {
    return parseBatteryPercent(await device.noCacheCommand(BATTERY_PERCENT_COMMAND));
  } catch (error) {
    return null;
  }
};

/* Write `sent` and read it back uncached. Throw unless the keyboard holds exactly what was sent */
const writeChecked = async (device: BatteryPercentDevice, sent: string): Promise<void> => {
  let stored: string | null;

  try {
    const written = await device.noCacheCommand(BATTERY_PERCENT_COMMAND, sent);

    if (written instanceof Error) {
      throw written;
    }

    /* Trust no other reply, since the virtual keyboard echoes the payload. The read-back decides */
    if (typeof written === "string" && written.trim() === "error") {
      throw new Error("The keyboard rejected the battery percentage settings");
    }

    const reply = await device.noCacheCommand(BATTERY_PERCENT_COMMAND);

    if (reply instanceof Error) {
      throw reply;
    }

    const settings = parseBatteryPercent(reply);
    stored = settings === null ? null : serializeBatteryPercent(settings);

    /* Refresh the cache below, so an unreadable reply is not left there for the next backup */
    if (stored === null) {
      throw new Error("The keyboard did not store the battery percentage settings");
    }
  } catch (error) {
    /* Replace the unsent payload in the Device cache with the keyboard's, so a later backup does not record it */
    try {
      await device.noCacheCommand(BATTERY_PERCENT_COMMAND);
    } catch (refreshError) {
      /* Keep the write's own error */
    }

    throw error;
  }

  /* Skip the refresh, since the read-back already cached the keyboard's value */
  if (stored !== sent) {
    throw new Error("The keyboard did not store the battery percentage settings");
  }
};

/** Return the settings on the keyboard, or null when they cannot be read. */
export const readBatteryPercent = (device: BatteryPercentDevice): Promise<BatteryPercentSettings | null> => readParsed(device);

/** Write the settings and read them back. Throw unless the keyboard holds exactly what was sent. */
export const writeBatteryPercent = async (device: BatteryPercentDevice, settings: BatteryPercentSettings): Promise<void> => {
  const invalid = validateBatteryPercent(settings);

  if (invalid !== null) {
    throw new Error(`Battery percentage settings not sent: ${invalid}`);
  }

  await writeChecked(device, serializeBatteryPercent(settings));
};

/** Restore a `battery.percent` backup entry. Throw on a malformed entry without sending anything. */
export const restoreBatteryPercent = async (device: BatteryPercentDevice, data: string): Promise<void> => {
  const settings = parseBatteryPercent(data);

  if (settings === null) {
    throw new Error(`Malformed ${BATTERY_PERCENT_COMMAND} backup entry`);
  }

  await writeBatteryPercent(device, settings);
};

/** Save the settings from Preferences when they differ from `saved`, the settings last read or written. Return true when it wrote. */
export const saveBatteryPercent = async (
  device: BatteryPercentDevice,
  settings: BatteryPercentSettings,
  saved: BatteryPercentSettings | null,
): Promise<boolean> => {
  if (saved !== null && sameBatteryPercent(settings, saved)) {
    return false;
  }

  await writeBatteryPercent(device, settings);

  return true;
};

/** The error of a backup that could not read the settings. */
export class BatteryPercentBackupError extends Error {
  constructor() {
    super(`Could not read ${BATTERY_PERCENT_COMMAND} for the backup`);
    this.name = "BatteryPercentBackupError";
  }
}

/** Write the defaults for a restore whose backup predates the settings. Return a warning instead of throwing, since the settings do not
 * depend on the rest of the restore. */
export const resetBatteryPercent = async (device: BatteryPercentDevice): Promise<string | undefined> => {
  try {
    await writeBatteryPercent(device, batteryPercentDefaults());
  } catch (error) {
    return BATTERY_PERCENT_NOT_RESET;
  }

  return undefined;
};

/** Read the settings uncached for a backup and return them serialized. Throw when they cannot be read, since a backup without them would
 * reset them to the defaults on restore. */
export const backupBatteryPercent = async (device: BatteryPercentDevice): Promise<string> => {
  const settings = await readParsed(device);

  if (settings === null) {
    throw new BatteryPercentBackupError();
  }

  return serializeBatteryPercent(settings);
};
