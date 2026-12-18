import { useEffect, useRef, useState } from 'react'
import type { Ledger } from '@/api/trace'
import { incidentApi } from '@/api/incidents'

export function useSave(source:Ledger, done:(id:number)=>void) {
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const lock=useRef(false)
  const active=useRef(true)
  useEffect(()=>{
    active.current=true
    return ()=>{active.current=false}
  },[])
  const prior=useRef({value:'',key:''})
  async function save(id:number|undefined, read:()=>Promise<object>) {
    if (lock.current) return
    lock.current=true
    setBusy(true)
    setError('')
    try {
      const data=await read()
      const value=JSON.stringify([source,id,data])
      if(prior.current.value!==value) prior.current={value,key:crypto.randomUUID?.()??Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-')}
      const saved=await incidentApi.save(source,id,data,prior.current.key)
      // A late acknowledgement must not navigate back to a ledger the user left.
      if(active.current) done(saved)
    } catch(e) {
      setError(e instanceof Error?e.message:'提交失败，请核对后重试')
    } finally { lock.current=false;setBusy(false) }
  }
  return {busy,error,save}
}
