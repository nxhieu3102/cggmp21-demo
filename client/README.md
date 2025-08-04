# CGGMP21 Browser Party - WebSocket Demo

## 🌐 Overview

This is the browser party implementation for the CGGMP21 WebSocket demo. It provides a modern web interface that connects to a WebSocket relay server and participates in threshold signature protocols with the Rust server party.

## ✨ Features

- **🎨 Modern UI**: Beautiful, responsive interface with real-time progress tracking
- **⚡ Web Workers**: Heavy cryptographic computations run in background without blocking UI
- **🔌 WebSocket Integration**: Real-time communication with relay server and other parties  
- **📊 Progress Tracking**: Live progress bars and detailed protocol logging
- **🛡️ Robust Error Handling**: Graceful fallbacks and comprehensive error reporting
- **📱 Mobile Friendly**: Responsive design works on desktop and mobile devices

## 🚀 Quick Start

### 1. Build the WASM Module

From the `cggmp21-wasm` directory:

```bash
# Build the WASM package
wasm-pack build --target web --out-dir pkg

# Or use the build script if available
./build.sh
```

### 2. Start a Web Server

The browser party must be served over HTTP/HTTPS due to WASM and Web Worker requirements:

#### Option A: LAN-Ready Node.js Server (Recommended for Mobile)
```bash
# From the demo/client directory
cd cggmp21-wasm/demo/client

# Start LAN-accessible server
npm start
# or
node serve-lan.js 8001

# Alternative port if 8001 is busy
npm run start:alt
```

#### Option B: Local-Only Servers
```bash
# Python 3
python -m http.server 8001

# Or Python 2  
python -m SimpleHTTPServer 8001

# Or Node.js http-server
npx http-server -p 8001

# Or any other static file server
```

### 3. Open in Browser

**For Local Access:**
- Navigate to: `http://localhost:8001`

**For LAN/Mobile Access:**
- The LAN server will display available IP addresses in the console
- Use one of the LAN addresses on your mobile device (e.g., `http://192.168.1.100:8001`)

### 4. Configure Connection

1. **WebSocket URL**: Set to your relay server (default: `ws://127.0.0.1:8080`)
2. **Session ID**: Must match other parties (default: `demo-session-123`)
3. **Party Index**: Choose unique party index (browser typically uses `0`)
4. **Protocol Settings**: Configure number of parties and threshold

### 5. Connect and Execute Protocols

1. Click "Connect to Server" to establish WebSocket connection
2. Use protocol controls to start KeyGen, AuxGen, or Signing
3. Or click "Full Pipeline" to run complete CGGMP21 protocol
4. Watch real-time progress and protocol logs

## 🏗️ Architecture

### File Structure

```
demo/client/
├── index.html          # Main UI with modern styling
├── index.js            # WebSocket and UI management 
├── worker.js           # Web Worker for CGGMP21 protocols
├── README.md           # This documentation
└── ../pkg/             # WASM bindings (generated)
```

### Component Overview

1. **Main Thread (`index.js`)**:
   - WebSocket connection management
   - UI updates and user interactions
   - Message envelope handling
   - Progress tracking and logging

2. **Web Worker (`worker.js`)**:
   - Heavy CGGMP21 cryptographic computations
   - Protocol state management
   - Message processing and generation
   - Progress reporting

3. **UI (`index.html`)**:
   - Modern, responsive interface
   - Real-time progress visualization
   - Connection status indicators
   - Protocol controls and configuration

## 📱 LAN & Mobile Setup

### Complete Setup for Mobile/LAN Devices

Follow these steps to use your phone or other LAN devices as browser parties:

#### Step 1: Start the WebSocket Server for LAN
```bash
# From the socket-server directory
cd cggmp21-wasm/demo/socket-server
npm run start:lan

# The server will display LAN IP addresses like:
# 📍 Server accessible on:
#    • LAN addresses:
#      - ws://192.168.1.100:8080 (Wi-Fi)
```

#### Step 2: Start the Client Server for LAN
```bash
# From the client directory
cd cggmp21-wasm/demo/client
npm start

# The server will display LAN IP addresses like:
# 📍 Client accessible on:
#    • LAN addresses:
#      - http://192.168.1.100:8001 (Wi-Fi)
```

#### Step 3: Configure Your Mobile Device
1. **Connect to the same WiFi network** as your computer
2. **Open browser** on your mobile device (Chrome, Safari, Firefox, etc.)
3. **Navigate** to the LAN address from Step 2 (e.g., `http://192.168.1.100:8001`)
4. **Configure WebSocket URL** to the LAN address from Step 1 (e.g., `ws://192.168.1.100:8080`)
5. **Set Party Index** to a unique value (e.g., Party 0 for mobile, Party 1 for desktop)
6. **Set Session ID** to match other parties (default: `demo-session-123`)

#### Step 4: Test the Connection
1. Click **"Connect to Server"** on your mobile device
2. You should see "Connected" status with green indicator
3. Start protocols from either device
4. Watch real-time protocol execution across devices!

### Troubleshooting LAN Setup

**Connection Issues:**
- Ensure both devices are on the same WiFi network
- Check firewall settings on your computer
- Try disabling VPN if active
- Use `ipconfig` (Windows) or `ifconfig` (Mac/Linux) to verify IP addresses

**Browser Compatibility:**
- iOS Safari: ✅ Full support
- Android Chrome: ✅ Full support  
- Mobile Firefox: ✅ Full support
- iOS Chrome: ✅ Full support

**Performance Tips:**
- Use WiFi 5GHz for better performance
- Keep devices close to router for stable connection
- Close other apps on mobile for better performance

## 🔧 Configuration Options

### WebSocket Settings

- **URL**: WebSocket relay server address
- **Session ID**: Unique identifier for protocol session
- **Party Index**: This party's index in the protocol
- **Reconnection**: Automatic reconnection with exponential backoff

### Protocol Settings

- **Number of Parties**: Total participants (2-3 supported)
- **Threshold**: Minimum parties needed for signing
- **Reliable Broadcast**: Enable/disable reliable broadcast checks
- **Message to Sign**: Custom message for signing demo

### Performance Options

- **Web Workers**: Automatic detection and fallback
- **Precompute Tables**: Enable for faster Paillier operations
- **Progress Reporting**: Real-time protocol progress updates

## 📋 Protocol Flow

### Complete Pipeline

1. **🔑 KeyGen Phase**:
   - Round 1: Generate and exchange commitments
   - Round 2: Broadcast decommitments and send sigma shares
   - Round 3: Generate and verify Schnorr proofs
   - Final: Create threshold key shares

2. **⚙️ AuxGen Phase**:
   - Round 1: Generate auxiliary commitments
   - Round 2: Exchange decommitments and Paillier parameters
   - Round 3: Generate zero-knowledge proofs
   - Final: Create auxiliary information

3. **✍️ Signing Phase**:
   - Round 1a: Generate broadcast messages
   - Round 1b: Generate P2P messages
   - Rounds 2-4: Multi-round signing protocol
   - Final: Generate and verify signatures

## 🌐 WebSocket Message Format

All messages follow the standardized JSON envelope format:

```json
{
  "sid": "session-id",
  "phase": "keygen|aux|signing",
  "round": 1,
  "from": 0,
  "to": 1,
  "type": "KeyGen.R1Commit",
  "payload": { ... }
}
```

### Message Types

- **KeyGen**: `KeyGen.R1Commit`, `KeyGen.R2Decommit`, `KeyGen.R2Sigma`, `KeyGen.R3Proof`
- **AuxGen**: `Aux.R1Commit`, `Aux.R2Decommit`, `Aux.R3Proof`
- **Signing**: `Sign.R1a`, `Sign.R1b`, `Sign.R2`, `Sign.R3`, `Sign.R4Partial`
- **Control**: `Control.StartPhase`, `Control.Progress`, `Control.Error`

## 🔍 Troubleshooting

### Common Issues

1. **WASM Not Loading**:
   - Ensure WASM package is built: `wasm-pack build --target web`
   - Check browser console for module loading errors
   - Verify files are served over HTTP/HTTPS (not `file://`)

2. **Web Worker Fails**:
   - Check browser Web Worker support
   - Verify module import paths are correct
   - Browser will automatically fallback to main thread

3. **WebSocket Connection Issues**:
   - Verify relay server is running and accessible
   - Check CORS settings if connecting to different domain
   - Ensure WebSocket URL format is correct (`ws://` or `wss://`)

4. **Protocol Execution Errors**:
   - Check that all parties use the same session ID
   - Verify party indices are unique across participants
   - Ensure proper protocol phase ordering (KeyGen → AuxGen → Signing)

### Debug Mode

Enable verbose logging by opening browser developer tools. All protocol messages and state changes are logged to the console with detailed timestamps and context.

## 🎯 Next Steps

- **Multi-Party Support**: Extend to support more than 2 parties
- **Advanced Protocols**: Add hierarchical threshold and other variants
- **Performance Optimization**: Add more precompute table options
- **UI Enhancements**: Additional visualization and monitoring features
- **Mobile App**: Native mobile app using the same WASM core

## 🤝 Integration

This browser party is designed to work seamlessly with:

- **Rust Server Party**: Native binary for server-side participation
- **WebSocket Relay Server**: Message routing and session management
- **Other Browser Instances**: Multi-browser testing and demos
- **Native Mobile Apps**: Using same WASM and protocol core

## 📚 References

- [CGGMP21 Paper](https://ia.cr/2021/060)
- [WebAssembly Documentation](https://webassembly.org/)
- [Web Workers API](https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API)
- [WebSocket API](https://developer.mozilla.org/en-US/docs/Web/API/WebSocket)

---

**🎉 Ready to revolutionize threshold signatures in the browser!** 
