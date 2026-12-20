// MFA (TOTP · Microsoft Authenticator): sign-in screen and the Security panel on the Accounts page.
import { useRef, useState, type FormEvent } from 'react'
import { api, clearSession, clearToken, setSession } from '../api/client'
import { useAction, useApi } from '../state/api'
import { Banner, Button, Icon } from '../ui'
import './security.css'

const DIGITS=6

/** Six boxes; typing or pasting several digits fills the following boxes. Submits when complete. */
export function OtpInput({disabled,onComplete,label='Mã xác thực'}:{disabled?:boolean;onComplete:(code:string)=>void;label?:string}) {
  const [digits,setDigits]=useState<string[]>(Array(DIGITS).fill(''))
  const boxes=useRef<(HTMLInputElement|null)[]>([])
  function set(index:number,value:string) {
    const clean=value.replace(/\D/g,'')
    const next=[...digits]
    if(!clean){next[index]='';setDigits(next);return}
    clean.slice(0,DIGITS-index).split('').forEach((c,k)=>{next[index+k]=c})
    setDigits(next)
    boxes.current[Math.min(DIGITS-1,index+clean.length)]?.focus()
    const code=next.join('')
    if(code.length===DIGITS&&!next.includes('')){
      onComplete(code)
      setDigits(Array(DIGITS).fill(''))
      boxes.current[0]?.focus()
    }
  }
  return <div className="otp" role="group" aria-label={label}>
    {digits.map((d,i)=><input key={i} ref={el=>{boxes.current[i]=el}} value={d} disabled={disabled}
      inputMode="numeric" autoComplete={i===0?'one-time-code':'off'} maxLength={DIGITS} aria-label={`Số thứ ${i+1}`}
      autoFocus={i===0} onChange={e=>set(i,e.target.value)}
      onKeyDown={e=>{if(e.key==='Backspace'&&!d&&i>0)boxes.current[i-1]?.focus()}}/>)}
  </div>
}

export function MfaPage() {
  const {run,pending,error}=useAction()
  const submit=(code:string)=>void run(async()=>{
    const r=await api.mfaLogin(code)
    setSession(r.session)
    location.replace('/')
  })
  return <main className="connect mfa-page">
    <form onSubmit={(e:FormEvent)=>e.preventDefault()}>
      <span className="mfa-badge"><Icon name="shield" size={36}/></span>
      <h1>Xác thực hai lớp</h1>
      <p>Mở Microsoft Authenticator và nhập mã 6 số của “Remote Agent Console”.</p>
      <OtpInput disabled={pending} onComplete={submit}/>
      <p className="mfa-hint"><Icon name="clock" size={14}/> Mã đổi sau mỗi 30 giây. Thiết bị này sẽ được tin cậy 30 ngày.</p>
      {error&&<p role="alert">{error}</p>}
      {pending&&<p>Đang kiểm tra…</p>}
      <button type="button" className="mfa-link" onClick={()=>{clearSession();clearToken();location.replace('/connect')}}>Dùng mã ghép đôi khác</button>
    </form>
  </main>
}

const fmt=(iso:string)=>new Date(iso).toLocaleString('vi-VN',{dateStyle:'short',timeStyle:'short'})

export function SecurityPanel() {
  const status=useApi(api.authStatus,'auth-status')
  const devices=useApi(api.devices,'devices',!!status.data?.mfaEnabled)
  const [setup,setSetup]=useState<{secret:string;qrSvg:string}>()
  const [disabling,setDisabling]=useState(false)
  const {run,pending,error}=useAction()
  const enabled=status.data?.mfaEnabled

  const start=()=>void run(async()=>{setSetup(await api.mfaSetup())})
  const enable=(code:string)=>void run(async()=>{
    const r=await api.mfaEnable(code)
    setSession(r.session)
    setSetup(undefined)
    status.refresh();devices.refresh()
  })
  const disable=(code:string)=>void run(async()=>{
    await api.mfaDisable(code)
    clearSession()
    setDisabling(false)
    status.refresh()
  })
  const revoke=(id:string,current:boolean)=>void run(async()=>{
    await api.revokeDevice(id)
    if(current){clearSession();location.replace('/mfa');return}
    devices.refresh()
  })

  return <section className="security" aria-labelledby="security-title">
    <header className="security-head">
      <span className={'mfa-badge sm '+(enabled?'on':'')}><Icon name={enabled?'shield':'lock'} size={22}/></span>
      <div className="grow">
        <h2 id="security-title">Bảo mật · Xác thực hai lớp</h2>
        <p>{status.loading?'Đang tải…':enabled
          ?'Đang bật. Thiết bị mới cần mã ghép đôi và mã từ Microsoft Authenticator.'
          :'Đang tắt. Ai có mã ghép đôi đều vào được. Nên bật khi dùng qua Tailscale hoặc điện thoại.'}</p>
      </div>
      {!status.loading&&!enabled&&!setup&&<Button icon="qrcode" disabled={pending} onClick={start}>Bật MFA</Button>}
      {enabled&&!disabling&&<Button variant="gray" disabled={pending} onClick={()=>setDisabling(true)}>Tắt MFA</Button>}
    </header>

    {error&&<Banner tone="danger">{error}</Banner>}

    {setup&&<div className="mfa-setup">
      <div className="mfa-qr" dangerouslySetInnerHTML={{__html:setup.qrSvg}} aria-label="Mã QR để thêm vào Microsoft Authenticator" role="img"/>
      <ol className="mfa-steps">
        <li>Mở <b>Microsoft Authenticator</b> → <b>+</b> → <b>Tài khoản khác (Google, Facebook…)</b>.</li>
        <li>Quét mã QR. Không quét được? Nhập khoá: <code className="mfa-secret">{setup.secret.match(/.{1,4}/g)?.join(' ')}</code></li>
        <li>Nhập mã 6 số đang hiện để hoàn tất.
          <OtpInput disabled={pending} onComplete={enable}/></li>
      </ol>
      <Button variant="gray" onClick={()=>setSetup(undefined)}>Huỷ</Button>
    </div>}

    {disabling&&<div className="mfa-setup single">
      <p>Nhập mã hiện tại trong Microsoft Authenticator để tắt MFA. Mọi thiết bị tin cậy sẽ bị đăng xuất.</p>
      <OtpInput disabled={pending} onComplete={disable}/>
      <Button variant="gray" onClick={()=>setDisabling(false)}>Huỷ</Button>
    </div>}

    {enabled&&devices.data&&<div className="mfa-devices">
      <h3>Thiết bị tin cậy</h3>
      {devices.data.map(d=><div key={d.id} className="mfa-device">
        <Icon name="desktop" size={18}/>
        <div className="grow"><b>{d.label}{d.current&&<span className="mfa-current">Thiết bị này</span>}</b>
          <small>Dùng lần cuối {fmt(d.lastSeen)} · hết hạn {fmt(d.expiresAt)}</small></div>
        <Button size="sm" variant="gray" disabled={pending} onClick={()=>revoke(d.id,d.current)}>{d.current?'Đăng xuất':'Thu hồi'}</Button>
      </div>)}
      <p className="mfa-hint">Mất điện thoại? Trên máy tính chạy <code>npm run mfa:reset</code> trong D:\Remote để tắt MFA.</p>
    </div>}
  </section>
}
