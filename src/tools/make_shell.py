"""Write appsrc/package.json and copy the app HTML in. usage: make_shell.py <appsrc dir> <content html> <content version> <updateBase> <releasesUrl>"""
import json, sys, shutil, os
d, html, cver, base, rel = sys.argv[1], sys.argv[2], int(sys.argv[3]), sys.argv[4], sys.argv[5]
pub=open('/home/claude/work/updates/update_public_key.pem').read()
pkg={"name":"ink-saver","productName":"Ink Saver","version":f"1.{cver}.0","description":"Turns coloured text black and removes pictures and backgrounds from PDFs to save printer ink.",
     "main":"main.js","author":"Rio Thind","shellVersion":2,"contentVersion":cver,"updateBase":base,"releasesUrl":rel,"updatePublicKey":pub}
json.dump(pkg,open(os.path.join(d,'package.json'),'w'),indent=1)
shutil.copy(html, os.path.join(d,'index.html'))
print('shell 2, content', cver, 'base', base or '(none)')
