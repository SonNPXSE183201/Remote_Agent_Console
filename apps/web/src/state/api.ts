import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError, clearToken } from '../api/client'

export function describeError(error:unknown) {
  if (error instanceof ApiError) {
    if (error.message==='mfa_required') return 'Cần mã xác thực từ Microsoft Authenticator.'
    // Daemon MFA errors are already written for people (Vietnamese).
    if (/[^\x00-\x7F]/.test(error.message)) return error.message
    if (error.status===0) return 'Home PC đang ngoại tuyến'
    if (error.status===401) return 'Mã ghép đôi không hợp lệ. Hãy nhập lại mã.'
    if (error.status===403) return 'Bạn chưa được phép mở thư mục này.'
    if (error.status===404) return 'Không tìm thấy mục này trên Home PC.'
  }
  return 'Không thể hoàn thành yêu cầu. Vui lòng thử lại.'
}

export function reportError(error:unknown) {
  if (error instanceof ApiError && error.status===401 && error.message==='mfa_required') {
    if (location.pathname!=='/mfa') location.replace('/mfa')
    return describeError(error)
  }
  if (error instanceof ApiError && error.status===401 && error.message==='unauthorized') {
    clearToken()
    if (location.pathname!=='/connect') location.replace('/connect?invalid=1')
  }
  if (error instanceof ApiError && error.status===0) window.dispatchEvent(new Event('rac:offline'))
  return describeError(error)
}

/** A changed key clears stale data. refresh() keeps the current data while revalidating. */
export function useApi<T>(load:()=>Promise<T>, key='', enabled=true) {
  const [result,set]=useState<{key:string;data?:T;error?:string}>({key})
  const [revision,bump]=useState(0)
  const refresh=useCallback(()=>bump(x=>x+1),[])
  const latest=useRef(load)
  useEffect(()=>{latest.current=load})
  useEffect(()=>{
    if(!enabled) return
    let current=true
    latest.current().then(data=>{if(current) set({key,data})},err=>{
      if(current) set(old=>({key,data:old.key===key?old.data:undefined,error:reportError(err)}))
    })
    return ()=>{current=false}
  },[key,revision,enabled])
  const {data,error}=result.key===key?result:{}
  return {data,error,loading:enabled && data===undefined && !error,refresh}
}

/** Serialize actions and expose a local, translated error (also works in dialogs). */
export function useAction() {
  const [pending,setPending]=useState(false)
  const [error,setError]=useState('')
  async function run(action:()=>Promise<void>) {
    if(pending) return
    setPending(true)
    setError('')
    try { await action() } catch(err) { setError(reportError(err)) } finally { setPending(false) }
  }
  return {pending,error,run}
}
