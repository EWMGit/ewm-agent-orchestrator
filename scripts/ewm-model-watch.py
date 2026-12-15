"""Publish only the presence of the local LM Studio LLM worker. No prompts or model names."""
import json
import os
import socket
import time
from pathlib import Path


def loaded():
    uid = os.getuid()
    for entry in Path('/proc').iterdir():
        if not entry.name.isdigit():
            continue
        try:
            if entry.stat().st_uid != uid or (entry / 'comm').read_text().strip() != 'llama-server':
                continue
            parent = (entry / 'stat').read_text().rsplit(')', 1)[1].split()[1]
            if (Path('/proc') / parent / 'comm').read_text().strip() == 'llmster':
                return True
        except (FileNotFoundError, ProcessLookupError, PermissionError):
            continue
    return False


if __name__ == '__main__':
    if socket.gethostname().split('.')[0] != 'ewm-server-02':
        raise SystemExit(1)
    directory = Path.home() / '.ewm-commercial'
    os.umask(0o077)
    temp = directory / '.lm-state.tmp'
    previous = None
    while True:
        current = loaded()
        if current != previous or time.monotonic() - stamp >= 8:
            temp.write_text(json.dumps({'loaded': current, 'at': int(time.time())}))
            temp.replace(directory / 'lm-state.json')
            previous = current
            stamp = time.monotonic()
        time.sleep(2)
