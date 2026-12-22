const assert = require('assert/strict')
const fs = require('fs'), os = require('os'), path = require('path')
const childProcess = require('child_process')
// Every call is bounded: a helper that hangs fails the run with a timeout
// instead of stalling it. A call may still pass a timeout of its own.
const spawnSync=(command,args,options)=>childProcess.spawnSync(command,args,{timeout:30000,...options})
const {loadStore}=require('../bin/store')
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'omarchyform-files-'))
try {
  const boards=path.join(dir,'boards'),trash=path.join(dir,'trash'),outside=path.join(dir,'outside')
  for (const d of [boards,trash,outside]) fs.mkdirSync(d)
  const run=(...args)=>spawnSync('bash',[path.join(__dirname,'../BoardFiles.sh'),...args],{encoding:'utf8'})
  fs.writeFileSync(path.join(trash,'old'),'old')
  fs.writeFileSync(path.join(boards,'a.json'),'new')
  assert.notEqual(run('move',trash,'old',boards,'a.json').status,0)
  assert.equal(fs.readFileSync(path.join(trash,'old'),'utf8'),'old')
  fs.mkdirSync(path.join(boards,'folder'))
  fs.mkdirSync(path.join(trash,'folder'))
  assert.notEqual(run('move',trash,'folder',boards,'folder').status,0)
  assert.equal(fs.existsSync(path.join(boards,'folder/folder')),false)
  assert.equal(run('move',trash,'old',boards,'nested/restored.json').status,0)
  assert.equal(fs.readFileSync(path.join(boards,'nested/restored.json'),'utf8'),'old')
  fs.symlinkSync(outside,path.join(boards,'escape'))
  fs.writeFileSync(path.join(trash,'another'),'keep')
  assert.notEqual(run('move',trash,'another',boards,'bad\nname.json').status,0)
  assert.notEqual(run('move',trash,'another',boards,'escape/board.json').status,0)
  assert.notEqual(run('purge',trash,'../boards').status,0)
  fs.symlinkSync(boards,path.join(trash,'link'))
  assert.notEqual(run('purge',trash,'link').status,0)
  assert.equal(fs.existsSync(path.join(boards,'a.json')),true)
  assert.equal(run('check',boards,'escape/a.json').status,3)
  assert.equal(run('check',boards,'a.json').status,0)
  assert.equal(run('check',boards,'not-yet/new.json').status,0)
  const snapshot = run('snapshot', path.join(boards, 'a.json'), path.join(dir, 'snapshot.lock'), boards)
  assert.equal(snapshot.status, 0)
  const split = snapshot.stdout.indexOf('\n')
  assert.equal(snapshot.stdout.slice(0, split), run('revision', path.join(boards, 'a.json')).stdout)
  assert.equal(snapshot.stdout.slice(split + 1), 'new', 'snapshot carries exact bytes with their revision')
  assert.notEqual(run('snapshot', path.join(boards, 'escape/a.json'), path.join(dir, 'snapshot.lock'), boards).status, 0)
  // A board larger than a board may be is refused by its size, before any of
  // it is read: exit 5, as for a picture.
  const heavy = path.join(boards, 'heavy.json')
  fs.writeFileSync(heavy, '')
  fs.truncateSync(heavy, 33554433)
  assert.equal(run('check', boards, 'heavy.json').status, 5)
  const heavySnapshot = run('snapshot', heavy, path.join(dir, 'snapshot.lock'), boards)
  assert.equal(heavySnapshot.status, 5)
  assert.equal(heavySnapshot.stdout, '', 'and nothing of it is passed on')
  fs.truncateSync(heavy, 33554432)
  assert.equal(run('check', boards, 'heavy.json').status, 0, 'exactly the limit is not')
  const fits = spawnSync('bash', [path.join(__dirname, '../BoardFiles.sh'), 'snapshot', heavy,
    path.join(dir, 'snapshot.lock'), boards], { maxBuffer: 64 * 1048576 })
  assert.equal(fits.status, 0)
  assert.equal(fits.stdout.length - fits.stdout.indexOf(10) - 1, 33554432, 'and all of it is passed on')
  fs.unlinkSync(heavy)
  // A symlinked root is where the user keeps their data, not an escape.
  const linkedBoards=path.join(dir,'linked-boards'),linkedBackups=path.join(dir,'linked-backups')
  fs.mkdirSync(path.join(dir,'backups'))
  fs.symlinkSync(boards,linkedBoards)
  fs.symlinkSync(path.join(dir,'backups'),linkedBackups)
  assert.equal(spawnSync('bash',[path.join(__dirname,'../BoardFiles.sh'),'commit',
    path.join(linkedBoards,'a.json'),path.join(linkedBackups,'a.json.bak'),
    path.join(dir,'locks','linked.lock'),'-',linkedBoards,linkedBackups],
    {encoding:'utf8',input:'through a linked root\0'}).status,0)
  assert.equal(fs.readFileSync(path.join(dir,'backups/a.json.bak'),'utf8'),'new','the version it replaced')
  assert.equal(fs.readFileSync(path.join(boards,'a.json'),'utf8'),'through a linked root')
  fs.writeFileSync(path.join(boards,'a.json'),'new')
  assert.equal(run('purge',trash,'another').status,0)
  const staged=path.join(dir,'staged.json')
  // Staged by the shell with its own umask, as FileView writes it.
  fs.writeFileSync(staged,'{"version":4,"items":[]}',{mode:0o644}); fs.chmodSync(staged,0o644)
  const first=run('publish',boards,'untitled',staged)
  assert.equal(first.status,0)
  assert.equal(first.stdout,'untitled.json')
  assert.equal(fs.statSync(path.join(boards,'untitled.json')).mode&0o777,0o600,'an imported board is private from the moment it has a name')
  fs.writeFileSync(staged,'second')
  const second=run('publish',boards,'untitled',staged)
  assert.equal(second.status,0)
  assert.equal(second.stdout,'untitled-2.json')
  assert.equal(JSON.parse(fs.readFileSync(path.join(boards,'untitled.json'))).version,4)
  fs.writeFileSync(staged,'export')
  assert.notEqual(run('export',staged,path.join(boards,'a.json'),boards).status,0)
  assert.equal(fs.readFileSync(path.join(boards,'a.json'),'utf8'),'new')
  assert.equal(fs.existsSync(staged),false,'a refused export leaves no copy of the board behind')
  fs.writeFileSync(staged,'export')
  assert.equal(run('export',staged,path.join(outside,'copy.json'),boards).status,0)
  assert.equal(fs.readFileSync(path.join(outside,'copy.json'),'utf8'),'export')

  // Pasting an image: the clipboard chooses the format, the script chooses the
  // name and the folder. A stub wl-paste stands in for the compositor.
  const images=path.join(dir,'images'),stubs=path.join(dir,'stubs')
  for (const d of [images,stubs]) fs.mkdirSync(d)
  fs.writeFileSync(path.join(stubs,'wl-paste'),
    '#!/usr/bin/env bash\nfor a in "$@"; do [[ $a == --list-types ]] && { printf \'%s\\n\' "$FAKE_TYPES"; exit 0; }; done\nif [[ -n ${FAKE_FILE:-} ]]; then cat "$FAKE_FILE"; else printf \'%s\' "$FAKE_BYTES"; fi\n')
  fs.chmodSync(path.join(stubs,'wl-paste'),0o755)
  const paste=(types,bytes,root,name,file)=>spawnSync('bash',
    [path.join(__dirname,'../BoardFiles.sh'),'clipimage',root,name],
    {encoding:'utf8',env:{...process.env,PATH:stubs+':'+process.env.PATH,FAKE_TYPES:types,FAKE_BYTES:bytes,
      FAKE_FILE:file===undefined?'':file}})

  assert.equal(paste('text/plain','hello',images,'paste-1').status,4,'no picture on the clipboard is not a failure')
  assert.deepEqual(fs.readdirSync(images),[],'and nothing is left behind')

  const clipPixels=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGP4z8AARAwQCgAf7gP9i18U1AAAAABJRU5ErkJggg==','base64')
  const clipFile=path.join(dir,'clipboard.png')
  fs.writeFileSync(clipFile,clipPixels)
  const png=paste('text/plain\nimage/png','',images,'paste-1',clipFile)
  assert.equal(png.status,0)
  assert.equal(png.stdout,'paste-1.png')
  assert.deepEqual(fs.readFileSync(path.join(images,'paste-1.png')),clipPixels)
  assert.equal(paste('image/jpeg','',images,'paste-2',clipFile).stdout,'paste-2.png','actual bytes decide the format')
  assert.equal(paste('image/png','OTHERBYTES',images,'invalid').status,8)
  // A picture whose header stops before its size is refused where it lands, as
  // the aggregate check refuses it, rather than kept as one nothing draws.
  const clipCut=path.join(dir,'clipboard-cut.png')
  fs.writeFileSync(clipCut,clipPixels.subarray(0,18))
  assert.equal(paste('image/png','',images,'paste-cut',clipCut).status,10,'a header that does not say how large it is')
  assert.equal(fs.existsSync(path.join(images,'paste-cut.png')),false,'and nothing lands')
  assert.equal(paste('image/png','',images,'paste-1',clipFile).status,6)
  assert.deepEqual(fs.readFileSync(path.join(images,'paste-1.png')),clipPixels)

  const pasteText=(file)=>spawnSync('bash',[path.join(__dirname,'../BoardFiles.sh'),'cliptext',dir],
    {encoding:'utf8',maxBuffer:2*1024*1024,env:{...process.env,PATH:stubs+':'+process.env.PATH,FAKE_FILE:file}})
  const clipTextFile=path.join(dir,'clipboard.txt')
  fs.writeFileSync(clipTextFile,'<b>literal</b>\nsecond line')
  assert.equal(pasteText(clipTextFile).stdout,'<b>literal</b>\nsecond line')
  fs.writeFileSync(clipTextFile,'x'.repeat(1048576))
  assert.equal(pasteText(clipTextFile).stdout.length,1048576)
  fs.appendFileSync(clipTextFile,'x')
  assert.equal(pasteText(clipTextFile).status,5)
  assert.equal(pasteText(clipTextFile).stdout,'','oversized text is never partially pasted')

  // An empty clipboard read must not leave a zero-byte image on the board.
  assert.equal(paste('image/png','',images,'paste-3').status,4)
  assert.equal(fs.existsSync(path.join(images,'paste-3.png')),false)

  for (const bad of ['../escape','a/b','.hidden','-dash'])
    assert.notEqual(paste('image/png','X',images,bad).status,0,bad)
  assert.deepEqual(fs.readdirSync(images).sort(),['paste-1.png','paste-2.png'],'no strays, no temporaries')

  // Copying out: a stub wl-copy records what it was handed, so the real
  // clipboard is never touched by a test run.
  fs.writeFileSync(path.join(stubs,'wl-copy'),
    '#!/usr/bin/env bash\nprintf \'%s\\n\' "$*" > "$COPY_LOG"\ncat >> "$COPY_LOG"\n')
  fs.chmodSync(path.join(stubs,'wl-copy'),0o755)
  const copyLog=path.join(dir,'copied.txt')
  const copy=(...args)=>spawnSync('bash',[path.join(__dirname,'../BoardFiles.sh'),...args],
    {encoding:'utf8',env:{...process.env,PATH:stubs+':'+process.env.PATH,COPY_LOG:copyLog}})

  const copyText=input=>spawnSync('bash',[path.join(__dirname,'../BoardFiles.sh'),'clipcopy'],
    {encoding:'utf8',input,env:{...process.env,PATH:stubs+':'+process.env.PATH,COPY_LOG:copyLog}})
  for (const text of ['two\nlines\n\n', '--help', '秘密 🔒 \"quoted\" $HOME', 'x'.repeat(262144), '']) {
    assert.equal(copyText(text).status,0)
    assert.equal(fs.readFileSync(copyLog,'utf8'),'--type text/plain\n'+text,
      'wl-copy is told it is plain text, and gets the exact text on stdin')
  }
  assert.equal(copy('clipcopy','legacy argument').status,2,'the argv interface is refused')

  const pixels=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGP4z8AARAwQCgAf7gP9i18U1AAAAABJRU5ErkJggg==','base64')
  fs.writeFileSync(path.join(images,'copy-me.png'),pixels)
  fs.writeFileSync(path.join(images,'not-a-picture.png'),'plain text')
  assert.equal(copy('clipcopyimage',images,'copy-me.png').status,0)
  assert.match(fs.readFileSync(copyLog,'utf8'),/--type image\/png/,'the type is read from the bytes')
  assert.equal(copy('clipcopyimage',images,'not-a-picture.png').status,4,'a file that is not a picture is refused')
  for (const bad of ['../escape.png','sub/dir.png'])
    assert.notEqual(copy('clipcopyimage',images,bad).status,0,bad)

  // Dropping a file in: the path is untrusted, the type comes from the content,
  // and the destination name is ours.
  const source=path.join(dir,'source')
  fs.mkdirSync(source)
  // A real two-pixel PNG, so `file` recognises it the way it will in earnest.
  const pngBytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGP4z8AARAwQCgAf7gP9i18U1AAAAABJRU5ErkJggg==','base64')
  fs.writeFileSync(path.join(source,'shot.png'),pngBytes)
  fs.writeFileSync(path.join(source,'notes.txt'),'this is not a picture')
  fs.writeFileSync(path.join(source,'lying.png'),'still not a picture')
  const drop=(name,file)=>run('importimage',images,name,path.join(source,file))

  const firstDrop=drop('drop-1','shot.png')
  assert.equal(firstDrop.status,0)
  assert.equal(firstDrop.stdout,'drop-1.png','the caller is told the name it got')
  assert.deepEqual(fs.readFileSync(path.join(images,'drop-1.png')),pngBytes,'the bytes arrive unchanged')

  // A board must never be given a picture name until both the bytes and
  // their final directory entry have been confirmed.
  fs.writeFileSync(path.join(stubs,'sync'),
    '#!/usr/bin/env bash\n[[ $1 == -- ]] || exit 99\n' +
    'if [[ -d $2 ]]; then [[ $FAIL_SYNC != directory ]]; else [[ $FAIL_SYNC != file ]]; fi\n',
    {mode:0o700})
  for (const fail of ['file','directory']) {
    const name='unsynced-'+fail
    const result=spawnSync('bash',[path.join(__dirname,'../BoardFiles.sh'),'importimage',
      images,name,path.join(source,'shot.png')],{encoding:'utf8',
      env:{...process.env,PATH:stubs+':'+process.env.PATH,FAIL_SYNC:fail}})
    assert.notEqual(result.status,0)
    assert.equal(result.stdout,'')
    const target=path.join(images,name+'.png')
    assert.equal(fs.existsSync(target),fail==='directory','file sync comes before publication')
    if (fail==='directory') {
      assert.deepEqual(fs.readFileSync(target),pngBytes)
      fs.unlinkSync(target)
    }
  }
  fs.unlinkSync(path.join(stubs,'sync'))

  // A name already taken is never written over, and says so with a code of its
  // own rather than depending on how this coreutils version reports it.
  fs.writeFileSync(path.join(source,'other.png'),Buffer.concat([pngBytes,Buffer.from([0])]))
  assert.equal(drop('drop-1','other.png').status,6,'the name is taken')
  assert.deepEqual(fs.readFileSync(path.join(images,'drop-1.png')),pngBytes,'the first one still stands')

  assert.equal(drop('drop-2','notes.txt').status,4,'a text file is not an image')
  assert.equal(drop('drop-3','lying.png').status,4,'and neither is one that says it is')
  assert.equal(fs.existsSync(path.join(images,'drop-3.png')),false)

  // The extension follows the content, not the name it arrived under.
  fs.copyFileSync(path.join(source,'shot.png'),path.join(source,'mislabelled.jpg'))
  assert.equal(drop('drop-4','mislabelled.jpg').stdout,'drop-4.png','content decides the extension')

  // The name is the caller's, and still held to the names an image may carry.
  for (const bad of ['../escape','a/b','.hidden','-dash'])
    assert.notEqual(drop(bad,'shot.png').status,0,bad)
  assert.equal(fs.existsSync(path.join(dir,'escape.png')),false,'nothing lands outside the folder')

  // Too large to sit on a board is refused before anything is copied.
  fs.writeFileSync(path.join(source,'huge.png'),Buffer.concat([pngBytes,Buffer.alloc(33554433-pngBytes.length)]))
  assert.equal(drop('drop-5','huge.png').status,5,'a distinct code, so the message can differ')
  assert.equal(fs.existsSync(path.join(images,'drop-5.png')),false)

  // A picture is a picture however it arrived, so the clipboard is held to the
  // same limit. Checked here because the oversize fixture is written once.
  assert.equal(paste('image/png','',images,'paste-4',path.join(source,'huge.png')).status,5)
  assert.equal(fs.existsSync(path.join(images,'paste-4.png')),false)

  assert.equal(run('importimage',images,'drop-6',path.join(source,'absent.png')).status,4,'a path that is not there')
  assert.equal(run('importimage',images,'drop-7',source).status,4,'a directory is not a file')
  for (const bad of ['../escape','a/b','.hidden','-dash'])
    assert.notEqual(drop(bad,'shot.png').status,0,bad)

  // The coordinated write: under a lock, and only onto the revision the writer
  // last saw. Two writers that both read the same version is the whole point —
  // the second one has to be told rather than win by arriving later.
  const board=path.join(boards,'coordinated.json')
  const lock=path.join(dir,'locks','coordinated.lock')
  const backup=path.join(dir,'backups','coordinated.json.bak')
  // The board itself goes in on stdin: one process does the whole write, so
  // there is no half-written file of ours to leave behind.
  const commit=(text,expected)=>spawnSync('bash',
    [path.join(__dirname,'../BoardFiles.sh'),'commit',board,backup,lock,expected,boards,path.join(dir,'backups')],
    {encoding:'utf8',input:text+'\0'})

  const wrote1=commit('one','')
  assert.equal(wrote1.status,0,'nothing there yet is the empty revision')
  assert.equal(fs.readFileSync(board,'utf8'),'one')
  assert.ok(wrote1.stdout.length>0,'and it answers with the revision it wrote')
  assert.equal(fs.existsSync(backup),false,'with nothing to keep the first time')

  const wrote2=commit('two',wrote1.stdout)
  assert.equal(wrote2.status,0)
  assert.equal(fs.readFileSync(board,'utf8'),'two')
  assert.equal(fs.readFileSync(backup,'utf8'),'one','the version it replaced is kept')
  assert.notEqual(wrote2.stdout,wrote1.stdout,'and the revision moves')

  // The stale write: the second writer read revision one and is still holding
  // it while someone else has moved the file on.
  const stale=commit('three',wrote1.stdout)
  assert.equal(stale.status,7,'a distinct code, so the caller can ask a person')
  assert.equal(fs.readFileSync(board,'utf8'),'two','and nothing was written')
  assert.equal(stale.stdout,wrote2.stdout,'it says what is there now')
  assert.deepEqual(fs.readdirSync(boards).filter(f=>f.startsWith('.omarchyform-')),[],
    'the refused content is not left lying in the boards folder')

  // `-` is the explicit overwrite: someone was asked and chose this version.
  const forced=commit('four','-')
  assert.equal(forced.status,0)
  assert.equal(fs.readFileSync(board,'utf8'),'four')
  assert.equal(fs.readFileSync(backup,'utf8'),'two','which still keeps what it replaced')

  // The same revision the commit answered with is what `check` reports, so a
  // board opened and a board written agree about what version they are on.
  const seen=run('check',boards,'coordinated.json')
  assert.equal(seen.status,0)
  assert.equal(seen.stdout,forced.stdout,'check and commit speak the same revision')
  assert.equal(run('revision',board).stdout,forced.stdout)
  assert.equal(run('revision',path.join(boards,'not-here.json')).stdout,'','and nothing has no revision')
  // Asked before a file is read into memory, so an absurd one can be refused
  // without being loaded.
  assert.equal(Number(run('filesize',board).stdout),fs.statSync(board).size)
  assert.equal(run('filesize',path.join(boards,'not-here.json')).stdout,'0')
  // An import is read once, by the helper, and no further than a board may
  // be: a size asked first and a read made afterwards could disagree.
  assert.equal(run('read',board).stdout,fs.readFileSync(board,'utf8'))
  assert.equal(run('read',path.join(boards,'not-here.json')).stdout,'','nothing there reads as nothing')
  assert.equal(run('read',boards).stdout,'','and so does a folder')
  const fifo=path.join(dir,'import.fifo')
  assert.equal(spawnSync('mkfifo',[fifo]).status,0)
  const piped=run('read',fifo)
  assert.equal(piped.status,0,'a FIFO does not hold the helper at open')
  assert.equal(piped.stdout,'')
  const MAX_BOARD_BYTES=loadStore().MAX_BOARD_BYTES
  const oversize=path.join(dir,'oversize.json')
  fs.writeFileSync(oversize,'')
  fs.truncateSync(oversize,MAX_BOARD_BYTES+1)
  const refusedRead=run('read',oversize)
  assert.equal(refusedRead.status,5,'larger than a board is refused')
  assert.equal(refusedRead.stdout,'','with none of it read out')
  fs.truncateSync(oversize,MAX_BOARD_BYTES)
  const readAtLimit=spawnSync('bash',[path.join(__dirname,'../BoardFiles.sh'),'read',oversize],{encoding:'utf8',maxBuffer:MAX_BOARD_BYTES+1024})
  assert.equal(readAtLimit.status,0)
  assert.equal(Buffer.byteLength(readAtLimit.stdout),MAX_BOARD_BYTES,'exactly the limit is read whole')
  fs.unlinkSync(oversize)

  // And the same thing for real: two writers that both read the same revision,
  // started together. The lock decides which goes first; the revision check
  // decides that the other one is stale. Without the lock both could see the
  // revision they expected before either had written.
  const script=path.join(__dirname,'../BoardFiles.sh')
  const backupsDir=path.join(dir,'backups')
  const racer=(text,out)=>
    `printf '%s\\0' ${JSON.stringify(text)} | bash ${JSON.stringify(script)} commit ${JSON.stringify(board)} `
    + `${JSON.stringify(backup)} ${JSON.stringify(lock)} ${JSON.stringify(run('revision',board).stdout)} `
    + `${JSON.stringify(boards)} ${JSON.stringify(backupsDir)} >${JSON.stringify(out)} 2>&1; `
    + `echo $? >${JSON.stringify(out + '.code')}`
  const outA=path.join(dir,'race-a'),outB=path.join(dir,'race-b')
  spawnSync('bash',['-c',`{ ${racer('racer A',outA)} ; } & { ${racer('racer B',outB)} ; } & wait`])
  const codes=[outA,outB].map(f=>Number(fs.readFileSync(f+'.code','utf8').trim()))
  assert.deepEqual(codes.slice().sort((x,y)=>x-y),[0,7],'exactly one of the two got through')
  const winner=codes[0]===0?'racer A':'racer B'
  assert.equal(fs.readFileSync(board,'utf8'),winner,'and the file holds that one, whole')
  assert.equal(fs.readFileSync(backup,'utf8'),'four','with the version it replaced kept')

  // Larger than a board is opened at, it is not written: it could not be read
  // back. Nothing of it is left behind, and the board there stays.
  const heavyText='x'.repeat(33554433)
  const tooLarge=commit(heavyText,run('revision',board).stdout)
  assert.equal(tooLarge.status,5)
  assert.equal(fs.readFileSync(board,'utf8'),winner,'the board there is untouched')
  assert.equal(fs.readFileSync(backup,'utf8'),'four','and so is its backup')
  assert.deepEqual(fs.readdirSync(boards).filter(f=>f.startsWith('.omarchyform-')),[],'and nothing staged is left')
  const atLimit=commit(heavyText.slice(1),run('revision',board).stdout)
  assert.equal(atLimit.status,0,'exactly the limit is written')
  assert.equal(fs.statSync(board).size,33554432)

  // The rules the old backup step had, kept: a path through a symlink is
  // refused before anything is written.
  const behindLink=spawnSync('bash',[path.join(__dirname,'../BoardFiles.sh'),'commit',
    path.join(boards,'escape/a.json'),backup,lock,'-',boards,path.join(dir,'backups')],{encoding:'utf8',input:'x\0'})
  assert.equal(behindLink.status,3)

  // A copy saved to share carries its pictures inside it, so the bytes come out
  // of the images folder here and go back into someone else's below.
  const bundle=(budget,...names)=>run('bundleimages',images,String(budget),...names)
  const carried=bundle(33554432,'drop-1.png','absent.png','copy-me.png')
  assert.equal(carried.status,0)
  const carriedLines=carried.stdout.replace(/\n$/,'').split('\n').map(l=>l.split('\t'))
  assert.deepEqual(carriedLines.map(l=>l[0]),['drop-1.png','absent.png','copy-me.png'],
    'one line each, in the order they were asked for')
  assert.equal(carriedLines[1][1],'!missing','a picture the board names and the folder does not have')
  assert.deepEqual(Buffer.from(carriedLines[0][1],'base64'),pngBytes,'and the bytes come back unchanged')
  for (const bad of ['../escape.png','sub/dir.png','.hidden.png'])
    assert.equal(bundle(33554432,bad).stdout.split('\t')[1].trim(),'!missing','no name a board would write: '+bad)

  // The whole set or none of it: half a board's pictures is not something the
  // person saving the copy could do anything about.
  const overBudget=bundle(4,'drop-1.png','copy-me.png')
  assert.equal(overBudget.status,0)
  assert.match(overBudget.stdout,/^!toolarge\t\d+\n$/,'and it says how much there was')
  assert.equal(overBudget.stdout.split('\t')[1].trim() > 4,true)

  // Back in. The name is the caller's, the extension comes from the decoded
  // bytes, and a picture that arrived inside a board is held to the same limit
  // as one dropped onto it.
  const staging=path.join(dir,'staged.b64')
  const unbundle=(name,body)=>{fs.writeFileSync(staging,body); return run('unbundleimage',images,staging,name)}
  const landed=unbundle('shared-1',pngBytes.toString('base64'))
  assert.equal(landed.status,0)
  assert.equal(landed.stdout,'shared-1.png','the caller is told the name it got')
  assert.deepEqual(fs.readFileSync(path.join(images,'shared-1.png')),pngBytes)
  assert.equal(fs.existsSync(staging),false,'and the staged bytes do not linger')

  assert.equal(unbundle('shared-1',pngBytes.toString('base64')).status,6,'a name already taken')
  assert.equal(unbundle('shared-2',Buffer.from('this is not a picture').toString('base64')).status,4,
    'bytes that decode to something that is not a picture')
  assert.equal(unbundle('shared-3','!! not base64 !!').status,4,'and bytes that do not decode at all')
  assert.equal(unbundle('shared-4',
    Buffer.concat([pngBytes,Buffer.alloc(33554433-pngBytes.length)]).toString('base64')).status,5,
    'too large for a board, whichever way it arrived')
  for (const bad of ['../escape','a/b','.hidden','-dash'])
    assert.notEqual(unbundle(bad,pngBytes.toString('base64')).status,0,bad)
  assert.deepEqual(fs.readdirSync(images).filter(f=>f.startsWith('shared-')),['shared-1.png'],
    'nothing else landed')

  // What a picture costs to draw is its pixels, and the byte limit above never
  // sees them: a PNG of one flat colour is a hundred kilobytes and half a
  // gigabyte decoded, which is under every other limit here and small enough to
  // travel inside a board somebody sends you.
  //
  // Built by patching the header of the real picture above rather than by
  // carrying a big one: the dimensions are read out of IHDR, so a header that
  // says twelve thousand square is the whole of what is under test. The CRC is
  // wrong afterwards and nothing here cares — `file` reads the signature and the
  // fields, and the picture is refused before anything would decode it.
  const claiming=(w,h)=>{
    const bomb=Buffer.from(pngBytes)
    bomb.writeUInt32BE(w,16)
    bomb.writeUInt32BE(h,20)
    return bomb
  }
  assert.equal(spawnSync('file',['-bL','--mime-type',path.join(source,'shot.png')],
    {encoding:'utf8'}).stdout.trim(),'image/png','the fixture is sniffed as a PNG')

  fs.writeFileSync(path.join(source,'bomb.png'),claiming(12000,12000))
  assert.equal(drop('drop-bomb','bomb.png').status,7,'a picture that decodes to half a gigabyte')
  assert.equal(fs.existsSync(path.join(images,'drop-bomb.png')),false,'and nothing lands')

  // The area alone would let a strip through, and a side alone would let a
  // square through, so both are held.
  fs.writeFileSync(path.join(source,'strip.png'),claiming(1,100000000))
  assert.equal(drop('drop-strip','strip.png').status,7,'one pixel by a hundred million')
  fs.writeFileSync(path.join(source,'wide.png'),claiming(30000,4))
  assert.equal(drop('drop-wide','wide.png').status,7,'thirty thousand by four')
  fs.writeFileSync(path.join(source,'zero.png'),claiming(0,0))
  assert.equal(drop('drop-zero','zero.png').status,7,'and a header claiming nothing at all')
  // A header that stops before it says: the size cannot be held to anything,
  // so the picture is refused, as imagebudget refuses it. It used to land and
  // draw as nothing, and no copy of its board could be imported anywhere.
  fs.writeFileSync(path.join(source,'cut.png'),pngBytes.subarray(0,18))
  assert.equal(drop('drop-cut','cut.png').status,10,'a PNG cut off before its size')
  fs.writeFileSync(path.join(source,'cut.jpg'),Buffer.from('ffd8ffe000104a46494600010100000100010000','hex'))
  assert.equal(drop('drop-cut-jpeg','cut.jpg').status,10,'a JPEG with no frame header')
  assert.deepEqual(fs.readdirSync(images).filter(n=>n.startsWith('drop-cut')),[],'and neither lands')

  // It arrives inside a shared board by the same route, which is the one nobody
  // chose to open.
  assert.notEqual(unbundle('shared-bomb',claiming(12000,12000).toString('base64')).status,0,
    'nor from inside a board somebody sent')
  assert.equal(fs.existsSync(path.join(images,'shared-bomb.png')),false)

  // Signed BMP height describes row order; it must not look like a huge image.
  const bmp=Buffer.alloc(70)
  bmp.write('BM'); bmp.writeUInt32LE(70,2); bmp.writeUInt32LE(54,10)
  bmp.writeUInt32LE(40,14); bmp.writeInt32LE(2,18); bmp.writeInt32LE(-2,22)
  bmp.writeUInt16LE(1,26); bmp.writeUInt16LE(24,28)
  fs.writeFileSync(path.join(source,'top-down.bmp'),bmp)
  assert.equal(drop('top-down','top-down.bmp').status,0)
  bmp.writeUInt32LE(0x80000001,18)
  fs.writeFileSync(path.join(source,'invalid-width.bmp'),bmp)
  assert.notEqual(drop('invalid-width','invalid-width.bmp').status,0)

  // And what is merely large still goes on a board: this is a limit, not a
  // suspicion of big pictures.
  fs.writeFileSync(path.join(source,'big.png'),claiming(4000,4000))
  assert.equal(drop('drop-big','big.png').status,0,'sixteen megapixels is a picture, not a bomb')
  assert.equal(fs.existsSync(path.join(images,'drop-big.png')),true)

  // The decoded cost is a board-wide limit, even when each compact image is
  // acceptable on its own. Count repeated nodes too, regardless of visibility.
  {
    const { solidPng } = require('./image-fixtures')
    const budget = names => spawnSync('bash', [path.join(__dirname, '../BoardFiles.sh'), 'imagebudget', images],
      { encoding: 'utf8', input: names.join('\n') + (names.length ? '\n' : '') })
    const large = solidPng(4000, 5000)
    assert.ok(large.length * 3 < 16777216, 'three real 20 MP PNGs fit the encoded budget')
    for (const name of ['budget-a', 'budget-b', 'budget-c'])
      assert.equal(unbundle(name, large.toString('base64')).status, 0, 'each lands individually')
    fs.writeFileSync(path.join(images, 'one-pixel.png'), solidPng(1, 1))
    assert.equal(budget(['budget-a.png', 'budget-b.png', 'budget-c.png']).status, 7)
    assert.equal(budget(['budget-a.png', 'budget-a.png', 'budget-a.png']).status, 7, 'one file reused')
    assert.equal(budget(['budget-a.png', 'budget-b.png', 'one-pixel.png']).status, 7, 'one pixel over')
    assert.equal(budget(['budget-a.png', 'budget-b.png']).status, 0, 'exactly 40 MP')
    // The command line draws in a process of its own and may ask for more.
    const shared = (share, count) => spawnSync('bash', [path.join(__dirname, '../BoardFiles.sh'), 'imagebudget', images, share],
      { input: 'budget-a.png\n'.repeat(count) }).status
    assert.equal(shared('8', 16), 0)
    assert.equal(shared('8', 17), 7)
    for (const odd of ['0', '10', 'a[$(id)]', '-1']) assert.equal(shared(odd, 1), 2, odd)
    assert.equal(budget(['budget-a.png', 'budget-a.png']).status, 0, 'same boundary with duplicates')
    assert.equal(budget(['one-pixel.png']).status, 0, 'budget resets for the next import')
    assert.equal(budget([]).status, 0, 'no images')
    const { withChunk } = require('./image-fixtures')
    const metadata = withChunk('tEXt', Buffer.concat([Buffer.from('Comment\0'), Buffer.alloc(65536, 65)]))
    assert.equal(unbundle('metadata', metadata.toString('base64')).status, 0, 'bounded plain metadata is accepted')
    const fits = Math.floor(33554432 / metadata.length)
    assert.equal(budget(Array(fits).fill('metadata.png')).status, 0, 'metadata fits the per-item byte budget')
    assert.equal(budget(Array(fits + 1).fill('metadata.png')).status, 12, 'repeated metadata cannot cost only pixels')
    for (const name of ['gone.png', '../one-pixel.png', 'one-pixel.png\t0'])
      assert.notEqual(budget([name]).status, 0, 'fail closed: ' + name)
    fs.symlinkSync(path.join(images, 'one-pixel.png'), path.join(images, 'budget-link.png'))
    assert.notEqual(budget(['budget-link.png']).status, 0, 'no links')

    // Dimensions for the other accepted formats, without a raster decode.
    const gif = Buffer.from('474946383961a00f8813800000000000ffffff2c00000000010001000002024401003b', 'hex')
    const bitmap = Buffer.alloc(70)
    bitmap.write('BM'); bitmap.writeUInt32LE(70, 2); bitmap.writeUInt32LE(54, 10)
    bitmap.writeUInt32LE(40, 14); bitmap.writeInt32LE(4000, 18); bitmap.writeInt32LE(-5000, 22)
    bitmap.writeUInt16LE(1, 26); bitmap.writeUInt16LE(24, 28)
    fs.writeFileSync(path.join(images, 'budget.gif'), gif)
    fs.writeFileSync(path.join(images, 'budget.bmp'), bitmap)
    assert.equal(budget(['budget.gif', 'budget.bmp']).status, 0, 'mixed GIF and top-down BMP at the limit')
    assert.equal(budget(['budget.gif', 'budget.bmp', 'one-pixel.png']).status, 7)
    // The JPEG includes a length-delimited APP segment before its SOF.
    const jpeg = Buffer.from('ffd8ffe000104a46494600010100000100010000ffc000110813880fa003011100021100031100ffd9', 'hex')
    fs.writeFileSync(path.join(images, 'budget.jpg'), jpeg)
    assert.equal(budget(['budget.jpg', 'budget.jpg']).status, 0, 'JPEG at the limit')
    assert.equal(budget(['budget.jpg', 'budget.jpg', 'one-pixel.png']).status, 7)
    for (const [kind, payload] of [
      ['VP8X', Buffer.from([0,0,0,0,159,15,0,135,19,0])],
      ['VP8L', Buffer.from([47,159,207,225,4])],
      ['VP8 ', Buffer.from([0,0,0,157,1,42,160,15,136,19])]
    ]) {
      const riff = Buffer.alloc(20)
      riff.write('RIFF'); riff.writeUInt32LE(12 + payload.length, 4); riff.write('WEBP', 8)
      riff.write(kind, 12); riff.writeUInt32LE(payload.length, 16)
      fs.writeFileSync(path.join(images, 'budget.webp'), Buffer.concat([riff, payload]))
      assert.equal(budget(['budget.webp', 'budget.webp']).status, 0, kind + ' at the limit')
      assert.equal(budget(['budget.webp', 'budget.webp', 'one-pixel.png']).status, 7, kind + ' dimensions counted')
    }
    fs.writeFileSync(path.join(images, 'cut.jpg'), jpeg.subarray(0, 24))
    assert.notEqual(budget(['cut.jpg']).status, 0, 'truncated dimensions never cost zero')
  }

  // Text a PNG asks its reader to inflate, which neither the bytes nor the
  // pixels say anything about. Qt keeps every zTXt and compressed iTXt chunk,
  // inflated, and libpng allows nearly 8 MB a chunk and a thousand chunks, so a
  // PNG two pixels square and a few megabytes on disk asks the shell for
  // gigabytes. These are small: what is under test is which chunks get in.
  const crcTable=Array.from({length:256},(_,n)=>{let c=n;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0})
  const crc32=bytes=>{let c=0xffffffff;for(const b of bytes)c=crcTable[(c^b)&0xff]^(c>>>8);return (c^0xffffffff)>>>0}
  const pngChunk=(name,data)=>{
    const head=Buffer.alloc(4),tail=Buffer.alloc(4),body=Buffer.concat([Buffer.from(name,'latin1'),data])
    head.writeUInt32BE(data.length); tail.writeUInt32BE(crc32(body))
    return Buffer.concat([head,body,tail])
  }
  const twoByTwo=Buffer.from([0,16,32,48,255,16,32,48,255,0,16,32,48,255,16,32,48,255])
  const pngWith=({before=[],after=[],pixels=twoByTwo,level=9,end=true}={})=>{
    const ihdr=Buffer.alloc(13); ihdr.writeUInt32BE(2,0); ihdr.writeUInt32BE(2,4); ihdr[8]=8; ihdr[9]=6
    return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),pngChunk('IHDR',ihdr),...before,
      pngChunk('IDAT',require('zlib').deflateSync(pixels,{level})),...after,...(end?[pngChunk('IEND',Buffer.alloc(0))]:[])])
  }
  const text=(name,body)=>pngChunk(name,Buffer.from(body,'latin1'))
  const inflating=require('zlib').deflateSync(Buffer.alloc(1000000,65))
  const zTXt=pngChunk('zTXt',Buffer.concat([Buffer.from('Comment\0\0','latin1'),inflating]))
  const iCCP=pngChunk('iCCP',Buffer.concat([Buffer.from('Profile\0\0','latin1'),inflating]))
  const iTXt=compressed=>pngChunk('iTXt',Buffer.concat([Buffer.from('XML:com.adobe.xmp\0'+(compressed?'\x01':'\0')+'\0\0\0','latin1'),
    compressed?inflating:Buffer.from('<x/>')]))
  const textCases=[
    ['zTXt before the image', pngWith({before:[zTXt]}), 9],
    ['zTXt after the image', pngWith({after:[zTXt]}), 9],
    ['compressed iTXt', pngWith({before:[iTXt(true)]}), 9],
    ['an iTXt keyword with no end', pngWith({before:[pngChunk('iTXt',Buffer.alloc(100,65))]}), 9],
    ['cut off before IEND, the name in it', pngWith({before:[text('tEXt','note\0zTXt')],end:false}), 9],
    ['plain tEXt and uncompressed iTXt', pngWith({before:[text('tEXt','Software\0grim'),iTXt(false)]}), 0],
    ['the names inside the image data', pngWith({pixels:Buffer.from('\0zTXtiTXt\0zTXtiTXt','latin1'),level:0}), 0],
    ['the names inside a tEXt value', pngWith({before:[text('tEXt','note\0about zTXt and iTXt and iCCP')]}), 0],
    ['compressed colour profile', pngWith({before:[iCCP]}), 11]
  ]
  textCases.forEach(([what,bytes,status],i)=>{
    const file=path.join(source,`text-${i}.png`)
    fs.writeFileSync(file,bytes)
    // Every way a picture arrives: dropped or picked, pasted, and carried in a board.
    for (const [how,attempt] of [['import',()=>drop(`text-${i}-drop`,`text-${i}.png`)],
        ['paste',()=>paste('image/png','',images,`text-${i}-paste`,file)],
        ['shared',()=>unbundle(`text-${i}-shared`,bytes.toString('base64'))]]) {
      const result=attempt()
      assert.equal(result.status,status,`${how}: ${what}`)
      const name=`text-${i}-${how==='import'?'drop':how}.png`
      assert.equal(fs.existsSync(path.join(images,name)),status===0,`${how}: ${what} ${status===0?'lands':'does not land'}`)
    }
  })

  // What decoding costs in time, which bytes, pixels and text say nothing
  // about. Qt decodes the whole shell's asynchronous pictures on one thread, so
  // one of these holds up every icon and wallpaper: at these sizes for 22, 14
  // and 1.3 seconds, and at 32 MB for most of an hour. Each has a control that
  // differs only in how much it asks for.
  const jpegScans=scans=>{
    const segment=(marker,...bytes)=>Buffer.concat([Buffer.from([0xff,marker,(bytes.length+2)>>8,(bytes.length+2)&255]),Buffer.from(bytes)])
    // One grey component, 20000x2000: 625,000 blocks. A code of "0" is no
    // change to the first scan, and a run of up to 32,767 empty blocks after it.
    const blocks=2500*250, runs=[]
    for (let left=blocks;left>0;left-=32767) runs.push('0'+(Math.max(16384,Math.min(left,32767))-16384).toString(2).padStart(14,'0'))
    const packed=runs.join('').padEnd(Math.ceil(runs.length*15/8)*8,'1').match(/.{8}/g).flatMap(b=>b==='11111111'?[255,0]:[parseInt(b,2)])
    const scan=Buffer.concat([segment(0xda,1,1,0,1,63,0),Buffer.from(packed)])
    return Buffer.concat([Buffer.from([0xff,0xd8]),segment(0xdb,0,...Array(64).fill(1)),
      segment(0xc2,8,2000>>8,2000&255,20000>>8,20000&255,1,1,0x11,0),
      segment(0xc4,0,1,...Array(15).fill(0),0),segment(0xc4,0x10,1,...Array(15).fill(0),0xe0),
      segment(0xda,1,1,0,0,0,0),Buffer.alloc(Math.ceil(blocks/8)),...Array(scans-1).fill(scan),Buffer.from([0xff,0xd9])])
  }
  const gifCodes=repeats=>{
    let held=0,bits=0,size=3,next=6
    const bytes=[], put=(code,width)=>{held|=code<<bits;bits+=width;while(bits>=8){bytes.push(held&255);held>>>=8;bits-=8}}
    put(4,3); put(0,3)
    for (;next<4096;) { put(next++,size); if (next===1<<size&&size<12) size++ }
    for (let i=0;i<repeats;i++) put(4095,12)
    put(5,12); put(0,8)
    const parts=[Buffer.from('GIF89a'),Buffer.from([64,0,64,0,0x91,0,0,...Array(12).fill(0),0x2c,0,0,0,0,64,0,64,0,0,2])]
    for (let i=0;i<bytes.length;i+=255) { const part=bytes.slice(i,i+255); parts.push(Buffer.from([part.length,...part])) }
    return Buffer.concat([...parts,Buffer.from([0,0x3b])])
  }
  const costCases=[
    ['a JPEG of 65 scans',jpegScans(65),'jpg','image/jpeg',14],
    ['a JPEG of 64 scans',jpegScans(64),'jpg','image/jpeg',0],
    ['a JPEG of 4,000 scans',jpegScans(4000),'jpg','image/jpeg',14],
    ['a GIF whose codes stand for 290 million pixels',gifCodes(70000),'gif','image/gif',14],
    ['a GIF whose codes stand for 16 million',gifCodes(2000),'gif','image/gif',0],
    ['a GIF of nothing but clear codes',Buffer.concat([Buffer.from('GIF89a'),Buffer.from([64,0,64,0,0x91,0,0,...Array(12).fill(0),0x2c,0,0,0,0,64,0,64,0,0,2]),
      ...Array(8000).fill(Buffer.concat([Buffer.from([255]),Buffer.alloc(255,Buffer.from([0x24,0x49,0x92]))])),Buffer.from([0,0x3b])]),'gif','image/gif',14],
    ['a JPEG of fill bytes',Buffer.concat([Buffer.from([0xff,0xd8]),Buffer.alloc(4000000,0xff),jpegScans(1).subarray(2)]),'jpg','image/jpeg',0],
    ['a JPEG that is fill bytes to the end',Buffer.concat([jpegScans(1).subarray(0,-2),Buffer.alloc(4000000,0xff)]),'jpg','image/jpeg',0],
    ['a PNG with 64 MB after its last row',pngWith({pixels:Buffer.concat([twoByTwo,Buffer.alloc(1<<26)])}),'png','image/png',14],
    ['a PNG with a little after its last row',pngWith({pixels:Buffer.concat([twoByTwo,Buffer.alloc(1000)])}),'png','image/png',0]
  ]
  costCases.forEach(([what,bytes,ext,mime,status],i)=>{
    const file=path.join(source,`cost-${i}.${ext}`)
    fs.writeFileSync(file,bytes)
    for (const [how,attempt] of [['drop',()=>drop(`cost-${i}-drop`,`cost-${i}.${ext}`)],
        ['paste',()=>paste(mime,'',images,`cost-${i}-paste`,file)],
        ['shared',()=>unbundle(`cost-${i}-shared`,bytes.toString('base64'))]]) {
      const started=Date.now(), result=attempt()
      assert.equal(result.status,status,`${how}: ${what}`)
      assert.ok(Date.now()-started<5000,`${how}: ${what} is answered at once`)
      assert.equal(fs.existsSync(path.join(images,`cost-${i}-${how}.${ext}`)),status===0,`${how}: ${what}`)
    }
  })
  // And one already in the folder, which no landing route saw.
  fs.copyFileSync(path.join(source,'cost-2.jpg'),path.join(images,'synced.jpg'))
  assert.match(spawnSync('bash',[path.join(__dirname,'../BoardFiles.sh'),'checkimages',images],{input:'synced.jpg\t\n',encoding:'utf8'}).stdout,/^synced\.jpg\t14\t/)
  fs.unlinkSync(path.join(images,'synced.jpg'))

  // Sixteen bits a channel is eight bytes a pixel in Qt, so it costs double.
  {
    const deep=(width,height,depth)=>{
      const ihdr=Buffer.alloc(13); ihdr.writeUInt32BE(width,0); ihdr.writeUInt32BE(height,4); ihdr[8]=depth; ihdr[9]=6
      return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),pngChunk('IHDR',ihdr),pngChunk('IEND',Buffer.alloc(0))])
    }
    for (const [width,height,depth,status] of [[8000,5000,8,0],[8000,2500,16,0],[8000,2501,16,7],[8000,5000,16,7]]) {
      const name=`deep-${width}-${height}-${depth}`
      assert.equal(unbundle(name,deep(width,height,depth).toString('base64')).status,status,name)
    }
    const shares=(...names)=>spawnSync('bash',[path.join(__dirname,'../BoardFiles.sh'),'imagebudget',images],{input:names.join('\n')+'\n'}).status
    assert.equal(shares('deep-8000-2500-16.png'),0)
    assert.equal(shares('deep-8000-2500-16.png','deep-8000-2500-16.png'),7,'two that fill the budget between them twice over')
  }

  assert.deepEqual(fs.readdirSync(images).filter(f=>f.startsWith('.')),[],'no temporaries left behind')

  // The plugin's own folders are private, whatever umask the shell started
  // with and whatever an older version, a sync tool or a hand left them as:
  // the shell writes its state, staged imports and the trash index itself,
  // with its own umask, and only the folder keeps those to their owner.
  {
    const home=path.join(dir,'private-home'), data=path.join(home,'.local/share/omarchyform')
    const kept=path.join(dir,'kept-elsewhere')
    for (const d of [data,path.join(data,'backups'),path.join(data,'trash'),path.join(data,'images'),kept,path.join(kept,'work')]) {
      fs.mkdirSync(d,{recursive:true}); fs.chmodSync(d,0o755)
    }
    fs.symlinkSync(kept,path.join(data,'boards'))
    const loose=[[path.join(data,'state.json'),0o644],[path.join(kept,'a.json'),0o644],[path.join(kept,'work','b.json'),0o664],
      [path.join(data,'images','paste-1.png'),0o644],[path.join(data,'trash','index.json'),0o666]]
    for (const [f,mode] of loose) { fs.writeFileSync(f,'private'); fs.chmodSync(f,mode) }
    const folders=['', 'boards', 'backups', 'trash', 'images', 'locks'].map(f=>f?path.join(data,f):data)
    const privately=(...args)=>spawnSync('bash',['-c','umask 022; exec bash "$@"','private-test',path.join(__dirname,'../BoardFiles.sh'),'private',...args],
      {encoding:'utf8',env:{...process.env,HOME:home}})
    const made=privately(...folders)
    assert.equal(made.status,0,made.stderr)
    for (const f of [...folders,kept,path.join(kept,'work')])
      assert.equal(fs.statSync(f).mode&0o777,0o700,`${path.relative(dir,f)} is its owner's alone`)
    for (const [f] of loose) assert.equal(fs.statSync(f).mode&0o077,0,`${path.relative(dir,f)} is too`)
    assert.equal(fs.lstatSync(path.join(data,'boards')).isSymbolicLink(),true,'a folder kept elsewhere stays where it is kept')
    assert.equal(fs.readFileSync(path.join(kept,'a.json'),'utf8'),'private','and nothing in it is changed but its mode')
    // A fresh install: every folder made 0700, parents included, under umask 022.
    const fresh=path.join(dir,'fresh-home/.local/share/omarchyform')
    assert.equal(privately(fresh,path.join(fresh,'boards')).status,0)
    for (const f of [path.dirname(fresh),fresh,path.join(fresh,'boards')]) assert.equal(fs.statSync(f).mode&0o777,0o700,path.relative(dir,f))
    // Never the home folder, never a path that is not a full one; and what
    // is not this user's is left as it is, said, and the rest still done.
    fs.chmodSync(home,0o755)
    assert.equal(privately(home).status,3)
    assert.equal(fs.statSync(home).mode&0o777,0o755,'the home folder is not the plugin\'s to change')
    assert.equal(privately('relative/folder').status,3)
    if (process.getuid && process.getuid()===0) {
      const theirs=path.join(data,'images','theirs.png')
      fs.writeFileSync(theirs,'not mine'); fs.chmodSync(theirs,0o644); fs.chownSync(theirs,65534,65534)
      fs.chmodSync(path.join(data,'images'),0o755)
      const mixed=privately(...folders)
      // The folders are private. Exit 4 asks the shell to warn about a
      // foreign entry. Exit 3 would block opening the whole library.
      assert.equal(mixed.status,4)
      assert.equal(mixed.stderr,'', 'the helper leaves the warning to the shell')
      assert.equal(fs.statSync(theirs).mode&0o777,0o644,'another account\'s file is left as it is')
      assert.equal(fs.statSync(path.join(data,'images')).mode&0o777,0o700,'and the rest is still made private')
      fs.unlinkSync(theirs)
    } else console.log('skipped: leaving another account\'s file alone needs a second account')

    // Staging never uses the shared temporary folder.
    // (A shared temporary folder that is not there: anything staged in it fails.)
    const lock=path.join(data,'locks','a.lock'), nowhere={...process.env,TMPDIR:path.join(dir,'no-shared-tmp')}
    const viaLock=spawnSync('bash',[path.join(__dirname,'../BoardFiles.sh'),'snapshot',path.join(data,'boards','a.json'),lock,path.join(data,'boards')],
      {encoding:'utf8',env:nowhere})
    assert.equal(viaLock.status,0,'a snapshot is staged beside its lock, not in the shared temporary folder: '+viaLock.stderr)
    assert.deepEqual(fs.readdirSync(path.join(data,'locks')),['a.lock'],'and is gone afterwards')
  }

  // A picture can be in the folder without having come through any of those:
  // copied or synced in, or landed before a check existed. Before Qt is asked
  // to draw one, checkimages holds it to what landing would, and says so per
  // name: ok, missing, or the exit landing would refuse it with.
  const shelf=path.join(dir,'shelf')
  fs.mkdirSync(shelf)
  const checkimages=lines=>{
    const out=spawnSync('bash',[path.join(__dirname,'../BoardFiles.sh'),'checkimages',shelf],{encoding:'utf8',input:lines})
    assert.equal(out.status,0,out.stderr)
    return Object.fromEntries(out.stdout.trim().split('\n').filter(Boolean).map(l=>{const [n,v,r]=l.split('\t');return [n,{verdict:v,revision:r}]}))
  }
  textCases.forEach(([,bytes,status],i)=>fs.writeFileSync(path.join(shelf,`text-${i}.png`),bytes))
  const tooMany=Buffer.from(pngWith()); tooMany.writeUInt32BE(30000,16); tooMany.writeUInt32BE(30000,20)
  fs.writeFileSync(path.join(shelf,'huge.png'),tooMany)
  fs.writeFileSync(path.join(shelf,'words.png'),'this is not a picture')
  fs.writeFileSync(path.join(shelf,'renamed.jpg'),textCases[0][1])
  fs.writeFileSync(path.join(shelf,'empty.png'),'')
  fs.writeFileSync(path.join(shelf,'cut.png'),pngWith().subarray(0,18))
  fs.writeFileSync(path.join(shelf,'heavy.png'),Buffer.concat([pngWith(),Buffer.alloc(33554433-pngWith().length)]))
  fs.symlinkSync(path.join(shelf,'text-5.png'),path.join(shelf,'linked.png'))
  const names=[...textCases.map((c,i)=>`text-${i}.png`),'huge.png','words.png','renamed.jpg','empty.png','heavy.png','linked.png',
    'gone.png','../text-5.png','.hidden.png','cut.png']
  const shelved=checkimages(names.map(n=>n+'\t\n').join(''))
  textCases.forEach(([what,,status],i)=>assert.equal(shelved[`text-${i}.png`].verdict,status===0?'ok':String(status),what))
  assert.equal(shelved['huge.png'].verdict,'7','too many pixels')
  assert.equal(shelved['words.png'].verdict,'4','not a picture')
  assert.equal(shelved['empty.png'].verdict,'4','nothing at all')
  assert.equal(shelved['cut.png'].verdict,'10','a header that does not say how large it is: not drawn on trust')
  assert.equal(shelved['heavy.png'].verdict,'5','larger than a picture may be')
  assert.equal(shelved['renamed.jpg'].verdict,'9','the type is the bytes, not the name')
  assert.equal(shelved['linked.png'].verdict,'3','a link is not followed')
  assert.equal(shelved['gone.png'].verdict,'missing')
  assert.equal(shelved['../text-5.png'].verdict,'3','nor is a name no board writes')
  assert.equal(shelved['.hidden.png'].verdict,'3')
  assert.equal(shelved['text-5.png'].revision.split('|').length,4,'a picture found fit says at what size, inode and times')
  assert.equal(shelved['gone.png'].revision,'')
  // Found fit at a revision it is still at, it is not read again, so the
  // revision has to change whenever the bytes can: a file rewritten in place
  // at the same size, its modification time put back, still has a new change
  // time.
  const bomb=textCases[0][1], fit=path.join(shelf,'padded.png')
  fs.writeFileSync(fit,pngWith({before:[text('tEXt','pad\0'+'x'.repeat(bomb.length))]}))
  const before=checkimages('padded.png\t\n')['padded.png']
  assert.equal(before.verdict,'ok')
  assert.equal(checkimages(`padded.png\t${before.revision}\n`)['padded.png'].verdict,'ok','unchanged, it is not read again')
  const modified=spawnSync('stat',['-c','%y',fit],{encoding:'utf8'}).stdout.trim()
  const handle=fs.openSync(fit,'r+')
  fs.writeSync(handle,Buffer.concat([bomb,Buffer.alloc(fs.statSync(fit).size-bomb.length)]),0,fs.statSync(fit).size,0)
  fs.closeSync(handle)
  assert.equal(spawnSync('touch',['-m','-d',modified,fit]).status,0)
  assert.equal(spawnSync('stat',['-c','%y',fit],{encoding:'utf8'}).stdout.trim(),modified,'same size, inode and modification time')
  assert.equal(checkimages(`padded.png\t${before.revision}\n`)['padded.png'].verdict,'9',
    'and still read again: the change time cannot be put back')
  assert.equal(checkimages('text-6.png\tnot its revision\n')['text-6.png'].verdict,'ok','an unknown revision is checked')
  // A folder not made yet holds nothing.
  const nowhere=spawnSync('bash',[path.join(__dirname,'../BoardFiles.sh'),'checkimages',path.join(dir,'no-such-folder')],
    {encoding:'utf8',input:'a.png\t\n'})
  assert.equal(nowhere.status,0)
  assert.equal(nowhere.stdout,'a.png\tmissing\t\n')
  assert.deepEqual(fs.readdirSync(shelf).filter(f=>f.startsWith('.')),[],'and nothing is written')

} finally {fs.rmSync(dir,{recursive:true,force:true})}
console.log('ok — filesystem confinement and restore collisions')
