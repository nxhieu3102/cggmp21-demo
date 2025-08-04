// Main browser party JavaScript logic for CGGMP21 WebSocket demo
import init from './pkg/cggmp21_wasm.js';

const WorkerState = {
    BUSY: 'busy',
    IDLE: 'idle',
    KEYGEN: 'keygen',
    AUX: 'aux',
    SIGNING: 'signing',
    COMPLETE: 'complete'
}

// Global state
let workerMessageQueue = [];
let wasmInitialized = false;
let workerManager = null;
let websocketConnection = null;
let workerState = WorkerState.IDLE;
let protocolState = {
    phase: 'idle', // idle, keygen, aux, signing, complete
    round: 0,
    connected: false,
    sessionId: '',
    partyIndex: 0,
    numParties: 2,
    threshold: 1
};

// Message envelope types (matching the WebSocket demo plan)
const MessageTypes = {
    // KeyGen message types
    KEYGEN_R1_COMMIT: "KeyGen.R1Commit",
    KEYGEN_R1_CHECK: "KeyGen.R1Check",
    KEYGEN_R2_DECOMMIT: "KeyGen.R2Decommit",
    KEYGEN_R2_SIGMA: "KeyGen.R2Sigma",
    KEYGEN_R3_PROOF: "KeyGen.R3Proof",
    KEYGEN_FINAL_SHARE: "KeyGen.FinalShare",

    // Aux message types
    AUX_R1_COMMIT: "Aux.R1Commit",
    AUX_R2_DECOMMIT: "Aux.R2Decommit",
    AUX_R3_PROOF: "Aux.R3Proof",
    AUX_FINAL_AUX: "Aux.FinalAux",

    // Signing message types
    SIGN_R1A: "Sign.R1a",
    SIGN_R1B: "Sign.R1b",
    SIGN_R2: "Sign.R2",
    SIGN_R3: "Sign.R3",
    SIGN_R4_PARTIAL: "Sign.R4Partial",
    SIGN_SIGNATURE: "Sign.Signature",

    // Control message types
    CONTROL_START_PHASE: "Control.StartPhase",
    CONTROL_PROGRESS: "Control.Progress",
    CONTROL_ERROR: "Control.Error",
    CONTROL_CLOSE: "Control.Close"
};

let currentStep = 0;
let currentStepTotal = new Set();

const MessageChains = [
    { type: MessageTypes.KEYGEN_R1_COMMIT, total: 2 },
    { type: MessageTypes.KEYGEN_R2_DECOMMIT, total: 2 },
    { type: MessageTypes.KEYGEN_R2_SIGMA, total: 2 },
    { type: MessageTypes.KEYGEN_R3_PROOF, total: 2 },

    { type: MessageTypes.AUX_R1_COMMIT, total: 2 },
    { type: MessageTypes.AUX_R2_DECOMMIT, total: 2 },
    { type: MessageTypes.AUX_R3_PROOF, total: 2 },

    { type: MessageTypes.SIGN_R1A, total: 2 },

]



// Web Worker Manager for heavy cryptographic operations
class WorkerManager {
    constructor() {
        this.worker = null;
        this.messageId = 0;
        this.pendingMessages = new Map();
        this.progressCallback = null;
    }

    async initialize() {
        try {
            this.worker = new Worker('./worker.js', { type: 'module' });
            this.worker.onmessage = (e) => this.handleWorkerMessage(e);
            this.worker.onerror = (error) => this.handleWorkerError(error);

            // Initialize WASM in worker
            await this.sendMessage('init');
            log("✅ Web Worker initialized successfully", "success");
        } catch (error) {
            log(`⚠️ Failed to initialize Web Worker: ${error.message}`, "warning");
            log("Falling back to main thread execution", "warning");
            this.worker = null;
        }
    }

    handleWorkerMessage(e) {
        const { type, data, messageId } = e.data;
        const { to } = data;

        console.log('[handleWorkerMessage] type', type);
        console.log('[handleWorkerMessage] data', data);
        console.log('[handleWorkerMessage] messageId', messageId);
        console.log('[handleWorkerMessage] to', to);

        if (type === 'progress' && this.progressCallback) {
            this.progressCallback(data);
            return;
        }

        if (type === 'set_protocol_phase') {
            protocolState.phase = data;
            log(`👷 Protocol state set to ${protocolState}`, "info");
            return;
        }

        if (type === 'send_protocol_message') {
            // Worker wants to send a protocol message via WebSocket
            if (to === null) {
                broadcastMessage(data.type, data.payload, data.round);
            } else {
                sendUnicastMessage(data.type, data.payload, data.to, data.round);
            }
            return;
        }

        if (type === 'set_worker_state') {
            workerState = data;
            log(`👷 Worker state set to ${workerState}`, "info");
            return;
        }

        const pendingMessage = this.pendingMessages.get(messageId);
        if (pendingMessage) {
            this.pendingMessages.delete(messageId);

            if (type === 'error') {
                pendingMessage.reject(new Error(data.message));
            } else {
                pendingMessage.resolve(data);
            }
        }
    }

    handleWorkerError(error) {
        log(`❌ Worker error: ${error.message}`, "error");

        // Reject all pending messages
        for (const { reject } of this.pendingMessages.values()) {
            reject(new Error('Worker error: ' + error.message));
        }
        this.pendingMessages.clear();
    }

    async sendMessage(type, data = null) {
        if (!this.worker) {
            throw new Error("Worker not initialized");
        }

        const messageId = ++this.messageId;
        return new Promise((resolve, reject) => {
            this.pendingMessages.set(messageId, { resolve, reject });
            this.worker.postMessage({ type, data, messageId });
        });
    }

    setProgressCallback(callback) {
        this.progressCallback = callback;
    }

    terminate() {
        if (this.worker) {
            this.worker.terminate();
            this.worker = null;
        }
        this.pendingMessages.clear();
    }
}

// WebSocket Connection Manager
class WebSocketManager {
    constructor() {
        this.ws = null;
        this.url = '';
        this.reconnectAttempts = 0;
        this.maxReconnectAttempts = 5;
        this.reconnectDelay = 2000;
        this.messageHandlers = new Map();
    }

    async connect(url) {
        this.url = url;
        updateConnectionStatus('connecting', 'Connecting to relay server...');

        try {
            this.ws = new WebSocket(url);

            this.ws.onopen = () => {
                this.reconnectAttempts = 0;
                updateConnectionStatus('connected', 'Connected to relay server');
                log(`✅ Connected to WebSocket server: ${url}`, "success");
                protocolState.connected = true;
                enableProtocolControls();
            };

            this.ws.onclose = () => {
                updateConnectionStatus('disconnected', 'Disconnected from relay server');
                log("❌ WebSocket connection closed", "error");
                protocolState.connected = false;
                disableProtocolControls();
                this.attemptReconnect();
            };

            this.ws.onerror = (error) => {
                log(`❌ WebSocket error: ${error}`, "error");
                updateConnectionStatus('disconnected', 'Connection error');
            };

            this.ws.onmessage = (event) => {
                this.handleMessage(event.data);
            };

        } catch (error) {
            updateConnectionStatus('disconnected', `Connection failed: ${error.message}`);
            throw error;
        }
    }

    disconnect() {
        if (this.ws) {
            this.ws.close();
            this.ws = null;
        }
        protocolState.connected = false;
        updateConnectionStatus('disconnected', 'Manually disconnected');
        disableProtocolControls();
    }

    handleMessage(data) {
        try {
            console.log('[websocket handleMessage] data', data);
            const envelope = JSON.parse(data);
            log(`📨 Received: ${envelope.type} from party ${envelope.from}`, "info");

            // Filter messages for our session
            if (envelope.sid !== protocolState.sessionId) {
                log(`Ignoring message for different session: ${envelope.sid}`, "info");
                return;
            }

            // Filter unicast messages not meant for us
            if (envelope.to !== null && envelope.to !== protocolState.partyIndex) {
                log(`Ignoring unicast message not meant for us (to=${envelope.to})`, "info");
                return;
            }

            // Handle control messages
            if (envelope.type.startsWith('Control.')) {
                this.handleControlMessage(envelope);
                return;
            }

            // Forward protocol messages to worker
            if (workerManager && workerManager.worker) {
                if (workerState === WorkerState.BUSY) {
                    log("👷 Worker is busy, queuing message", "info");
                    workerMessageQueue.push(envelope);
                    return;
                } else {
                    const messageType = MessageChains[currentStep].type;

                    console.log('[handleMessage] messageType', messageType);
                    console.log('[handleMessage] envelope.type', envelope.type);

                    if (messageType === envelope.type) {
                        console.log('[handleMessage] currentStep', currentStep);
                        console.log('[handleMessage] currentStepTotal', currentStepTotal.size);
                        console.log('[handleMessage] MessageChains[currentStep].total', MessageChains[currentStep].total);

                        currentStepTotal.add(envelope.from);
                        if (currentStepTotal.size >= MessageChains[currentStep].total) {
                            currentStep++;
                            currentStepTotal.clear();
                        }

                        workerManager.sendMessage('handle_protocol_message', envelope).catch(error => {
                            log(`Error forwarding message to worker: ${error.message}`, "error");
                        });
                    } else {
                        workerMessageQueue.push(envelope);
                        log(`❌ Message type mismatch: expected ${messageType}, got ${envelope.type}`, "error. Pushing to queue.");
                    }
                }
            }

        } catch (error) {
            log(`❌ Error parsing WebSocket message: ${error.message}`, "error");
        }
    }

    handleControlMessage(envelope) {
        switch (envelope.type) {
            case MessageTypes.CONTROL_START_PHASE:
                log(`🎯 Server requests to start phase: ${envelope.payload.phase}`, "phase");
                if (envelope.payload.phase === 'keygen') {
                    startKeyGen();
                } else if (envelope.payload.phase === 'aux') {
                    startAux();
                } else if (envelope.payload.phase === 'sign') {
                    startSigning();
                }
                break;

            case MessageTypes.CONTROL_PROGRESS:
                const progress = envelope.payload;
                updateProgress(progress.phase, progress.round, progress.pct || 0, `Server: ${progress.phase} R${progress.round}`);
                break;

            case MessageTypes.CONTROL_ERROR:
                log(`❌ Server error: ${envelope.payload.message}`, "error");
                break;

            default:
                log(`Unknown control message: ${envelope.type}`, "warning");
        }
    }

    sendMessage(envelope) {
        console.log('[websocket sendMessage] envelope', envelope);
        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
            const message = JSON.stringify(envelope);
            this.ws.send(message);
            log(`📤 Sent: ${envelope.type} to ${envelope.to || 'broadcast'}`, "info");
        } else {
            log("❌ Cannot send message: WebSocket not connected", "error");
        }
    }

    attemptReconnect() {
        if (this.reconnectAttempts < this.maxReconnectAttempts) {
            this.reconnectAttempts++;
            log(`🔄 Attempting to reconnect (${this.reconnectAttempts}/${this.maxReconnectAttempts})...`, "info");

            setTimeout(() => {
                this.connect(this.url);
            }, this.reconnectDelay);

            this.reconnectDelay *= 1.5; // Exponential backoff
        } else {
            log("❌ Max reconnection attempts reached", "error");
        }
    }
}

// Message envelope helper functions
function createEnvelope(type, payload, to = null, round = 0) {
    return {
        sid: protocolState.sessionId,
        phase: protocolState.phase,
        round: round,
        from: protocolState.partyIndex,
        to: to,
        type: type,
        payload: payload
    };
}

function broadcastMessage(type, payload, round = 0) {
    const envelope = createEnvelope(type, payload, null, round);
    websocketConnection.sendMessage(envelope);
}

function sendUnicastMessage(type, payload, recipientIndex, round = 0) {
    const envelope = createEnvelope(type, payload, recipientIndex, round);
    websocketConnection.sendMessage(envelope);
}

// Logging function with timestamp and formatting
function log(message, type = "normal") {
    const timestamp = new Date().toLocaleTimeString();
    let formattedMessage = `[${timestamp}] ${message}`;

    if (type === "success") {
        formattedMessage = `[${timestamp}] ✅ ${message}`;
    } else if (type === "error") {
        formattedMessage = `[${timestamp}] ❌ ${message}`;
    } else if (type === "phase") {
        formattedMessage = `\n[${timestamp}] 🔄 ${message}\n${'='.repeat(60)}`;
    } else if (type === "info") {
        formattedMessage = `[${timestamp}] ℹ️  ${message}`;
    } else if (type === "warning") {
        formattedMessage = `[${timestamp}] ⚠️  ${message}`;
    }

    console.log('[formattedMessage]', formattedMessage);

    const output = document.getElementById('output');
    if (output) {
        output.textContent += formattedMessage + '\n';
        output.scrollTop = output.scrollHeight;
    }
}

// Progress tracking functions
function updateProgress(phase, round, percentage, message) {
    const progressBar = document.getElementById('progressBar');
    const progressPercentage = document.getElementById('progressPercentage');
    const phaseText = document.getElementById('phaseText');
    const progressDetails = document.getElementById('progressDetails');

    if (progressBar) progressBar.style.width = `${percentage}%`;
    if (progressPercentage) progressPercentage.textContent = `${Math.round(percentage)}%`;
    if (phaseText) phaseText.textContent = `${phase} - Round ${round}`;
    if (progressDetails) progressDetails.textContent = message;

    // Change color based on progress
    if (progressBar) {
        if (percentage >= 100) {
            progressBar.style.background = 'linear-gradient(45deg, #28a745, #20c997)';
        } else if (percentage >= 75) {
            progressBar.style.background = 'linear-gradient(45deg, #17a2b8, #138496)';
        } else if (percentage >= 50) {
            progressBar.style.background = 'linear-gradient(45deg, #ffc107, #fd7e14)';
        } else {
            progressBar.style.background = 'linear-gradient(45deg, #667eea, #764ba2)';
        }
    }
}

// Connection status management
function updateConnectionStatus(status, message) {
    const connectionStatus = document.getElementById('connectionStatus');
    const statusIndicator = document.getElementById('statusIndicator');
    const connectionText = document.getElementById('connectionText');
    const connectionDetails = document.getElementById('connectionDetails');

    // Remove all status classes
    connectionStatus.className = 'connection-status';
    statusIndicator.className = 'status-indicator';

    // Add appropriate status class
    connectionStatus.classList.add(status);
    statusIndicator.classList.add(status);

    // Update text
    if (connectionText) {
        connectionText.textContent = status.charAt(0).toUpperCase() + status.slice(1);
    }
    if (connectionDetails) {
        connectionDetails.textContent = message;
    }
}

// UI control functions
function enableProtocolControls() {
    document.getElementById('keygenBtn').disabled = false;
    document.getElementById('auxBtn').disabled = false;
    document.getElementById('signBtn').disabled = false;
    document.getElementById('fullPipelineBtn').disabled = false;
    document.getElementById('connectBtn').disabled = true;
    document.getElementById('disconnectBtn').disabled = false;
}

function disableProtocolControls() {
    document.getElementById('keygenBtn').disabled = true;
    document.getElementById('auxBtn').disabled = true;
    document.getElementById('signBtn').disabled = true;
    document.getElementById('fullPipelineBtn').disabled = true;
    document.getElementById('connectBtn').disabled = false;
    document.getElementById('disconnectBtn').disabled = true;
}

function updateWorkerStatus() {
    const statusDiv = document.getElementById('workerStatus');
    const statusText = document.getElementById('workerStatusText');

    if (typeof Worker !== 'undefined') {
        statusDiv.className = 'worker-status supported';
        statusText.textContent = '✅ Web Workers supported - Heavy computations will run in background';
    } else {
        statusDiv.className = 'worker-status not-supported';
        statusText.textContent = '⚠️ Web Workers not supported - Computations will run on main thread';
    }
}

function updateConfigDisplay() {
    document.getElementById('partyIndexValue').textContent = protocolState.partyIndex;
    document.getElementById('sessionIdValue').textContent = protocolState.sessionId;
}

// Protocol execution functions
async function startKeyGen() {
    if (protocolState.phase !== 'idle') {
        log("⚠️ Cannot start KeyGen: protocol already running", "warning");
        return;
    }

    protocolState.phase = 'keygen';
    protocolState.round = 1;

    log("🔑 Starting KeyGen phase", "phase");
    updateProgress('KeyGen', 1, 10, 'Initializing KeyGen protocol...');

    if (workerManager && workerManager.worker) {
        try {
            await workerManager.sendMessage('start_keygen', {
                partyIndex: protocolState.partyIndex,
                numParties: protocolState.numParties,
                threshold: protocolState.threshold,
                sessionId: protocolState.sessionId
            });
        } catch (error) {
            log(`❌ KeyGen failed: ${error.message}`, "error");
            protocolState.phase = 'idle';
        }
    } else {
        log("⚠️ Worker not available, using main thread", "warning");
        // Fallback to main thread execution
    }
}

async function startAux() {
    if (protocolState.phase !== 'keygen') {
        log("⚠️ Cannot start AuxGen: KeyGen must be completed first", "warning");
        return;
    }

    protocolState.phase = 'aux';
    protocolState.round = 1;

    log("⚙️ Starting AuxGen phase", "phase");
    updateProgress('AuxGen', 1, 10, 'Initializing AuxGen protocol...');

    if (workerManager && workerManager.worker) {
        try {
            await workerManager.sendMessage('start_aux', {
                partyIndex: protocolState.partyIndex,
                numParties: protocolState.numParties,
                sessionId: protocolState.sessionId
            });
        } catch (error) {
            log(`❌ AuxGen failed: ${error.message}`, "error");
            protocolState.phase = 'keygen';
        }
    }
}

async function startSigning() {
    if (protocolState.phase !== 'aux') {
        log("⚠️ Cannot start Signing: AuxGen must be completed first", "warning");
        return;
    }

    protocolState.phase = 'signing';
    protocolState.round = 1;

    log("✍️ Starting Signing phase", "phase");
    updateProgress('Signing', 1, 10, 'Initializing Signing protocol...');

    if (workerManager && workerManager.worker) {
        try {
            await workerManager.sendMessage('start_signing', {
                partyIndex: protocolState.partyIndex,
                sessionId: protocolState.sessionId,
                message: "Hello, WebSocket Demo!"
            });
        } catch (error) {
            log(`❌ Signing failed: ${error.message}`, "error");
            protocolState.phase = 'aux';
        }
    }
}

async function runFullPipeline() {
    log("🚀 Starting full CGGMP21 pipeline", "phase");

    try {
        await startKeyGen();
        // The phases will automatically progress through the worker
    } catch (error) {
        log(`❌ Full pipeline failed: ${error.message}`, "error");
    }
}

// Initialize WASM (fallback for main thread)
async function initializeWasm() {
    if (!wasmInitialized) {
        await init();
        wasmInitialized = true;
        log("✅ WASM module initialized", "success");
    }
}

// Event listeners
function setupEventListeners() {
    // Connection controls
    document.getElementById('connectBtn').addEventListener('click', async () => {
        const wsUrl = document.getElementById('wsUrl').value;
        const sessionId = document.getElementById('sessionId').value;
        const partyIndex = parseInt(document.getElementById('partyIndex').value);
        const numParties = parseInt(document.getElementById('numParties').value);
        const threshold = parseInt(document.getElementById('threshold').value);

        protocolState.sessionId = sessionId;
        protocolState.partyIndex = partyIndex;
        protocolState.numParties = numParties;
        protocolState.threshold = threshold;

        updateConfigDisplay();

        try {
            await websocketConnection.connect(wsUrl);
        } catch (error) {
            log(`❌ Connection failed: ${error.message}`, "error");
        }
    });

    document.getElementById('disconnectBtn').addEventListener('click', () => {
        websocketConnection.disconnect();
    });

    // Protocol controls
    document.getElementById('keygenBtn').addEventListener('click', startKeyGen);
    document.getElementById('auxBtn').addEventListener('click', startAux);
    document.getElementById('signBtn').addEventListener('click', startSigning);
    document.getElementById('fullPipelineBtn').addEventListener('click', runFullPipeline);

    // Clear output
    document.getElementById('clearBtn').addEventListener('click', () => {
        document.getElementById('output').textContent = '';
        updateProgress('Ready', 0, 0, 'Output cleared - ready for new operations');
    });

    // Configuration change handlers
    document.getElementById('sessionId').addEventListener('input', (e) => {
        protocolState.sessionId = e.target.value;
        updateConfigDisplay();
    });

    document.getElementById('partyIndex').addEventListener('change', (e) => {
        protocolState.partyIndex = parseInt(e.target.value);
        updateConfigDisplay();
    });
}

// Main initialization
async function initialize() {
    log("🌐 Initializing CGGMP21 Browser Party", "phase");

    // Update UI status
    updateWorkerStatus();
    updateConfigDisplay();

    // Initialize WebSocket manager
    websocketConnection = new WebSocketManager();

    // Initialize Web Worker
    workerManager = new WorkerManager();
    await workerManager.initialize();

    // Set up progress callback from worker
    if (workerManager) {
        workerManager.setProgressCallback((progressData) => {
            const { phase, round, message, progress } = progressData;
            updateProgress(phase, round || 0, progress || 0, message);
            log(`${phase} ${round}: ${message}`, "round");
        });
    }

    // Initialize WASM for main thread fallback
    await initializeWasm();

    // Setup event listeners
    setupEventListeners();

    log("✅ Browser party initialization complete", "success");
    log("Ready to connect to relay server and start protocols", "info");
}

// Start initialization when page loads
document.addEventListener('DOMContentLoaded', initialize);

function processWorkerMessage() {
    setInterval(() => {
        if (workerManager && workerManager.worker && workerState !== WorkerState.BUSY && workerMessageQueue.length > 0) {
            console.log('[processWorkerMessage] workerMessageQueue', JSON.stringify(workerMessageQueue, null, 2));
            console.log('[processWorkerMessage] currentStep', currentStep);
            console.log('[processWorkerMessage] currentStepTotal', currentStepTotal.size);
            console.log('[processWorkerMessage] MessageChains[currentStep].type', MessageChains[currentStep].type);
            const envelope = workerMessageQueue.shift();
            if (envelope.type === MessageChains[currentStep].type) {
                currentStepTotal.add(envelope.from);
                if (currentStepTotal.size >= MessageChains[currentStep].total) {
                    currentStep++;
                    currentStepTotal.clear();
                }

                workerManager.sendMessage('handle_protocol_message', envelope).catch(error => {
                    log(`Error forwarding message to worker: ${error.message}`, "error");
                });
            } else {
                workerMessageQueue.push(envelope);
                log(`❌ Message type mismatch: expected ${MessageChains[currentStep]}, got ${envelope.type}`, "error. Pushing to queue.");
            }
        }
    }, 10000);
}

processWorkerMessage();


// Cleanup on page unload
window.addEventListener('beforeunload', () => {
    if (workerManager) {
        workerManager.terminate();
    }
    if (websocketConnection) {
        websocketConnection.disconnect();
    }
});
