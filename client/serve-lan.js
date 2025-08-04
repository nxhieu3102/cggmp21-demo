#!/usr/bin/env node
/**
 * Simple HTTP server for serving CGGMP21 browser party on LAN
 * Serves static files (HTML, JS, WASM) with proper CORS headers
 */

import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { networkInterfaces } from 'os';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = parseInt(process.argv[2] || '8001', 10);

// MIME type mapping
const mimeTypes = {
  '.html': 'text/html',
  '.js': 'application/javascript',
  '.mjs': 'application/javascript',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
  '.css': 'text/css',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};

/** Get local network IP addresses */
function getLocalIPs() {
  const interfaces = networkInterfaces();
  const addresses = [];
  
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name]) {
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

function log(message) {
  console.log(`[${new Date().toISOString()}] ${message}`);
}

const server = http.createServer((req, res) => {
  // Log every request
  log(`📥 Incoming request: ${req.method} ${req.url} from ${req.socket.remoteAddress}`);
  
  // Handle CORS
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  
  if (req.method === 'OPTIONS') {
    res.writeHead(200);
    res.end();
    return;
  }

  // Safe, relative path construction
  const reqPath = req.url.split('?')[0];          // ignore query-string  
  const relPath = reqPath === '/'
        ? 'index.html'
        : reqPath.replace(/^\/+/, '');             // drop leading "/"
  const filePath = path.join(__dirname, relPath);  // <dir>/<file>
  
  log(`🔍 Path construction: ${req.url} → ${reqPath} → ${relPath} → ${filePath}`);
  
  // Security: prevent directory traversal
  if (!filePath.startsWith(__dirname)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  // Check if file exists
  fs.access(filePath, fs.constants.F_OK, (err) => {
    if (err) {
      res.writeHead(404);
      res.end('Not Found');
      return;
    }

    // Get file stats
    fs.stat(filePath, (err, stats) => {
      if (err || !stats.isFile()) {
        res.writeHead(404);
        res.end('Not Found');
        return;
      }

      // Determine content type
      const ext = path.extname(filePath).toLowerCase();
      const contentType = mimeTypes[ext] || 'application/octet-stream';

      // Set headers
      res.setHeader('Content-Type', contentType);
      
      // Special headers for WASM files
      if (ext === '.wasm') {
        res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
        res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
      }

      // Stream the file (with error handling)
      const readStream = fs.createReadStream(filePath);
      readStream.on('error', (err) => {
        res.writeHead(500);
        res.end('Internal Server Error');
        log(`❌ Read error for ${filePath}: ${err.message}`);
      });
      readStream.pipe(res);
      
      // Log the request
      log(`${req.method} ${req.url} -> ${contentType}`);
    });
  });
});

server.listen(PORT, '0.0.0.0', () => {
  const localIPs = getLocalIPs();
  
  log('🌐 CGGMP21 Browser Party HTTP Server');
  log(`📂 Serving files from: ${__dirname}`);
  log(`🚀 Server listening on all interfaces (port ${PORT})`);
  log('');
  log('📍 Client accessible on:');
  log(`   • Local: http://localhost:${PORT}`);
  log(`   • Local: http://127.0.0.1:${PORT}`);
  
  if (localIPs.length > 0) {
    log('   • LAN addresses:');
    localIPs.forEach(({ name, address }) => {
      log(`     - http://${address}:${PORT} (${name})`);
    });
    log('');
    log('📱 For mobile/LAN devices, use one of the LAN addresses above');
    log('🔥 Make sure your firewall allows connections on this port');
  } else {
    log('⚠️  No LAN addresses found - server only accessible locally');
  }
  
  log('');
  log('💡 Configuration tips for mobile:');
  log('   • Use LAN IP address for WebSocket server URL');
  log('   • Make sure both devices are on the same network');
  log('   • Check firewall settings on both devices');
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    log(`❌ Port ${PORT} is already in use. Try a different port:`);
    log(`   node serve-lan.js ${PORT + 1}`);
  } else {
    log(`❌ Server error: ${err.message}`);
  }
});
