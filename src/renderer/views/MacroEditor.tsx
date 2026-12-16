/* eslint-disable no-bitwise */
/* Bazecor -- Kaleidoscope Command Center
 * Copyright (C) 2018, 2019  Keyboardio, Inc.
 * Copyright (C) 2019  DygmaLab SE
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

import React, { useEffect, useState, useRef } from "react";
import { toast } from "react-toastify";
import Styled from "styled-components";
import log from "electron-log/renderer";
import { ipcRenderer } from "electron";
import fs from "fs";

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@Renderer/components/atoms/Select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@Renderer/components/atoms/Dialog";

// Types
import {
  ListToDeleteMType,
  ListToDeleteSType,
  ListToDeleteType,
  MacroEditorInitialStateType,
  MacroEditorProps,
} from "@Renderer/types/macroEditor";
import { Neuron } from "@Renderer/types/neurons";
import { KeymapType } from "@Renderer/types/layout";
import { MacroActionsType, MacroOptions, MacrosType } from "@Renderer/types/macros";

// Components
import LogoLoader from "@Renderer/components/atoms/loader/LogoLoader";
import { Button } from "@Renderer/components/atoms/Button";
import { IconArrowDownWithLine, IconArrowUpWithLine, IconFloppyDisk, IconLoader } from "@Renderer/components/atoms/icons";
import MacroSelector from "@Renderer/components/organisms/Select/MacroSelector";
import ToastMessage from "@Renderer/components/atoms/ToastMessage";
import Callout from "@Renderer/components/molecules/Callout/Callout";
import Heading from "@Renderer/components/atoms/Heading";

// Modules
import { PageHeader } from "@Renderer/modules/PageHeader";
import MacroCreator from "@Renderer/modules/Macros/MacroCreator";
import TimelineEditorManager from "@Renderer/modules/Macros/TimelineEditorManager";
import { findMacroActionRefs } from "@Renderer/modules/Macros/macroReferences";
import { NEW_MACRO_OPTIONS, normalizeOptions } from "@Renderer/modules/Macros/macroOptions";
import { isUnicodeStepCodePoint } from "@Renderer/modules/Macros/textChars";

// Tools
import { useDevice } from "@Renderer/DeviceContext";
import { i18n } from "@Renderer/i18n";
import { BackupSkippedError, backupOrSkip, unreadableBeforeBackup } from "@Renderer/modules/DualFunctionKeys/previewReads";
import Backup from "../../api/backup";
import Keymap, { KeymapDB } from "../../api/keymap";

import Store from "../utils/Store";
import getLanguage from "../utils/language";
import {
  parseKeymapRaw,
  serializeKeymap,
  parseMacrosRaw,
  parseSuperkeysRaw,
  serializeMacros,
  serializeSuperkeys,
} from "../../api/parsers";
import {
  MACRO_FIRST,
  firmwareLayerCount,
  readAltRepeatRules,
  remapMacroOutputs,
  rulesUsingOutput,
  serializeAltRepeat,
  writeAltRepeatRules,
} from "../../api/parsers/altRepeat";
import {
  MACRO_STEP,
  MACRO_STEP_LIMIT_UPGRADE,
  macroHighestStep,
  macroStepLimit,
  macrosByteLength,
  resetMacroOptions,
} from "../../api/parsers/macros";

const store = Store.getStore();

/* The highest macro step type the connected firmware plays, read from the stored capabilities */
const currentStepLimit = () => macroStepLimit(store.get("capabilities.macroSteps"), Boolean(store.get("capabilities.macroUpgrade")));

const Styles = Styled.div`
  .toggle-button{
    text-align: center;
    padding-bottom: 8px;
  }
  .list-group-item {
    border: none !important;
    background-color: ${({ theme }) => theme.card.background};
  }
  .save-button {
    text-align: center;
  }
  .macrocontainer {
    margin-right: auto;
    margin-left: auto;
    /* width: inherit; */
    max-width: 1350px;
  }
  .save-row {
    position: absolute;
    right: 30px;
    top: 65px;
  }
  .button-large {
    font-size: 2rem;
    width: -webkit-fill-available;
    text-align: left;
  }
  .cancel-active{
    background-color: ${({ theme }) => theme.colors.button.cancel};
  }
  .save-active{
    background-color: ${({ theme }) => theme.colors.button.save};
  }
  .button-large:not(:disabled):not(.disabled):hover {
    color: ${({ theme }) => theme.colors.button.text};
    background-color: ${({ theme }) => theme.colors.button.active};
    border: none;
  }
`;

function MacroEditor(props: MacroEditorProps) {
  let keymapDB = new KeymapDB();
  const bkp = new Backup();
  const [isSaving, setIsSaving] = useState(false);

  const initialState: MacroEditorInitialStateType = {
    keymap: undefined,
    macros: [],
    superkeys: [],
    storedMacros: [],
    storedSuper: [],
    neurons: [],
    neuronID: "",
    maxMacros: 128,
    modified: false,
    selectedMacro: 0,
    showDeleteModal: false,
    listToDelete: [],
    listToDeleteS: [],
    listToDeleteM: [],
    futureMacros: [],
    selectedList: -1,
    totalMemory: 0,
    macrosEraser: "",
    loading: true,
    currentLanguageLayout: getLanguage(store.get("settings.language") as string),
    kbtype: "ansi",
    scrollPos: 0,
    altRepeatRules: [],
    altRepeatSaved: "0",
    altRepeatState: "unsupported",
    deletedMacroIdx: -1,
    macroUpgrade: Boolean(store.get("capabilities.macroUpgrade")),
    macroSteps: currentStepLimit(),
  };
  const [state, setState] = useState(initialState);
  const { state: deviceState } = useDevice();
  const timelineRef = useRef(null);

  const addToActions = (actions: MacroActionsType[]) => {
    const { startContext } = props;
    const { macros, selectedMacro } = state;

    const macrosList: MacrosType[] = JSON.parse(JSON.stringify(macros));
    macrosList[selectedMacro].actions = macrosList[selectedMacro].actions.concat(actions);
    state.macros = macrosList;
    state.modified = true;
    setState({ ...state });
    startContext();
  };

  // Define updateActions function to update the actions of the selected macro
  const updateActions = (actions: MacroActionsType[]) => {
    const { startContext } = props;
    const { macros, selectedMacro, modified } = state;

    const macrosList = JSON.parse(JSON.stringify(macros));
    macrosList[selectedMacro].actions = JSON.parse(JSON.stringify(actions));
    if (!modified) {
      state.macros = macrosList;
      state.modified = true;
      setState({ ...state });
      startContext();
    } else {
      state.macros = macrosList;
      setState({ ...state });
    }
  };

  const updateSelectedMacro = (update: (macro: MacrosType) => MacrosType) => {
    const { startContext } = props;
    const { macros, selectedMacro } = state;

    const macrosList: MacrosType[] = JSON.parse(JSON.stringify(macros));
    macrosList[selectedMacro] = update(macrosList[selectedMacro]);
    state.macros = macrosList;
    state.modified = true;
    setState({ ...state });
    startContext();
  };

  const updateOptions = (options: MacroOptions) => {
    updateSelectedMacro(macro => ({ ...macro, options: normalizeOptions(options) }));
  };

  const addMarker = (type: number) => {
    addToActions([{ type, keyCode: 0 }]);
  };

  const resetOptions = () => {
    updateSelectedMacro(resetMacroOptions);
  };

  const saveName = (data: string) => {
    const { startContext } = props;
    const { macros, selectedMacro } = state;
    const localMacros = [...macros];
    localMacros[selectedMacro].name = data;
    state.macros = localMacros;
    state.modified = true;
    setState({ ...state });
    startContext();
  };

  const updateScroll = (scrollPos: number) => {
    state.scrollPos = scrollPos;
    setState({ ...state });
  };

  const changeSelected = (id: number) => {
    state.selectedMacro = id < 0 ? 0 : id;
    setState({ ...state });
  };

  const updateMacros = (recievedMacros: MacrosType[]) => {
    const { startContext } = props;
    state.macros = recievedMacros;
    state.modified = true;
    setState({ ...state });
    startContext();
  };

  const duplicateMacro = () => {
    const { macros, maxMacros, selectedMacro } = state;
    if (macros.length >= maxMacros) {
      return;
    }
    const selected = selectedMacro;
    // Copy deep so the clone does not share actions or options with the original
    const aux: MacrosType = JSON.parse(JSON.stringify(macros[selected]));
    aux.id = macros.length;
    aux.name = `Copy of ${aux.name}`;
    macros.push(aux);
    updateMacros(macros);
    changeSelected(aux.id);
  };

  const writeMacros = async () => {
    const { macros, neurons, neuronID, keymap, superkeys } = state;
    const { setLoading, cancelContext } = props;
    const { currentDevice } = deviceState;
    const usedBytes = macrosByteLength(macros);

    // Refuse what the keyboard cannot store, so nothing is cut off silently
    if (usedBytes > state.totalMemory) {
      const content = i18n.editor.macros.tooLargeBody.replace("{0}", `${usedBytes}`).replace("{1}", `${state.totalMemory}`);
      toast.error(<ToastMessage title={i18n.editor.macros.tooLargeTitle} content={content} icon={<IconFloppyDisk />} />, {
        icon: "",
      });
      return;
    }

    // Read the step limit fresh, since older firmware stops at or skips a step it lacks
    const stepLimit = currentStepLimit();
    const needUpgrade = macros.flatMap((m, i) => (macroHighestStep(m) > stepLimit ? [`#${i + 1}`] : []));

    if (needUpgrade.length > 0) {
      // Name only the layer off pause on firmware that plays every other new step
      const body = stepLimit >= MACRO_STEP_LIMIT_UPGRADE ? i18n.editor.macros.needsLayerPauseBody : i18n.editor.macros.needsUpgradeBody;
      const content = body.replace("{0}", needUpgrade.join(", "));
      toast.error(<ToastMessage title={i18n.editor.macros.needsUpgradeTitle} content={content} icon={<IconFloppyDisk />} />, {
        icon: "",
      });
      return;
    }

    setIsSaving(true);
    setLoading(true);
    log.info("saving Macros:", macros, keymap, superkeys);
    const newMacros = macros;
    const localNeurons = [...neurons];
    localNeurons[localNeurons.findIndex(n => n.id === neuronID)].macros = newMacros;
    store.set("neurons", localNeurons);
    let rulesFailed = false;

    try {
      await currentDevice.command("macros.map", serializeMacros(newMacros, state.totalMemory));
      log.info(keymap.custom);
      await currentDevice.command("keymap.custom", serializeKeymap(keymap.custom));
      await currentDevice.command("superkeys.map", serializeSuperkeys(superkeys));

      const serializedRules = serializeAltRepeat(state.altRepeatRules);

      if (state.altRepeatState === "ready" && serializedRules !== state.altRepeatSaved) {
        const keysPerLayer = currentDevice.device.keyboard.rows * currentDevice.device.keyboard.columns;
        rulesFailed = true;
        await writeAltRepeatRules(currentDevice, state.altRepeatRules, firmwareLayerCount(keymap), keysPerLayer);
        rulesFailed = false;
        state.altRepeatSaved = serializedRules;
      }

      /* Finish the save when battery.percent can not be read, since the macros are already on the keyboard. Fail it on a virtual keyboard,
       * whose backup file holds the save */
      const isVirtual = currentDevice.file === true;

      try {
        const unreadable = await unreadableBeforeBackup(currentDevice, {
          previews: false,
          hasQuickTap: false,
          perKey: false,
          batteryPercent: !isVirtual && Boolean(store.get("capabilities.batteryPercent")),
        });

        if (unreadable !== null) {
          throw new BackupSkippedError(unreadable);
        }

        const commands = await Backup.Commands(currentDevice);
        const backupID = neurons[neurons.findIndex(n => n.id === neuronID)].id;
        const backup = await backupOrSkip(() => bkp.DoBackup(commands, backupID, currentDevice), isVirtual);
        Backup.SaveBackup(backup, currentDevice);
      } catch (backupError) {
        if (!(backupError instanceof BackupSkippedError)) {
          throw backupError;
        }

        log.warn("[MacroEditor] backup after save skipped", backupError);
        toast.warn(
          <ToastMessage
            title={i18n.editor.macros.successFlashTitle}
            content={i18n.editor.macros.backupSkipped.replace("{0}", backupError.command)}
            icon={<IconFloppyDisk />}
          />,
          { autoClose: 4000, icon: "" },
        );
      }

      toast.success(<ToastMessage title={i18n.editor.macros.successFlashTitle} content="" icon={<IconFloppyDisk />} />, {
        autoClose: 2000,
        icon: "",
      });
      state.modified = false;
      state.macros = newMacros;
      state.storedMacros = newMacros;
      setState({ ...state });
      cancelContext();
      setLoading(false);
      setIsSaving(false);
    } catch (error) {
      log.info("error when writing macros");
      log.error(error);

      /* Keep the changes and the context so Save can retry the rules, which hold the macro renumbering */
      if (rulesFailed) {
        toast.error(
          <ToastMessage title="Error when saving" content={i18n.editor.altRepeat.saveFailed} icon={<IconFloppyDisk />} />,
          { icon: "" },
        );
        setLoading(false);
        setIsSaving(false);
        return;
      }

      toast.error(<ToastMessage title="Error when sending macros to the device" icon={<IconFloppyDisk />} />, { icon: "" });
      cancelContext();
      setLoading(false);
      setIsSaving(false);
    }
  };

  const toggleDeleteModal = () => {
    state.showDeleteModal = false;
    state.futureMacros = [];
    state.listToDelete = [];
    state.listToDeleteS = [];
    state.listToDeleteM = [];
    setState({ ...state });
  };

  function ActUponDelete(localstate?: MacroEditorInitialStateType) {
    const { selectedList, listToDelete, listToDeleteS, listToDeleteM, keymap, superkeys } = state;
    const { startContext } = props;
    let macros = localstate ? localstate.futureMacros : state.futureMacros;
    // log.info("Checking list to delete macros", listToDeleteM, macros);
    for (let i = 0; i < listToDelete.length; i += 1) {
      if (listToDelete[i].newKey === -1) {
        keymap.custom[listToDelete[i].layer][listToDelete[i].pos] = keymapDB.parse(
          selectedList === -1 ? 0 : selectedList + 53852,
        );
      } else {
        keymap.custom[listToDelete[i].layer][listToDelete[i].pos] = keymapDB.parse(listToDelete[i].newKey + 53852);
      }
    }
    for (let i = 0; i < listToDeleteS.length; i += 1) {
      if (listToDeleteS[i].newKey === -1) {
        superkeys[listToDeleteS[i].superIdx].actions[listToDeleteS[i].pos] = selectedList === -1 ? 1 : selectedList + 53852;
      } else {
        superkeys[listToDeleteS[i].superIdx].actions[listToDeleteS[i].pos] = listToDeleteS[i].newKey + 53852;
      }
    }
    for (let i = 0; i < listToDeleteM.length; i += 1) {
      if (listToDeleteM[i].newKey === -1) {
        if (selectedList === -1) {
          macros[listToDeleteM[i].macroIdx].actions[listToDeleteM[i].pos] = undefined;
        } else {
          macros[listToDeleteM[i].macroIdx].actions[listToDeleteM[i].pos].keyCode = selectedList + 53852;
        }
      } else {
        macros[listToDeleteM[i].macroIdx].actions[listToDeleteM[i].pos].keyCode = listToDeleteM[i].newKey + 53852;
      }
    }
    macros = macros.map(macro => {
      const newMacro = { ...macro };
      newMacro.actions = macro.actions.filter(x => x !== undefined);
      return newMacro;
    });
    macros = macros.map((macro, idx) => {
      const item = { ...macro };
      item.id = idx;
      return item;
    });
    // log.info("result!", macros);
    if (state.altRepeatState === "ready") {
      state.altRepeatRules = remapMacroOutputs(state.altRepeatRules, state.deletedMacroIdx, selectedList);
    }

    state.keymap = keymap;
    state.superkeys = superkeys;
    state.macros = macros;
    state.modified = true;
    setState({ ...state });
    startContext();
    toggleDeleteModal();
  }

  const UpdateList = (data: string) => {
    state.selectedList = parseInt(data, 10);
    setState({ ...state });
  };

  function updateKeyboard(keyboardIdx: number, localMacros: MacrosType[]) {
    const { macros, superkeys, keymap } = state;
    let customKeymapList: ListToDeleteType[] = [];
    let customSuperList: ListToDeleteSType[] = [];
    for (let i = keyboardIdx; i < macros.length; i += 1) {
      const macroID = macros[i].id + 53852;
      const newKey = i === keyboardIdx ? -1 : i - 1;
      const filteredKeys = keymap.custom
        ? keymap.custom
            .map((layer, layerIdx) =>
              layer.map((key, pos) => ({ layer: layerIdx, key, pos, newKey })).filter(elem => elem.key.keyCode === macroID),
            )
            .flat()
        : [];
      const superkeyList = superkeys
        ? superkeys
            .map((supers, superIdx) =>
              supers.actions.map((action, pos) => ({ superIdx, pos, newKey, action })).filter(elem => elem.action === macroID),
            )
            .flat()
        : [];
      customKeymapList = customKeymapList.concat(filteredKeys);
      customSuperList = customSuperList.concat(superkeyList);
    }

    const customMacrosList: ListToDeleteMType[] = findMacroActionRefs(macros, keyboardIdx);

    // log.info("result of macro exploration: ", macros, customKeymapList, customSuperList, customMacrosList);

    state.futureMacros = localMacros;
    state.listToDelete = customKeymapList;
    state.listToDeleteS = customSuperList;
    state.listToDeleteM = customMacrosList;
    state.deletedMacroIdx = keyboardIdx;
    state.showDeleteModal =
      customKeymapList.filter(c => c.newKey === -1).length > 0 ||
      customSuperList.length > 0 ||
      customMacrosList.length > 0 ||
      rulesUsingOutput(state.altRepeatRules, MACRO_FIRST + keyboardIdx) > 0;
    setState({ ...state });

    if (!state.showDeleteModal) ActUponDelete(state);
    if (keyboardIdx >= macros.length - 1) {
      changeSelected(macros.length - 2);
    }
  }

  const deleteMacro = () => {
    const { macros, selectedMacro } = state;
    if (macros.length === 0) {
      return;
    }

    /* Any rule may point at a macro that moves down, so a delete needs the rules */
    if (state.altRepeatState === "failed") {
      toast.error(<ToastMessage title={i18n.editor.altRepeat.title} content={i18n.editor.altRepeat.deleteBlockedFailedLoad} />, {
        icon: "",
      });
      return;
    }

    const selected = selectedMacro;
    let localMacros: MacrosType[] = JSON.parse(JSON.stringify(macros));
    localMacros.splice(selected, 1);
    localMacros = localMacros.map((macro, idx) => {
      const item = { ...macro };
      item.id = idx;
      return item;
    });
    updateKeyboard(selected, localMacros);
  };

  const addMacro = (name: string) => {
    const { macros, maxMacros } = state;
    if (macros.length >= maxMacros) {
      return;
    }
    const aux = macros;
    const newID = aux.length;
    aux.push({
      actions: [],
      name,
      id: newID,
      macro: "",
      options: state.macroUpgrade ? { ...NEW_MACRO_OPTIONS } : undefined,
    });
    updateMacros(aux);
    changeSelected(newID);
  };

  const clearMacro = () => {
    const { macros, selectedMacro } = state;
    if (macros.length === 0) {
      return;
    }
    const localMacros = JSON.parse(JSON.stringify(macros)) as MacrosType[];
    localMacros[selectedMacro].actions = [];
    updateMacros(localMacros);
  };

  const loadMacros = async () => {
    const { onDisconnect, cancelContext, setLoading } = props;
    const { currentDevice } = deviceState;
    log.info("Loading macros!");
    try {
      /**
       * Create property language to the object 'options', to call KeymapDB in Keymap and modify languagu layout
       */
      let chipID = await currentDevice.command("hardware.chip_id");
      chipID = chipID.replace(/\s/g, "");
      const neurons = store.get("neurons") as Neuron[];
      state.neurons = neurons;
      state.neuronID = chipID;
      state.storedMacros = neurons[neurons.findIndex(n => n.id === chipID)].macros;
      state.storedSuper = neurons[neurons.findIndex(n => n.id === chipID)].superkeys;
      setState({ ...state });
      const deviceLang = { ...currentDevice.device, language: true };
      currentDevice.commands.keymap = new Keymap(deviceLang);
      keymapDB = (currentDevice.commands.keymap as Keymap).db;
      let kbtype = "iso";
      try {
        kbtype = currentDevice.device && currentDevice.device.info.keyboardType === "ISO" ? "iso" : "ansi";
      } catch (error) {
        log.info("error when reading focus.device and kbType for Macros");
        log.error(error);
        setLoading(false);
        throw Error(error);
      }
      let tMem = 0;
      const aux = await currentDevice.command("macros.memory");
      if (typeof aux === "string") {
        tMem = 2048;
      } else {
        tMem = parseInt(aux, 10);
      }
      if (tMem === undefined || tMem < 100) tMem = 2048;
      const defaults = await currentDevice.command("keymap.default");
      const custom = await currentDevice.command("keymap.custom");
      const onlyCustom = Boolean(parseInt(await currentDevice.command("keymap.onlyCustom"), 10));
      const keymap: KeymapType = { custom: undefined, default: undefined, onlyCustom: false };
      const layerSize = currentDevice.device.keyboard.rows * currentDevice.device.keyboard.columns;
      keymap.custom = parseKeymapRaw(custom, layerSize).map(l => l.map(k => keymapDB.parse(k)));
      keymap.default = parseKeymapRaw(defaults, layerSize).map(l => l.map(k => keymapDB.parse(k)));
      keymap.onlyCustom = onlyCustom;
      const macrosRaw = await currentDevice.command("macros.map");
      const parsedMacros = parseMacrosRaw(macrosRaw, state.storedMacros);
      const supersRaw = await currentDevice.command("superkeys.map");
      const parsedSuper = parseSuperkeysRaw(supersRaw, state.storedSuper);

      if (!store.get("capabilities.altRepeat")) {
        state.altRepeatState = "unsupported";
        state.altRepeatRules = [];
      } else {
        const rules = await readAltRepeatRules(currentDevice);
        state.altRepeatState = rules === null ? "failed" : "ready";
        state.altRepeatRules = rules ?? [];

        if (rules === null) {
          log.error("[MacroEditor] altrepeat.map could not be read");
        }
      }

      state.altRepeatSaved = serializeAltRepeat(state.altRepeatRules);
      state.macros = parsedMacros;
      state.superkeys = parsedSuper;
      state.keymap = keymap;
      state.kbtype = kbtype;
      state.modified = false;
      state.totalMemory = tMem;
      state.macroUpgrade = Boolean(store.get("capabilities.macroUpgrade"));
      state.macroSteps = currentStepLimit();
      state.loading = false;
      setState({ ...state });
      cancelContext();
      setLoading(false);
      return true;
    } catch (error) {
      log.info("error when loading macros");
      log.error(error);
      toast.error(<ToastMessage title="Error when loading macros from the device" icon={<IconLoader />} />, { icon: "" });
      cancelContext();
      setLoading(false);
      onDisconnect();
      return false;
    }
  };

  const destroyThisContext = async () => {
    const { setLoading } = props;
    state.loading = true;
    setState({ ...state });
    await loadMacros();
    state.loading = false;
    setState({ ...state });
    setLoading(state.loading);
  };

  const parseImportedMacro = (macro: MacrosType) => {
    const { macros, maxMacros } = state;
    if (macros.length >= maxMacros) {
      <ToastMessage
        title={i18n.errors.preferenceFailOnSave}
        content={i18n.errors.tooManyMacros}
        icon={<IconArrowDownWithLine />}
      />;
      return;
    }
    const aux = macros;
    const newID = aux.length;
    const imported: MacrosType = {
      // Drop Unicode steps with an invalid code point, which the timeline cannot show and the serializer would drop
      actions: macro.actions.filter(action => action?.type !== MACRO_STEP.UNICODE || isUnicodeStepCodePoint(action.keyCode)),
      name: macro.name,
      id: newID,
      macro: macro.macro,
      options: normalizeOptions(macro.options),
    };
    aux.push(imported);
    updateMacros(aux);
    changeSelected(newID);

    const stepLimit = currentStepLimit();

    if (macroHighestStep(imported) > stepLimit) {
      toast.warn(
        <ToastMessage
          title={i18n.editor.macros.importNeedsUpgradeTitle}
          content={
            stepLimit >= MACRO_STEP_LIMIT_UPGRADE ? i18n.editor.macros.importNeedsLayerPauseBody : i18n.editor.macros.importNeedsUpgradeBody
          }
          icon={<IconArrowDownWithLine />}
        />,
        { icon: "" },
      );
    }
  };

  const importMacro = async () => {
    const options = {
      title: "Import Macro",
      buttonLabel: "Import Macro",
      filters: [
        { name: "Json", extensions: ["json"] },
        { name: "All Files", extensions: ["*"] },
      ],
    };

    const resp = await ipcRenderer.invoke("open-dialog", options);
    if (!resp.canceled) {
      // log.info(resp.filePaths);
      try {
        const importedMacro: MacrosType = JSON.parse(fs.readFileSync(resp.filePaths[0], "utf-8"));
        // log.info("Imported macro is: ", importedMacro);
        parseImportedMacro(importedMacro);
        toast.success(
          <ToastMessage
            title={i18n.editor.importSuccessCurrentLayerTitle}
            content={i18n.editor.importSuccessCurrentMacro}
            icon={<IconArrowDownWithLine />}
          />,
          {
            autoClose: 2000,
            icon: "",
          },
        );
      } catch (e) {
        log.error(e);
        toast.error(
          <ToastMessage
            title={i18n.errors.preferenceFailOnSave}
            content={i18n.errors.invalidMacroFile}
            icon={<IconArrowDownWithLine />}
          />,
          {
            autoClose: 2000,
            icon: "",
          },
        );
      }
    } else {
      log.info("user closed SaveDialog");
    }
  };
  const exportMacro = async () => {
    const { macros, selectedMacro } = state;
    const data = JSON.stringify(macros[selectedMacro]);
    const options = {
      title: "Export Macro",
      defaultPath: `Macro${selectedMacro + 1}-${macros[selectedMacro].name}.json`,
      buttonLabel: "Export Macro",
      filters: [
        { name: "Json", extensions: ["json"] },
        { name: "All Files", extensions: ["*"] },
      ],
    };

    try {
      const path = await ipcRenderer.invoke("save-dialog", options);
      if (typeof path !== "undefined") {
        log.info("path & data to export to: ", path, data);
        fs.writeFileSync(path, data);
        toast.success(
          <ToastMessage
            title={i18n.editor.exportSuccessCurrentLayer}
            content={i18n.editor.exportSuccessCurrentMacroContent}
            icon={<IconArrowUpWithLine />}
          />,
          {
            autoClose: 2000,
            icon: "",
          },
        );
      } else {
        log.info("user closed SaveDialog");
      }
    } catch (error) {
      log.error(error);
      toast.error(
        <ToastMessage
          title={i18n.errors.exportFailed}
          content={i18n.errors.exportError + error}
          icon={<IconArrowUpWithLine />}
        />,
        {
          autoClose: 2000,
          icon: "",
        },
      );
    }
  };

  useEffect(() => {
    const macrosLoader = async () => {
      const { setLoading } = props;
      await loadMacros();
      state.loading = false;
      setState({ ...state });
      setLoading(state.loading);
    };
    macrosLoader();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const { saveButtonRef, discardChangesButtonRef } = props;

  const {
    macros,
    modified,
    selectedList,
    selectedMacro,
    listToDelete,
    listToDeleteS,
    listToDeleteM,
    futureMacros,
    totalMemory,
    showDeleteModal,
    currentLanguageLayout,
    loading,
    scrollPos,
    macroUpgrade,
    macroSteps,
  } = state;

  let ListOfDeletes = listToDelete.map(({ layer, pos, key, newKey }) => {
    if (newKey === -1) {
      return (
        <li
          key={`${key.keyCode}-${layer}-${pos}-${newKey}`}
          className="text-left"
        >{`Key in Layer ${layer + 1} and pos ${pos + 1}`}</li>
      );
    }
    return "";
  });
  ListOfDeletes = ListOfDeletes.concat(
    listToDeleteS.map(({ superIdx, pos, newKey }) => {
      const actions = ["Tap", "Hold", "Tap & hold", "2Tap", "2Tap & hold"];
      if (newKey === -1) {
        return (
          <li
            key={`${superIdx}-${pos}-${newKey}`}
            className="text-left"
          >{`Key in Superkey ${superIdx + 1} and action ${actions[pos]}`}</li>
        );
      }
      return "";
    }),
  );
  ListOfDeletes = ListOfDeletes.concat(
    state.altRepeatRules
      .filter(rule => rule.output === MACRO_FIRST + state.deletedMacroIdx)
      .map(rule => (
        <li key={`altrepeat-${rule.layer}-${rule.position}-${rule.previous}`} className="text-left">
          {`Previous-key tab in Layer ${rule.layer + 1} and pos ${rule.position + 1}`}
        </li>
      )),
  );
  ListOfDeletes = ListOfDeletes.concat(
    listToDeleteM.map(({ macroIdx, pos, newKey }) => {
      if (newKey === -1) {
        return (
          <li key={`${macroIdx}-${pos}-${newKey}`} className="text-left">{`Key in Macro ${macroIdx + 1} and action ${pos}`}</li>
        );
      }
      return "";
    }),
  );

  const ListCombo = (
    <>
      <Select onValueChange={UpdateList}>
        <SelectTrigger className="w-full">
          <SelectValue placeholder={macros.length > 0 && selectedList > -1 ? macros[selectedList]?.name : "No Key"} />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={(-1).toString()} key={`macro-${-1}`} disabled={false}>
            No Key
          </SelectItem>
          {futureMacros.map(macro => (
            <SelectItem value={macro.id.toString()} key={`macro-${macro.id}`} disabled={macro.id === -1}>
              {macro?.name ? `#${macro.id + 1}. ${macro?.name}` : `#${macro.id + 1}. No name`}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </>
  );

  const usedMemory = macrosByteLength(macros);

  if (loading) return <LogoLoader centered />;
  return (
    <Styles className="macroEditor">
      <div className="px-3">
        <PageHeader
          text="Macro Editor"
          contentSelector={
            <MacroSelector
              itemList={macros}
              selectedItem={selectedMacro}
              subtitle="Macros"
              onSelect={changeSelected}
              addItem={addMacro}
              deleteItem={deleteMacro}
              updateItem={saveName}
              cloneItem={duplicateMacro}
              importMacro={importMacro}
              exportMacro={exportMacro}
              mem={usedMemory}
              tMem={totalMemory}
            />
          }
          showSaving
          isSaving={isSaving}
          saveContext={writeMacros}
          destroyContext={destroyThisContext}
          inContext={modified}
          saveButtonRef={saveButtonRef}
          discardChangesButtonRef={discardChangesButtonRef}
        />

        <Callout size="sm" className="mt-4">
          <p>{i18n.editor.macros.callout1}</p>
          <p>{i18n.editor.macros.callout2}</p>
        </Callout>

        {macros[selectedMacro] === undefined || macros[selectedMacro].actions === undefined ? (
          <div />
        ) : (
          <>
            <TimelineEditorManager
              macro={macros[selectedMacro]}
              macros={macros}
              clearMacro={clearMacro}
              updateActions={updateActions}
              updateScroll={updateScroll}
              scrollPos={scrollPos}
              macroUpgrade={macroUpgrade}
              layerPause={macroSteps >= MACRO_STEP.LAYER_OFF}
              onOptionsChange={updateOptions}
              onAddMarker={addMarker}
              onResetOptions={resetOptions}
            />
            <MacroCreator
              macro={{ ...macros[selectedMacro] }}
              macros={macros}
              selected={selectedMacro}
              addToActions={addToActions}
              selectedlanguage={currentLanguageLayout}
              triggerDeleteLastItem={timelineRef.current}
              unicodeSteps={macroUpgrade}
            />
          </>
        )}
      </div>

      <Dialog open={showDeleteModal} onOpenChange={toggleDeleteModal}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{i18n.editor.macros.deleteModal.title}</DialogTitle>
          </DialogHeader>
          <div className="px-6 pb-2 mt-2">
            {ListOfDeletes && (
              <>
                <Heading headingLevel={4} renderAs="h4">
                  The macro you want to delete is currently in use on:
                </Heading>
                <div className="mt-1 mb-4">
                  <ul className="mb-[4px] text-ssm list-disc pl-[24px] text-gray-500 dark:text-gray-100">{ListOfDeletes}</ul>
                </div>
              </>
            )}
            <p className="mb-2">{i18n.editor.macros.deleteModal.body}</p>
            {ListCombo}
          </div>
          <DialogFooter>
            <Button size="sm" variant="outline" onClick={toggleDeleteModal}>
              {i18n.editor.macros.deleteModal.cancelButton}
            </Button>
            <Button size="sm" variant="secondary" onClick={() => ActUponDelete()}>
              {i18n.editor.macros.deleteModal.applyButton}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Styles>
  );
}

export default MacroEditor;
