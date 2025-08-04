// Web Worker for CGGMP21 WebSocket Demo
// Handles heavy cryptographic computations without blocking the UI
import init, {
    StatefulKeygenProtocol,
    StatefulAuxGenProtocol,
    StatefulSigningProtocol
} from './pkg/cggmp21_wasm.js';

const WorkerState = {
    BUSY: 'busy',
    IDLE: 'idle',
    KEYGEN: 'keygen',
    AUX: 'aux',
    SIGNING: 'signing',
    COMPLETE: 'complete'
}

// Worker state
let wasmInitialized = false;
let protocolState = {
    phase: 'idle',
    partyIndex: 0,
    numParties: 2,
    threshold: 1,
    sessionId: '',

    // Protocol instances
    keygenProtocol: null,
    auxgenProtocol: null,
    signingProtocol: null,

    // Generated data
    keyShare: null,
    auxInfo: null,

    // Message storage
    receivedMessages: new Map(), // Store messages by type and round
    sentMessages: new Map()
};

// Message types matching the WebSocket demo plan
const MessageTypes = {
    // KeyGen message types
    KEYGEN_R1_COMMIT: "KeyGen.R1Commit",
    KEYGEN_R2_DECOMMIT: "KeyGen.R2Decommit",
    KEYGEN_R2_SIGMA: "KeyGen.R2Sigma",
    KEYGEN_R3_PROOF: "KeyGen.R3Proof",

    // Aux message types
    AUX_R1_COMMIT: "Aux.R1Commit",
    AUX_R2_DECOMMIT: "Aux.R2Decommit",
    AUX_R3_PROOF: "Aux.R3Proof",

    // Signing message types
    SIGN_R1A: "Sign.R1a",
    SIGN_R1B: "Sign.R1b",
    SIGN_R2: "Sign.R2",
    SIGN_R3: "Sign.R3",
    SIGN_R4_PARTIAL: "Sign.R4Partial"
};

// Helper function to send progress updates
function sendProgress(phase, round, message, progress = null) {
    postMessage({
        type: 'progress',
        data: { phase, round, message, progress }
    });
}

// Helper function to send protocol messages back to main thread for WebSocket transmission
function sendProtocolMessage(messageType, payload, to = null, round = 0) {
    postMessage({
        type: 'send_protocol_message',
        data: {
            type: messageType,
            payload: payload,
            to: to,
            round: round,
            phase: protocolState.phase
        }
    });
}

function setWorkerState(state) {
    postMessage({
        type: 'set_worker_state',
        data: state
    });
}

function setProtocolPhase(phase) {
    postMessage({
        type: 'set_protocol_phase',
        data: phase
    });
}

// Initialize WASM module
async function initializeWasm() {
    if (!wasmInitialized) {
        await init();
        wasmInitialized = true;
        sendProgress('init', 0, 'WASM module initialized successfully');
    }
}

// Start KeyGen protocol
async function startKeyGen(config) {
    console.log('[startKeyGen] config', config);
    try {
        protocolState.partyIndex = config.partyIndex;
        protocolState.numParties = config.numParties;
        protocolState.threshold = config.threshold;
        protocolState.sessionId = config.sessionId;
        protocolState.phase = 'keygen';

        sendProgress('keygen', 'start', 'Initializing KeyGen protocol...', 5);

        // Create KeyGen protocol instance
        const keygenConfig = {
            i: protocolState.partyIndex,
            t: protocolState.threshold,
            n: protocolState.numParties,
            sid: protocolState.sessionId,
            reliable_broadcast_enforced: false,
            ids: Array.from({ length: protocolState.numParties }, (_, i) => i).filter(i => i !== protocolState.partyIndex)
        };

        protocolState.keygenProtocol = new StatefulKeygenProtocol(keygenConfig);
        sendProgress('keygen', 1, 'KeyGen protocol created', 10);

        // Generate Round 1 commitment
        const commitment = await protocolState.keygenProtocol.round1_generate_commitment();
        sendProgress('keygen', 1, 'Generated Round 1 commitment', 25);

        // Send commitment to all other parties
        sendProtocolMessage(MessageTypes.KEYGEN_R1_COMMIT, commitment, null, 1);

        // Store our commitment
        storeMessage(MessageTypes.KEYGEN_R1_COMMIT, 1, protocolState.partyIndex, commitment);

        sendProgress('keygen', 1, 'Round 1 commitment sent, waiting for other parties...', 30);

        return { success: true, message: 'KeyGen Round 1 started' };

    } catch (error) {
        sendProgress('keygen', 'error', `KeyGen initialization failed: ${error.message}`);
        throw error;
    }
}

let countStartAuxGen = 0;
// Start AuxGen protocol  
async function startAuxGen(config) {
    console.log('[startAuxGen]', countStartAuxGen++);
    if (countStartAuxGen > 1) {
        return;
    }
    try {
        if (!protocolState.keyShare) {
            throw new Error("KeyGen must be completed before starting AuxGen");
        }

        protocolState.phase = 'aux';
        sendProgress('auxgen', 'start', 'Initializing AuxGen protocol...', 5);

        // Create AuxGen protocol instance
        const auxgenConfig = {
            i: protocolState.partyIndex,
            n: protocolState.numParties,
            sid: protocolState.sessionId,
            reliable_broadcast_enforced: false,
            compute_multiexp_table: true,
            compute_crt: true
        };

        protocolState.auxgenProtocol = await new StatefulAuxGenProtocol(auxgenConfig);
        console.log('[startAuxGen] auxgenConfig', protocolState.auxgenProtocol);
        sendProgress('auxgen', 1, 'AuxGen protocol created', 10);


        setWorkerState(WorkerState.BUSY);
        // Generate Round 1 commitment
        const commitment = await protocolState.auxgenProtocol.round1_generate_commitment();

        console.log('[startAuxGen] commitment', commitment);
        sendProgress('auxgen', 1, 'Generated Round 1 commitment', 25);
        setProtocolPhase('aux');
        setWorkerState(WorkerState.IDLE);
        // Send commitment to all other parties
        sendProtocolMessage(MessageTypes.AUX_R1_COMMIT, commitment, null, 1);

        // Store our commitment
        console.log('[startAuxGen] storeMessage', MessageTypes.AUX_R1_COMMIT, 1, protocolState.partyIndex, commitment, protocolState.phase);
        storeMessage(MessageTypes.AUX_R1_COMMIT, 1, protocolState.partyIndex, commitment);

        sendProgress('auxgen', 1, 'Round 1 commitment sent, waiting for other parties...', 30);

        return { success: true, message: 'AuxGen Round 1 started' };

    } catch (error) {
        sendProgress('auxgen', 'error', `AuxGen initialization failed: ${error.message}`);
        throw error;
    }
}

// Start Signing protocol
async function startSigning(config) {
    try {
        if (!protocolState.keyShare || !protocolState.auxInfo) {
            throw new Error("KeyGen and AuxGen must be completed before starting Signing");
        }

        protocolState.phase = 'signing';
        sendProgress('signing', 'start', 'Initializing Signing protocol...', 5);

        // Create complete key share
        const completeKeyShare = {
            core: protocolState.keyShare,
            aux: protocolState.auxInfo,
            party_index: protocolState.partyIndex
        };

        // Create Signing protocol instance
        const signingConfig = {
            i: protocolState.partyIndex,
            signing_parties: [0, 1], // Simplified for 2-party demo
            sid: protocolState.sessionId,
            reliable_broadcast_enforced: false,
            message_hex: stringToHex(config.message || "Hello, WebSocket Demo!"),
            enable_precomputable: false
        };

        protocolState.signingProtocol = new StatefulSigningProtocol(signingConfig, completeKeyShare);
        sendProgress('signing', 1, 'Signing protocol created', 10);

        // Generate Round 1a message
        const round1aMsg = protocolState.signingProtocol.round1a_generate_message();
        sendProgress('signing', 1, 'Generated Round 1a message', 25);

        // Send message to all other parties
        sendProtocolMessage(MessageTypes.SIGN_R1A, round1aMsg, null, 1);

        // Store our message
        storeMessage(MessageTypes.SIGN_R1A, 1, protocolState.partyIndex, round1aMsg);

        sendProgress('signing', 1, 'Round 1a message sent, waiting for other parties...', 30);

        return { success: true, message: 'Signing Round 1a started' };

    } catch (error) {
        sendProgress('signing', 'error', `Signing initialization failed: ${error.message}`);
        throw error;
    }
}

// Handle incoming protocol messages from other parties
async function handleProtocolMessage(envelope) {
    try {
        const { type, payload, from, round, phase } = envelope;

        // Store the message
        storeMessage(type, round, from, payload);
        sendProgress(phase, round, `Received ${type} from party ${from}`, null);

        // Process the message based on type and current protocol state
        if (phase === 'keygen' && protocolState.phase === 'keygen') {
            await handleKeygenMessage(type, round, from, payload);
        } else if (phase === 'aux' && protocolState.phase === 'aux') {
            await handleAuxgenMessage(type, round, from, payload);
        } else if (phase === 'signing' && protocolState.phase === 'signing') {
            await handleSigningMessage(type, round, from, payload);
        } else {
            sendProgress(phase, round, `Ignoring message: wrong phase (current: ${protocolState.phase})`, null);
        }

    } catch (error) {
        sendProgress('error', 0, `Error handling protocol message: ${error.message}`);
    }
}

// Handle KeyGen messages
async function handleKeygenMessage(messageType, round, from, payload) {
    if (!protocolState.keygenProtocol) return;

    try {
        if (messageType === MessageTypes.KEYGEN_R1_COMMIT && round === 1) {
            // Check if we have all Round 1 commitments
            const commitmentsMap = getStoredMessages(MessageTypes.KEYGEN_R1_COMMIT, 1);
            const commitments = commitmentsMap.map(msg => msg.payload);

            console.log('[handleKeygenMessage] commitments', commitments);
            if (commitmentsMap.length === protocolState.numParties) {
                sendProgress('keygen', 2, 'All Round 1 commitments received, proceeding to Round 2', 50);

                // Generate Round 2 decommitment
                const decommitment = protocolState.keygenProtocol.round2_broad();
                sendProtocolMessage(MessageTypes.KEYGEN_R2_DECOMMIT, decommitment, null, 2);
                storeMessage(MessageTypes.KEYGEN_R2_DECOMMIT, 2, protocolState.partyIndex, decommitment);

                // Generate Round 2 sigmas
                const sigmas = protocolState.keygenProtocol.round2_uni();


                sigmas.forEach(sigma => {
                    const recipient = sigma.recipient.OneParty;
                    sendProtocolMessage(MessageTypes.KEYGEN_R2_SIGMA, sigma.msg.Round2Uni, recipient, 2);
                });

                sendProgress('keygen', 2, 'Round 2 messages sent', 60);
            }
        } else if (messageType === MessageTypes.KEYGEN_R2_DECOMMIT && round === 2) {
            // Check if we have all decommitments and sigmas
            const decommitmentsMap = getStoredMessages(MessageTypes.KEYGEN_R2_DECOMMIT, 2);
            const decommitments = decommitmentsMap.map(msg => msg.payload);
            const sigmasMap = getStoredMessages(MessageTypes.KEYGEN_R2_SIGMA, 2);
            const sigmas = sigmasMap.map(msg => msg.payload);

            if (decommitments.length === protocolState.numParties && sigmas.length >= protocolState.numParties - 1) {
                sendProgress('keygen', 3, 'All Round 2 messages received, proceeding to Round 3', 75);
                console.log('starting round 3');
                // Prepare data for Round 3
                const commitmentsData = prepareCommitmentsForProtocol(1);
                console.log('commitmentsData', commitmentsData);
                const decommitmentsData = prepareDecommitmentsForProtocol(2);
                console.log('decommitmentsData', decommitmentsData);
                const sigmasData = prepareSigmasForProtocol(2);
                console.log('sigmasData', sigmasData);

                console.log('commitmentsData', commitmentsData);
                console.log('decommitmentsData', decommitmentsData);
                console.log('sigmasData', sigmasData);

                // Generate Round 3 proof
                const proof = protocolState.keygenProtocol.round3(commitmentsData, decommitmentsData, sigmasData);
                sendProtocolMessage(MessageTypes.KEYGEN_R3_PROOF, proof, null, 3);
                storeMessage(MessageTypes.KEYGEN_R3_PROOF, 3, protocolState.partyIndex, proof);

                sendProgress('keygen', 3, 'Round 3 proof sent', 85);
            }
        } else if (messageType === MessageTypes.KEYGEN_R2_SIGMA && round === 2) {
            // Handle incoming σ-share messages - check if we can proceed to Round 3
            const decommitments = getStoredMessages(MessageTypes.KEYGEN_R2_DECOMMIT, 2);
            const sigmas = getStoredMessages(MessageTypes.KEYGEN_R2_SIGMA, 2);

            console.log(`Received σ-share from party ${from}. Decommitments: ${decommitments.length}/${protocolState.numParties}, Sigmas: ${sigmas.length}/${protocolState.numParties - 1}`);

            if (decommitments.length === protocolState.numParties && sigmas.length >= protocolState.numParties - 1) {
                sendProgress('keygen', 3, 'All Round 2 messages received, proceeding to Round 3', 75);

                // Prepare data for Round 3
                const commitmentsData = prepareCommitmentsForProtocol(1);
                const decommitmentsData = prepareDecommitmentsForProtocol(2);
                const sigmasData = prepareSigmasForProtocol(2);

                console.log('[handleKeygenMessage] commitmentsData', commitmentsData);
                console.log('[handleKeygenMessage] decommitmentsData', decommitmentsData);
                console.log('[handleKeygenMessage] sigmasData', sigmasData);

                // Generate Round 3 proof
                const proof = protocolState.keygenProtocol.round3(commitmentsData, decommitmentsData, sigmasData);
                sendProtocolMessage(MessageTypes.KEYGEN_R3_PROOF, proof, null, 3);
                storeMessage(MessageTypes.KEYGEN_R3_PROOF, 3, protocolState.partyIndex, proof);

                sendProgress('keygen', 3, 'Round 3 proof sent', 85);
            }
        } else if (messageType === MessageTypes.KEYGEN_R3_PROOF && round === 3) {
            // Check if we have all proofs
            const proofs = getStoredMessages(MessageTypes.KEYGEN_R3_PROOF, 3);
            if (proofs.length === protocolState.numParties) {
                sendProgress('keygen', 'final', 'All Round 3 proofs received, generating key share', 95);

                // Generate final key share
                const commitmentsData = prepareCommitmentsForProtocol(1);
                const decommitmentsData = prepareDecommitmentsForProtocol(2);
                const sigmasData = prepareSigmasForProtocol(2);
                const proofsData = prepareProofsForProtocol(3);

                console.log('[handleKeygenMessage] commitmentsData', commitmentsData);
                console.log('[handleKeygenMessage] decommitmentsData', decommitmentsData);
                console.log('[handleKeygenMessage] sigmasData', sigmasData);
                console.log('[handleKeygenMessage] proofsData', proofsData);

                protocolState.keyShare = protocolState.keygenProtocol.round_key_share(
                    commitmentsData, decommitmentsData, sigmasData, proofsData
                );

                sendProgress('keygen', 'complete', 'KeyGen completed successfully!', 100);

                // Automatically start AuxGen if we're in full pipeline mode
                setTimeout(() => {
                    console.log('start aux gen from keygen');
                    startAuxGen({ sessionId: protocolState.sessionId });
                }, 500);
            }
        }
    } catch (error) {
        console.log('error here', error);
        // sendProgress('keygen', 'error', `KeyGen error: ${error}`);
    }
}

// Handle AuxGen messages
async function handleAuxgenMessage(messageType, round, from, payload) {
    if (!protocolState.auxgenProtocol) return;

    setWorkerState(WorkerState.BUSY);
    try {
        if (messageType === MessageTypes.AUX_R1_COMMIT && round === 1) {
            const commitmentsMap = getStoredMessages(MessageTypes.AUX_R1_COMMIT, 1);
            const commitments = commitmentsMap.map(msg => msg.payload);
            console.log('[handleAuxgenMessage] commitments', commitments);

            if (commitments.length === protocolState.numParties) {
                sendProgress('auxgen', 2, 'All Round 1 commitments received, proceeding to Round 2', 50);

                // Set commitments and generate decommitment
                const commitmentsData = prepareCommitmentsForAux(1);
                console.log('[handleAuxgenMessage] commitmentsData', JSON.stringify(commitmentsData, null, 2));
                protocolState.auxgenProtocol.set_round1_commitments(commitmentsData);

                const decommitment = await protocolState.auxgenProtocol.round2_get_decommitment();

                sendProtocolMessage(MessageTypes.AUX_R2_DECOMMIT, decommitment, null, 2);
                storeMessage(MessageTypes.AUX_R2_DECOMMIT, 2, protocolState.partyIndex, decommitment);

                sendProgress('auxgen', 2, 'Round 2 decommitment sent', 60);
            }
        } else if (messageType === MessageTypes.AUX_R2_DECOMMIT && round === 2) {
            const decommitments = getStoredMessages(MessageTypes.AUX_R2_DECOMMIT, 2);
            if (decommitments.length === protocolState.numParties) {
                sendProgress('auxgen', 3, 'All Round 2 decommitments received, proceeding to Round 3', 75);

                // Set decommitments and generate Round 3 messages
                const decommitmentsData = prepareDecommitmentsForAux(2);

                console.log('[handleAuxgenMessage] decommitmentsData', JSON.stringify(decommitmentsData, null, 2));
                protocolState.auxgenProtocol.set_round2_decommitments(decommitmentsData);

                
                await protocolState.auxgenProtocol.validate_round2_decommitments();

                const round3Messages = await protocolState.auxgenProtocol.round3_create_messages();

                // Send Round 3 messages to appropriate recipients
                round3Messages.forEach(msgPair => {
                    const [recipientId, message] = msgPair;
                    sendProtocolMessage(MessageTypes.AUX_R3_PROOF, message, recipientId, 3);
                });

                sendProgress('auxgen', 3, 'Round 3 proofs sent', 85);
            }
        } else if (messageType === MessageTypes.AUX_R3_PROOF && round === 3) {
            // Collect Round 3 messages for finalization
            const round3Messages = getStoredMessages(MessageTypes.AUX_R3_PROOF, 3);
            const expectedMessages = protocolState.numParties - 1; // We don't send to ourselves

            if (round3Messages.length >= expectedMessages) {
                sendProgress('auxgen', 'final', 'All Round 3 proofs received, finalizing AuxGen', 95);

                // Set Round 3 messages and finalize
                const messagesData = prepareRound3MessagesForAux();
                protocolState.auxgenProtocol.set_round3_messages(messagesData);

                protocolState.auxInfo = await protocolState.auxgenProtocol.finalize();

                sendProgress('auxgen', 'complete', 'AuxGen completed successfully!', 100);

                // Automatically start Signing if we're in full pipeline mode
                setTimeout(() => {
                    startSigning({
                        sessionId: protocolState.sessionId,
                        message: "Hello, WebSocket Demo!"
                    });
                }, 500);
            }
        }
    } catch (error) {
        sendProgress('auxgen', 'error', `AuxGen error: ${JSON.stringify(error, null, 2)}`);
    }
    setWorkerState(WorkerState.IDLE);
}

// Handle Signing messages
async function handleSigningMessage(messageType, round, from, payload) {
    if (!protocolState.signingProtocol) return;

    try {
        if (messageType === MessageTypes.SIGN_R1A && round === 1) {
            const round1aMessages = getStoredMessages(MessageTypes.SIGN_R1A, 1);
            const signingParties = 2; // Simplified for demo

            if (round1aMessages.length === signingParties) {
                sendProgress('signing', 1, 'All Round 1a messages received, proceeding to Round 1b', 40);

                // Set Round 1a messages and generate Round 1b
                const messagesData = prepareMessagesForSigning(MessageTypes.SIGN_R1A, 1);
                protocolState.signingProtocol.set_round1a_messages(messagesData);

                const round1bMessages = protocolState.signingProtocol.round1b_generate_messages();

                // Send Round 1b messages to recipients
                round1bMessages.forEach(msgPair => {
                    const [recipientId, message] = msgPair;
                    sendProtocolMessage(MessageTypes.SIGN_R1B, message, recipientId, 1);
                });

                sendProgress('signing', 1, 'Round 1b messages sent', 50);
            }
        }
        // Continue with other signing rounds...
        // This would be expanded for a complete implementation

    } catch (error) {
        sendProgress('signing', 'error', `Signing error: ${error.message}`);
    }
}

// Message storage and retrieval helpers
function storeMessage(messageType, round, from, payload) {
    console.log('[storeMessage] messageType', messageType);
    console.log('[storeMessage] round', round);
    console.log('[storeMessage] from', from);
    console.log('[storeMessage] payload', payload);

    const key = `${messageType}_${round}`;
    if (!protocolState.receivedMessages.has(key)) {
        protocolState.receivedMessages.set(key, []);
    }
    protocolState.receivedMessages.get(key).push({ from, payload });
}

function getStoredMessages(messageType, round) {
    const key = `${messageType}_${round}`;
    const messages = protocolState.receivedMessages.get(key) || [];
    const uniqueMessages = messages.filter((msg, index, self) =>
        index === self.findIndex((t) => t.from === msg.from)
    );
    return uniqueMessages;
}

function prepareMessagesForProtocol(messageType, round, fieldName = 'messages') {
    const messages = getStoredMessages(messageType, round);
    const otherParties = Array.from({ length: protocolState.numParties }, (_, i) => i).filter(i => i !== protocolState.partyIndex);

    return {
        [fieldName]: messages.map(msg => msg.payload),
        ids: otherParties
    };
}

function prepareCommitmentsForAux(round) {
    const messages = getStoredMessages(MessageTypes.AUX_R1_COMMIT, round);
    const otherParties = Array.from({ length: protocolState.numParties }, (_, i) => i).filter(i => i !== protocolState.partyIndex);
    const excludeCommitments = otherParties.map(party => messages.find(commitment => commitment.from === party));

    return {
        commitments: excludeCommitments.map(msg => msg.payload),
        ids: otherParties
    };
}

// Specialized functions for different protocol phases
function prepareCommitmentsForProtocol(round) {
    const messages = getStoredMessages(MessageTypes.KEYGEN_R1_COMMIT, round);
    const otherParties = Array.from({ length: protocolState.numParties }, (_, i) => i).filter(i => i !== protocolState.partyIndex);
    const excludeCommitments = otherParties.map(party => messages.find(commitment => commitment.from === party));

    return {
        commitments: excludeCommitments.map(msg => msg.payload),
        ids: otherParties
    };
}

function prepareDecommitmentsForProtocol(round) {
    const messages = getStoredMessages(MessageTypes.KEYGEN_R2_DECOMMIT, round);
    const otherParties = Array.from({ length: protocolState.numParties }, (_, i) => i).filter(i => i !== protocolState.partyIndex);
    const excludeDecommitments = otherParties.map(party => messages.find(decommitment => decommitment.from === party));

    return {
        decommitments: excludeDecommitments.map(msg => msg.payload),
        ids: otherParties
    };
}

function prepareDecommitmentsForAux(round) {
    const messages = getStoredMessages(MessageTypes.AUX_R2_DECOMMIT, round);
    const otherParties = Array.from({ length: protocolState.numParties }, (_, i) => i).filter(i => i !== protocolState.partyIndex);
    const excludeDecommitments = otherParties.map(party => messages.find(decommitment => decommitment.from === party));

    return {
        decommitments: excludeDecommitments.map(msg => msg.payload),
        ids: otherParties
    };
}

function prepareSigmasForProtocol(round) {
    const sigmasMap = getStoredMessages(MessageTypes.KEYGEN_R2_SIGMA, round);
    const otherParties = Array.from({ length: protocolState.numParties }, (_, i) => i).filter(i => i !== protocolState.partyIndex);
    const excludeSigmas = otherParties.map(party => sigmasMap.find(sigma => sigma.from === party));

    return {
        sigmas: excludeSigmas.map(msg => msg.payload),
        ids: otherParties
    };
}

function prepareProofsForProtocol(round) {
    const otherParties = Array.from({ length: protocolState.numParties }, (_, i) => i).filter(i => i !== protocolState.partyIndex);
    const proofs = getStoredMessages(MessageTypes.KEYGEN_R3_PROOF, round);
    const excludeProofs = otherParties.map(party => proofs.find(proof => proof.from === party));

    return {
        sch_proof: excludeProofs.map(msg => msg.payload),
        ids: otherParties
    };
}

function prepareRound3MessagesForAux() {
    const messages = getStoredMessages(MessageTypes.AUX_R3_PROOF, 3);
    const otherParties = Array.from({ length: protocolState.numParties }, (_, i) => i).filter(i => i !== protocolState.partyIndex);
    const excludeMessages = otherParties.map(party => messages.find(message => message.from === party));

    return {
        messages: excludeMessages.map(msg => msg.payload),
        ids: otherParties
    };
}

function prepareMessagesForSigning(messageType, round) {
    const messages = getStoredMessages(messageType, round);
    const signingParties = [0, 1]; // Simplified for demo
    const otherParties = signingParties.filter(i => i !== protocolState.partyIndex);

    return {
        messages: messages.map(msg => msg.payload),
        ids: otherParties
    };
}

// Utility function to convert string to hex
function stringToHex(str) {
    return Array.from(str).map(c => c.charCodeAt(0).toString(16).padStart(2, '0')).join('');
}

// Handle messages from main thread
self.onmessage = async function (e) {
    const { type, data, messageId } = e.data;

    try {
        let result;

        switch (type) {
            case 'init':
                await initializeWasm();
                result = { success: true };
                break;

            case 'start_keygen':
                result = await startKeyGen(data);
                break;

            case 'start_aux':
                console.log('start aux gen from main thread');
                result = await startAuxGen(data);
                break;

            case 'start_signing':
                result = await startSigning(data);
                break;

            case 'handle_protocol_message':
                await handleProtocolMessage(data);
                result = { success: true };
                break;

            default:
                throw new Error(`Unknown message type: ${type}`);
        }

        if (messageId) {
            postMessage({
                type: 'response',
                data: result,
                messageId
            });
        }

    } catch (error) {
        if (messageId) {
            postMessage({
                type: 'error',
                data: { message: error.message, stack: error.stack },
                messageId
            });
        } else {
            sendProgress('error', 0, `Worker error: ${error.message}`);
        }
    }
};
