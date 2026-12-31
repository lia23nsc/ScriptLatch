// Optional NTFS test. The input is sparse. --protected writes real ciphertext.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createReadStream,closeSync,openSync,writeSync,statSync,statfsSync,truncateSync,writeFileSync,unlinkSync,rmdirSync} from 'node:fs'
import {Readable} from 'node:stream'
import {join} from 'node:path'
import {delivery} from '../web/pack.mjs'
import {dataSize} from '../web/data.mjs'
import {workspace} from './support.mjs'

const root=workspace('zip64')
const media=join(root,'large.bin')
const archive=join(root,'delivery.zip')
const sealed=process.argv.includes('--protected')
const size=(sealed?4:15)*1024**3+37
const stored=sealed?dataSize(size):size
if(sealed) {
  const disk=statfsSync(root)
  assert.ok(disk.bavail*disk.bsize>6*1024**3,'The encrypted ZIP64 test needs 6 GiB of free disk space')
}
for(const file of [media,archive]) {
  writeFileSync(file,'',{flag:'wx'})
  execFileSync('fsutil.exe',['sparse','setflag',file,'1'])
}
truncateSync(media,size)
let offset=0,closed=false,last=0,midway=false
const zero=Buffer.alloc(1024**2)
const fd=openSync(archive,'r+')
const writable=new WritableStream({
  write(bytes) {
    // Preserve nonzero records and holes at their true 64-bit offsets.
    if (bytes.length>zero.length || !zero.subarray(0,bytes.length).equals(bytes)) {
      assert.equal(writeSync(fd,bytes,0,bytes.length,offset),bytes.length)
    }
    offset+=bytes.length
  },
  close() {closed=true}
})
try {
  // Use the NTFS length directly. Some Node versions truncate openAsBlob().size to 32 bits.
  const file={size:statSync(media).size,stream:()=>Readable.toWeb(createReadStream(media,{highWaterMark:1024**2}),
    {strategy:{highWaterMark:2}})}
  const item={path:'media/large.bin',action:sealed?'encrypt':'external',file}
  const data=sealed?{path:'example.sldata',key:crypto.getRandomValues(new Uint8Array(32)),size:stored,files:[item]}:null
  await delivery({filename:'example.exe',output:new Blob(['example']),writable,data,
    progress:n=>{assert.ok(n>=last && n<=1);last=n;if(n>.1 && n<.9) midway=true},
    files:[item,{path:'after.txt',action:'external',file:new Blob(['done'])},
      {path:'private.db',action:'exclude',get file(){throw Error('read excluded file')}}]})
} finally {closeSync(fd)}
assert.ok(closed && offset>stored && offset<stored+4096)
assert.equal(statSync(archive).size,offset)
assert.ok(midway && last>0.99,'progress did not report bytes')
execFileSync('powershell.exe',['-NoProfile','-Command',[
  "$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.IO.Compression.FileSystem",
  '$z=[IO.Compression.ZipFile]::OpenRead($env:ARCHIVE)',
  'try { if ($z.Entries.Count -ne 3 -or $z.Entries[1].Length -ne [int64]$env:MEDIA_SIZE) { throw "ZIP64 size mismatch" }',
  '$r=[IO.StreamReader]::new($z.Entries[2].Open())',
  'try { if ($r.ReadToEnd() -ne "done") { throw "ZIP64 offset mismatch" } } finally { $r.Dispose() }',
  '} finally { $z.Dispose() }'
].join('; ')],{env:{...process.env,ARCHIVE:archive,MEDIA_SIZE:String(stored)},stdio:'inherit'})
console.log('NTFS ZIP64: '+offset+' bytes, .NET read the entry after '+(sealed?'4 GiB encrypted':'15 GiB external'))
unlinkSync(archive)
unlinkSync(media)
rmdirSync(root)
