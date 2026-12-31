// Sidecar files are never an unencrypted fallback. File names, order, original
// lengths and a fresh 256-bit data key live only inside the authenticated JWE.
const block=1024*1024
const encoder=new TextEncoder()
export const dataSize=size=>size+Math.ceil(size/block)*28

// Match windows/DataBlocks.cs. Each record is an independent AES-GCM message
// with a fresh 96-bit IV, a 128-bit tag and its position as authenticated data.
export function encryptedStream(files,key,signal) {
  let controller
  const pipe=new TransformStream({start(c){controller=c}})
  const writer=pipe.writable.getWriter()
  const stop=new AbortController()
  const buffer=new Uint8Array(block)
  const abort=()=>{
    stop.abort()
    // A consumer can stop pulling while the producer is waiting for backpressure.
    controller.error(signal.reason)
  }
  signal?.addEventListener('abort',abort,{once:true})
  writer.closed.catch(()=>stop.abort())
  async function write() {
    signal?.throwIfAborted()
    const aes=await crypto.subtle.importKey('raw',key,'AES-GCM',false,['encrypt'])
    for(const [index,{file,path,zip}] of files.entries()) {
      stop.signal.throwIfAborted()
      let seen=0,used=0,part=0
      const flush=async()=>{
        const iv=crypto.getRandomValues(new Uint8Array(12))
        const additionalData=encoder.encode(['SLDATA1',index,part++,file.size].join(':'))
        const sealed=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData,tagLength:128},aes,buffer.subarray(0,used))
        await writer.write(iv)
        await writer.write(new Uint8Array(sealed))
        used=0
      }
      const sink=new WritableStream({async write(bytes) {
        stop.signal.throwIfAborted()
        seen+=bytes.byteLength
        if(seen>file.size) throw Error('读取长度过大')
        for(let pos=0;pos<bytes.length;) {
          const n=Math.min(block-used,bytes.length-pos)
          buffer.set(bytes.subarray(pos,pos+n),used)
          pos+=n
          used+=n
          if(used===block) await flush()
        }
      }})
      try {
        if(zip) await zip.getData(sink,{checkCrc32:true,useWebWorkers:false,signal:stop.signal})
        else await file.stream().pipeTo(sink,{signal:stop.signal})
        if(seen!==file.size) throw Error('文件不完整')
        if(used) await flush()
      } catch {
        signal?.throwIfAborted()
        throw Error('文件读取、加密或写入失败，请检查源文件和磁盘空间。文件为 '+path)
      }
    }
    await writer.close()
  }
  write().catch(err=>controller.error(err)).finally(()=>{
    buffer.fill(0)
    signal?.removeEventListener('abort',abort)
  })
  return pipe.readable
}
