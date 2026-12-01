import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useState } from "react";
import { Box, Text, useInput } from "ink";
import { useTheme } from "../hooks/useTheme.js";
import { terminalReport } from "../runtime/composer-layout.js";
import { displayText } from "../runtime/work-log.js";
export function DeleteSessionDialog({ target, current, busy, error, onConfirm, onCancel }) {
    const t = useTheme(), [confirm, setConfirm] = useState(false);
    useInput((input, key) => {
        if (busy || terminalReport(input))
            return;
        if (key.escape || key.ctrl && input === "c") {
            onCancel();
            return;
        }
        if (key.leftArrow || key.rightArrow || key.upArrow || key.downArrow || key.tab)
            setConfirm(value => !value);
        if (key.return) {
            if (confirm)
                onConfirm();
            else
                onCancel();
        }
    });
    return _jsxs(Box, { flexDirection: "column", marginX: 1, borderStyle: "round", borderColor: t.warning, paddingX: 1, children: [_jsx(Text, { bold: true, color: t.warning, children: "Sitzung endg\u00FCltig lokal l\u00F6schen?" }), _jsxs(Text, { children: [displayText(target.name || "Unbenannte Sitzung"), current ? " [aktuell]" : ""] }), _jsxs(Text, { color: t.dim, children: [displayText(target.project), " \u00B7 ", target.savedAt.slice(0, 10), " \u00B7 ", target.id.slice(0, 8)] }), _jsx(Text, { children: "Gespr\u00E4ch, zugeordnete Sicherungen und Eingaben werden gel\u00F6scht." }), _jsxs(Text, { children: [target.memory ? "Auch automatisch gelernte Einträge mit dieser Sitzungszuordnung." : "Dauerhaftes Memory bleibt erhalten.", " Code und andere Sitzungen bleiben erhalten."] }), _jsx(Text, { color: t.dim, children: "\u00C4ltere Eintr\u00E4ge ohne Zuordnung sowie externe Kopien bleiben erhalten." }), current ? _jsx(Text, { children: "Aktive Arbeit wird gestoppt; danach beginnt eine frische Sitzung." }) : null, error ? _jsx(Text, { color: t.error, children: displayText(error) }) : null, busy ? _jsx(Text, { color: t.info, children: "Arbeit wird beendet und Sitzung gel\u00F6scht \u2026" }) : _jsxs(_Fragment, { children: [_jsxs(Text, { children: [_jsxs(Text, { color: !confirm ? t.accent : t.dim, children: [!confirm ? "› " : "  ", "Abbrechen"] }), "    ", _jsxs(Text, { color: confirm ? t.error : t.dim, children: [confirm ? "› " : "  ", "L\u00F6schen"] })] }), _jsx(Text, { color: t.dim, children: "\u2190/\u2192 w\u00E4hlen \u00B7 Enter best\u00E4tigen \u00B7 Esc abbrechen" })] })] });
}
//# sourceMappingURL=DeleteSessionDialog.js.map