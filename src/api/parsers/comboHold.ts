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

import { MAX_COMBO_HOLD_TIME, MIN_COMBO_HOLD_TIME, MIN_COMBO_WINDOW, MIN_COMBO_WINDOW_FINE } from "@Renderer/types/combos";

/* Handle combo must hold in the Sonsei firmware's Combos plugin.
 *
 * `combos.holdTime` reads and writes the hold time in ms as a decimal from 50 to 1000. The firmware clamps a write to that range and
 * replies nothing. The virtual keyboard echoes the payload instead, so every write is read back.
 * `combos.state` is read-only and replies `count window state buffered members idle chords gap_us same_scan`. The last three describe the
 * last chord of two or more keys, its chord counter (0 = none yet), the time between its first and last key press in µs, and 1 when both
 * arrived in the same scan. Older firmware sends only the first six.
 */

export const COMBO_HOLD_COMMAND = "combos.holdTime";
export const COMBO_STATE_COMMAND = "combos.state";

/** Warning for a restore that skipped the hold time on a keyboard without it. */
export const COMBO_HOLD_NOT_RESTORED = "The combo hold time was not restored, because the keyboard does not support it.";

const STATE_FIELDS = 9;
const CHORDS_FIELD = 6;
const GAP_FIELD = 7;
const SAME_SCAN_FIELD = 8;

/** The last chord the keyboard collected. */
export interface ComboChordDiag {
  /** Wrapping count of chords of two or more keys, 0 before the first */
  chords: number;
  /** Time between the first and the last key press of the last chord */
  gapUs: number;
  /** True when the first and the last key press arrived in the same scan */
  sameScan: boolean;
}

/** Return true when the firmware's `help` reply lists the hold time command. */
export const hasComboHoldCommand = (help: unknown): boolean => {
  if (typeof help !== "string") {
    return false;
  }

  return help
    .split(/\r?\n/)
    .map(line => line.trim())
    .includes(COMBO_HOLD_COMMAND);
};

/** Return the lowest match window the firmware accepts. */
export const comboWindowMin = (capable: boolean): number => (capable ? MIN_COMBO_WINDOW_FINE : MIN_COMBO_WINDOW);

/** Return true for an integer from MIN_COMBO_HOLD_TIME to MAX_COMBO_HOLD_TIME. */
export const isValidComboHoldTime = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= MIN_COMBO_HOLD_TIME && value <= MAX_COMBO_HOLD_TIME;

/** Return the hold time in a reply or backup entry, or null when it is not one. */
export const parseComboHoldTime = (raw: unknown): number | null => {
  if (typeof raw !== "string") {
    return null;
  }

  const text = raw.trim();

  if (!/^\d+$/.test(text)) {
    return null;
  }

  const value = parseInt(text, 10);
  return isValidComboHoldTime(value) ? value : null;
};

/** Return the last chord in a `combos.state` reply, or null for a reply without the chord fields. */
export const parseComboChordDiag = (raw: unknown): ComboChordDiag | null => {
  if (typeof raw !== "string") {
    return null;
  }

  const tokens = raw.trim().split(/\s+/);

  if (tokens.length < STATE_FIELDS || !tokens.every(token => /^\d+$/.test(token))) {
    return null;
  }

  const values = tokens.map(token => parseInt(token, 10));
  const sameScan = values[SAME_SCAN_FIELD];

  if (sameScan > 1) {
    return null;
  }

  return { chords: values[CHORDS_FIELD], gapUs: values[GAP_FIELD], sameScan: sameScan === 1 };
};

/** Return the warning for a backup whose hold time the restore filter drops, since the target's `help` does not list it. */
export const comboHoldFilteredWarning = (originalCommands: string[], supported: Set<string> | null): string | undefined =>
  originalCommands.includes(COMBO_HOLD_COMMAND) && supported !== null && !supported.has(COMBO_HOLD_COMMAND)
    ? COMBO_HOLD_NOT_RESTORED
    : undefined;

const GAP_MS_FROM_US = 10000;

/** Return the chord gap as µs with a thousands separator, or as ms with one decimal from 10 ms. */
export const formatChordGap = (gapUs: number): string => {
  if (gapUs < GAP_MS_FROM_US) {
    return `${gapUs.toLocaleString("en-US")} µs`;
  }

  return `${(gapUs / 1000).toFixed(1)} ms`;
};

/* ------------------------------------------------------------------------ */
/* Keyboard I/O                                                             */
/* ------------------------------------------------------------------------ */

export interface ComboHoldDevice {
  noCacheCommand(cmd: string, ...args: string[]): Promise<unknown>;
}

const readParsed = async <T>(device: ComboHoldDevice, command: string, parse: (raw: unknown) => T | null): Promise<T | null> => {
  try {
    return parse(await device.noCacheCommand(command));
  } catch (error) {
    return null;
  }
};

/** Return the hold time on the keyboard, or null when it cannot be read. */
export const readComboHoldTime = (device: ComboHoldDevice): Promise<number | null> =>
  readParsed(device, COMBO_HOLD_COMMAND, parseComboHoldTime);

/** Return the last chord the keyboard collected, or null when it cannot be read. */
export const readComboChordDiag = (device: ComboHoldDevice): Promise<ComboChordDiag | null> =>
  readParsed(device, COMBO_STATE_COMMAND, parseComboChordDiag);

/* Write `value` and read it back uncached. Throw unless the keyboard holds exactly that value */
const writeChecked = async (device: ComboHoldDevice, value: number): Promise<void> => {
  const sent = String(value);
  let stored: number | null;

  try {
    const written = await device.noCacheCommand(COMBO_HOLD_COMMAND, sent);

    if (written instanceof Error) {
      throw written;
    }

    /* Trust no other reply, since the virtual keyboard echoes the payload. The read-back decides */
    if (typeof written === "string" && written.trim() === "error") {
      throw new Error("The keyboard rejected the combo hold time");
    }

    const reply = await device.noCacheCommand(COMBO_HOLD_COMMAND);

    if (reply instanceof Error) {
      throw reply;
    }

    stored = parseComboHoldTime(reply);

    /* Refresh the cache below, so an unreadable reply is not left there for the next backup */
    if (stored === null) {
      throw new Error("The keyboard did not store the combo hold time");
    }
  } catch (error) {
    /* Replace the unsent payload in the Device cache with the keyboard's, so a later backup does not record it */
    try {
      await device.noCacheCommand(COMBO_HOLD_COMMAND);
    } catch (refreshError) {
      /* Keep the write's own error */
    }

    throw error;
  }

  /* Skip the refresh, since the read-back already cached the keyboard's value */
  if (stored !== value) {
    throw new Error("The keyboard did not store the combo hold time");
  }
};

/** Save the hold time from Preferences. Write a hold time that was read. For -1, a hold time that could not be read, read it again so
 * the Device cache holds the keyboard's value and not a failed reply, and throw when it still cannot be read. */
export const saveComboHoldTime = async (device: ComboHoldDevice, value: number): Promise<void> => {
  if (value < 0) {
    if ((await readComboHoldTime(device)) === null) {
      throw new Error("Could not read the combo hold time");
    }

    return;
  }

  if (!isValidComboHoldTime(value)) {
    throw new Error(`Combo hold time not sent: ${value} is not an integer from ${MIN_COMBO_HOLD_TIME} to ${MAX_COMBO_HOLD_TIME}`);
  }

  await writeChecked(device, value);
};

/** Write the hold time of a backup entry checked. Throw on a malformed entry without sending anything. */
export const restoreComboHoldTime = async (device: ComboHoldDevice, data: string): Promise<void> => {
  const value = parseComboHoldTime(data);

  if (value === null) {
    throw new Error(`Malformed ${COMBO_HOLD_COMMAND} backup entry`);
  }

  await writeChecked(device, value);
};

/** The error of a backup that could not read the hold time. */
export class ComboHoldBackupError extends Error {
  constructor() {
    super(`Could not read ${COMBO_HOLD_COMMAND} for the backup`);
    this.name = "ComboHoldBackupError";
  }
}

/** Read the hold time uncached for a backup. Throw when it cannot be read, so a backup never carries an invalid hold time. */
export const backupComboHoldTime = async (device: ComboHoldDevice): Promise<string> => {
  const value = await readComboHoldTime(device);

  if (value === null) {
    throw new ComboHoldBackupError();
  }

  return String(value);
};
