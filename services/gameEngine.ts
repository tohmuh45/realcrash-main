// This file now serves as a utility for calculating multipliers based on SERVER state.
// It no longer manages state locally via localStorage.

export interface GameState {
    roundId: number;
    status: 'COUNTDOWN' | 'RUNNING' | 'CRASHED';
    startTime: string; // ISO String from DB
    crashPoint: number;
    history: number[];
}

const GROWTH_CONSTANT = 0.0693; // Matches SQL logic: exp(0.0693 * seconds)

export const GameEngine = {
    // Pure calculation: How much has the multiplier grown since startTime?
    // timeOffset = serverTime - localDeviceTime
    calculateMultiplier: (startTimeISO: string, timeOffset: number = 0): number => {
        if (!startTimeISO) return 1.00;
        
        const start = new Date(startTimeISO).getTime();
        // Adjust current local time to match server time
        const now = Date.now() + timeOffset; 
        
        // Prevent negative time if clocks are wildly out of sync initially
        const elapsedSec = Math.max(0, (now - start) / 1000);
        
        // Formula: e^(k * t)
        return Math.exp(GROWTH_CONSTANT * elapsedSec);
    },

    // Estimate countdown time remaining
    calculateCountdown: (lastUpdatedISO: string, timeOffset: number = 0): number => {
        if (!lastUpdatedISO) return 0;

        const last = new Date(lastUpdatedISO).getTime();
        const now = Date.now() + timeOffset;
        
        // Server countdown is 5s
        const remaining = 5 - (now - last) / 1000;
        return Math.max(0, remaining);
    }
};