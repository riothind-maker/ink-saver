"""Sign an Ink Saver content update.
usage: make_update.py <html file> <version> <min shell version> <notes> <outdir>
writes <outdir>/ink-saver-<version>.html and <outdir>/update.json"""
import sys, json, hashlib, base64, shutil, os
from cryptography.hazmat.primitives import serialization
src, ver, minshell, notes, out = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]), sys.argv[4], sys.argv[5]
os.makedirs(out, exist_ok=True)
fname = f'ink-saver-{ver}.html'
shutil.copy(src, os.path.join(out, fname))
data = open(src, 'rb').read()
sha = hashlib.sha256(data).hexdigest()
msg = f'inksaver-update\n{ver}\n{fname}\n{sha}\n{minshell}\n{notes}'.encode()
key = serialization.load_pem_private_key(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'update_signing_key.pem'), 'rb').read(), None)
sig = base64.b64encode(key.sign(msg)).decode()
json.dump({'version': ver, 'file': fname, 'sha256': sha, 'minShell': minshell, 'notes': notes, 'sig': sig}, open(os.path.join(out, 'update.json'), 'w'), indent=1)
print('update', ver, fname, sha[:12], len(data))
