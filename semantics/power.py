"""Private control plane. Exiting the worker releases all native model allocations."""
from http.server import BaseHTTPRequestHandler, HTTPServer
import subprocess
import sys
import socket

worker = None


class Power(BaseHTTPRequestHandler):
    timeout = 5

    def log_message(self, *args):
        pass

    def do_POST(self):
        global worker
        if self.path not in ('/sleep', '/wake'):
            return self.send_error(404)
        if worker and worker.poll() is not None:
            worker = None
        if self.path == '/sleep':
            if worker:
                worker.terminate()
                try:
                    worker.wait(timeout=3)
                except subprocess.TimeoutExpired:
                    worker.kill()
                    worker.wait(timeout=2)
                worker = None
            state = b'idle'
        else:
            if worker is None:
                worker = subprocess.Popen([sys.executable, '/service.py'])
            try:
                with socket.create_connection(('127.0.0.1', 8080), timeout=1):
                    state = b'ready'
            except OSError:
                state = b'starting'
        self.send_response(200)
        self.send_header('Content-Length', str(len(state)))
        self.end_headers()
        self.wfile.write(state)


HTTPServer(('0.0.0.0', 8081), Power).serve_forever()
