"""usage: assemble_mac.py <outdir>  (Apple Silicon bundle from appsrc + icon; helpers named as packaging tools do)"""
import os, shutil, subprocess, plistlib, sys, json
out=sys.argv[1]; os.makedirs(out)
subprocess.run(['unzip','-q','/home/claude/desk/dl/electron-mac-arm64.zip','-d',out],check=True)
app=os.path.join(out,'Ink Saver.app'); os.rename(os.path.join(out,'Electron.app'),app)
res=os.path.join(app,'Contents','Resources')
for f in ('default_app.asar','electron.icns'):
    if os.path.exists(os.path.join(res,f)): os.remove(os.path.join(res,f))
shutil.copytree('/home/claude/desk/appsrc', os.path.join(res,'app'))
shutil.copy('/home/claude/desk/inksaver.icns', os.path.join(res,'inksaver.icns'))
pkg=json.load(open('/home/claude/desk/appsrc/package.json'))
pl=os.path.join(app,'Contents','Info.plist')
with open(pl,'rb') as f: info=plistlib.load(f)
info.update({'CFBundleName':'Ink Saver','CFBundleDisplayName':'Ink Saver','CFBundleIdentifier':'uk.rio.inksaver',
             'CFBundleShortVersionString':pkg['version'],'CFBundleVersion':str(pkg['shellVersion']),'CFBundleIconFile':'inksaver.icns',
             'LSApplicationCategoryType':'public.app-category.productivity'})
info.pop('CFBundleIconName',None)
with open(pl,'wb') as f: plistlib.dump(info,f)
fw=os.path.join(app,'Contents','Frameworks')
for h in sorted(x for x in os.listdir(fw) if x.endswith('.app')):
    hp=os.path.join(fw,h,'Contents','Info.plist')
    with open(hp,'rb') as f: hi=plistlib.load(f)
    hi['CFBundleExecutable']=h[:-4]
    with open(hp,'wb') as f: plistlib.dump(hi,f)
print('assembled', app, 'version', pkg['version'])
