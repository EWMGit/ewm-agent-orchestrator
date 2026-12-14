"""Single worker, no audio files, no outbound network."""
import io
import json
from http.server import BaseHTTPRequestHandler, HTTPServer
from faster_whisper import WhisperModel

model = WhisperModel('/model', device='cpu', compute_type='int8',
                     cpu_threads=2, local_files_only=True)


class Voice(BaseHTTPRequestHandler):
    timeout = 15

    def log_message(self, *args):
        pass

    def do_POST(self):
        try:
            size = int(self.headers.get('Content-Length', '0'))
            if self.path != '/voice' or not 1 <= size <= 1350000:
                return self.send_error(400)
            data = self.rfile.read(size)
            if len(data) != size:
                return self.send_error(400)
            segments, info = model.transcribe(io.BytesIO(data), language='it',
                                               beam_size=2, vad_filter=True,
                                               condition_on_previous_text=False)
            if info.duration > 120:
                return self.send_error(413)
            text = ' '.join(s.text.strip() for s in segments).strip()
            if not text:
                return self.send_error(422)
            payload = json.dumps({'text': text}).encode()
        except Exception:
            return self.send_error(422)
        self.send_response(200)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(payload)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(payload)


HTTPServer(('0.0.0.0', 8080), Voice).serve_forever()
