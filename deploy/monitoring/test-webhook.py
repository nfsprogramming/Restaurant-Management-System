#!/usr/bin/env python3
"""
Test webhook receiver for Alertmanager verification.
Runs locally to receive and verify alert notifications.
"""
import json
import time
import threading
from http.server import HTTPServer, BaseHTTPRequestHandler

log_lock = threading.Lock()
log_file = "deploy/monitoring/webhook.log"

def log_msg(msg):
    with log_lock:
        timestamp = time.strftime('%H:%M:%S')
        line = f"[{timestamp}] {msg}\n"
        print(line.strip())
        with open(log_file, "a") as f:
            f.write(line)

class AlertHandler(BaseHTTPRequestHandler):
    received_alerts = []
    received_resolved = []

    def do_POST(self):
        content_length = int(self.headers.get('Content-Length', 0))
        body = self.rfile.read(content_length).decode('utf-8')
        
        log_msg(f"POST {self.path} - Content-Length: {content_length}")
        log_msg(f"Headers: {dict(self.headers)}")
        log_msg(f"Body: {body[:500]}")
        
        try:
            alerts = json.loads(body)
        except json.JSONDecodeError as e:
            log_msg(f"JSON decode error: {e}")
            self.send_response(400)
            self.end_headers()
            return

        log_msg(f"Received {len(alerts)} alert(s)")
        for alert in alerts:
            status = alert.get('status', 'unknown')
            alertname = alert.get('labels', {}).get('alertname', 'unknown')
            severity = alert.get('labels', {}).get('severity', 'unknown')
            starts_at = alert.get('startsAt', '')
            ends_at = alert.get('endsAt', '')
            log_msg(f"  - {alertname} [{severity}] status={status} starts={starts_at} ends={ends_at}")
            
            if status == 'firing':
                self.received_alerts.append(alert)
            elif status == 'resolved':
                self.received_resolved.append(alert)

        self.send_response(200)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Connection', 'close')
        self.end_headers()
        self.wfile.write(b'{"status":"ok"}')
        log_msg("Response sent: 200 OK")

    def do_GET(self):
        if self.path == '/alerts':
            self.send_response(200)
            self.send_header('Content-Type', 'application/json')
            self.end_headers()
            response = {
                "firing": self.received_alerts,
                "resolved": self.received_resolved
            }
            self.wfile.write(json.dumps(response).encode())
        else:
            self.send_response(404)
            self.end_headers()

    def log_message(self, format, *args):
        log_msg(f"HTTP: {format % args}")

def run_server(port=9094):
    # Clear log file
    open(log_file, "w").close()
    server = HTTPServer(('0.0.0.0', port), AlertHandler)
    log_msg(f"Test receiver listening on http://0.0.0.0:{port}")
    server.serve_forever()

if __name__ == '__main__':
    import sys
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 9094
    run_server(port)