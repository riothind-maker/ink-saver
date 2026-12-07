"""Ink Saver key manager.

State lives in keys_state.json (people, their storage secrets and every fortnight's key).
  python3 keys.py init "Rio"          create state with the first person
  python3 keys.py add "Name"          add a person
  python3 keys.py remove <id>         remove a person (their key stops working in new builds)
  python3 keys.py build               write keys_table.json (public check data) and keys_private.json
Scheme (must match the app's JavaScript):
  period p = floor((now - 2026-12-07T00:00Z) / 14 days)
  key      = 12 Crockford base32 chars, random per person per period
  verify   = sha256("ink-verify|p|KEY").hex()[:24]
  wrap     = storage_secret XOR sha256("ink-wrap|p|KEY")
"""
import json, os, secrets, sys, hashlib, datetime

STATE = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'keys_state.json')
ALPHA = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
PERIODS = 78  # 3 years of fortnights
ANCHOR = datetime.datetime(2026, 12, 7, tzinfo=datetime.timezone.utc)


def new_key():
    return ''.join(secrets.choice(ALPHA) for _ in range(12))


def load():
    with open(STATE) as f:
        return json.load(f)


def save(st):
    with open(STATE, 'w') as f:
        json.dump(st, f, indent=1)


def new_person(st, name):
    pid = 'p' + secrets.token_hex(3)
    st['people'].append({'id': pid, 'name': name, 'sk': secrets.token_hex(32),
                         'keys': [new_key() for _ in range(PERIODS)]})
    return pid


def build(st):
    periods = []
    for p in range(PERIODS):
        rows = []
        for person in st['people']:
            k = person['keys'][p]
            h = hashlib.sha256(f'ink-verify|{p}|{k}'.encode()).hexdigest()[:24]
            ks = hashlib.sha256(f'ink-wrap|{p}|{k}'.encode()).digest()
            w = bytes(a ^ b for a, b in zip(bytes.fromhex(person['sk']), ks)).hex()
            rows.append([h, w])
        rows.sort()  # order says nothing about who is who
        periods.append(rows)
    table = {'anchor': '2026-12-07', 'days': 14, 'periods': periods}
    with open('keys_table.json', 'w') as f:
        json.dump(table, f, separators=(',', ':'))
    priv = {'anchor': '2026-12-07', 'days': 14,
            'people': [{'id': x['id'], 'name': x['name'], 'keys': x['keys']} for x in st['people']]}
    # owner vault: every slot's keys, encrypted with the master password (PBKDF2 + AES-GCM)
    pw_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'master_password.txt')
    if os.path.exists(pw_path):
        from cryptography.hazmat.primitives.ciphers.aead import AESGCM
        import base64
        pw = open(pw_path).read().strip()
        salt, iv = secrets.token_bytes(16), secrets.token_bytes(12)
        iters = 600000
        k = hashlib.pbkdf2_hmac('sha256', pw.encode(), salt, iters, 32)
        plain = json.dumps({'owner': st.get('owner', 'Rio'), 'slots': [{'name': x['name'], 'keys': x['keys']} for x in st['people']]}, separators=(',', ':')).encode()
        ct = AESGCM(k).encrypt(iv, plain, None)
        b64 = lambda b: base64.b64encode(b).decode()
        table['vault'] = {'salt': b64(salt), 'iter': iters, 'iv': b64(iv), 'ct': b64(ct)}
        with open('keys_table.json', 'w') as f:
            json.dump(table, f, separators=(',', ':'))
    with open('keys_private.json', 'w') as f:
        json.dump(priv, f, separators=(',', ':'))
    return table


if __name__ == '__main__':
    cmd = sys.argv[1]
    if cmd == 'init':
        if os.path.exists(STATE):
            sys.exit('state exists')
        st = {'people': []}
        print(new_person(st, sys.argv[2]))
        save(st)
    elif cmd == 'add':
        st = load(); print(new_person(st, sys.argv[2])); save(st)
    elif cmd == 'remove':
        st = load(); st['people'] = [x for x in st['people'] if x['id'] != sys.argv[2]]; save(st)
    elif cmd == 'build':
        t = build(load()); print('periods', len(t['periods']), 'slots', len(t['periods'][0]), 'vault', 'vault' in t)
