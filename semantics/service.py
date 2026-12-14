"""Private CPU-only sentence vectors. Never cache plaintext."""
from collections import OrderedDict
from hashlib import sha256
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import numpy as np
import onnxruntime as rt
from tokenizers import Tokenizer

options = rt.SessionOptions()
options.intra_op_num_threads = 1
options.inter_op_num_threads = 1
options.enable_cpu_mem_arena = False
session = rt.InferenceSession('/model/onnx/model_quantized.onnx', sess_options=options,
                              providers=['CPUExecutionProvider'])
tokenizer = Tokenizer.from_file('/model/tokenizer.json')
tokenizer.no_padding()
tokenizer.enable_truncation(max_length=256)
cache = OrderedDict()


def vector(text):
    key = sha256(text.encode()).digest()
    if key not in cache:
        ids = np.asarray([tokenizer.encode(text).ids], dtype=np.int64)
        fields = {'input_ids': ids, 'attention_mask': np.ones_like(ids),
                  'token_type_ids': np.zeros_like(ids)}
        result = session.run(None, {v.name: fields[v.name] for v in session.get_inputs()})[0]
        pooled = result[0].mean(axis=0)
        if pooled.shape != (384,):
            raise ValueError()
        cache[key] = (pooled / np.linalg.norm(pooled)).tolist()
        if len(cache) > 1024:
            cache.popitem(last=False)
    cache.move_to_end(key)
    return cache[key]


class Memory(BaseHTTPRequestHandler):
    timeout = 8

    def log_message(self, *args):
        pass

    def do_POST(self):
        try:
            size = int(self.headers.get('Content-Length', '0'))
            if not 0 < size <= 250000 or self.path != '/api/embed':
                return self.send_error(400)
            texts = json.loads(self.rfile.read(size))['input']
            if not isinstance(texts, list) or not 1 <= len(texts) <= 65:
                return self.send_error(400)
            if not all(isinstance(t, str) and len(t) <= 1000 for t in texts):
                return self.send_error(400)
            values = [vector(('passage: ' if i else 'query: ') + t)
                      for i, t in enumerate(texts)]
            payload = json.dumps({'embeddings': values}, allow_nan=False).encode()
        except Exception:
            return self.send_error(422)
        self.send_response(200)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(payload)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(payload)


HTTPServer(('0.0.0.0', 8080), Memory).serve_forever()
