// Optional NTFS test. The media and ZIP contain sparse zero ranges, never user files.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createReadStream,closeSync,openSync,writeSync,statSync,truncateSync,writeFileSync,unlinkSync,rmdirSync} from 'node:fs'
import {Readable} from 'node:stream'
import {join} from 'node:path'
import {delivery} from '../web/pack.mjs'
import {workspace} from './support.mjs'

const root=workspace('zip64')
const media=join(root,'large.bin')
const archive=join(root,'delivery.zip')
const size=15*1024**3+37
for(const file of [media,archive]) {
  writeFileSync(file,'',{flag:'wx'})
  execFileSync('fsutil.exe',['sparse','setflag',file,'1'])
}
truncateSync(media,size)
let offset=0,closed=false,last=0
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
  await delivery({filename:'example.exe',output:new Blob(['example']),writable,
    progress:n=>{assert.ok(n>=last && n<=1);last=n},
    files:[{path:'media/large.bin',action:'external',file},{path:'after.txt',action:'external',file:new Blob(['done'])},
      {path:'private.db',action:'exclude',get file(){throw Error('read excluded file')}}]})
} finally {closeSync(fd)}
assert.ok(closed && offset>size && offset<size+4096)
assert.equal(statSync(archive).size,offset)
assert.ok(last>0.99,'progress did not report bytes')
execFileSync('powershell.exe',['-NoProfile','-Command',[
  "$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.IO.Compression.FileSystem",
  '$z=[IO.Compression.ZipFile]::OpenRead($env:ARCHIVE)',
  'try { if ($z.Entries.Count -ne 3 -or $z.Entries[1].Length -ne [int64]$env:MEDIA_SIZE) { throw "ZIP64 size mismatch" }',
  '$r=[IO.StreamReader]::new($z.Entries[2].Open())',
  'try { if ($r.ReadToEnd() -ne "done") { throw "ZIP64 offset mismatch" } } finally { $r.Dispose() }',
  '} finally { $z.Dispose() }'
].join('; ')],{env:{...process.env,ARCHIVE:archive,MEDIA_SIZE:String(size)},stdio:'inherit'})
console.log('NTFS sparse ZIP64: '+offset+' bytes, .NET read the entry after 15 GiB')
unlinkSync(archive)
unlinkSync(media)
rmdirSync(root)
