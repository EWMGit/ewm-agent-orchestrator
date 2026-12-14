"""One local CPU worker. No customer files or transcripts written to disk."""
import io
import json
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
import av
import numpy as np
from faster_whisper import WhisperModel

model = WhisperModel('/model', device='cpu', compute_type='int8',
                     cpu_threads=2, local_files_only=True)


def decode(data):
    # Limit decoded samples before allocating the full waveform.
    samples = []
    length = 0
    resampler = av.AudioResampler(format='s16', layout='mono', rate=16000)
    with av.open(io.BytesIO(data), options={'protocol_whitelist': 'pipe'}) as container:
        if not container.streams.audio:
            raise ValueError()
        for frame in container.decode(audio=0):
            frame.pts = None
            for chunk in resampler.resample(frame):
                length += chunk.samples
                if length > 120 * 16000:
                    raise OverflowError()
                samples.append(chunk.to_ndarray().reshape(-1))
    if length < 4000:
        raise ValueError()
    return np.concatenate(samples).astype(np.float32) / 32768.0


def recognize(data):
    segments, _ = model.transcribe(decode(data), language='it', beam_size=2,
                                   vad_filter=True, condition_on_previous_text=False)
    return ' '.join(s.text.strip() for s in segments).strip()


try:
    sample = recognize(Path('/prova.wav').read_bytes()).lower()
    status = 'passed' if 'preventivo' in sample and 'venerd' in sample else 'review'
except Exception:
    status = 'unavailable'


class Voice(BaseHTTPRequestHandler):
    timeout = 15

    def log_message(self, *args):
        pass

    def reply(self, body):
        payload = json.dumps(body).encode()
        self.send_response(200)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(payload)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(payload)

    def do_GET(self):
        if self.path != '/ready':
            return self.send_error(404)
        self.reply({'check': status})

    def do_POST(self):
        if status != 'passed':
            return self.send_error(503)
        try:
            size = int(self.headers.get('Content-Length', '0'))
            if self.path != '/voice' or not 1 <= size <= 1350000:
                return self.send_error(400)
            data = self.rfile.read(size)
            if len(data) != size:
                return self.send_error(400)
            text = recognize(data)
            if not text:
                return self.send_error(422)
        except OverflowError:
            return self.send_error(413)
        except Exception:
            return self.send_error(422)
        self.reply({'text': text})


HTTPServer(('0.0.0.0', 8080), Voice).serve_forever()
