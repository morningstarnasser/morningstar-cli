import { interactionModeLabel } from "../runtime/interaction-mode.js";
import { ImageText, IMAGE_FOREGROUND, IMAGE_BACKGROUND } from "./ImageText.js";
import { ImageDrafts } from "../runtime/images.js";
import type { ImageAttachment } from "../types.js";
import type { InputRunContext } from "../input-routing.js";
import { composerLayout, composerOffset, terminalReport } from "../runtime/composer-layout.js";
import { useTerminalHit } from "../hooks/useTerminalPointer.js";
import type { DOMElement } from "ink";
import React, { useState, useRef, useEffect } from "react";
import { Box, Text, useInput, useStdin } from "ink";
import { readdirSync, statSync } from "node:fs";
import { join, dirname, basename } from "node:path";
import { useTheme } from "../hooks/useTheme.js";
import { useCommandHistory } from "../hooks/useHistory.js";
import { useTerminalColumns } from "../hooks/useTerminalColumns.js";
import { getAllAgents } from "../custom-agents.js";
import { bounds, selectedText, moveCursor, stepCursor, replaceSelection, erase, deletionKey, type ComposerState } from "../runtime/composer.js";
import { copyText } from "../runtime/clipboard.js";
import { composerRule, suggestionLimit } from "../tui-layout.js";

interface InputProps {
  sessionId?: string;
  historyRevision?: number;
  permissionMode?: import("../permissions.js").PermissionMode;
  modeLocked?: boolean;
  onCycleMode?: (reverse: boolean) => void;
  onSubmit: (value: string, context?: InputRunContext) => void;
  seedImages?: ImageAttachment[];
  onSendNow?: () => void;
  initialValue?: string;
  activeAgent: string | null;
  planMode: boolean;
  thinkMode: boolean;
  isProcessing: boolean;
  suggestions: Array<{ cmd: string; desc: string }>;
  vimMode?: boolean;
  cwd?: string;
  isActive?: boolean;
  onSelectionChange?: (text: string) => void;
  onHistorySearchChange?: (active: boolean) => void;
  onCancel?: () => void;
}

// Get file/directory completions for a partial path
function getFileCompletions(partial: string, cwd: string, maxResults = 8): string[] {
  try {
    const isAbsolute = partial.startsWith("/");
    const basePath = isAbsolute ? partial : join(cwd, partial);
    const dir = partial.endsWith("/") ? basePath : dirname(basePath);
    const prefix = partial.endsWith("/") ? "" : basename(partial).toLowerCase();

    const entries = readdirSync(dir).filter(e => !e.startsWith("."));
    const matches: string[] = [];

    for (const entry of entries) {
      if (prefix && !entry.toLowerCase().startsWith(prefix)) continue;
      const fullPath = join(dir, entry);
      const isDir = (() => { try { return statSync(fullPath).isDirectory(); } catch { return false; } })();
      // Return relative path from cwd
      const relDir = isAbsolute ? dir : dir.replace(cwd + "/", "").replace(cwd, "");
      const rel = relDir ? `${relDir}/${entry}` : entry;
      matches.push(isDir ? rel + "/" : rel);
      if (matches.length >= maxResults) break;
    }
    return matches;
  } catch {
    return [];
  }
}

export function Input({ sessionId, historyRevision, onSubmit, activeAgent, planMode, permissionMode = "ask", modeLocked, onCycleMode, thinkMode, isProcessing, suggestions, vimMode, cwd, isActive = true, onSelectionChange, onHistorySearchChange, onCancel, onSendNow, initialValue = "", seedImages = [] }: InputProps) {
  const { prompt, accent, warning, dim, primary } = useTheme();
  const columns = useTerminalColumns();
  const rule = composerRule(columns);
  const [value, setValue] = useState(initialValue);
  const [cursorPos, setCursorPos] = useState(initialValue.length);
  const [anchor, setAnchor] = useState<number | null>(null);
  const [copyError, setCopyError] = useState("");
  const [historySearch, setHistorySearch] = useState<{ query: string; index: number; draft: string } | null>(null);
  const images = useRef<ImageDrafts>();
  images.current ??= new ImageDrafts(seedImages);
  images.current.seed(seedImages);
  function submit(text: string): boolean {
    try { const attached = images.current!.forText(text); onSubmit(text, attached.length ? { images: attached } : undefined); return true; }
    catch (error) { setCopyError((error as Error).message); return false; }
  }
  const editor: ComposerState = { value, cursor: cursorPos, anchor };
  const selection = selectedText(editor);
  const editorRef = useRef(editor);
  editorRef.current = editor;
  const rawInput = useRef("");
  const { internal_eventEmitter } = useStdin();
  useEffect(() => {
    const active = Boolean(historySearch) && isActive;
    onHistorySearchChange?.(active); internal_eventEmitter.emit("morningstar:history-search", active);
    return () => { onHistorySearchChange?.(false); internal_eventEmitter.emit("morningstar:history-search", false); };
  }, [Boolean(historySearch), isActive, onHistorySearchChange, internal_eventEmitter]);
  useEffect(() => {
    const capture = (data: string | Buffer) => { rawInput.current = String(data); };
    // Read the exact event before Ink's useInput maps both deletion keys alike.
    internal_eventEmitter.prependListener("input", capture);
    return () => { internal_eventEmitter.removeListener("input", capture); };
  }, [internal_eventEmitter]);
  useEffect(() => { onSelectionChange?.(isActive ? selection : ""); }, [selection, isActive, onSelectionChange]);
  function applyEditor(next: ComposerState): void {
    if (next.value !== editorRef.current.value) resetNavigation();
    editorRef.current = next;
    setValue(next.value); setCursorPos(next.cursor); setAnchor(next.anchor);
    onSelectionChange?.(selectedText(next));
    setShowSuggestions(!isProcessing && next.value.startsWith("/") && next.anchor === null);
    setSelectedSuggIdx(0); setCopyError("");
  }
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [selectedSuggIdx, setSelectedSuggIdx] = useState(0);
  const { history, isNavigating, addToHistory, navigateUp, navigateDown, resetNavigation } = useCommandHistory(sessionId, historyRevision);
  const searchMatches = historySearch ? history.filter(text => text.toLocaleLowerCase().includes(historySearch.query.toLocaleLowerCase())) : [];

  // Helper: update value AND put cursor at the end (used for history nav, completions, clear)
  function setValueEnd(next: string): void {
    editorRef.current = { value: next, cursor: next.length, anchor: null };
    setValue(next);
    setCursorPos(next.length);
    setAnchor(null);
    onSelectionChange?.("");
  }

  // Queued message — typed while AI is processing
  const [queued, setQueued] = useState<string[]>([]);
  const queuedRef = useRef<string[]>([]);
  const sendPrefix = useRef(0);
  function enqueue(text: string) { queuedRef.current = [...queuedRef.current, text]; setQueued([...queuedRef.current]); }
  function clearQueue() { queuedRef.current = []; setQueued([]); }
  useEffect(() => {
    const discard = () => { clearQueue(); setValueEnd(""); setHistorySearch(null); resetNavigation(); };
    internal_eventEmitter.on("morningstar:discard-input", discard);
    return () => { internal_eventEmitter.off("morningstar:discard-input", discard); };
  }, [internal_eventEmitter]);

  // Vim mode state
  const [vimModeState, setVimModeState] = useState<"normal" | "insert">("normal");

  // When processing finishes and there's a queued message, auto-submit it
  useEffect(() => {
    if (isActive && !isProcessing && queuedRef.current.length) {
      const msg = queuedRef.current.shift()!;
      setQueued([...queuedRef.current]);
      // The queued draft was cleared when enqueued. Preserve newer typing.
      if (!submit(msg)) setValueEnd(msg);
    }
  }, [isActive, isProcessing, onSubmit]);

  // Compute prompt text
  let promptText = "> ";
  let promptColor = prompt;
  if (vimMode) {
    promptText = vimModeState === "normal" ? "[NORMAL] > " : "[INSERT] > ";
    promptColor = vimModeState === "normal" ? accent : prompt;
  } else if (activeAgent) {
    const allAgents = getAllAgents();
    const agent = allAgents[activeAgent];
    if (agent) {
      promptText = `[${agent.name}] > `;
      promptColor = agent.color;
    }
  } else if (planMode) {
    promptText = "[Plan] > ";
    promptColor = warning;
  } else if (thinkMode) {
    promptText = "[Think] > ";
    promptColor = accent;
  }

  // Filter suggestions (only when not processing)
  const filteredSuggestions = !isProcessing && value.startsWith("/")
    ? suggestions
      .filter((s) => s.cmd.toLowerCase().startsWith(value.toLowerCase()))
      .slice(0, suggestionLimit(columns))
    : [];

  // @file mention completions
  const [fileCompletions, setFileCompletions] = useState<string[]>([]);
  const [selectedFileIdx, setSelectedFileIdx] = useState(0);
  const showFileSuggestions = fileCompletions.length > 0 && !showSuggestions;

  // Update file completions when value contains @
  useEffect(() => {
    if (!cwd || isProcessing || isNavigating) { setFileCompletions([]); return; }
    const atIdx = value.lastIndexOf("@");
    if (atIdx >= 0 && atIdx < value.length) {
      const partial = value.slice(atIdx + 1);
      // Only trigger if there's no space after @
      if (!partial.includes(" ") && partial.length > 0) {
        const completions = getFileCompletions(partial, cwd);
        setFileCompletions(completions);
        setSelectedFileIdx(0);
      } else {
        setFileCompletions([]);
      }
    } else {
      setFileCompletions([]);
    }
  }, [value, cwd, isProcessing, isNavigating]);

  const inputNode = useRef<DOMElement>(null);
  const rows = composerLayout(value, promptText, Math.max(16, columns - 3));
  const imageRanges = [...value.matchAll(/\[Image #\d+\]/g)].map(m => [m.index!, m.index! + m[0].length]);
  const dragAnchor = useRef<number | null>(null);
  useTerminalHit(inputNode, e => {
    if (!isActive) return;
    const current = editorRef.current, offset = composerOffset(rows, Math.max(0, e.x), Math.max(0, e.y));
    if (e.kind === "down") { dragAnchor.current = e.shift ? current.anchor ?? current.cursor : offset; applyEditor({ ...current, cursor: offset, anchor: e.shift ? dragAnchor.current : null }); }
    else if (dragAnchor.current !== null) { applyEditor({ ...current, cursor: offset, anchor: offset === dragAnchor.current ? null : dragAnchor.current }); if (e.kind === "up") dragAnchor.current = null; }
  });
  useInput((input, key) => {
    if (terminalReport(rawInput.current) || terminalReport(input)) return;
    const editor = editorRef.current;
    const { value, cursor: cursorPos, anchor } = editor;
    const selection = selectedText(editor);
    if (key.ctrl && input === "r") {
      setShowSuggestions(false); setFileCompletions([]);
      setHistorySearch(previous => previous ? { ...previous, index: Math.min(previous.index + 1, Math.max(0, searchMatches.length - 1)) } : { query: "", index: 0, draft: value });
      return;
    }
    if (historySearch) {
      if (key.escape || key.ctrl && input === "c") { setValueEnd(historySearch.draft); setHistorySearch(null); return; }
      if (key.return || key.tab) { if (searchMatches[historySearch.index]) { resetNavigation(); setValueEnd(searchMatches[historySearch.index]); } setHistorySearch(null); return; }
      if (key.upArrow || key.downArrow) { setHistorySearch({ ...historySearch, index: Math.max(0, Math.min(searchMatches.length - 1, historySearch.index + (key.upArrow ? 1 : -1))) }); return; }
      if (key.backspace || key.delete) { setHistorySearch({ ...historySearch, query: [...historySearch.query].slice(0, -1).join(""), index: 0 }); return; }
      if (key.ctrl && input === "u") { setHistorySearch({ ...historySearch, query: "", index: 0 }); return; }
      if (input && !key.ctrl && !key.meta) setHistorySearch({ ...historySearch, query: historySearch.query + input, index: 0 });
      return;
    }
    // Editing is identical while idle and while a message is queued.
    const editing = isProcessing || !vimMode || vimModeState === "insert";
    if (key.ctrl && input === "c") {
      if (!selection) { clearQueue(); }
      return; // App owns copy / cancel / exit.
    }
    if (editing && isProcessing) {
      if (key.ctrl && input === "s" && Date.now() - sendPrefix.current < 1000) {
        sendPrefix.current = 0;
        if (value.trim()) { enqueue(value.trim()); addToHistory(value.trim()); setValueEnd(""); }
        if (queuedRef.current.length) onSendNow?.();
        return;
      }
      if (key.ctrl && input === "x" && !selection && (queuedRef.current.length || value.trim())) { sendPrefix.current = Date.now(); return; }
      sendPrefix.current = 0;
      if (key.upArrow && key.meta && !key.shift && !key.ctrl && !value && queuedRef.current.length) {
        const draft = queuedRef.current.pop()!; setQueued([...queuedRef.current]); resetNavigation(); setValueEnd(draft); return;
      }
    }
    if (editing) {
      if (key.ctrl && input === "s") { applyEditor({ ...editor, cursor: value.length, anchor: 0 }); return; }
      if (key.ctrl && input === "x" && selection) {
        const snapshot = editor;
        void copyText(selection).then(() => {
          const current = editorRef.current;
          if (current.value === snapshot.value && current.cursor === snapshot.cursor && current.anchor === snapshot.anchor) applyEditor(erase(snapshot));
        }).catch(error => setCopyError(error.message));
        return;
      }
      if (key.escape && selection) { setAnchor(null); return; }
      if (key.leftArrow || key.rightArrow) { applyEditor(moveCursor(editor, key.leftArrow ? -1 : 1, key.shift, key.ctrl || key.meta)); setShowSuggestions(false); return; }
      if (key.ctrl && (input === "a" || input === "e")) { applyEditor({ ...editor, cursor: input === "a" ? 0 : value.length, anchor: key.shift ? anchor ?? cursorPos : null }); return; }
      if (key.shift && (key.upArrow || key.downArrow)) { applyEditor({ ...editor, cursor: key.upArrow ? 0 : value.length, anchor: anchor ?? cursorPos }); return; }
      if (key.ctrl && input === "u") { resetNavigation(); setValueEnd(""); setShowSuggestions(false); return; }
      if (key.ctrl && input === "k") { applyEditor(replaceSelection({ ...editor, anchor: value.length }, "")); return; }
      if (key.ctrl && input === "w") { applyEditor(selection ? erase(editor) : replaceSelection(moveCursor(editor, -1, true, true), "")); return; }
      const deletion = deletionKey(rawInput.current, key, input);
      if (deletion) {
        let next = editor;
        for (let i = 0; i < deletion.count; i++) next = deletion.word && !selectedText(next)
          ? replaceSelection(moveCursor(next, deletion.forward ? 1 : -1, true, true), "") : erase(next, deletion.forward);
        applyEditor(next); return;
      }
      if (key.return && (key.shift || key.meta)) { applyEditor(replaceSelection(editor, "\n")); return; }
      if (input && !key.ctrl && !key.meta && !key.return && !key.tab) {
        try { applyEditor(replaceSelection(editor, images.current!.paste(input, cwd ?? process.cwd()))); }
        catch (error) { setCopyError((error as Error).message); }
        return;
      }
    }
    // History remains available while the agent works. Only an open suggestion
    // menu owns plain arrows; recalling an entry must not reopen that menu.
    if ((key.upArrow || key.downArrow) && !key.shift && !key.ctrl && !key.meta) {
      const direction = key.upArrow ? -1 : 1;
      if (showSuggestions && filteredSuggestions.length > 0) {
        setSelectedSuggIdx(index => Math.max(0, Math.min(filteredSuggestions.length - 1, index + direction)));
      } else if (showFileSuggestions) {
        setSelectedFileIdx(index => Math.max(0, Math.min(fileCompletions.length - 1, index + direction)));
      } else {
        const recalled = key.upArrow ? navigateUp(value) : navigateDown();
        if (recalled !== null) { setValueEnd(recalled); setShowSuggestions(false); setFileCompletions([]); }
      }
      return;
    }
    if (key.tab && !key.ctrl && !key.meta && (key.shift || isProcessing || !((showFileSuggestions && fileCompletions.length > 0) || (showSuggestions && filteredSuggestions.length > 0)))) {
      onCycleMode?.(Boolean(key.shift));
      return;
    }
    if (isProcessing) {
      if (key.return && /^(\/activity|\/rc|\/remote-control|\/delete|\/forget)(?:\s|$)/.test(value.trim())) { if (!submit(value.trim())) return; setValueEnd(""); return; }
      if (key.return && value.trim()) { addToHistory(value.trim()); enqueue(value.trim()); setValueEnd(""); }
      if (key.escape) { clearQueue(); setValueEnd(""); onCancel?.(); }
      return;
    }

    // ── Normal mode (not processing) ──

    // Vim mode key handling
    if (vimMode && vimModeState === "normal") {
      if (input === "i") { setVimModeState("insert"); return; }
      if (input === "a") { setCursorPos(stepCursor(value, cursorPos, 1)); setVimModeState("insert"); return; }
      if (input === "A") { setCursorPos(value.length); setVimModeState("insert"); return; }
      if (input === "I") { setCursorPos(0); setVimModeState("insert"); return; }
      if (input === "h" || key.leftArrow) { setCursorPos((p) => stepCursor(value, p, -1)); return; }
      if (input === "l" || key.rightArrow) { setCursorPos((p) => stepCursor(value, p, 1)); return; }
      if (input === "0") { setCursorPos(0); return; }
      if (input === "$") { setCursorPos(value.length); return; }
      if (input === "d") { resetNavigation(); setValueEnd(""); return; }
      if (input === "c") { resetNavigation(); setValueEnd(""); setVimModeState("insert"); return; }
      if (key.return && value.trim()) {
        addToHistory(value.trim());
        if (!submit(value.trim())) return;
        setValueEnd("");
        setShowSuggestions(false);
        setSelectedSuggIdx(0);
        resetNavigation();
        return;
      }
      if (input && !key.ctrl && !key.meta && !key.return) return;
    }
    if (vimMode && vimModeState === "insert" && key.escape) {
      setVimModeState("normal");
      return;
    }

    if (key.return) {
      if (showSuggestions && filteredSuggestions.length > 0 && filteredSuggestions[selectedSuggIdx]?.cmd !== value) {
        setValueEnd(filteredSuggestions[selectedSuggIdx].cmd);
        setShowSuggestions(false);
        setSelectedSuggIdx(0);
        return;
      }
      const trimmed = value.trim();
      if (trimmed) {
        addToHistory(trimmed);
        if (!submit(trimmed)) return;
      }
      setValueEnd("");
      setShowSuggestions(false);
      setSelectedSuggIdx(0);
      resetNavigation();
      return;
    }

    if (key.escape) {
      setShowSuggestions(false);
      setSelectedSuggIdx(0);
      return;
    }

    if (key.tab && showFileSuggestions && fileCompletions.length > 0) {
      const atIdx = value.lastIndexOf("@");
      const before = value.slice(0, atIdx + 1);
      setValueEnd(before + fileCompletions[selectedFileIdx]);
      setFileCompletions([]);
      setSelectedFileIdx(0);
      return;
    }

    if (key.tab && showSuggestions && filteredSuggestions.length > 0) {
      setValueEnd(filteredSuggestions[selectedSuggIdx].cmd);
      setShowSuggestions(false);
      setSelectedSuggIdx(0);
      return;
    }

  }, { isActive });

  return (
    <Box flexDirection="column">
      {/* Queued message indicator */}
      {queued.length > 0 && (
        <Box marginLeft={1} flexDirection="column">
          {queued.slice(0, 3).map((text, i) => <Text key={i} backgroundColor="#303632" color={primary}>› <ImageText text={text.slice(0, Math.max(10, columns - 6))} /></Text>)}
          {queued.length > 3 ? <Text color={dim}>+{queued.length - 3} weitere Nachrichten</Text> : null}
          <Text color={dim}>Ctrl+X Ctrl+S sofort übernehmen · Alt+↑ Queue bearbeiten · Esc verwirft</Text>
        </Box>
      )}

      <Text color={dim}>{rule}</Text>
      {historySearch ? <Box flexDirection="column" marginLeft={1}>
        <Text color={accent}>Verlauf suchen: {historySearch.query}▏ · {searchMatches.length ? historySearch.index + 1 : 0}/{searchMatches.length}</Text>
        <Text wrap="truncate">{searchMatches[historySearch.index]?.replace(/\n/g, " ↵ ") || "Keine passende Eingabe"}</Text>
        <Text color={dim}>Ctrl+R/↑ älter · ↓ neuer · Enter/Tab übernehmen · Esc zurück</Text>
      </Box> : null}

      <Box ref={inputNode} marginLeft={1} width={Math.max(16, columns - 3)} flexDirection="column">
        {rows.map((row, i) => <Text key={i} wrap="truncate">{row.map((cell, j) => {
          const marked = !cell.prefix && selection && cell.index >= bounds(editor)[0] && cell.index < bounds(editor)[1];
          const image = !cell.prefix && imageRanges.some(([start, end]) => cell.index >= start && cell.index < end);
          return <Text key={j} color={cell.prefix ? promptColor : marked ? "#101718" : image ? IMAGE_FOREGROUND : undefined} bold={cell.prefix || image} backgroundColor={marked ? accent : image ? IMAGE_BACKGROUND : undefined} inverse={!cell.prefix && !selection && cell.index === cursorPos}>{cell.text}</Text>;
        })}</Text>)}
      </Box>
      {copyError ? <Text color={warning}> {copyError}</Text> : null}

      {/* Autocomplete suggestions */}
      {showSuggestions && filteredSuggestions.length > 0 && (
        <Box flexDirection="column" marginLeft={1}>
          {filteredSuggestions.map((s, i) => (
            <Box key={s.cmd}>
              {i === selectedSuggIdx ? (
                <Text inverse>
                  <Text bold> {s.cmd}</Text>
                  <Text>  {s.desc} </Text>
                </Text>
              ) : (
                <Text>
                  <Text color={primary}> {s.cmd}</Text>
                  <Text color={dim}>  {s.desc}</Text>
                </Text>
              )}
            </Box>
          ))}
        </Box>
      )}

      {/* @file mention autocomplete */}
      {showFileSuggestions && (
        <Box flexDirection="column" marginLeft={1}>
          <Text color={dim}> Dateien · Tab vervollständigt</Text>
          {fileCompletions.map((f, i) => (
            <Box key={f}>
              {i === selectedFileIdx ? (
                <Text inverse>
                  <Text bold> {f} </Text>
                </Text>
              ) : (
                <Text color={dim}> {f}</Text>
              )}
            </Box>
          ))}
        </Box>
      )}
      <Text color={dim}>{rule}</Text>
      <Text color={dim}> <Text bold color={permissionMode === "bypassPermissions" ? warning : permissionMode === "plan" ? accent : primary}>{interactionModeLabel(permissionMode)}</Text>{modeLocked ? " · verwaltet" : " · Tab Modus wechseln · Shift+Tab zurück"}{isProcessing ? " · nächster Auftrag" : ""}</Text>
      <Text color={dim}> {selection ? `${[...selection].length} Zeichen markiert · Ctrl+C kopieren · Ctrl+X ausschneiden` : columns < 72 ? "↑↓ Verlauf · Ctrl+R Eingabe suchen" : "↑↓ Verlauf · Ctrl+R Eingabe suchen · Ctrl+F Ausgabe · Ctrl+B Seitenleiste"}</Text>
    </Box>
  );
}
