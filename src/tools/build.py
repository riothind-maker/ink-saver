import json, sys
VER=int(sys.argv[1]) if len(sys.argv)>1 else 2
s=open('app.html').read()
eng=open('engine.js').read(); assert '</script' not in eng
keys=open('keys_table.json').read().replace('<','\\u003c')
pptxlib=open('/home/claude/vend/node_modules/pptxgenjs/dist/pptxgen.bundle.js').read(); docxlib=open('/home/claude/vend/node_modules/docx/dist/index.iife.js').read()
assert '</script' not in pptxlib+docxlib
ziplib=open('/home/claude/vend/node_modules/jszip/dist/jszip.min.js').read()
prevlib=open('/home/claude/vend/officeprev.min.js').read()
assert '</script' not in prevlib
assert '</script' not in ziplib
hosted=s.replace('/*PREVLIB*/',prevlib).replace('/*ZIPLIB*/',ziplib).replace('/*PPTXLIB*/',pptxlib).replace('/*DOCXLIB*/',docxlib).replace('/*ENGINE*/',eng).replace('/*KEYS*/',keys).replace('/*APPVER*/0',str(VER))
open('index.html','w').write(hosted.replace('\ufffd','\\uFFFD'))  # the artifact host refuses a literal U+FFFD; in JS strings the escape is identical
lib=open('/opt/npm-tools/node_modules/pdf-lib/dist/pdf-lib.min.js').read()
pjs=open('/home/claude/vend/node_modules/pdfjs-dist/build/pdf.min.js').read()
wrk=open('/home/claude/vend/node_modules/pdfjs-dist/build/pdf.worker.min.js').read()
st=hosted.replace('<script src="https://cdnjs.cloudflare.com/ajax/libs/pdf-lib/1.17.1/pdf-lib.min.js"></script>','<script>\n'+lib+'\n</script>')
st=st.replace('<script src="https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js"></script>','<script>\n'+pjs+'\n</script>\n<script type="text/plain" id="pdfworker">\n'+wrk+'\n</script>')
assert st.count('<script src=')==0
open('Ink Saver.html','w').write(st)
print('version',VER,'hosted',len(hosted),'standalone',len(st))
