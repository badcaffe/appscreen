#!/usr/bin/env python3
"""Dev server with cache disabled — plain http.server serves heuristic
caching headers that let the browser keep stale JS after edits."""
import http.server
import socketserver

class NoCacheHandler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store, must-revalidate')
        self.send_header('Pragma', 'no-cache')
        self.send_header('Expires', '0')
        super().end_headers()

    def log_message(self, *args):
        pass

if __name__ == '__main__':
    socketserver.TCPServer.allow_reuse_address = True
    with socketserver.TCPServer(('127.0.0.1', 8123), NoCacheHandler) as httpd:
        httpd.serve_forever()
