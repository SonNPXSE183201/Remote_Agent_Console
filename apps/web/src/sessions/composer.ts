import { useLayoutEffect, useRef, useState } from 'react'

type Key = Pick<KeyboardEvent,'key'|'shiftKey'|'isComposing'|'keyCode'|'repeat'>
export function shouldSend(e:Key, composing:boolean, mobile:boolean){
  // Safari can emit compositionend just before the committing Enter (229).
  return e.key==='Enter' && !e.shiftKey && !e.repeat && !mobile &&
    !composing && !e.isComposing && e.keyCode!==229
}

function grow(el:HTMLTextAreaElement){
  const scroll=el.scrollTop
  el.style.height='auto'
  el.style.height=el.scrollHeight+'px'
  el.scrollTop=el.selectionEnd===el.value.length?el.scrollHeight:scroll
}

// Let the DOM own text and selection. Keep only a snapshot for remounts after Files.
export function useComposer(visible:boolean){
  const input=useRef<HTMLTextAreaElement>(null)
  const composing=useRef(false)
  const draft=useRef('')
  const [filled,setFilled]=useState(false)
  function capture(el:HTMLTextAreaElement){
    draft.current=el.value
    setFilled(!!el.value.trim())
    grow(el)
  }
  function clear(sent:string){
    if(composing.current||draft.current!==sent)return
    draft.current=''
    setFilled(false)
    if(input.current){input.current.value='';grow(input.current)}
  }
  /** Put a dropped queued message back for editing, unless the user is already typing. */
  function restore(text:string){
    const el=input.current
    if(!el||el.value.trim())return
    el.value=text
    capture(el)
    el.focus()
  }
  useLayoutEffect(()=>{
    const el=input.current
    if(!visible||!el)return
    el.value=draft.current
    const shell=el.closest<HTMLElement>('.shell.in-session')
    const viewport=window.visualViewport
    function resize(){
      if(!el)return
      if(shell&&viewport&&Math.abs(viewport.scale-1)<0.01&&window.innerHeight-viewport.height>80&&
          (document.activeElement===el||shell.classList.contains('chat-keyboard'))){
        shell.style.setProperty('--chat-height',viewport.height+'px')
        shell.style.setProperty('--chat-top',viewport.offsetTop+'px')
        shell.classList.add('chat-keyboard')
      }else shell?.classList.remove('chat-keyboard')
      if(!composing.current)grow(el)
    }
    resize()
    let width=el.clientWidth
    const observer=new ResizeObserver(()=>{
      if(el.clientWidth!==width){width=el.clientWidth;resize()}
    })
    observer.observe(el)
    el.addEventListener('focus',resize)
    el.addEventListener('blur',resize)
    viewport?.addEventListener('resize',resize)
    viewport?.addEventListener('scroll',resize)
    return ()=>{
      composing.current=false
      observer.disconnect()
      el.removeEventListener('focus',resize)
      el.removeEventListener('blur',resize)
      viewport?.removeEventListener('resize',resize)
      viewport?.removeEventListener('scroll',resize)
      shell?.classList.remove('chat-keyboard')
      shell?.style.removeProperty('--chat-height')
      shell?.style.removeProperty('--chat-top')
    }
  },[visible])
  return {input,composing,filled,capture,clear,restore}
}
