#!/bin/bash

# CGGMP21 WebSocket Demo - LAN Quick Start Script
# This script starts both the WebSocket server and HTTP client server for LAN access

echo "🚀 CGGMP21 WebSocket Demo - LAN Setup"
echo "=================================="
echo ""

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

# Check if Node.js is installed
if ! command -v node &> /dev/null; then
    echo -e "${RED}❌ Node.js is not installed. Please install Node.js first.${NC}"
    exit 1
fi

echo -e "${BLUE}📦 Installing dependencies...${NC}"

# Install socket server dependencies
if [ -d "socket-server" ]; then
    echo "Installing WebSocket server dependencies..."
    cd socket-server && npm install && cd ..
else
    echo -e "${RED}❌ socket-server directory not found${NC}"
    exit 1
fi

echo ""
echo -e "${GREEN}✅ Dependencies installed${NC}"
echo ""

# Get the directory of this script
SCRIPT_DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )" &> /dev/null && pwd )"

echo -e "${YELLOW}🌐 Starting servers for LAN access...${NC}"
echo ""

# Function to start WebSocket server
start_websocket_server() {
    echo -e "${BLUE}Starting WebSocket relay server...${NC}"
    cd "$SCRIPT_DIR/socket-server"
    node main.js 8080 &
    WS_PID=$!
    echo "WebSocket server PID: $WS_PID"
    cd "$SCRIPT_DIR"
}

# Function to start HTTP client server
start_client_server() {
    echo -e "${BLUE}Starting HTTP client server...${NC}"
    cd "$SCRIPT_DIR/client"
    node serve-lan.js 8001 &
    HTTP_PID=$!
    echo "HTTP server PID: $HTTP_PID"
    cd "$SCRIPT_DIR"
}

# Start both servers
start_websocket_server
sleep 2
start_client_server
sleep 2

echo ""
echo -e "${GREEN}✅ Both servers are running!${NC}"
echo ""
echo -e "${YELLOW}📱 Next steps:${NC}"
echo "1. Note the LAN IP addresses shown above"
echo "2. On your mobile device, connect to the same WiFi network"
echo "3. Open browser and go to: http://[LAN-IP]:8001"
echo "4. Configure WebSocket URL to: ws://[LAN-IP]:8080"
echo "5. Set unique party indices and same session ID"
echo "6. Click 'Connect to Server' and start protocols!"
echo ""
echo -e "${BLUE}Press Ctrl+C to stop both servers${NC}"

# Function to cleanup when script is terminated
cleanup() {
    echo ""
    echo -e "${YELLOW}🛑 Shutting down servers...${NC}"
    if [ ! -z "$WS_PID" ]; then
        kill $WS_PID 2>/dev/null
        echo "WebSocket server stopped"
    fi
    if [ ! -z "$HTTP_PID" ]; then
        kill $HTTP_PID 2>/dev/null
        echo "HTTP server stopped"
    fi
    echo -e "${GREEN}✅ Cleanup complete${NC}"
    exit 0
}

# Set trap to cleanup on script termination
trap cleanup SIGINT SIGTERM

# Wait for both processes
wait
