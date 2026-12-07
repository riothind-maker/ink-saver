import json
st=json.load(open('keys_state.json'))
data={'anchor':'2026-12-07','days':14,'people':st['people'],'master':open('master_password.txt').read().strip()}  # full state, so keys can be extended or people added later
s=open('keys_page.html').read().replace('/*PRIV*/',json.dumps(data,separators=(',',':')).replace('<','\\u003c'))
open('keys_private_page.html','w').write(s); print(len(s))
