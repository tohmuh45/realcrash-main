import React, { useState, useEffect, useRef } from 'react';
import { ApiService } from '../services/storage';
import { GameEngine, GameState } from '../services/gameEngine';
import { Link } from 'react-router-dom';
import { X, Wifi, WifiOff, Loader2 } from 'lucide-react';
import { User } from '../types';

// --- GAME CONSTANTS ---
const CHART_X_MAX = 20;
const CHART_Y_MAX = 4;
const INDIAN_NAMES = ["Aarav", "Vivaan", "Aditya", "Vihaan", "Arjun", "Sai", "Reyansh", "Ayaan", "Krishna", "Ishaan", "Priya", "Ananya", "Diya", "Riya", "Saanvi", "Kabir", "Neha", "Rohan", "Sonia", "Vikram"];

// --- PRNG LOGIC (For Bots) ---
const mulberry32 = (a: number) => {
    return function() {
      var t = a += 0x6D2B79F5;
      t = Math.imul(t ^ t >>> 15, t | 1);
      t ^= t + Math.imul(t ^ t >>> 7, t | 61);
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    }
};

interface BotPlayer {
    name: string;
    bet: number;
    cashoutAt: number;
    status: 'active' | 'cashed_out' | 'lost';
    profit?: number;
    cashedOutMultiplier?: number;
}

const Game: React.FC = () => {
    // --- STATE ---
    const [balance, setBalance] = useState(0);
    const [userId, setUserId] = useState<string | null>(null);
    
    // Server State
    const [serverState, setServerState] = useState<any>(null);
    const [gameState, setGameState] = useState<string>('COUNTDOWN');
    const [multiplier, setMultiplier] = useState(1.00);
    const [countdownTime, setCountdownTime] = useState(0);
    const [showHistoryModal, setShowHistoryModal] = useState(false);
    
    // User Betting State
    const [betAmount, setBetAmount] = useState(10.00);
    const [cashoutAt, setCashoutAt] = useState(2.00);
    const [hasBet, setHasBet] = useState(false);
    const [isBetActive, setIsBetActive] = useState(false);
    const [cashedOut, setCashedOut] = useState(false);
    const [winAmount, setWinAmount] = useState(0);
    const [userCashoutMultiplier, setUserCashoutMultiplier] = useState(0);
    
    // New State for Next Round Queue and Active Display
    const [activeBetAmount, setActiveBetAmount] = useState(0);
    const [nextRoundBet, setNextRoundBet] = useState<{amount: number, cashoutAt: number} | null>(null);

    // Data State
    const [players, setPlayers] = useState<BotPlayer[]>([]);
    const [activeTab, setActiveTab] = useState<'BET' | 'HOW'>('BET');
    const [isConnecting, setIsConnecting] = useState(true);
    const [isOnline, setIsOnline] = useState(navigator.onLine);
    const [timeOffset, setTimeOffset] = useState(0);

    // Refs for Game Loop
    const chartRef = useRef<HTMLCanvasElement>(null);
    const chartInstance = useRef<any>(null);
    const animationRef = useRef<number>(0);
    const isMountedRef = useRef(true);
    const pingIntervalRef = useRef<any>(null);
    
    // State Ref for Animation Loop access
    const serverStateRef = useRef<any>(null);
    const timeOffsetRef = useRef(0);
    
    // Refs for Betting Logic
    const hasBetRef = useRef(false);
    const isBetActiveRef = useRef(false);
    const cashedOutRef = useRef(false);
    const nextRoundBetRef = useRef<{amount: number, cashoutAt: number} | null>(null);
    const activeRoundConfigRef = useRef<{bet: number, cashoutAt: number}>({ bet: 0, cashoutAt: 2.0 });
    const betAmountRef = useRef(betAmount);
    const cashoutAtRef = useRef(cashoutAt);

    // Sync Refs with State
    useEffect(() => { nextRoundBetRef.current = nextRoundBet; }, [nextRoundBet]);
    useEffect(() => { betAmountRef.current = betAmount; }, [betAmount]);
    useEffect(() => { cashoutAtRef.current = cashoutAt; }, [cashoutAt]);
    useEffect(() => { serverStateRef.current = serverState; }, [serverState]);
    useEffect(() => { timeOffsetRef.current = timeOffset; }, [timeOffset]);

    // --- INITIALIZATION ---
    useEffect(() => {
        isMountedRef.current = true;
        
        const handleOnline = () => { setIsOnline(true); initGame(); };
        const handleOffline = () => { setIsOnline(false); setIsConnecting(true); };

        window.addEventListener('online', handleOnline);
        window.addEventListener('offline', handleOffline);

        const fetchUserData = async () => {
            try {
                const sessionUser = await ApiService.getSession();
                if (sessionUser) {
                    setUserId(sessionUser.id);
                    const freshUser = await ApiService.getUser(sessionUser.id);
                    if (freshUser) setBalance(freshUser.balance);
                }
            } catch (e) { console.error("Failed to load user", e); }
        };

        const syncClock = async () => {
            try {
                const start = Date.now();
                const serverTime = await ApiService.getServerTime();
                const end = Date.now();
                const latency = (end - start) / 2;
                // Calculate difference: If server is 10:05 and I am 10:00, offset is +5 mins.
                // My Time + Offset = Server Time
                const offset = serverTime - (Date.now() - latency);
                setTimeOffset(offset);
                console.log("Clock synced. Offset:", offset, "ms");
            } catch (e) {
                console.warn("Clock sync failed, defaulting to local time");
                setTimeOffset(0);
            }
        };

        const initGame = async () => {
            try {
                // 0. Sync Clock First
                await syncClock();

                // 1. Fetch initial state
                const state = await ApiService.getGameState();
                if (state) {
                    setServerState(state);
                    handleStateChange(state);
                    // Force connecting screen off once we have data
                    setIsConnecting(false);
                }

                // 2. Subscribe to Realtime Updates
                ApiService.subscribeToGameState((newState) => {
                    setServerState(newState);
                    handleStateChange(newState);
                });

                // 3. Start Ping Loop (To keep server logic alive since we don't have a Node backend)
                pingIntervalRef.current = setInterval(() => {
                    if (isMountedRef.current && navigator.onLine) {
                        ApiService.pingGameEngine();
                    }
                }, 1000); // Ping every second to trigger SQL time checks

            } catch (e) {
                console.error("Game init error", e);
            } finally {
                if(isMountedRef.current) setIsConnecting(false);
            }
        };

        fetchUserData();
        initGame();
        initChart();
        startAnimationLoop();

        return () => {
            isMountedRef.current = false;
            window.removeEventListener('online', handleOnline);
            window.removeEventListener('offline', handleOffline);
            if (animationRef.current) cancelAnimationFrame(animationRef.current);
            if (pingIntervalRef.current) clearInterval(pingIntervalRef.current);
            if (chartInstance.current) {
                chartInstance.current.destroy();
                chartInstance.current = null;
            }
        };
    }, []);

    const initChart = () => {
        if (chartRef.current && (window as any).Chart) {
            const ctx = chartRef.current.getContext('2d');
            chartInstance.current = new (window as any).Chart(ctx, {
                type: 'line',
                data: {
                    datasets: [{
                        data: [], // Using {x,y} objects instead of labels
                        borderColor: '#00e700', // Green for running
                        borderWidth: 4,
                        tension: 0, // Disable bezier to prevent loops/artifacts
                        fill: 'start',
                        backgroundColor: 'rgba(0, 231, 0, 0.1)',
                        pointRadius: 0,
                        pointHoverRadius: 0
                    }]
                },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    animation: false,
                    parsing: false, // Performance: data is already in {x,y} format
                    normalized: true, // Performance: data is sorted
                    scales: {
                        x: {
                            type: 'linear',
                            display: true,
                            min: 0,
                            max: CHART_X_MAX,
                            grid: { color: 'rgba(255, 255, 255, 0.05)' },
                            ticks: { color: '#8a9bad', stepSize: 4, callback: (v: any) => `${v}s` }
                        },
                        y: {
                            type: 'linear',
                            display: true,
                            position: 'right',
                            min: 1,
                            max: CHART_Y_MAX,
                            grid: { color: 'rgba(255, 255, 255, 0.05)' },
                            ticks: { color: '#8a9bad', stepSize: 1, callback: (v: any) => `${Number(v).toFixed(1)}x` }
                        }
                    },
                    plugins: { legend: { display: false }, tooltip: { enabled: false } }
                }
            });
        }
    };

    // --- ANIMATION LOOP (Runs locally for smooth UI, but driven by SERVER data) ---
    const startAnimationLoop = () => {
        const loop = () => {
            if (!isMountedRef.current) return;
            
            const state = serverStateRef.current;
            if (state) {
                if (state.status === 'RUNNING') {
                    // Calculate live multiplier based on SERVER start time + Offset
                    const m = GameEngine.calculateMultiplier(state.start_time, timeOffsetRef.current);
                    
                    // Cap visuals at crash point if server lags slightly (prevent showing > crash)
                    const displayM = Math.min(m, state.crash_point);
                    setMultiplier(displayM);
                    
                    // Update Chart
                    updateChartRunning(displayM, new Date(state.start_time).getTime());
                    
                    // Auto Cashout
                    if (isBetActiveRef.current && !cashedOutRef.current) {
                        const target = activeRoundConfigRef.current.cashoutAt;
                        if (displayM >= target) {
                            triggerCashout(target);
                        }
                    }
                    
                    // Bot updates
                    updateBots(displayM);

                } else if (state.status === 'COUNTDOWN') {
                    const cd = GameEngine.calculateCountdown(state.last_updated, timeOffsetRef.current);
                    setCountdownTime(cd);
                } else if (state.status === 'CRASHED') {
                    // Ensure we show exact crash point
                    setMultiplier(state.crash_point);
                }
            }

            animationRef.current = requestAnimationFrame(loop);
        };
        animationRef.current = requestAnimationFrame(loop);
    };

    const updateChartRunning = (currentM: number, startTime: number) => {
        if (!chartInstance.current) return;
        
        // Use synced now time
        const now = Date.now() + timeOffsetRef.current;
        const elapsedSec = (now - startTime) / 1000;
        
        if (elapsedSec > CHART_X_MAX) return;

        const dataset = chartInstance.current.data.datasets[0];
        
        // Optimization: only update every ~50ms of data points
        // Using {x, y} direct access
        const lastPoint = dataset.data[dataset.data.length - 1];
        if (!lastPoint || (elapsedSec - lastPoint.x) > 0.05) {
            dataset.data.push({ x: elapsedSec, y: currentM });
            
            // Auto scale Y axis
            if (currentM > chartInstance.current.options.scales.y.max) {
                chartInstance.current.options.scales.y.max = currentM * 1.1;
            }
            
            chartInstance.current.update('none');
        }
    };

    const updateBots = (currentM: number) => {
        setPlayers(prev => prev.map(p => {
            if (p.status === 'active' && currentM >= p.cashoutAt) {
                return { ...p, status: 'cashed_out', cashedOutMultiplier: p.cashoutAt, profit: p.bet * (p.cashoutAt - 1) };
            }
            return p;
        }));
    };

    // --- LOGIC HANDLERS (Triggered by DB state changes) ---

    const handleStateChange = (newState: any) => {
        setGameState(newState.status);
        
        if (newState.status === 'COUNTDOWN') {
            // New Round Setup
            resetRound(newState);
        } else if (newState.status === 'RUNNING') {
            // Round Started
            if (hasBetRef.current) {
                setIsBetActive(true);
                isBetActiveRef.current = true;
                activeRoundConfigRef.current = { bet: betAmountRef.current, cashoutAt: cashoutAtRef.current };
                setActiveBetAmount(betAmountRef.current);
            }
        } else if (newState.status === 'CRASHED') {
            // Round Ended
            setIsBetActive(false);
            isBetActiveRef.current = false;
            setMultiplier(newState.crash_point);
            
            // Mark bots as lost
            setPlayers(prev => prev.map(p => p.status === 'active' ? { ...p, status: 'lost' } : p));
            
            // Sync Balance (In case of wins/losses handled by server later)
            if (userId) {
                ApiService.getUser(userId).then(u => {
                    if (u && isMountedRef.current) setBalance(u.balance);
                });
            }
            
            // Update chart color to RED on crash
            if (chartInstance.current) {
                chartInstance.current.data.datasets[0].borderColor = '#ff5252';
                chartInstance.current.data.datasets[0].backgroundColor = 'rgba(255, 82, 82, 0.2)';
                chartInstance.current.update();
            }
        }
    };

    const resetRound = (state: any) => {
        // Reset Local State
        setWinAmount(0);
        setUserCashoutMultiplier(0);
        setCashedOut(false);
        cashedOutRef.current = false;
        setIsBetActive(false);
        isBetActiveRef.current = false;
        
        // Reset Chart
        if (chartInstance.current) {
            chartInstance.current.data.datasets[0].data = [];
            // Reset to Green for new round
            chartInstance.current.data.datasets[0].borderColor = '#00e700';
            chartInstance.current.data.datasets[0].backgroundColor = 'rgba(0, 231, 0, 0.1)';
            chartInstance.current.options.scales.y.max = CHART_Y_MAX; // Reset scale
            chartInstance.current.update();
        }

        // Generate Bots (Deterministic based on round ID)
        const seed = state.round_id * 12345;
        const rng = mulberry32(seed);
        const botCount = Math.floor(rng() * 10) + 5;
        const newBots: BotPlayer[] = [];
        for(let i=0; i<botCount; i++) {
            newBots.push({
                name: INDIAN_NAMES[Math.floor(rng() * INDIAN_NAMES.length)],
                bet: parseFloat((rng() * 500 + 10).toFixed(2)),
                cashoutAt: parseFloat((rng() * 5 + 1.1).toFixed(2)),
                status: 'active'
            });
        }
        setPlayers(newBots);

        // Process Queued Bets
        if (nextRoundBetRef.current) {
            setHasBet(true);
            hasBetRef.current = true;
            setBetAmount(nextRoundBetRef.current.amount);
            setCashoutAt(nextRoundBetRef.current.cashoutAt);
            setNextRoundBet(null);
            nextRoundBetRef.current = null;
        } else {
            setHasBet(false);
            hasBetRef.current = false;
        }
    };

    // --- USER ACTIONS ---

    const updateBetAmount = (newVal: number) => {
        const newAmount = Math.max(0, newVal);
        if (newAmount === betAmount) return;
        const isLockedBet = !!nextRoundBet || (hasBet && !isBetActive);
        if (isLockedBet && userId) {
            const diff = newAmount - betAmount;
            if (diff > 0 && balance < diff) return;
            setBalance(prev => prev - diff);
            ApiService.updateBalance(userId, -diff);
            if (nextRoundBet) setNextRoundBet(prev => prev ? ({ ...prev, amount: newAmount }) : null);
        }
        setBetAmount(newAmount);
    };

    const updateCashoutAt = (newVal: number) => {
        newVal = Math.max(1.01, parseFloat(newVal.toFixed(2)));
        if (nextRoundBet) setNextRoundBet(prev => prev ? ({ ...prev, cashoutAt: newVal }) : null);
        setCashoutAt(newVal);
    };

    const placeBet = () => {
        if (!isOnline) { alert("Waiting for connection..."); return; }
        if (betAmount < 10) { alert("Minimum bet amount is ₹10"); return; }
        if (betAmount > balance) { alert("Insufficient Balance"); return; }
        if (!userId) return;

        // Queue Bet logic
        if (gameState === 'RUNNING' || (gameState === 'COUNTDOWN' && countdownTime < 1)) {
             setNextRoundBet({ amount: betAmount, cashoutAt: cashoutAt });
             setBalance(prev => prev - betAmount);
             ApiService.updateBalance(userId, -betAmount);
             return;
        }
        
        setHasBet(true);
        hasBetRef.current = true;
        setBalance(prev => prev - betAmount);
        ApiService.updateBalance(userId, -betAmount);
    };

    const cancelBet = () => {
        if (!userId) return;
        if (nextRoundBet) {
            ApiService.updateBalance(userId, nextRoundBet.amount);
            setBalance(prev => prev + nextRoundBet.amount);
            setNextRoundBet(null);
            return;
        }
        if (isBetActiveRef.current) return;
        setHasBet(false);
        hasBetRef.current = false;
        ApiService.updateBalance(userId, betAmount);
        setBalance(prev => prev + betAmount);
    };

    const triggerCashout = (atMultiplier: number) => {
        if (!isBetActiveRef.current || cashedOutRef.current || !userId) return;
        
        const currentBet = activeRoundConfigRef.current.bet; 
        const winnings = currentBet * atMultiplier;
        
        setBalance(prev => prev + winnings);
        ApiService.updateBalance(userId, winnings);
        
        setWinAmount(winnings);
        setUserCashoutMultiplier(atMultiplier);
        setCashedOut(true);
        cashedOutRef.current = true;
    };

    const profitOnWin = (isNaN(betAmount) ? 0 : betAmount * (cashoutAt - 1)).toFixed(2);

    return (
        <div className="flex justify-center items-center min-h-screen p-2.5 text-gray-200 font-sans bg-[#0f212e]">
            {(isConnecting || !isOnline) && (
                <div className="fixed inset-0 bg-[rgba(15,33,46,0.95)] backdrop-blur-sm flex flex-col justify-center items-center z-[2000]">
                    <div className="flex flex-col items-center gap-4 p-8 rounded-xl bg-[#1f2933] border border-[#2d4557] shadow-2xl">
                        {!isOnline ? (
                            <>
                                <WifiOff size={48} className="text-[#ff5252] animate-pulse" />
                                <h2 className="text-xl font-bold text-white">No Connection</h2>
                            </>
                        ) : (
                            <>
                                <Loader2 size={48} className="text-[#00d8ff] animate-spin" />
                                <h2 className="text-xl font-bold text-white">Connecting to Server...</h2>
                            </>
                        )}
                    </div>
                </div>
            )}

            <div className="w-full max-w-[500px] lg:max-w-[1100px] bg-[#0f212e] rounded-xl overflow-hidden shadow-[0_10px_30px_rgba(0,0,0,0.5)] transition-all duration-400">
                {/* Header */}
                <header className="flex justify-between items-center p-4 sm:p-5 border-b border-[#2d4557]">
                    <Link to="/" className="flex items-center gap-3 group hover:opacity-80 transition-opacity">
                        <div className="w-9 h-9 bg-gradient-to-br from-[#00d8ff] to-[#5eafff] rounded-full flex items-center justify-center shadow-[0_0_15px_rgba(0,216,255,0.6)] group-hover:scale-105 transition-transform">
                            <svg width="20" height="20" viewBox="0 0 24 24" fill="white" xmlns="http://www.w3.org/2000/svg">
                                <path d="M12 2L1.5 6.5L12 11L22.5 6.5L12 2Z M12 13L1.5 8.5V17.5L12 22L22.5 17.5V8.5L12 13Z" fill="white"/>
                            </svg>
                        </div>
                        <span className="text-2xl font-bold text-white no-underline">Crash</span>
                    </Link>
                    <div className="flex items-center gap-3">
                        <div className={`hidden sm:flex items-center gap-1 text-xs font-bold px-2 py-1 rounded border ${isOnline ? 'border-[#00e700] text-[#00e700] bg-[rgba(0,231,0,0.1)]' : 'border-[#ff5252] text-[#ff5252] bg-[rgba(255,82,82,0.1)]'}`}>
                            {isOnline ? <Wifi size={14} /> : <WifiOff size={14} />}
                            {isOnline ? "ONLINE" : "OFFLINE"}
                        </div>
                        <div className="bg-[#2c3a47] py-2 px-4 rounded-full font-bold text-sm text-white">
                            ₹{balance.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </div>
                    </div>
                </header>
                
                {/* History Bar */}
                <div className="flex items-center p-4 sm:px-5 gap-2">
                    <div className="flex gap-2 overflow-x-auto flex-grow no-scrollbar">
                        {serverState?.history?.slice(-20).reverse().map((h: number, i: number) => (
                            <div key={i} className={`flex-shrink-0 py-1.5 px-4 rounded-full text-sm font-bold ${h >= 2 ? "bg-[#00e700] text-black" : "bg-[#2c3a47] text-[#8a9bad]"}`}>
                                {h.toFixed(2)}x
                            </div>
                        ))}
                    </div>
                    <button onClick={() => setShowHistoryModal(true)} className="flex-shrink-0 bg-[#2c3a47] border border-[#2d4557] text-[#8a9bad] py-1.5 px-3 rounded-md font-bold text-sm transition-colors hover:bg-[#2d4557]">See All</button>
                </div>

                {/* Main Content */}
                <main className="lg:flex lg:gap-5 lg:p-5">
                    <div className="lg:flex-[1.8] flex flex-col">
                        <div className={`relative m-4 lg:m-0 h-80 rounded-lg bg-[#1f2933] overflow-hidden p-2.5 transition-shadow duration-500 ${gameState === 'CRASHED' ? 'shadow-[0_0_20px_rgba(255,82,82,0.3)]' : isBetActive && gameState === 'RUNNING' ? 'shadow-[0_0_20px_rgba(0,255,0,0.3)]' : ''}`}>
                            <div className="absolute inset-0 flex flex-col justify-center items-center z-10 pointer-events-none">
                                {gameState === 'COUNTDOWN' && <h2 className="text-2xl sm:text-3xl font-bold text-[#8a9bad]">Next round in {countdownTime.toFixed(0)}s...</h2>}
                                {gameState === 'RUNNING' && <h2 className="text-5xl sm:text-7xl font-black transition-all duration-300 text-[#00ff00] text-shadow-custom">{multiplier.toFixed(2)}x</h2>}
                                {gameState === 'CRASHED' && <><h2 className="text-5xl sm:text-7xl font-black transition-all duration-300 text-[#ff5252] text-shadow-custom scale-110">CRASHED!</h2><p className="text-3xl font-bold mt-2 text-white">{multiplier.toFixed(2)}x</p></>}
                            </div>
                            {cashedOut && gameState !== 'CRASHED' && (
                                <div className="absolute top-2.5 left-1/2 -translate-x-1/2 bg-[rgba(0,231,0,0.8)] text-white py-2 px-4 rounded-full text-base font-bold z-20 shadow-[0_0_15px_rgba(0,231,0,0.6)] whitespace-nowrap">
                                    Cashed Out ₹{winAmount.toFixed(2)} @ {userCashoutMultiplier.toFixed(2)}x
                                </div>
                            )}
                            <canvas ref={chartRef}></canvas>
                        </div>

                        {/* Controls */}
                        <div className="m-4 lg:m-0 lg:mt-5 lg:p-5 lg:bg-[#0f212e] lg:rounded-lg">
                            {gameState === 'RUNNING' && isBetActive && !cashedOut ? (
                                <button onClick={() => triggerCashout(multiplier)} className="w-full border-none p-4 rounded-lg text-xl font-bold cursor-pointer transition-all duration-300 mb-5 bg-[#ff5252] glow-red text-white">CASHOUT ₹{(activeBetAmount * multiplier).toFixed(2)}</button>
                            ) : nextRoundBet ? (
                                <button onClick={cancelBet} className="w-full border-none p-4 rounded-lg text-xl font-bold cursor-pointer transition-all duration-300 mb-5 bg-[#fbc02d] glow-yellow text-black">CANCEL (Next Round)</button>
                            ) : hasBet && isBetActive ? (
                                <button onClick={placeBet} className="w-full border-none p-4 rounded-lg text-xl font-bold cursor-pointer transition-all duration-300 mb-5 bg-[#00ff00] glow-green text-black">BET (Next Round)</button>
                            ) : hasBet ? (
                                <button onClick={cancelBet} className="w-full border-none p-4 rounded-lg text-xl font-bold cursor-pointer transition-all duration-300 mb-5 bg-[#fbc02d] glow-yellow text-black">CANCEL {gameState === 'RUNNING' ? "(Next Round)" : ""}</button>
                            ) : (
                                <button onClick={placeBet} className="w-full border-none p-4 rounded-lg text-xl font-bold cursor-pointer transition-all duration-300 mb-5 bg-[#00ff00] glow-green text-black">BET {gameState === 'RUNNING' ? "(Next Round)" : ""}</button>
                            )}

                            <div className="flex mb-6 border-b border-[#2d4557]">
                                <div onClick={() => setActiveTab('BET')} className={`pb-3 mr-5 cursor-pointer border-b-2 text-base font-medium ${activeTab === 'BET' ? 'border-[#00d8ff] text-gray-200' : 'border-transparent text-[#8a9bad]'}`}>Bet</div>
                                <div onClick={() => setActiveTab('HOW')} className={`pb-3 mr-5 cursor-pointer border-b-2 text-base font-medium ${activeTab === 'HOW' ? 'border-[#00d8ff] text-gray-200' : 'border-transparent text-[#8a9bad]'}`}>How to Play</div>
                            </div>

                            {activeTab === 'BET' && (
                                <div id="betPanel">
                                    <div className="mb-6">
                                        <label className="block mb-2.5 text-sm font-medium text-[#8a9bad]">Bet Amount (Min ₹10)</label>
                                        <div className="flex flex-col gap-2">
                                            <div className="flex items-center bg-[#2c3a47] rounded-md min-h-[50px]">
                                                <span className="text-gray-200 font-bold pl-3.5">₹</span>
                                                <input type="number" value={betAmount} onChange={e => updateBetAmount(Number(e.target.value))} className="flex-grow bg-transparent border-none text-white p-3.5 outline-none text-base font-bold w-20" />
                                                <div className="flex flex-col p-1 border-l border-[#0f212e]">
                                                    <button onClick={() => updateBetAmount(betAmount + 10)} className="text-[#8a9bad] hover:text-white px-2 cursor-pointer"><svg className="w-6 h-4.5" viewBox="0 0 24 24"><path d="M7.41 15.41L12 10.83L16.59 15.41L18 14L12 8L6 14L7.41 15.41Z" fill="currentColor"></path></svg></button>
                                                    <button onClick={() => updateBetAmount(betAmount - 10)} className="text-[#8a9bad] hover:text-white px-2 cursor-pointer"><svg className="w-6 h-4.5" viewBox="0 0 24 24"><path d="M7.41 8.59L12 13.17L16.59 8.59L18 10L12 16L6 10L7.41 8.59Z" fill="currentColor"></path></svg></button>
                                                </div>
                                            </div>
                                            <div className="grid grid-cols-3 gap-2">
                                                <button onClick={() => updateBetAmount(Math.floor(betAmount / 2))} className="bg-[#2c3a47] text-gray-200 font-bold py-2 rounded-md hover:bg-[#3f4e5a] transition-colors">½</button>
                                                <button onClick={() => updateBetAmount(betAmount * 2)} className="bg-[#2c3a47] text-gray-200 font-bold py-2 rounded-md hover:bg-[#3f4e5a] transition-colors">2x</button>
                                                <button onClick={() => updateBetAmount(Math.floor(balance + betAmount))} className="bg-[#2c3a47] text-gray-200 font-bold py-2 rounded-md hover:bg-[#3f4e5a] transition-colors">MAX</button>
                                            </div>
                                        </div>
                                    </div>
                                    <div className="mb-6">
                                        <label className="block mb-2.5 text-sm font-medium text-[#8a9bad]">Cashout At</label>
                                        <div className="flex items-center bg-[#2c3a47] rounded-md min-h-[50px]">
                                            <input type="number" value={cashoutAt} onChange={e => updateCashoutAt(Number(e.target.value))} step="0.1" className="flex-grow bg-transparent border-none text-white p-3.5 outline-none text-base font-bold w-20" />
                                            <span className="text-gray-200 font-bold pr-3.5">x</span>
                                            <div className="flex flex-col p-1">
                                                <button onClick={() => updateCashoutAt(cashoutAt + 0.1)} className="text-[#8a9bad] hover:text-white"><svg className="w-6 h-4.5" viewBox="0 0 24 24"><path d="M7.41 15.41L12 10.83L16.59 15.41L18 14L12 8L6 14L7.41 15.41Z" fill="currentColor"></path></svg></button>
                                                <button onClick={() => updateCashoutAt(cashoutAt - 0.1)} className="text-[#8a9bad] hover:text-white"><svg className="w-6 h-4.5" viewBox="0 0 24 24"><path d="M7.41 8.59L12 13.17L16.59 8.59L18 10L12 16L6 10L7.41 8.59Z" fill="currentColor"></path></svg></button>
                                            </div>
                                        </div>
                                    </div>
                                    <div className="flex justify-between text-[#8a9bad] text-sm font-medium -mt-4"><span>Profit on Win</span><span className="font-bold text-[#00e700]">₹{profitOnWin}</span></div>
                                </div>
                            )}
                            {activeTab === 'HOW' && (
                                <div className="text-[#8a9bad] text-sm leading-relaxed">
                                    <h4 className="text-gray-200 mt-0 mb-2.5 font-bold">Objective</h4><p className="mb-4">Cash out before the crash!</p>
                                </div>
                            )}
                        </div>
                    </div>
                    {/* Player List */}
                    <div className="lg:flex-1 flex flex-col">
                        <div className="m-4 lg:m-0 bg-[#0f212e] rounded-lg flex flex-col overflow-hidden lg:h-full">
                            <div className="flex justify-between p-3 sm:px-4 text-xs font-bold text-[#8a9bad] bg-[#161e25]">
                                <div className="flex-[2]">Player</div><div className="flex-1 text-right">Bet</div><div className="flex-1 text-right">Cashout</div><div className="flex-1 text-right">Profit</div>
                            </div>
                            <div className="overflow-y-auto lg:flex-grow h-[300px] lg:h-auto">
                                {(hasBet || isBetActive) && (
                                    <div className={`flex justify-between p-2.5 sm:px-4 text-sm border-b border-[#3f4e5a] ${cashedOut ? "bg-[rgba(0,231,0,0.1)]" : ""}`}>
                                        <div className="flex-[2] font-medium text-white">YOU</div>
                                        <div className="flex-1 text-right text-[#8a9bad]">₹{(isBetActive ? activeBetAmount : betAmount).toFixed(2)}</div>
                                        <div className="flex-1 text-right font-bold text-[#00d8ff]">{cashedOut ? `${userCashoutMultiplier.toFixed(2)}x` : "-"}</div>
                                        <div className={`flex-1 text-right font-bold ${cashedOut ? "text-[#00e700]" : "text-[#8a9bad]"}`}>{cashedOut ? `₹${winAmount.toFixed(2)}` : "-"}</div>
                                    </div>
                                )}
                                {players.map((e, idx) => {
                                    const profit = e.status === "cashed_out" && e.cashedOutMultiplier ? (e.bet * (e.cashedOutMultiplier - 1)).toFixed(2) : `-${e.bet.toFixed(2)}`;
                                    return (
                                        <div key={idx} className={`flex justify-between p-2.5 sm:px-4 text-sm border-b border-[#3f4e5a] ${e.status === "cashed_out" ? "bg-[rgba(0,231,0,0.1)]" : e.status === "lost" ? "opacity-50" : ""}`}>
                                            <div className="flex-[2] font-medium text-gray-300">{e.name}</div>
                                            <div className="flex-1 text-right text-[#8a9bad]">₹{e.bet.toFixed(2)}</div>
                                            <div className="flex-1 text-right font-bold text-[#00d8ff]">{e.status === "cashed_out" && e.cashedOutMultiplier ? `${e.cashedOutMultiplier.toFixed(2)}x` : "-"}</div>
                                            <div className={`flex-1 text-right font-bold ${e.status !== "active" ? (e.status === "lost" ? "text-[#ff5252]" : "text-[#00e700]") : "text-[#8a9bad]"}`}>{e.status !== "active" ? `₹${profit}` : "-"}</div>
                                        </div>
                                    );
                                })}
                            </div>
                        </div>
                    </div>
                </main>
            </div>

            {/* History Modal */}
            {showHistoryModal && (
                <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-[100] flex items-center justify-center p-4">
                    <div className="bg-[#0f212e] w-full max-w-lg rounded-xl border border-[#2d4557] flex flex-col max-h-[80vh]">
                        <div className="p-4 border-b border-[#2d4557] flex justify-between items-center bg-[#1f2933] rounded-t-xl">
                            <h3 className="font-bold text-xl text-white">Round History (Last 100)</h3>
                            <button onClick={() => setShowHistoryModal(false)} className="text-[#8a9bad] hover:text-white"><X size={24} /></button>
                        </div>
                        <div className="p-4 overflow-y-auto grid grid-cols-4 sm:grid-cols-5 gap-2 custom-scrollbar">
                            {serverState?.history?.slice().reverse().map((h: number, i: number) => (
                                <div key={i} className={`py-2 px-1 rounded text-center text-sm font-bold ${h >= 2 ? "bg-[#00e700] text-black" : "bg-[#2c3a47] text-[#8a9bad]"}`}>{h.toFixed(2)}x</div>
                            ))}
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default Game;