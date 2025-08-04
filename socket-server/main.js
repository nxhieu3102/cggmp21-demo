#!/usr/bin/env node
/**
 * CGGMP21 WebSocket Message Router
 * --------------------------------
 * Pure Node.js relay server (no cryptography).  It forwards JSON envelopes
 * between connected parties based on the `sid`, `from`, and `to` fields.
 *
 * Usage:  node main.js [port]
 * Default port = 8080.  Requires npm package `ws`.
 */

import { WebSocketServer } from 'ws';
import http from 'http';
import { networkInterfaces } from 'os';

const PORT = parseInt(process.argv[2] || '8080', 10);

/** @typedef {import('ws').WebSocket} WebSocket */

/** @type {Map<string, Session>} */
const sessions = new Map();

/** Number of envelopes to keep for replay */
const MAX_BACKLOG = 1000;

/**
 * @typedef {Object} Envelope  CGGMP21 JSON envelope (see WEBSOCKET_DEMO_PLAN.md §1)
 * @property {string} sid
 * @property {string} phase
 * @property {number} round
 * @property {number} from
 * @property {number|null} to
 * @property {string} type
 * @property {any} payload
 */

/**
 * @typedef {Object} ClientInfo
 * @property {WebSocket} ws
 * @property {number} partyIndex
 */

/**
 * @typedef {Object} ProtocolState
 * @property {string} currentPhase
 * @property {number} currentRound
 * @property {Map<string, Map<number, Envelope[]>>} phaseMessages - phase -> round -> messages
 * @property {Set<number>} activeParties - parties that have participated
 */

/**
 * @typedef {Object} Session
 * @property {Map<number, ClientInfo>} clients
 * @property {Envelope[]} backlog
 * @property {ProtocolState} protocol
 */

/** Simple colour log helper */
function log(msg, ...rest) {
  console.log(`[${new Date().toISOString()}] ${msg}`, ...rest);
}

/** Get local network IP addresses */
function getLocalIPs() {
  const interfaces = networkInterfaces();
  const addresses = [];
  
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name]) {
      // Skip internal (i.e. 127.0.0.1) and non-IPv4 addresses
      if (iface.family === 'IPv4' && !iface.internal) {
        addresses.push({
          name: name,
          address: iface.address
        });
      }
    }
  }
  
  return addresses;
}

// Create HTTP server (optional, allows health-check and status)
const server = http.createServer((req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('ok');
  } else if (req.url === '/status') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    const status = {
      sessions: Array.from(sessions.entries()).map(([sid, session]) => ({
        sessionId: sid,
        clientCount: session.clients.size,
        connectedParties: Array.from(session.clients.keys()),
        protocolPhase: session.protocol.currentPhase,
        protocolRound: session.protocol.currentRound,
        activeParties: Array.from(session.protocol.activeParties),
        storedMessages: Object.fromEntries(
          Array.from(session.protocol.phaseMessages.entries()).map(([phase, rounds]) => [
            phase,
            Object.fromEntries(
              Array.from(rounds.entries()).map(([round, messages]) => [round, messages.length])
            )
          ])
        )
      }))
    };
    res.end(JSON.stringify(status, null, 2));
  } else {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not Found');
  }
});

const wss = new WebSocketServer({ server });

wss.on('connection', (ws) => {
  /** @type {string|undefined} */
  let attachedSid;
  /** @type {number|undefined} */
  let partyIndex;

  log('🔌 client connected');

  ws.on('message', (data) => {
    let envelope;
    try {
      envelope = JSON.parse(data.toString());
    } catch (err) {
      log('❌ invalid JSON from client');
      return;
    }

    const { sid, from, to } = /** @type {Envelope} */ (envelope);

    // First message: treat as registration
    if (!attachedSid) {
      attachedSid = sid;
      partyIndex = from;

      const session = sessions.get(sid) || createSession(sid);
      session.clients.set(partyIndex, { ws, partyIndex });

      // Replay protocol messages to catch up the new party
      replayProtocolMessages(session, partyIndex, ws);

      // replay backlog to new client (for backward compatibility)
      session.backlog.forEach((env) => {
        if (shouldDeliver(env, partyIndex)) {
          ws.send(JSON.stringify(env));
        }
      });

      log(`🎉 registered client as party ${partyIndex} in session ${sid}`);
      
      // Log current protocol state
      const { protocol } = session;
      if (protocol.currentPhase !== 'idle') {
        log(`📊 protocol state: ${protocol.currentPhase}.R${protocol.currentRound}, active parties: [${Array.from(protocol.activeParties).join(', ')}]`);
      }
    }

    routeEnvelope(envelope);
  });

  ws.on('close', () => {
    if (attachedSid && partyIndex !== undefined) {
      const session = sessions.get(attachedSid);
      if (session) {
        session.clients.delete(partyIndex);
        log(`⚠️  party ${partyIndex} disconnected from ${attachedSid} (protocol: ${session.protocol.currentPhase}.R${session.protocol.currentRound})`);
        
        // Log remaining parties
        const remainingParties = Array.from(session.clients.keys());
        if (remainingParties.length > 0) {
          log(`👥 remaining parties in ${attachedSid}: [${remainingParties.join(', ')}]`);
        }
        
        if (session.clients.size === 0) {
          // Log protocol summary before cleanup
          const storedMessageCount = Array.from(session.protocol.phaseMessages.values()).reduce(
            (total, rounds) => total + Array.from(rounds.values()).reduce(
              (roundTotal, messages) => roundTotal + messages.length, 0
            ), 0
          );
          log(`🗑️  session ${attachedSid} removed (no clients) - stored ${storedMessageCount} protocol messages`);
          sessions.delete(attachedSid);
        }
      }
    }
  });
});

server.listen(PORT, '0.0.0.0', () => {
  const localIPs = getLocalIPs();
  
  log(`🚀 CGGMP21 WebSocket relay server listening on all interfaces (port ${PORT})`);
  log(`📦 Features: protocol message storage & replay for late-joining parties`);
  log('');
  log('📍 Server accessible on:');
  log(`   • Local: ws://localhost:${PORT}`);
  log(`   • Local: ws://127.0.0.1:${PORT}`);
  
  if (localIPs.length > 0) {
    log('   • LAN addresses:');
    localIPs.forEach(({ name, address }) => {
      log(`     - ws://${address}:${PORT} (${name})`);
    });
    log('');
    log('📱 For mobile/LAN devices, use one of the LAN addresses above');
    log('🔥 Make sure your firewall allows connections on this port');
  } else {
    log('⚠️  No LAN addresses found - server only accessible locally');
  }
  
  log('');
  log('🌐 Web endpoints:');
  log(`   • Status: http://localhost:${PORT}/status`);
  log(`   • Health: http://localhost:${PORT}/health`);
  
  if (localIPs.length > 0) {
    log('   • LAN Status endpoints:');
    localIPs.forEach(({ address }) => {
      log(`     - http://${address}:${PORT}/status`);
    });
  }
});

/**
 * @param {string} sid
 * @returns {Session}
 */
function createSession(sid) {
  const session = { 
    clients: new Map(), 
    backlog: [],
    protocol: {
      currentPhase: 'idle',
      currentRound: 0,
      phaseMessages: new Map(),
      activeParties: new Set()
    }
  };
  sessions.set(sid, session);
  log(`📋 created new session ${sid} with protocol state tracking`);
  return session;
}

/**
 * Forward envelope to appropriate clients & add to backlog.
 * @param {Envelope} env
 */
function routeEnvelope(env) {
  const session = sessions.get(env.sid) || createSession(env.sid);

  // Update protocol state
  updateProtocolState(session, env);

  // Store message in protocol-specific storage
  storeProtocolMessage(session, env);

  // store in backlog (for backward compatibility)
  session.backlog.push(env);
  if (session.backlog.length > MAX_BACKLOG) session.backlog.shift();

  // broadcast/unicast
  const deliver = (clientInfo) => {
    if (clientInfo.ws.readyState === clientInfo.ws.OPEN) {
      clientInfo.ws.send(JSON.stringify(env));
    }
  };

  if (env.to == null) {
    // broadcast to all (except sender who already has it)
    session.clients.forEach((ci) => {
      if (ci.partyIndex !== env.from) deliver(ci);
    });
    log(`📡 broadcast ${env.phase}.R${env.round} from party ${env.from} (${env.type})`);
  } else {
    const ci = session.clients.get(env.to);
    if (ci) {
      deliver(ci);
      log(`📤 unicast ${env.phase}.R${env.round} from party ${env.from} to party ${env.to} (${env.type})`);
    } else {
      log(`📭 queued ${env.phase}.R${env.round} for offline party ${env.to} (${env.type})`);
    }
  }
}

/**
 * Update session protocol state based on incoming message
 * @param {Session} session
 * @param {Envelope} env
 */
function updateProtocolState(session, env) {
  const { protocol } = session;
  
  // Track active parties (for all message types)
  protocol.activeParties.add(env.from);
  
  // Skip protocol state updates for control messages
  if (env.phase === 'idle' || env.phase === 'control' || env.type.startsWith('Control.')) {
    return;
  }
  
  // Update current phase and round if this message advances the protocol
  if (env.phase !== protocol.currentPhase) {
    protocol.currentPhase = env.phase;
    protocol.currentRound = env.round;
    log(`🔄 session ${env.sid}: protocol phase changed to ${env.phase}.R${env.round}`);
  } else if (env.phase === protocol.currentPhase && env.round > protocol.currentRound) {
    protocol.currentRound = env.round;
    log(`🔄 session ${env.sid}: protocol round advanced to ${env.phase}.R${env.round}`);
  }
}

/**
 * Store message in protocol-specific storage organized by phase and round
 * @param {Session} session
 * @param {Envelope} env
 */
function storeProtocolMessage(session, env) {
  const { protocol } = session;
  
  // Skip control messages and idle state
  if (env.phase === 'idle' || env.phase === 'control' || env.type.startsWith('Control.')) {
    return;
  }
  
  // Initialize phase storage if needed
  if (!protocol.phaseMessages.has(env.phase)) {
    protocol.phaseMessages.set(env.phase, new Map());
    log(`📦 initialized storage for phase ${env.phase}`);
  }
  
  const phaseStorage = protocol.phaseMessages.get(env.phase);
  
  // Initialize round storage if needed
  if (!phaseStorage.has(env.round)) {
    phaseStorage.set(env.round, []);
    log(`📦 initialized storage for ${env.phase}.R${env.round}`);
  }
  
  // Store the message
  phaseStorage.get(env.round).push(env);
  log(`💾 stored ${env.type} from party ${env.from} in ${env.phase}.R${env.round}`);
}

/**
 * Replay stored protocol messages to a newly joined party
 * @param {Session} session
 * @param {number} partyIndex
 * @param {WebSocket} ws
 */
function replayProtocolMessages(session, partyIndex, ws) {
  const { protocol } = session;
  
  // If no active protocol, nothing to replay
  if (protocol.currentPhase === 'idle' || protocol.phaseMessages.size === 0) {
    log(`📭 no protocol messages to replay for party ${partyIndex}`);
    return;
  }
  
  let totalReplayed = 0;
  
  // Replay messages from all phases in order: keygen, aux, signing
  const phaseOrder = ['keygen', 'aux', 'signing'];
  
  for (const phase of phaseOrder) {
    if (!protocol.phaseMessages.has(phase)) continue;
    
    const phaseStorage = protocol.phaseMessages.get(phase);
    const rounds = Array.from(phaseStorage.keys()).sort((a, b) => a - b);
    
    for (const round of rounds) {
      const messages = phaseStorage.get(round);
      
      for (const env of messages) {
        // Only replay messages that this party should receive
        if (shouldReplayMessage(env, partyIndex)) {
          if (ws.readyState === ws.OPEN) {
            ws.send(JSON.stringify(env));
            totalReplayed++;
          }
        }
      }
    }
  }
  
  log(`🔄 replayed ${totalReplayed} protocol messages to party ${partyIndex} (current: ${protocol.currentPhase}.R${protocol.currentRound})`);
}

/**
 * Determine if a stored protocol message should be replayed to a newly joined party
 * @param {Envelope} env
 * @param {number} partyIndex
 */
function shouldReplayMessage(env, partyIndex) {
  // Don't replay party's own messages back to them
  if (env.from === partyIndex) {
    return false;
  }
  
  // Replay broadcast messages (to === null)
  if (env.to === null) {
    return true;
  }
  
  // Replay unicast messages directed to this party
  if (env.to === partyIndex) {
    return true;
  }
  
  return false;
}

/**
 * Determine if backlog envelope should be replayed to newly joined party.
 * @param {Envelope} env
 * @param {number} party
 */
function shouldDeliver(env, party) {
  return env.to === null || env.to === party;
}
