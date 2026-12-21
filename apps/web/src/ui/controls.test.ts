// @vitest-environment jsdom
import { createElement } from 'react'
import { render, cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { StatusPill, SegmentedControl } from './controls'
import { Select } from './overlays'

afterEach(()=>{cleanup();vi.unstubAllGlobals();vi.restoreAllMocks()})
const options=[{value:'all',label:'Tất cả'},{value:'codex',label:'Codex'}]
it('moves focus and selection in a segmented control',()=>{
  const onChange=vi.fn()
  render(createElement(SegmentedControl,{options,label:'Agent',value:'all',onChange}))
  fireEvent.keyDown(screen.getByText('Tất cả'),{key:'ArrowRight'})
  expect(document.activeElement).toBe(screen.getByText('Codex'))
  expect(onChange).toHaveBeenCalledWith('codex')
})
it('sizes a menu to the trigger, navigates options and restores focus on cancel',({onTestFinished})=>{
  vi.stubGlobal('ResizeObserver',class { observe(){} disconnect(){} })
  // jsdom doesn't implement the dialog top layer.
  const previous={showModal:HTMLDialogElement.prototype.showModal,close:HTMLDialogElement.prototype.close}
  onTestFinished(()=>{Object.assign(HTMLDialogElement.prototype,previous)})
  HTMLDialogElement.prototype.showModal=function(){this.open=true}
  HTMLDialogElement.prototype.close=function(){this.open=false}
  const onChange=vi.fn()
  render(createElement(Select,{options,label:'Agent',value:'all',onChange}))
  const trigger=screen.getByRole('button')
  vi.spyOn(trigger,'getBoundingClientRect').mockReturnValue(new DOMRect(20,100,234,36))
  fireEvent.keyDown(trigger,{key:'ArrowDown'})
  const dialog=screen.getByRole('dialog')
  expect(dialog.style.getPropertyValue('--trigger-width')).toBe('234px')
  fireEvent.keyDown(document.activeElement!,{key:'End'})
  expect(document.activeElement).toBe(screen.getByRole('option',{name:'Codex'}))
  fireEvent(dialog,new Event('cancel',{cancelable:true}))
  expect(document.activeElement).toBe(trigger)
  expect(onChange).not.toHaveBeenCalled()
  fireEvent.click(trigger)
  fireEvent.click(screen.getByRole('option',{name:'Codex'}))
  expect(onChange).toHaveBeenCalledWith('codex')
  expect(screen.queryByRole('dialog')).toBeNull()
})
it.each([
  ['running','Đang chạy'],['approval','Cần duyệt'],['waiting','Chờ bạn'],['done','Xong'],
  ['quota','Hết hạn mức'],['error','Lỗi'],['idle','Rảnh']
] as const)('labels %s in Vietnamese',(status,label)=>{
  const view=render(createElement(StatusPill,{status}))
  expect(view.getByText(label)).toBeTruthy()
})
