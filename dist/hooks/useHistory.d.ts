export declare function useCommandHistory(sessionId?: string, revision?: number): {
    history: string[];
    isNavigating: boolean;
    addToHistory: (cmd: string) => void;
    navigateUp: (currentInput: string) => string | null;
    navigateDown: () => string | null;
    resetNavigation: () => void;
};
//# sourceMappingURL=useHistory.d.ts.map