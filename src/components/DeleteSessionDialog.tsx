import React, { useState } from "react";
import { Box, Text, useInput } from "ink";
import { useTheme } from "../hooks/useTheme.js";
import { terminalReport } from "../runtime/composer-layout.js";
import { displayText } from "../runtime/work-log.js";

export interface DeleteTarget { id: string; name: string; project: string; savedAt: string; memory: boolean; current: boolean }
export function DeleteSessionDialog({ target, current, busy, error, onConfirm, onCancel }: {
  target: DeleteTarget; current: boolean; busy: boolean; error?: string;
  onConfirm: () => void; onCancel: () => void;
}) {
  const t = useTheme(), [confirm, setConfirm] = useState(false);
  useInput((input, key) => {
    if (busy || terminalReport(input)) return;
    if (key.escape || key.ctrl && input === "c") { onCancel(); return; }
    if (key.leftArrow || key.rightArrow || key.upArrow || key.downArrow || key.tab) setConfirm(value => !value);
    if (key.return) { if (confirm) onConfirm(); else onCancel(); }
  });
  return <Box flexDirection="column" marginX={1} borderStyle="round" borderColor={t.warning} paddingX={1}>
    <Text bold color={t.warning}>Sitzung endgültig lokal löschen?</Text>
    <Text>{displayText(target.name || "Unbenannte Sitzung")}{current ? " [aktuell]" : ""}</Text>
    <Text color={t.dim}>{displayText(target.project)} · {target.savedAt.slice(0, 10)} · {target.id.slice(0, 8)}</Text>
    <Text>Gespräch, zugeordnete Sicherungen und Eingaben werden gelöscht.</Text>
    <Text>{target.memory ? "Auch automatisch gelernte Einträge mit dieser Sitzungszuordnung." : "Dauerhaftes Memory bleibt erhalten."} Code und andere Sitzungen bleiben erhalten.</Text>
    <Text color={t.dim}>Ältere Einträge ohne Zuordnung sowie externe Kopien bleiben erhalten.</Text>
    {current ? <Text>Aktive Arbeit wird gestoppt; danach beginnt eine frische Sitzung.</Text> : null}
    {error ? <Text color={t.error}>{displayText(error)}</Text> : null}
    {busy ? <Text color={t.info}>Arbeit wird beendet und Sitzung gelöscht …</Text> : <>
      <Text><Text color={!confirm ? t.accent : t.dim}>{!confirm ? "› " : "  "}Abbrechen</Text>{"    "}<Text color={confirm ? t.error : t.dim}>{confirm ? "› " : "  "}Löschen</Text></Text>
      <Text color={t.dim}>←/→ wählen · Enter bestätigen · Esc abbrechen</Text>
    </>}
  </Box>;
}
