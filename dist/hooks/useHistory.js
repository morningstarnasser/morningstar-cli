import { useState, useCallback, useEffect } from "react";
import { addToInputHistory, getInputHistory, isSensitiveInput } from "../input-history.js";
const MAX_HISTORY = 100;
export function useCommandHistory(sessionId, revision = 0) {
    // Load persistent history on init
    const [history, setHistory] = useState(() => {
        try {
            const persisted = getInputHistory();
            return persisted.slice(0, MAX_HISTORY);
        }
        catch {
            return [];
        }
    });
    const [historyIdx, setHistoryIdx] = useState(-1);
    const [savedInput, setSavedInput] = useState("");
    useEffect(() => { setHistory(getInputHistory().slice(0, MAX_HISTORY)); setHistoryIdx(-1); setSavedInput(""); }, [sessionId, revision]);
    const addToHistory = useCallback((cmd) => {
        if (!cmd.trim())
            return;
        if (isSensitiveInput(cmd)) {
            setHistoryIdx(-1);
            setSavedInput("");
            return;
        }
        // Persist to disk
        addToInputHistory(cmd, sessionId);
        setHistory((prev) => {
            if (prev.length > 0 && prev[0] === cmd)
                return prev;
            const next = [cmd, ...prev];
            if (next.length > MAX_HISTORY)
                next.pop();
            return next;
        });
        setHistoryIdx(-1);
        setSavedInput("");
    }, [sessionId]);
    const navigateUp = useCallback((currentInput) => {
        if (history.length === 0)
            return null;
        const newIdx = historyIdx === -1 ? 0 : Math.min(historyIdx + 1, history.length - 1);
        if (newIdx === historyIdx && historyIdx !== -1)
            return null;
        if (historyIdx === -1)
            setSavedInput(currentInput);
        setHistoryIdx(newIdx);
        return history[newIdx];
    }, [history, historyIdx]);
    const navigateDown = useCallback(() => {
        if (historyIdx < 0)
            return null;
        const newIdx = historyIdx - 1;
        setHistoryIdx(newIdx);
        if (newIdx < 0)
            return savedInput;
        return history[newIdx];
    }, [history, historyIdx, savedInput]);
    const resetNavigation = useCallback(() => {
        setHistoryIdx(-1);
        setSavedInput("");
    }, []);
    return { history, isNavigating: historyIdx >= 0, addToHistory, navigateUp, navigateDown, resetNavigation };
}
//# sourceMappingURL=useHistory.js.map